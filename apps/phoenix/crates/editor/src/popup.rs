//! The menu that follows typing. It never takes the keyboard: the editor keeps it, so typing goes on
//! filtering the menu, and hands it the arrows, Enter and Escape.

use crate::act::Act;
use crate::editor::Editor;
use crate::float::{Floating, Place, Side, covering, spot};
use gpui_kit::{
    AnyElement, App, Context, FontWeight, InteractiveElement, IntoElement, MouseMoveEvent,
    ParentElement, Pixels, Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled,
    Window, deferred, div, prelude::FluentBuilder, px,
};
use phoenix_ui::{ActiveTheme, Avatar, IconName, PageIcon, icon, page_icon};

/// What's at the start of a row.
#[derive(Clone, Debug, Default)]
pub(crate) enum Badge {
    #[default]
    Nothing,
    Icon(IconName),
    Emoji(SharedString),
    Page(Option<PageIcon>, IconName),
    Person(SharedString, Option<SharedString>),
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
    /// Something to read, not to pick.
    pub note: bool,
    pub act: Act,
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
}

pub(crate) struct Menu {
    pub place: Place,
    pub width: Pixels,
    pub height: Pixels,
    /// Said to a screen reader.
    pub name: SharedString,
    pub entries: Vec<Entry>,
    pub lit: Option<usize>,
    /// Still being fetched.
    pub loading: bool,
    /// "Close menu, esc" along the bottom.
    pub footer: bool,
    scroll: ScrollHandle,
    /// Where the pointer was. A row sliding under one that's still isn't being pointed at.
    pointer: Option<gpui_kit::Point<Pixels>>,
}

impl Menu {
    pub fn new(name: &'static str, place: Place, width: f32, height: f32) -> Self {
        Self {
            place,
            width: px(width),
            height: px(height),
            name: name.into(),
            entries: Vec::new(),
            lit: None,
            loading: false,
            footer: false,
            scroll: ScrollHandle::new(),
            pointer: None,
        }
    }

    /// Different entries for what's been typed, lit from the top.
    pub fn refill(&mut self, entries: Vec<Entry>) {
        let key = |entry: &Entry| (entry.group.clone(), entry.label.clone(), entry.hint.clone());
        if self.entries.iter().map(key).ne(entries.iter().map(key)) {
            self.lit = None;
            self.scroll = ScrollHandle::new();
        }
        self.entries = entries;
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
        (1..=count)
            .map(|i| (from + by * i).rem_euclid(count) as usize)
            .find(|ix| self.can_pick(*ix))
    }

    /// Where the entry is among everything drawn in the list.
    fn row_of(&self, ix: usize) -> usize {
        let mut row = 0;
        for i in 0..self.entries.len() {
            let group = self.starts_group(i);
            if i == ix {
                // The first of a group brings its name along when scrolled to from below.
                return row;
            }
            row += 1 + usize::from(group);
        }
        row
    }

    fn starts_group(&self, ix: usize) -> bool {
        let group = &self.entries[ix].group;
        !group.is_empty()
            && ix.checked_sub(1).is_none_or(|above| self.entries[above].group != *group)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MenuKey {
    Up,
    Down,
    Enter,
    Tab,
    Escape,
}

impl Editor {
    /// Offers a key to the open menu. True if that's where it went.
    pub(crate) fn menu_key(
        &mut self,
        key: MenuKey,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(menu) = &mut self.menu else {
            return false;
        };
        match key {
            MenuKey::Up | MenuKey::Down => {
                let Some(lit) = menu.step(if key == MenuKey::Down { 1 } else { -1 }) else {
                    return true;
                };
                menu.lit = Some(lit);
                menu.scroll.scroll_to_item(menu.row_of(lit));
                cx.notify();
            }
            MenuKey::Escape => self.close_popups(cx),
            MenuKey::Enter | MenuKey::Tab => {
                let Some(ix) = menu.lit else {
                    // Nothing to pick: Enter means Enter again.
                    self.close_popups(cx);
                    return false;
                };
                let act = menu.entries[ix].act.clone();
                self.pick(act, window, cx);
            }
        }
        true
    }

    pub(crate) fn pick(&mut self, act: Act, window: &mut Window, cx: &mut Context<Self>) {
        let suggest = self.suggest.take();
        self.menu = None;
        self.run(act, suggest, window, cx);
        cx.notify();
    }

    /// Lights the row the pointer has moved to.
    fn point(&mut self, ix: usize, event: &MouseMoveEvent, cx: &mut Context<Self>) {
        let Some(menu) = &mut self.menu else {
            return;
        };
        let moved = menu.pointer.is_none_or(|at| at != event.position);
        menu.pointer = Some(event.position);
        if moved && menu.lit != Some(ix) && menu.can_pick(ix) {
            menu.lit = Some(ix);
            cx.notify();
        }
    }

    /// The open menu, over the page.
    pub(crate) fn menu_layer(&self, window: &Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let menu = self.menu.as_ref()?;
        let theme = cx.theme().clone();
        let tall = menu.height.min(window.viewport_size().height - px(120.)).max(px(120.));
        let mut rows: Vec<AnyElement> = Vec::new();
        for (ix, entry) in menu.entries.iter().enumerate() {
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
            rows.push(self.menu_row(menu, ix, entry, cx));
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
        let about =
            (menu.lit.and_then(|ix| menu.entries.get(ix))).filter(|entry| !entry.about.is_empty());
        let child = div()
            .relative()
            .id("page-menu")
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
            .on_mouse_down_out(cx.listener(|this, _, _, cx| this.close_popups(cx)))
            .child(
                div()
                    .id("page-menu-list")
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
            .into_any_element();
        let floating = Floating {
            child: covering("editor-menu", child),
            lines: self.lines.clone(),
            place: menu.place.clone(),
            side: Side::Below,
            gap: px(4.),
            within: None,
        };
        Some(deferred(floating).with_priority(2).into_any_element())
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
            .child(div().mt(px(2.)).text_color(theme.text_secondary).child(entry.about.clone()))
            .when(!entry.hint.is_empty(), |this| {
                let space = entry.hint.len() <= 4 && !entry.hint.contains(['@', ':', '[']);
                let how = format!("Type {}{}", entry.hint, if space { " and a space" } else { "" });
                this.child(
                    div().mt(px(8.)).text_size(px(12.)).text_color(theme.text_tertiary).child(how),
                )
            });
        deferred(Floating {
            child: covering("editor-about", card),
            lines: self.lines.clone(),
            place: Place::Spot("menu-about".into()),
            side: Side::Right,
            gap: px(12.),
            within: None,
        })
        .with_priority(3)
    }

    fn menu_row(
        &self,
        menu: &Menu,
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
        let badge = badge_view(&entry.badge, theme.text_secondary, cx);
        let act = entry.act.clone();
        div()
            .id(SharedString::from(format!("menu-row-{ix}")))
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
            .text_color(theme.text_primary)
            .when(lit, |this| this.bg(theme.bg_hover).child(spot("menu-about", &self.lines)))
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
            .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                this.point(ix, event, cx);
            }))
            .on_click(cx.listener(move |this, _, window, cx| {
                this.pick(act.clone(), window, cx);
            }))
            .into_any_element()
    }
}

pub(crate) fn badge_view(badge: &Badge, color: gpui_kit::Hsla, cx: &App) -> Option<AnyElement> {
    let theme = cx.theme();
    let slot = div().size(px(20.)).flex().flex_none().items_center().justify_center();
    let size = px(16.);
    Some(
        match badge {
            Badge::Nothing => return None,
            Badge::Icon(name) => slot.child(icon(name).size(size).color(color)),
            Badge::Emoji(emoji) => slot
                .text_size(px(18.))
                .line_height(px(20.))
                .text_color(theme.emoji_ink)
                .child(emoji.clone()),
            Badge::Page(own, fallback) => slot.child(page_icon(own.as_ref(), fallback, size)),
            Badge::Person(name, picture) => {
                slot.child(Avatar::new(name.clone(), px(20.)).picture(picture.clone()))
            }
        }
        .into_any_element(),
    )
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
        let mut menu = Menu::new("m", Place::Spot("m".into()), 240., 300.);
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
