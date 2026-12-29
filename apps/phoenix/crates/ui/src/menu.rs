//! The menu every screen opens: from a button, or where the pointer was.

use crate::{ActiveTheme, IconName, icon};
use gpui_kit::{
    Anchor, App, ClickEvent, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, KeyDownEvent, MouseDownEvent, ParentElement,
    Pixels, Point, Render, Role, SharedString, StatefulInteractiveElement, Styled, Window,
    anchored, deferred, div, prelude::FluentBuilder, px,
};
use std::rc::Rc;

type Action = Rc<dyn Fn(&mut Window, &mut App)>;

struct Item {
    icon: Option<IconName>,
    label: SharedString,
    /// Muted, at the end of the row: a shortcut, or what's picked now.
    hint: Option<SharedString>,
    checked: bool,
    danger: bool,
    disabled: bool,
    action: Action,
}

enum Entry {
    Item(Item),
    Heading(SharedString, Option<SharedString>),
    Rule,
}

/// Built with [`Menu::open`]; draw it with [`Menu::layer`] and drop it on `DismissEvent`.
pub struct Menu {
    entries: Vec<Entry>,
    lit: Option<usize>,
    at: Point<Pixels>,
    anchor: Anchor,
    width: Pixels,
    focus: FocusHandle,
    /// Who had the keyboard before, and gets it back.
    before: Option<FocusHandle>,
}

impl EventEmitter<DismissEvent> for Menu {}

impl Focusable for Menu {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Menu {
    /// `anchor` is the corner of the menu that `at` is.
    pub fn open(
        at: Point<Pixels>,
        anchor: Anchor,
        window: &mut Window,
        cx: &mut App,
        build: impl FnOnce(Self) -> Self,
    ) -> Entity<Self> {
        use gpui_kit::AppContext;
        let before = window.focused(cx);
        let menu = cx.new(|cx| {
            build(Self {
                entries: Vec::new(),
                lit: None,
                at,
                anchor,
                width: px(224.),
                focus: cx.focus_handle(),
                before,
            })
        });
        window.focus(&menu.read(cx).focus.clone(), cx);
        menu
    }

    pub fn width(mut self, width: Pixels) -> Self {
        self.width = width;
        self
    }

    pub fn heading(mut self, title: impl Into<SharedString>, detail: Option<SharedString>) -> Self {
        self.entries.push(Entry::Heading(title.into(), detail));
        self
    }

    pub fn rule(mut self) -> Self {
        self.entries.push(Entry::Rule);
        self
    }

    pub fn item(
        mut self,
        icon: IconName,
        label: impl Into<SharedString>,
        action: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        self.entries.push(Entry::Item(Item {
            icon: Some(icon),
            label: label.into(),
            hint: None,
            checked: false,
            danger: false,
            disabled: false,
            action: Rc::new(action),
        }));
        self
    }

    fn last(mut self, change: impl FnOnce(&mut Item)) -> Self {
        if let Some(Entry::Item(item)) = self.entries.last_mut() {
            change(item);
        }
        self
    }

    /// These change the item added last.
    pub fn hint(self, hint: impl Into<SharedString>) -> Self {
        self.last(|item| item.hint = Some(hint.into()))
    }

    pub fn checked(self, checked: bool) -> Self {
        self.last(|item| item.checked = checked)
    }

    pub fn danger(self) -> Self {
        self.last(|item| item.danger = true)
    }

    pub fn disabled(self, disabled: bool) -> Self {
        self.last(|item| item.disabled = disabled)
    }

    /// The menu over everything else in the window.
    pub fn layer(menu: &Entity<Self>, cx: &App) -> impl IntoElement + use<> {
        let this = menu.read(cx);
        deferred(
            anchored()
                .position(this.at)
                .anchor(this.anchor)
                .snap_to_window_with_margin(px(8.))
                .child(menu.clone()),
        )
        .with_priority(1)
    }

    fn can_pick(&self, ix: usize) -> bool {
        matches!(self.entries.get(ix), Some(Entry::Item(item)) if !item.disabled)
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let count = self.entries.len() as isize;
        let from = self.lit.map_or(if by > 0 { -1 } else { count }, |ix| ix as isize);
        let next = (1..=count).map(|i| (from + by * i).rem_euclid(count) as usize);
        self.lit = next.into_iter().find(|ix| self.can_pick(*ix));
        cx.notify();
    }

    fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.focus.contains_focused(window, cx)
            && let Some(before) = self.before.take()
        {
            window.focus(&before, cx);
        }
        cx.emit(DismissEvent);
    }

    fn pick(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_pick(ix) {
            return;
        }
        let Some(Entry::Item(item)) = self.entries.get(ix) else {
            return;
        };
        let action = item.action.clone();
        self.close(window, cx);
        // After this update, so what it does can close or change whoever opened the menu.
        window.defer(cx, move |window, cx| action(window, cx));
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        match event.keystroke.key.as_str() {
            "down" => self.step(1, cx),
            "up" => self.step(-1, cx),
            "escape" | "tab" => self.close(window, cx),
            "enter" | "space" => {
                if let Some(ix) = self.lit {
                    self.pick(ix, window, cx);
                }
            }
            _ => return,
        }
        cx.stop_propagation();
    }
}

impl Render for Menu {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let rows = self.entries.iter().enumerate().map(|(ix, entry)| match entry {
            Entry::Rule => div().my(px(4.)).h(px(1.)).bg(theme.border).into_any_element(),
            Entry::Heading(title, detail) => div()
                .px(px(8.))
                .py(px(6.))
                .child(div().truncate().font_weight(FontWeight::MEDIUM).child(title.clone()))
                .children(detail.clone().map(|detail| {
                    div()
                        .truncate()
                        .text_size(px(12.))
                        .line_height(px(18.))
                        .text_color(theme.text_secondary)
                        .child(detail)
                }))
                .into_any_element(),
            Entry::Item(item) => {
                let (ink, mark) = match (item.disabled, item.danger) {
                    (true, _) => (theme.text_quaternary, theme.text_quaternary),
                    (_, true) => (theme.danger, theme.danger),
                    _ => (theme.text_primary, theme.text_secondary),
                };
                div()
                    .id(ix)
                    .role(Role::MenuItem)
                    .aria_label(item.label.clone())
                    .h(px(28.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .rounded(px(4.))
                    .text_color(ink)
                    .when(self.lit == Some(ix), |this| this.bg(theme.bg_hover))
                    .children(item.icon.map(|name| icon(name).size(px(16.)).color(mark)))
                    .child(div().flex_1().min_w_0().truncate().child(item.label.clone()))
                    .children(item.hint.clone().map(|hint| {
                        div().text_size(px(12.)).text_color(theme.text_tertiary).child(hint)
                    }))
                    .when(item.checked, |this| {
                        this.child(icon("Check").size(px(14.)).color(theme.text_primary))
                    })
                    .when(!item.disabled, |this| {
                        // The pointer and the arrow keys move the same highlight.
                        this.cursor_pointer()
                            .on_mouse_move(cx.listener(move |this, _, _, cx| {
                                if this.lit != Some(ix) {
                                    this.lit = Some(ix);
                                    cx.notify();
                                }
                            }))
                            .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                                this.pick(ix, window, cx);
                            }))
                    })
                    .into_any_element()
            }
        });
        div()
            .id("menu")
            .role(Role::Menu)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .occlude()
            .w(self.width)
            .max_h(px(480.))
            .overflow_y_scroll()
            .p(px(4.))
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(21.))
            .text_color(theme.text_primary)
            .on_mouse_down_out(cx.listener(|this, _: &MouseDownEvent, window, cx| {
                this.close(window, cx);
            }))
            .children(rows.collect::<Vec<_>>())
    }
}
