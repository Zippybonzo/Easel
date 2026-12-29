//! The menus that open in the page. They never take the keyboard: the editor keeps it, so typing
//! goes on filtering the menu, and hands the arrows, Enter and Escape to whichever is open.

use crate::act::Act;
use crate::editor::Editor;
use crate::float::{Floating, Place, Side, spot};
use gpui_kit::{
    AnyElement, App, Context, FontWeight, InteractiveElement, IntoElement, MouseMoveEvent,
    ParentElement, Pixels, Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled,
    Window, deferred, div, prelude::FluentBuilder, px,
};
use phoenix_ui::{ActiveTheme, Avatar, Icon, IconName, PageIcon, icon, page_icon};

/// What's at the start of a row.
#[derive(Clone, Debug, Default)]
pub(crate) enum Badge {
    #[default]
    Nothing,
    Icon(IconName),
    /// One the web app takes straight from Lucide.
    Lucide(&'static str),
    Emoji(SharedString),
    Page(Option<PageIcon>, IconName),
    Person(SharedString, Option<SharedString>),
    /// An "A" in one of the page colours, or on one.
    Swatch { background: bool, color: &'static str },
}

#[derive(Clone, Default)]
pub(crate) struct Entry {
    pub badge: Badge,
    pub label: SharedString,
    /// Muted, at the end: a shortcut, or something to tell two alike apart.
    pub hint: SharedString,
    /// Explained beside the menu while it's lit.
    pub about: SharedString,
    /// Rows with the same group sit under its name.
    pub group: SharedString,
    /// A line above it.
    pub rule: bool,
    pub checked: bool,
    pub danger: bool,
    /// Something to read, not to pick.
    pub note: bool,
    pub act: Act,
    pub sub: Vec<Entry>,
}

impl Entry {
    pub fn new(badge: Badge, label: impl Into<SharedString>, act: Act) -> Self {
        Self { badge, label: label.into(), act, ..Default::default() }
    }

    pub fn hint(mut self, hint: impl Into<SharedString>) -> Self {
        self.hint = hint.into();
        self
    }

    pub fn group(mut self, group: impl Into<SharedString>) -> Self {
        self.group = group.into();
        self
    }

    pub fn checked(mut self, checked: bool) -> Self {
        self.checked = checked;
        self
    }

    pub fn rule(mut self) -> Self {
        self.rule = true;
        self
    }

    pub fn danger(mut self) -> Self {
        self.danger = true;
        self
    }

    pub fn sub(mut self, sub: Vec<Entry>) -> Self {
        self.sub = sub;
        self
    }
}

pub(crate) struct Menu {
    pub place: Place,
    pub side: Side,
    pub width: Pixels,
    pub height: Pixels,
    /// Said to a screen reader.
    pub name: SharedString,
    pub title: Option<SharedString>,
    pub entries: Vec<Entry>,
    pub lit: Option<usize>,
    /// What's typed goes here instead of the page, and picks which entries are listed.
    pub search: Option<Search>,
    /// Still being fetched.
    pub loading: bool,
    /// "Close menu, esc" along the bottom.
    pub footer: bool,
    pub sub: Option<Box<Menu>>,
    scroll: ScrollHandle,
    /// Where the pointer was. A row sliding under one that's still isn't being pointed at.
    pointer: Option<gpui_kit::Point<Pixels>>,
}

pub(crate) struct Search {
    pub text: String,
    pub hint: SharedString,
    pub all: Vec<Entry>,
}

impl Menu {
    pub fn new(name: &str, place: Place, entries: Vec<Entry>) -> Self {
        let mut menu = Self {
            place,
            side: Side::Below,
            width: px(240.),
            height: px(480.),
            name: SharedString::from(name.to_string()),
            title: None,
            entries,
            lit: None,
            search: None,
            loading: false,
            footer: false,
            sub: None,
            scroll: ScrollHandle::new(),
            pointer: None,
        };
        menu.width = if menu.entries.iter().any(|e| !e.about.is_empty()) { px(324.) } else { menu.width };
        menu
    }

    pub fn side(mut self, side: Side) -> Self {
        self.side = side;
        self
    }

    pub fn size(mut self, width: f32, height: f32) -> Self {
        (self.width, self.height) = (px(width), px(height));
        self
    }

    pub fn searchable(mut self, hint: &str) -> Self {
        let (hint, all) = (SharedString::from(hint.to_string()), self.entries.clone());
        self.search = Some(Search { text: String::new(), hint, all });
        self.lit = self.step(1);
        self
    }

    /// Different entries for what's been typed, lit from the top.
    pub fn refill(&mut self, entries: Vec<Entry>) {
        let key = |entry: &Entry| (entry.group.clone(), entry.label.clone(), entry.hint.clone());
        if self.entries.iter().map(key).ne(entries.iter().map(key)) {
            self.lit = None;
            self.scroll = ScrollHandle::new();
        }
        self.entries = entries;
        self.sub = None;
        if self.lit.is_none() {
            self.lit = self.step(1);
        }
    }

    fn can_pick(&self, ix: usize) -> bool {
        self.entries.get(ix).is_some_and(|entry| !entry.note)
    }

    fn step(&self, by: isize) -> Option<usize> {
        let count = self.entries.len() as isize;
        let from = self.lit.map_or(if by > 0 { -1 } else { count }, |ix| ix as isize);
        (1..=count).map(|i| (from + by * i).rem_euclid(count) as usize).find(|ix| self.can_pick(*ix))
    }

    fn deepest(&mut self) -> &mut Menu {
        if self.sub.is_some() {
            return self.sub.as_mut().unwrap().deepest();
        }
        self
    }

    /// The menu a row's own menu opens as.
    fn open_sub(&mut self, level: usize, lit: bool) {
        let Some(entry) = self.lit.and_then(|ix| self.entries.get(ix)) else {
            return;
        };
        if entry.sub.is_empty() {
            self.sub = None;
            return;
        }
        let place = Place::Spot(format!("menu-row-{level}").into());
        let mut sub = Menu::new(&entry.label, place, entry.sub.clone()).side(Side::Right);
        sub.width = px(224.);
        if lit {
            sub.lit = sub.step(1);
        }
        self.sub = Some(Box::new(sub));
    }

    /// Where the entry is among everything drawn in the list.
    fn row_of(&self, ix: usize) -> usize {
        let mut row = 0;
        for (i, entry) in self.entries.iter().enumerate() {
            let group = self.starts_group(i);
            if i == ix {
                // The first of a group brings its name along when scrolled to from below.
                return if group { row } else { row + usize::from(entry.rule) };
            }
            row += 1 + usize::from(group) + usize::from(entry.rule);
        }
        row
    }

    fn starts_group(&self, ix: usize) -> bool {
        let group = &self.entries[ix].group;
        !group.is_empty() && ix.checked_sub(1).is_none_or(|above| self.entries[above].group != *group)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MenuKey {
    Up,
    Down,
    Left,
    Right,
    Enter,
    Tab,
    Escape,
}

impl Editor {
    pub(crate) fn open_menu(&mut self, menu: Menu, cx: &mut Context<Self>) {
        self.close_popups(cx);
        self.menu = Some(menu);
        cx.notify();
    }

    /// Offers a key to the open menu. True if that's where it went.
    pub(crate) fn menu_key(&mut self, key: MenuKey, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let typing = self.suggest.is_some();
        let Some(root) = &mut self.menu else {
            return false;
        };
        let level = std::iter::successors(root.sub.as_deref(), |menu| menu.sub.as_deref()).count();
        let menu = root.deepest();
        match key {
            MenuKey::Up | MenuKey::Down => {
                let Some(lit) = menu.step(if key == MenuKey::Down { 1 } else { -1 }) else {
                    return true;
                };
                menu.lit = Some(lit);
                menu.scroll.scroll_to_item(menu.row_of(lit));
            }
            MenuKey::Escape => {
                if level > 0 {
                    self.close_deepest();
                } else {
                    self.close_popups(cx);
                }
            }
            MenuKey::Left if level > 0 => self.close_deepest(),
            MenuKey::Right if menu.lit.is_some_and(|ix| !menu.entries[ix].sub.is_empty()) => {
                menu.open_sub(level, true);
            }
            // The caret is still in the text of a menu that follows typing.
            MenuKey::Left | MenuKey::Right => {
                if typing {
                    return false;
                }
            }
            MenuKey::Enter | MenuKey::Tab => {
                if key == MenuKey::Tab && !typing {
                    self.close_popups(cx);
                    return true;
                }
                let Some(ix) = menu.lit else {
                    // Nothing to pick: Enter means Enter again.
                    self.close_popups(cx);
                    return !typing;
                };
                let entry = menu.entries[ix].clone();
                if entry.sub.is_empty() {
                    self.pick(entry.act, window, cx);
                } else {
                    menu.open_sub(level, true);
                }
            }
        }
        cx.notify();
        true
    }

    fn close_deepest(&mut self) {
        let mut menu = self.menu.as_mut();
        while let Some(at) = menu {
            if at.sub.as_ref().is_some_and(|sub| sub.sub.is_none()) {
                at.sub = None;
                return;
            }
            menu = at.sub.as_deref_mut();
        }
    }

    /// Typing into a menu with a search in it. False if there isn't one.
    pub(crate) fn menu_type(&mut self, text: Option<&str>, cx: &mut Context<Self>) -> bool {
        let Some(menu) = &mut self.menu else {
            return false;
        };
        let Some(search) = &mut menu.search else {
            return false;
        };
        match text {
            Some(text) => search.text.push_str(text),
            None => {
                search.text.pop();
            }
        }
        let wanted = search.text.trim().to_lowercase();
        let found: Vec<Entry> = (search.all.iter())
            .filter(|entry| entry.label.to_lowercase().contains(&wanted))
            .cloned()
            .collect();
        menu.refill(found);
        cx.notify();
        true
    }

    pub(crate) fn pick(&mut self, act: Act, window: &mut Window, cx: &mut Context<Self>) {
        let suggest = self.suggest.take();
        self.menu = None;
        self.run(act, suggest, window, cx);
        cx.notify();
    }

    /// Lights the row the pointer has moved to.
    fn point(&mut self, level: usize, ix: usize, event: &MouseMoveEvent, cx: &mut Context<Self>) {
        let mut menu = self.menu.as_mut();
        for _ in 0..level {
            menu = menu.and_then(|menu| menu.sub.as_deref_mut());
        }
        let Some(menu) = menu else {
            return;
        };
        let moved = menu.pointer.is_none_or(|at| at != event.position);
        menu.pointer = Some(event.position);
        if !moved || menu.lit == Some(ix) || !menu.can_pick(ix) {
            return;
        }
        menu.lit = Some(ix);
        menu.open_sub(level, false);
        cx.notify();
    }

    /// Every open menu, over the page.
    pub(crate) fn menu_layers(&self, window: &Window, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let mut out = Vec::new();
        let mut menu = self.menu.as_ref();
        let mut level = 0;
        while let Some(at) = menu {
            let floating = Floating {
                child: self.menu_view(at, level, window, cx),
                lines: self.lines.clone(),
                place: at.place.clone(),
                side: at.side,
                gap: px(if level > 0 { 2. } else { 4. }),
            };
            out.push(deferred(floating).with_priority(2 + level).into_any_element());
            menu = at.sub.as_deref();
            level += 1;
        }
        out
    }

    fn menu_view(&self, menu: &Menu, level: usize, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let tall = menu.height.min(window.viewport_size().height - px(120.)).max(px(120.));
        let mut rows: Vec<AnyElement> = Vec::new();
        for (ix, entry) in menu.entries.iter().enumerate() {
            if entry.rule {
                rows.push(div().flex_none().my(px(4.)).h(px(1.)).bg(theme.border).into_any_element());
            }
            if menu.starts_group(ix) {
                rows.push(
                    div()
                        .flex_none()
                        .h(px(26.))
                        .px(px(8.))
                        .flex()
                        .items_center()
                        .text_size(px(12.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.text_secondary)
                        .child(entry.group.clone())
                        .into_any_element(),
                );
            }
            rows.push(self.menu_row(menu, level, ix, entry, cx));
        }
        if menu.entries.is_empty() {
            let text = if menu.loading { "Loading…" } else { "No results" };
            rows.push(
                div()
                    .h(px(28.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .text_color(theme.text_tertiary)
                    .child(text)
                    .into_any_element(),
            );
        }
        let about = (menu.lit.and_then(|ix| menu.entries.get(ix)))
            .filter(|entry| !entry.about.is_empty() && level == 0);
        let lines = self.lines.clone();
        div()
            .relative()
            .id(SharedString::from(format!("menu-{level}")))
            .role(Role::Menu)
            .aria_label(menu.name.clone())
            .occlude()
            .w(menu.width)
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(20.))
            .text_color(theme.text_primary)
            .on_mouse_down(gpui_kit::MouseButton::Left, |_, window, cx| {
                // The editor keeps the keyboard and its selection.
                window.prevent_default();
                cx.stop_propagation();
            })
            .when(level == 0, |this| {
                this.on_mouse_down_out(cx.listener(|this, event: &gpui_kit::MouseDownEvent, _, cx| {
                    // Unless it's in the submenu, which is a layer of its own.
                    let within = |name: &str| {
                        this.lines.spot(name).is_some_and(|area| area.contains(&event.position))
                    };
                    if !(1..4).any(|level| within(&format!("menu-area-{level}"))) {
                        this.close_popups(cx);
                    }
                }))
            })
            .child(spot(format!("menu-area-{level}"), &lines))
            .children(menu.title.clone().map(|title| {
                div()
                    .h(px(26.))
                    .mt(px(4.))
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_secondary)
                    .child(title)
            }))
            .children(menu.search.as_ref().map(|search| {
                let blank = search.text.is_empty();
                div()
                    .mx(px(8.))
                    .mt(px(8.))
                    .mb(px(4.))
                    .h(px(28.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .rounded(px(6.))
                    .bg(theme.bg_hover)
                    .border_1()
                    .border_color(theme.accent)
                    .text_color(if blank { theme.text_tertiary } else { theme.text_primary })
                    .child(if blank { search.hint.clone() } else { search.text.clone().into() })
            }))
            .child(
                div()
                    .id(SharedString::from(format!("menu-list-{level}")))
                    .max_h(tall)
                    .overflow_y_scroll()
                    .track_scroll(&menu.scroll)
                    .flex()
                    .flex_col()
                    .p(px(4.))
                    .children(rows),
            )
            .when(menu.footer, |this| {
                this.child(
                    div()
                        .h(px(32.))
                        .px(px(12.))
                        .flex()
                        .items_center()
                        .justify_between()
                        .border_t_1()
                        .border_color(theme.border)
                        .text_size(px(12.))
                        .text_color(theme.text_tertiary)
                        .child("Close menu")
                        .child("esc"),
                )
            })
            .children(about.map(|entry| self.preview(entry, cx)))
            .into_any_element()
    }

    /// What the lit block is, beside the menu.
    fn preview(&self, entry: &Entry, cx: &App) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let card = div()
            .w(px(220.))
            .p(px(12.))
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(20.))
            .child(
                div()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_primary)
                    .child(entry.label.clone()),
            )
            .child(
                div().mt(px(2.)).text_color(theme.text_secondary).child(entry.about.clone()),
            )
            .when(!entry.hint.is_empty(), |this| {
                let space = entry.hint.len() <= 4 && !entry.hint.contains(['@', ':', '[']);
                let how = format!("Type {}{}", entry.hint, if space { " and a space" } else { "" });
                this.child(
                    div()
                        .mt(px(8.))
                        .text_size(px(12.))
                        .text_color(theme.text_tertiary)
                        .child(how),
                )
            });
        deferred(Floating {
            child: card.into_any_element(),
            lines: self.lines.clone(),
            place: Place::Spot("menu-about".into()),
            side: Side::Right,
            gap: px(12.),
        })
        .with_priority(3)
    }

    fn menu_row(
        &self,
        menu: &Menu,
        level: usize,
        ix: usize,
        entry: &Entry,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let lit = menu.lit == Some(ix);
        if entry.note {
            return div()
                .flex_none()
                .min_h(px(28.))
                .px(px(8.))
                .py(px(4.))
                .flex()
                .items_center()
                .text_size(px(13.))
                .text_color(theme.text_secondary)
                .child(entry.label.clone())
                .into_any_element();
        }
        let ink = if entry.danger { theme.danger } else { theme.text_primary };
        let mark = if entry.danger { theme.danger } else { theme.text_secondary };
        let badge = badge_view(&entry.badge, mark, cx);
        let (act, sub) = (entry.act.clone(), !entry.sub.is_empty());
        div()
            .id(SharedString::from(format!("row-{level}-{ix}")))
            .role(Role::MenuItem)
            .aria_label(entry.label.clone())
            .flex_none()
            .relative()
            .min_h(px(28.))
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(ink)
            .when(lit, |this| {
                this.bg(theme.bg_hover)
                    .child(spot(format!("menu-row-{level}"), &self.lines))
                    .when(level == 0, |this| this.child(spot("menu-about", &self.lines)))
            })
            .children(badge)
            .child(div().flex_1().min_w_0().truncate().child(entry.label.clone()))
            .when(!entry.hint.is_empty(), |this| {
                this.child(
                    div()
                        .ml(px(8.))
                        .flex_none()
                        .text_size(px(12.))
                        .text_color(theme.text_tertiary)
                        .child(entry.hint.clone()),
                )
            })
            .when(entry.checked, |this| {
                this.child(icon("Check").size(px(14.)).color(theme.text_primary))
            })
            .when(sub, |this| {
                this.child(icon("ChevronRight").size(px(14.)).color(theme.text_tertiary))
            })
            .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                this.point(level, ix, event, cx);
            }))
            .on_click(cx.listener(move |this, _, window, cx| {
                if !sub {
                    this.pick(act.clone(), window, cx);
                }
            }))
            .into_any_element()
    }
}

pub(crate) fn badge_view(badge: &Badge, color: gpui_kit::Hsla, cx: &App) -> Option<AnyElement> {
    let theme = cx.theme();
    let slot = div().size(px(20.)).flex().flex_none().items_center().justify_center();
    let size = px(16.);
    Some(match badge {
        Badge::Nothing => return None,
        Badge::Icon(name) => slot.child(icon(name).size(size).color(color)),
        Badge::Lucide(name) => slot.children(Icon::lucide(name).map(|i| i.size(size).color(color))),
        Badge::Emoji(emoji) => {
            slot.text_size(px(18.)).line_height(px(20.)).text_color(theme.emoji_ink).child(emoji.clone())
        }
        Badge::Page(own, fallback) => slot.child(page_icon(own.as_ref(), fallback, size)),
        Badge::Person(name, picture) => {
            slot.child(Avatar::new(name.clone(), px(20.)).picture(picture.clone()))
        }
        Badge::Swatch { background, color } => slot.child(swatch(*background, color, 16., cx)),
    }
    .into_any_element())
}

/// How a page colour looks: an "A" in it, or on it.
pub(crate) fn swatch(background: bool, color: &str, size: f32, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let ink = theme.text_color(color).filter(|_| !background).unwrap_or(theme.text_primary);
    let fill = theme.background_color(color).filter(|_| background).unwrap_or(theme.bg_primary);
    div()
        .size(px(size))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .border_1()
        .border_color(theme.border)
        .bg(fill)
        .text_size(px((size * 0.62).round()))
        .line_height(px(size - 2.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(ink)
        .child("A")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(group: &str, label: &str) -> Entry {
        Entry::new(Badge::Nothing, label.to_string(), Act::Nothing).group(group.to_string())
    }

    #[test]
    fn steps_over_notes_and_round_the_ends() {
        let note = Entry { note: true, ..entry("A", "note") };
        let mut menu = Menu::new("m", Place::At(Default::default()), Vec::new());
        assert_eq!(menu.step(1), None);
        menu.refill(vec![note, entry("A", "one"), entry("B", "two")]);
        assert_eq!(menu.lit, Some(1));
        menu.lit = menu.step(1);
        assert_eq!((menu.lit, menu.step(1), menu.step(-1)), (Some(2), Some(1), Some(1)));
        // Under the names of both groups; the first in one takes its name's row.
        assert_eq!((menu.row_of(0), menu.row_of(1), menu.row_of(2)), (0, 2, 3));
        menu.refill(vec![entry("B", "two")]);
        assert_eq!(menu.lit, Some(0));
    }
}
