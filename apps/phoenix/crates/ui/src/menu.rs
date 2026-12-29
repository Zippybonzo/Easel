//! The menu every screen opens: from a button, or where the pointer was. One description draws
//! both, so a row's right-click menu and its "…" menu can't drift apart.

use crate::overlay::{Hold, popover};
use crate::{ActiveTheme, IconName, Place, icon, shortcut};
use gpui_kit::{
    AnyElement, App, AppContext, Bounds, ClickEvent, Context, DismissEvent, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, Hsla, InteractiveElement, IntoElement, KeyDownEvent,
    MouseMoveEvent, ParentElement, Pixels, Render, Role, SharedString, StatefulInteractiveElement,
    Styled, Task, WeakEntity, Window, canvas, div, prelude::FluentBuilder, px,
};
use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

type Action = Rc<dyn Fn(&mut Window, &mut App)>;
type Toggle = Rc<dyn Fn(bool, &mut Window, &mut App)>;
type Build = Rc<dyn Fn(Menu) -> Menu>;
type Mark = Rc<dyn Fn(&mut Window, &mut App) -> AnyElement>;

/// How long the pointer rests on a row before its submenu opens, or another's closes. Long enough
/// to cross a corner of the row below on the way to it.
const REST: Duration = Duration::from_millis(120);

enum Does {
    Run(Action),
    /// Flips and stays open.
    Toggle(Toggle),
    Open(Build),
}

struct Item {
    mark: Option<Mark>,
    icon: Option<IconName>,
    label: SharedString,
    description: Option<SharedString>,
    /// Muted, at the end of the row: a shortcut, or what's picked now.
    hint: Option<SharedString>,
    checked: bool,
    danger: bool,
    disabled: bool,
    does: Does,
    bounds: Rc<Cell<Bounds<Pixels>>>,
}

enum Entry {
    Item(Item),
    Label(SharedString),
    Heading(SharedString, Option<SharedString>),
    Rule,
}

/// Opened with [`Menu::show`].
pub struct Menu {
    entries: Vec<Entry>,
    lit: Option<usize>,
    width: Option<Pixels>,
    focus: FocusHandle,
    parent: Option<WeakEntity<Menu>>,
    child: Option<(usize, Entity<Menu>)>,
    rest: Task<()>,
}

impl EventEmitter<DismissEvent> for Menu {}

impl Focusable for Menu {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Menu {
    /// Opens a menu at a button's [`Spot`](crate::Spot), or `Place::at` the pointer.
    ///
    /// ```ignore
    /// Menu::show(&self.more, window, cx, |menu| {
    ///     menu.item("Copy", "Copy link", copy).keys("mod+l")
    ///         .submenu("Palette", "Colour", colours)
    ///         .rule()
    ///         .item("Trash2", "Delete", delete).danger()
    /// });
    /// ```
    pub fn show(
        place: impl Into<Place>,
        window: &mut Window,
        cx: &mut App,
        build: impl FnOnce(Self) -> Self,
    ) {
        let menu = Self::make(None, cx, build);
        popover(place.into(), menu, Hold::Menu, window, cx);
    }

    fn make(
        parent: Option<WeakEntity<Menu>>,
        cx: &mut App,
        build: impl FnOnce(Self) -> Self,
    ) -> Entity<Self> {
        cx.new(|cx| {
            let mut menu = build(Self {
                entries: Vec::new(),
                lit: None,
                width: None,
                focus: cx.focus_handle(),
                parent,
                child: None,
                rest: Task::ready(()),
            });
            menu.tidy();
            menu
        })
    }

    /// Menus are put together from optional groups, so whichever is missing would leave its rule
    /// behind: none first, none last, never two in a row.
    fn tidy(&mut self) {
        let mut after_rule = true;
        self.entries.retain(|entry| {
            let rule = matches!(entry, Entry::Rule);
            !(std::mem::replace(&mut after_rule, rule) && rule)
        });
        if matches!(self.entries.last(), Some(Entry::Rule)) {
            self.entries.pop();
        }
    }

    /// A width of its own. Without one it's as wide as its longest row.
    pub fn width(mut self, width: Pixels) -> Self {
        self.width = Some(width);
        self
    }

    /// A small title over a group.
    pub fn label(mut self, title: impl Into<SharedString>) -> Self {
        self.entries.push(Entry::Label(title.into()));
        self
    }

    /// Who or what the whole menu is about.
    pub fn heading(mut self, title: impl Into<SharedString>, detail: Option<SharedString>) -> Self {
        self.entries.push(Entry::Heading(title.into(), detail));
        self
    }

    pub fn rule(mut self) -> Self {
        self.entries.push(Entry::Rule);
        self
    }

    fn add(mut self, icon: Option<IconName>, label: SharedString, does: Does) -> Self {
        self.entries.push(Entry::Item(Item {
            mark: None,
            icon,
            label,
            description: None,
            hint: None,
            checked: false,
            danger: false,
            disabled: false,
            does,
            bounds: Rc::default(),
        }));
        self
    }

    pub fn item(
        self,
        icon: IconName,
        label: impl Into<SharedString>,
        action: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        self.add(Some(icon), label.into(), Does::Run(Rc::new(action)))
    }

    /// A row with no icon.
    pub fn plain(
        self,
        label: impl Into<SharedString>,
        action: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        self.add(None, label.into(), Does::Run(Rc::new(action)))
    }

    /// A row that turns something on and off, and leaves the menu open.
    pub fn toggle(
        self,
        label: impl Into<SharedString>,
        on: bool,
        change: impl Fn(bool, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.add(None, label.into(), Does::Toggle(Rc::new(change))).checked(on)
    }

    /// A row that opens another menu beside it.
    pub fn submenu(
        self,
        icon: IconName,
        label: impl Into<SharedString>,
        build: impl Fn(Menu) -> Menu + 'static,
    ) -> Self {
        self.add(Some(icon), label.into(), Does::Open(Rc::new(build)))
    }

    /// Goes on with the menu as it is, for a group that's only sometimes there.
    pub fn when(self, there: bool, then: impl FnOnce(Self) -> Self) -> Self {
        if there { then(self) } else { self }
    }

    pub fn map(self, then: impl FnOnce(Self) -> Self) -> Self {
        then(self)
    }

    fn last(mut self, change: impl FnOnce(&mut Item)) -> Self {
        if let Some(Entry::Item(item)) = self.entries.last_mut() {
            change(item);
        }
        self
    }

    // These change the item added last.

    pub fn hint(self, hint: impl Into<SharedString>) -> Self {
        self.last(|item| item.hint = Some(hint.into()))
    }

    /// Its shortcut, written as `mod+shift+k`.
    pub fn keys(self, combo: &str) -> Self {
        self.last(|item| item.hint = Some(shortcut(combo)))
    }

    pub fn description(self, text: impl Into<SharedString>) -> Self {
        self.last(|item| item.description = Some(text.into()))
    }

    /// Something else where the icon goes: a swatch, a face, a page's own icon. 16px wide.
    pub fn mark<E: IntoElement>(self, draw: impl Fn(&mut Window, &mut App) -> E + 'static) -> Self {
        self.last(|item| {
            item.mark = Some(Rc::new(move |window, cx| draw(window, cx).into_any_element()));
        })
    }

    pub fn icon(self, icon: IconName) -> Self {
        self.last(|item| item.icon = Some(icon))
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

    fn can_pick(&self, ix: usize) -> bool {
        matches!(self.entries.get(ix), Some(Entry::Item(item)) if !item.disabled)
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let count = self.entries.len() as isize;
        let from = self.lit.map_or(if by > 0 { -1 } else { count }, |ix| ix as isize);
        let mut next = (1..=count).map(|i| (from + by * i).rem_euclid(count) as usize);
        self.lit = next.find(|ix| self.can_pick(*ix));
        cx.notify();
    }

    /// The next row whose name starts with a letter.
    fn jump(&mut self, letter: &str, cx: &mut Context<Self>) {
        let count = self.entries.len();
        let from = self.lit.map_or(0, |ix| ix + 1);
        let found = (0..count).map(|i| (from + i) % count).find(|ix| {
            self.can_pick(*ix)
                && matches!(&self.entries[*ix], Entry::Item(item)
                    if item.label.to_lowercase().starts_with(letter))
        });
        if found.is_some() {
            self.lit = found;
            cx.notify();
        }
    }

    /// Closes this and every menu it came from.
    fn close_all(&mut self, cx: &mut Context<Self>) {
        match self.parent.as_ref().and_then(|parent| parent.upgrade()) {
            Some(parent) => {
                cx.defer(move |cx| parent.update(cx, |parent, cx| parent.close_all(cx)))
            }
            None => cx.emit(DismissEvent),
        }
    }

    fn pick(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_pick(ix) {
            return;
        }
        let Some(Entry::Item(item)) = self.entries.get_mut(ix) else {
            return;
        };
        match &item.does {
            Does::Run(action) => {
                let action = action.clone();
                self.close_all(cx);
                // Once it's closed and the keyboard is back where it was, so what this does can
                // open something else, or change whoever opened the menu.
                window.defer(cx, move |window, cx| {
                    window.defer(cx, move |window, cx| action(window, cx));
                });
            }
            Does::Toggle(change) => {
                item.checked = !item.checked;
                let (change, on) = (change.clone(), item.checked);
                window.defer(cx, move |window, cx| change(on, window, cx));
                cx.notify();
            }
            Does::Open(_) => {
                let by_keyboard = window.last_input_was_keyboard();
                self.open_child(ix, by_keyboard, window, cx);
            }
        }
    }

    fn open_child(
        &mut self,
        ix: usize,
        by_keyboard: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.child.as_ref().is_some_and(|(open, _)| *open == ix) {
            return;
        }
        self.close_child(cx);
        let Some(Entry::Item(Item { does: Does::Open(build), bounds, .. })) = self.entries.get(ix)
        else {
            return;
        };
        let build = build.clone();
        let menu = Self::make(Some(cx.weak_entity()), cx, |menu| build(menu));
        if by_keyboard {
            menu.update(cx, |menu, cx| menu.step(1, cx));
        }
        // Lifted by its own padding, so its first row lines up with the row that opened it.
        let place = Place::beside(bounds.get()).gap(px(8.)).shift(px(-4.));
        cx.subscribe(&menu, move |this, menu, _: &DismissEvent, cx| {
            if this.child.as_ref().is_some_and(|(_, open)| *open == menu) {
                this.child = None;
                cx.notify();
            }
        })
        .detach();
        self.child = Some((ix, menu.clone()));
        window.defer(cx, move |window, cx| {
            popover(place, menu, Hold::Menu, window, cx);
        });
        cx.notify();
    }

    fn close_child(&mut self, cx: &mut Context<Self>) {
        if let Some((_, menu)) = self.child.take() {
            cx.defer(move |cx| menu.update(cx, |_, cx| cx.emit(DismissEvent)));
            cx.notify();
        }
    }

    /// The pointer moved to a row.
    fn point(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        if self.lit == Some(ix) {
            return;
        }
        self.lit = Some(ix);
        let opens = matches!(&self.entries[ix], Entry::Item(Item { does: Does::Open(_), .. }));
        let open = self.child.as_ref().map(|(open, _)| *open);
        self.rest = if (opens || open.is_some()) && open != Some(ix) {
            cx.spawn_in(window, async move |this, cx| {
                cx.background_executor().timer(REST).await;
                let _ = this.update_in(cx, |this, window, cx| {
                    if this.lit != Some(ix) {
                        return;
                    }
                    if opens {
                        this.open_child(ix, false, window, cx);
                    } else {
                        this.close_child(cx);
                        window.focus(&this.focus, cx);
                    }
                });
            })
        } else {
            Task::ready(())
        };
        cx.notify();
    }

    /// The pointer reached this submenu: whatever it crossed in the parent doesn't count.
    fn entered(&mut self, cx: &mut Context<Self>) {
        let Some(parent) = self.parent.as_ref().and_then(|parent| parent.upgrade()) else {
            return;
        };
        parent.update(cx, |parent, cx| {
            let open = parent.child.as_ref().map(|(ix, _)| *ix);
            if parent.lit != open {
                parent.lit = open;
                parent.rest = Task::ready(());
                cx.notify();
            }
        });
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let keystroke = &event.keystroke;
        match keystroke.key.as_str() {
            "down" => self.step(1, cx),
            "up" => self.step(-1, cx),
            "home" => {
                self.lit = None;
                self.step(1, cx);
            }
            "end" => {
                self.lit = None;
                self.step(-1, cx);
            }
            "escape" | "tab" => self.close_all(cx),
            "left" if self.parent.is_some() => cx.emit(DismissEvent),
            "right" => {
                if let Some(ix) = self.lit
                    && matches!(&self.entries[ix], Entry::Item(Item { does: Does::Open(_), .. }))
                {
                    self.pick(ix, window, cx);
                }
            }
            "enter" | "space" => {
                if let Some(ix) = self.lit {
                    self.pick(ix, window, cx);
                }
            }
            key if key.chars().count() == 1 && !keystroke.modifiers.modified() => {
                self.jump(&key.to_lowercase(), cx);
            }
            _ => return,
        }
        cx.stop_propagation();
    }

    fn row(
        &self,
        ix: usize,
        item: &Item,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let mark = item.mark.as_ref().map(|draw| draw(window, cx));
        let theme = cx.theme();
        let faint = |color: Hsla| if item.disabled { color.opacity(0.4) } else { color };
        let (ink, icon_ink) = if item.danger {
            (theme.danger_text, theme.danger_text)
        } else {
            (theme.text_primary, theme.text_secondary)
        };
        let bounds = item.bounds.clone();
        let opens = matches!(item.does, Does::Open(_));
        let open = self.child.as_ref().is_some_and(|(open, _)| *open == ix);
        let checkable = matches!(item.does, Does::Toggle(_)) || item.checked;
        div()
            .id(ix)
            .role(if checkable { Role::MenuItemCheckBox } else { Role::MenuItem })
            .aria_label(item.label.clone())
            .min_h(px(28.))
            .flex_none()
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .text_color(faint(ink))
            .when(self.lit == Some(ix) || open, |this| this.bg(theme.bg_hover))
            .when(opens, |this| {
                this.child(
                    canvas(move |at, _, _| bounds.set(at), |_, (), _, _| {}).absolute().inset_0(),
                )
            })
            .when(mark.is_some() || item.icon.is_some(), |this| {
                this.child(
                    div()
                        .w(px(16.))
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .children(mark)
                        .children(
                            item.icon
                                .filter(|_| item.mark.is_none())
                                .map(|name| icon(name).size(px(16.)).color(faint(icon_ink))),
                        ),
                )
            })
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().child(item.label.clone()))
                    .when_some(item.description.clone(), |this, text| {
                        this.py(px(4.)).child(
                            div()
                                .mt(px(2.))
                                .text_size(px(12.))
                                .line_height(px(16.))
                                .text_color(faint(theme.text_secondary))
                                .child(text),
                        )
                    }),
            )
            .children(item.hint.clone().map(|hint| {
                div()
                    .ml(px(8.))
                    .flex_none()
                    .text_size(px(12.))
                    .text_color(faint(theme.text_tertiary))
                    .child(hint)
            }))
            .when(item.checked, |this| {
                this.child(icon("Check").size(px(14.)).color(faint(theme.text_secondary)))
            })
            .when(opens, |this| {
                this.child(icon("ChevronRight").size(px(14.)).color(faint(theme.text_tertiary)))
            })
            .when(!item.disabled, |this| {
                // The pointer and the arrow keys move the same highlight.
                this.cursor_pointer()
                    .on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, window, cx| {
                        this.point(ix, window, cx);
                    }))
                    .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                        this.pick(ix, window, cx);
                    }))
            })
            .into_any_element()
    }
}

impl Render for Menu {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut rows = Vec::with_capacity(self.entries.len());
        for (ix, entry) in self.entries.iter().enumerate() {
            let theme = cx.theme();
            rows.push(match entry {
                Entry::Rule => {
                    div().flex_none().my(px(4.)).h(px(1.)).bg(theme.border).into_any_element()
                }
                Entry::Label(title) => div()
                    .h(px(26.))
                    .flex_none()
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_secondary)
                    .child(title.clone())
                    .into_any_element(),
                Entry::Heading(title, detail) => div()
                    .flex_none()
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
                Entry::Item(item) => self.row(ix, item, window, cx),
            });
        }
        div()
            .id("menu")
            .role(Role::Menu)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .on_hover(cx.listener(|this, over: &bool, _, cx| {
                if *over {
                    this.entered(cx);
                } else if this.child.is_none() {
                    this.lit = None;
                    cx.notify();
                }
            }))
            .map(|this| match self.width {
                Some(width) => this.w(width),
                None => this.min_w(px(200.)).max_w(px(360.)),
            })
            .flex()
            .flex_col()
            .p(px(4.))
            .children(rows)
    }
}
