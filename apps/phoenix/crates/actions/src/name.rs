use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    IntoElement, ParentElement, Render, SharedString, Styled, Subscription, Window, div, px,
};
use phoenix_core::store;
use phoenix_model::SidebarNode;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, DIALOG_SMALL, DialogFrame, Place, TextInput, close_top,
    open_dialog, open_popover, page_icon,
};
use std::rc::Rc;

/// A field over a page's row. Enter or a press elsewhere keeps the name; Escape doesn't.
pub fn rename_page(page: &SidebarNode, place: Place, window: &mut Window, cx: &mut App) {
    let page = page.clone();
    let view = cx.new(|cx| Rename::new(page, window, cx));
    open_popover(place, view, window, cx);
}

struct Rename {
    page: SidebarNode,
    was: SharedString,
    field: Entity<InputState>,
    cancelled: bool,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<DismissEvent> for Rename {}

impl Focusable for Rename {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.field.focus_handle(cx)
    }
}

impl Rename {
    fn new(page: SidebarNode, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let was: SharedString =
            if &*page.title == "Untitled" { "".into() } else { page.title.clone().into() };
        let field = cx.new(|cx| {
            let mut field = InputState::new(window, cx).placeholder("Untitled");
            field.set_value(was.clone(), window, cx);
            field.set_selected_range(0..was.len(), cx);
            field
        });
        let typing = cx.subscribe(&field, |_, _, event, cx| {
            if let InputEvent::PressEnter { .. } = event {
                cx.emit(DismissEvent);
            }
        });
        let gone = cx.on_release(|this: &mut Self, cx| {
            let title = this.field.read(cx).value().trim().to_string();
            if !this.cancelled && title != this.was.as_ref() {
                store(cx).update(cx, |store, cx| {
                    store.rename_page(&this.page.id, &title.into(), cx);
                });
            }
        });
        Self { page, was, field, cancelled: false, _subscriptions: [typing, gone] }
    }
}

impl Render for Rename {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        use gpui_kit::InteractiveElement;
        let edge = cx.theme().border_strong;
        let plain = match &*self.page.kind {
            "database" => "Database",
            "base" => "Grid3X3",
            _ => "FileText",
        };
        div()
            .w(px(320.))
            .p(px(4.))
            .flex()
            .items_center()
            .gap(px(6.))
            .capture_key_down(cx.listener(|this, event: &gpui_kit::KeyDownEvent, _, _| {
                this.cancelled |= event.keystroke.key == "escape";
            }))
            .child(
                div()
                    .size(px(28.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .border_1()
                    .border_color(edge)
                    .child(page_icon(self.page.icon.as_ref(), plain, px(16.))),
            )
            .child(div().flex_1().min_w_0().child(TextInput::new(&self.field).height(px(28.))))
    }
}

/// A small dialog that asks for one name: a section, a teamspace, a layout.
pub fn ask_name(
    title: impl Into<SharedString>,
    detail: impl Into<SharedString>,
    placeholder: impl Into<SharedString>,
    value: impl Into<SharedString>,
    action: impl Into<SharedString>,
    window: &mut Window,
    cx: &mut App,
    done: impl Fn(SharedString, &mut Window, &mut App) + 'static,
) {
    let (title, detail, value) = (title.into(), detail.into(), value.into());
    let (placeholder, action) = (placeholder.into(), action.into());
    let view = cx.new(|cx| {
        let field = cx.new(|cx| {
            let mut field = InputState::new(window, cx).placeholder(placeholder);
            field.set_value(value.clone(), window, cx);
            field.set_selected_range(0..value.len(), cx);
            field
        });
        let typing = cx.subscribe_in(&field, window, |this: &mut Name, _, event, window, cx| {
            match event {
                InputEvent::PressEnter { .. } => this.finish(window, cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            }
        });
        Name { title, detail, action, field, done: Rc::new(done), _typing: typing }
    });
    open_dialog(view, DIALOG_SMALL, window, cx);
}

struct Name {
    title: SharedString,
    detail: SharedString,
    action: SharedString,
    field: Entity<InputState>,
    done: Rc<dyn Fn(SharedString, &mut Window, &mut App)>,
    _typing: Subscription,
}

impl Name {
    fn finish(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = self.field.read(cx).value().trim().to_string();
        if name.is_empty() {
            return;
        }
        cx.emit(DismissEvent);
        let done = self.done.clone();
        window.defer(cx, move |window, cx| done(name.into(), window, cx));
    }
}

impl EventEmitter<DismissEvent> for Name {}

impl Focusable for Name {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.field.focus_handle(cx)
    }
}

impl Render for Name {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let empty = self.field.read(cx).value().trim().is_empty();
        let frame = DialogFrame::new(self.title.clone());
        let frame =
            if self.detail.is_empty() { frame } else { frame.description(self.detail.clone()) };
        frame
            .child(TextInput::new(&self.field))
            .footer(
                Button::new("cancel", "Cancel").on_click(|_, window, cx| close_top(window, cx)),
            )
            .footer(
                Button::new("done", self.action.clone())
                    .kind(ButtonKind::Primary)
                    .disabled(empty)
                    .on_click(cx.listener(|this, _, window, cx| this.finish(window, cx))),
            )
    }
}
