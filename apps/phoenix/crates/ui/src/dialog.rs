//! What goes in a dialog: [`DialogFrame`] is its title, body and buttons, and [`Confirm`] is the
//! small one that asks before something that can't be taken back.

use crate::overlay::{close_top, open_dialog};
use crate::{ActiveTheme, Button, ButtonKind, IconButton, scrollbar};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, ParentElement, Pixels, Render, RenderOnce, Role,
    ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};

/// The inside of a view given to [`open_dialog`]. The body scrolls when it's too tall; the title
/// and the footer stay put.
#[derive(IntoElement)]
pub struct DialogFrame {
    title: SharedString,
    description: Option<SharedString>,
    body: Vec<AnyElement>,
    footer: Vec<AnyElement>,
    flush: bool,
}

impl DialogFrame {
    pub fn new(title: impl Into<SharedString>) -> Self {
        Self {
            title: title.into(),
            description: None,
            body: Vec::new(),
            footer: Vec::new(),
            flush: false,
        }
    }

    pub fn description(mut self, description: impl Into<SharedString>) -> Self {
        self.description = Some(description.into());
        self
    }

    /// Buttons, from left to right; the one that does it goes last.
    pub fn footer(mut self, button: impl IntoElement) -> Self {
        self.footer.push(button.into_any_element());
        self
    }

    /// No padding around the body, and no scrolling: it does both itself.
    pub fn flush(mut self) -> Self {
        self.flush = true;
        self
    }
}

impl ParentElement for DialogFrame {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.body.extend(elements);
    }
}

impl RenderOnce for DialogFrame {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let scroll = window.use_keyed_state("dialog-scroll", cx, |_, _| ScrollHandle::new());
        let scroll = scroll.read(cx).clone();
        let theme = cx.theme();
        let body = if self.flush {
            div().flex_1().min_h_0().flex().flex_col().children(self.body)
        } else {
            div()
                .flex_1()
                .min_h_0()
                .flex()
                .flex_col()
                .relative()
                .child(
                    div()
                        .id("dialog-body")
                        .track_scroll(&scroll)
                        .min_h_0()
                        .overflow_y_scroll()
                        .px(px(20.))
                        .py(px(16.))
                        .children(self.body),
                )
                .child(scrollbar("dialog-scrollbar", &scroll))
        };
        div()
            .flex()
            .flex_col()
            .min_h_0()
            .max_h_full()
            .relative()
            .child(
                div()
                    .flex_none()
                    .pl(px(20.))
                    .pr(px(48.))
                    .py(px(16.))
                    .border_b_1()
                    .border_color(theme.border)
                    .child(
                        div()
                            .text_size(px(16.))
                            .line_height(px(24.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(self.title),
                    )
                    .children(self.description.map(|text| {
                        div()
                            .mt(px(4.))
                            .text_size(px(13.))
                            .line_height(px(19.5))
                            .text_color(theme.text_secondary)
                            .child(text)
                    })),
            )
            .child(body)
            .when(!self.footer.is_empty(), |this| {
                this.child(
                    div()
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_end()
                        .gap(px(8.))
                        .px(px(20.))
                        .py(px(12.))
                        .border_t_1()
                        .border_color(theme.border)
                        .children(self.footer),
                )
            })
            .child(
                div().absolute().top(px(12.)).right(px(12.)).child(
                    IconButton::new("close-dialog", "X", "Close")
                        .size(px(28.), px(16.))
                        .on_click(|_, window, cx| close_top(window, cx)),
                ),
            )
    }
}

type Yes = Box<dyn FnOnce(&mut Window, &mut App)>;

/// `Confirm::new("Delete this view?").ask(window, cx, |window, cx| …)`. What's given to `ask` only
/// runs on a yes.
#[must_use = "it's asked with `ask`"]
pub struct Confirm {
    title: SharedString,
    detail: Option<SharedString>,
    action: Option<SharedString>,
    cancel: SharedString,
    safe: bool,
}

impl Confirm {
    /// The question, in a sentence.
    pub fn new(title: impl Into<SharedString>) -> Self {
        Self {
            title: title.into(),
            detail: None,
            action: None,
            cancel: "Cancel".into(),
            safe: false,
        }
    }

    /// What happens next, when the question alone doesn't say.
    pub fn detail(mut self, detail: impl Into<SharedString>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    /// The verb on the button. "Delete" unless it's safe, and then "Continue".
    pub fn action(mut self, label: impl Into<SharedString>) -> Self {
        self.action = Some(label.into());
        self
    }

    pub fn cancel(mut self, label: impl Into<SharedString>) -> Self {
        self.cancel = label.into();
        self
    }

    /// Nothing is lost by saying yes: a blue button, which Enter presses.
    pub fn safe(mut self) -> Self {
        self.safe = true;
        self
    }

    pub fn ask(
        self,
        window: &mut Window,
        cx: &mut App,
        yes: impl FnOnce(&mut Window, &mut App) + 'static,
    ) {
        let view = cx.new(|cx| Question {
            ask: self,
            yes: Some(Box::new(yes)),
            yes_focus: cx.focus_handle(),
            no_focus: cx.focus_handle(),
        });
        open_dialog(view, px(340.), window, cx);
    }
}

struct Question {
    ask: Confirm,
    yes: Option<Yes>,
    yes_focus: FocusHandle,
    no_focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Question {}

impl Focusable for Question {
    /// Enter pressed as it opens can't delete anything.
    fn focus_handle(&self, _: &App) -> FocusHandle {
        if self.ask.safe { self.yes_focus.clone() } else { self.no_focus.clone() }
    }
}

impl Render for Question {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (ask, secondary) = (&self.ask, cx.theme().text_secondary);
        let (kind, action) = if ask.safe {
            (ButtonKind::Primary, "Continue")
        } else {
            (ButtonKind::DangerFill, "Delete")
        };
        div()
            .id("question")
            .role(Role::AlertDialog)
            .aria_label(ask.title.clone())
            .p(px(20.))
            .flex()
            .flex_col()
            .child(
                div()
                    .text_center()
                    .line_height(px(20.))
                    .font_weight(FontWeight::MEDIUM)
                    .child(ask.title.clone()),
            )
            .children(ask.detail.clone().map(|detail| {
                div()
                    .mt(px(6.))
                    .text_center()
                    .text_size(px(13.))
                    .line_height(px(18.))
                    .text_color(secondary)
                    .child(detail)
            }))
            .child(
                div()
                    .mt(px(16.))
                    .flex()
                    .flex_col()
                    .gap(px(6.))
                    .child(
                        Button::new("yes", ask.action.clone().unwrap_or(action.into()))
                            .kind(kind)
                            .wide()
                            .focus(&self.yes_focus)
                            .on_click(cx.listener(|this, _, window, cx| {
                                cx.emit(DismissEvent);
                                if let Some(yes) = this.yes.take() {
                                    window.defer(cx, yes);
                                }
                            })),
                    )
                    .child(
                        Button::new("no", ask.cancel.clone())
                            .wide()
                            .focus(&self.no_focus)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
                    ),
            )
    }
}

/// How wide the web app draws a dialog of each size.
pub const DIALOG_SMALL: Pixels = px(420.);
pub const DIALOG_MEDIUM: Pixels = px(520.);
