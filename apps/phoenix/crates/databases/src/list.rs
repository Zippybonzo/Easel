//! A list: a line for each row, with its name and the properties the view shows at the end.

use crate::board::Slides;
use crate::cards;
use crate::cells::Within;
use crate::data::Data;
use crate::parts::{add_line, count, group_label, quiet_button};
use crate::surface::Surface;
use crate::tiles::{Seen, Tile, tiles};
use crate::value::Shown;
use gpui_kit::base::input::Input;
use gpui_kit::{
    AnyElement, App, AppContext, Context, DragMoveEvent, Entity, FontWeight, InteractiveElement,
    IntoElement, MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, Pixels, Render, Role,
    SharedString, StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, Row, RowGroup};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, EmptyState, page_icon};
use serde_json::Map;
use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;

const LINE: f32 = 34.;
const HEAD: f32 = 32.;
const NEW: f32 = 32.;
/// Between one group and the next.
const APART: f32 = 16.;

type Key = Arc<str>;

#[derive(Default)]
pub struct Listing {
    made_for: Option<(u64, Id)>,
    sections: Rc<Vec<Section>>,
    held: Option<Held>,
    slides: Slides<(Option<Key>, Id)>,
    hovered: Option<(usize, usize)>,
}

struct Section {
    y: f32,
    group: Option<RowGroup>,
    rows: Vec<Id>,
    more: bool,
}

impl Section {
    fn key(&self) -> Option<Key> {
        self.group.as_ref().map(|group| group.key.clone())
    }

    fn top(&self) -> f32 {
        self.y + if self.group.is_some() { HEAD } else { 0. }
    }

    fn bottom(&self) -> f32 {
        self.top() + self.rows.len() as f32 * LINE + if self.more { LINE } else { 0. }
    }
}

/// A line in the air: it only moves up and down, among those of its own group.
struct Held {
    row: Id,
    section: usize,
    from: usize,
    to: usize,
}

pub struct DragLine {
    row: Id,
    section: usize,
    from: usize,
    grab: Rc<Cell<Pixels>>,
}

/// Everything a line shows, for drawing it in its place and in the air.
#[derive(Clone)]
struct Drawn {
    title: SharedString,
    icon: Option<PageIcon>,
    icons: bool,
    values: Vec<(SharedString, Rc<Shown>)>,
}

impl Drawn {
    fn of(data: &Data, row: &Row) -> Self {
        let values = data.card_properties().into_iter().filter_map(|property| {
            let shown = data.cell(row, property);
            let always = matches!(property.kind.as_ref(), "checkbox" | "button");
            (always || !shown.is_empty())
                .then(|| (SharedString::from(property.name.clone()), shown))
        });
        Self {
            title: data.title(row),
            icon: row.icon.clone(),
            icons: data.view().and_then(|view| view.flag("pageIcons")).unwrap_or(true),
            values: values.collect(),
        }
    }

    fn draw(&self, name: AnyElement, window: &mut Window, cx: &mut App) -> gpui_kit::Div {
        let values: Vec<_> = self
            .values
            .iter()
            .map(|(name, shown)| {
                cards::value(name, shown, Within::List, window, cx)
                    .flex_none()
                    .max_w(px(200.))
                    .overflow_hidden()
            })
            .collect();
        div()
            .size_full()
            .min_w_0()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(4.))
            .text_size(px(14.))
            .line_height(px(21.))
            .when(self.icons, |this| this.child(page_icon(self.icon.as_ref(), "FileText", px(18.))))
            .child(div().flex_1().min_w(px(80.)).font_weight(FontWeight::MEDIUM).child(name))
            .child(
                div()
                    .min_w_0()
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .overflow_hidden()
                    .children(values),
            )
    }

    fn name(&self, cx: &App) -> AnyElement {
        let empty = self.title.is_empty();
        div()
            .truncate()
            .when(empty, |this| this.text_color(cx.theme().text_tertiary))
            .child(if empty { "Untitled".into() } else { self.title.clone() })
            .into_any_element()
    }
}

struct Lifted {
    line: Drawn,
    width: f32,
    left: Pixels,
}

impl Render for Lifted {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let name = self.line.name(cx);
        let theme = cx.theme();
        let (paper, shadow, ink) =
            (theme.bg_primary, theme.shadow_popover.clone(), theme.text_primary);
        // It's picked up by its grip, at the start of the line.
        div().pl(self.left).child(
            div()
                .w(px(self.width))
                .h(px(LINE))
                .pl(px(20.))
                .rounded(px(6.))
                .bg(paper)
                .shadow(shadow)
                .text_color(ink)
                .child(self.line.draw(name, window, cx)),
        )
    }
}

/// What a view of cards or lines says when it has none.
pub fn nothing(
    surface: &Surface,
    icon: &'static str,
    title: &'static str,
    words: &'static str,
    cx: &Context<Surface>,
) -> AnyElement {
    let data = surface.data.read(cx);
    let filters = data.view().and_then(|view| view.filter.as_ref());
    if !data.search.is_empty() || filters.is_some_and(|f| crate::filters::active(f) > 0) {
        return EmptyState::new("No matches")
            .icon("Search")
            .description("No pages match this view’s filters or search.")
            .into_any_element();
    }
    let state = EmptyState::new(title).icon(icon).description(words);
    if !data.can_edit() {
        return state.into_any_element();
    }
    let new = Button::new("new-page", "New page")
        .kind(ButtonKind::Outline)
        .small()
        .icon("Plus")
        .on_click(cx.listener(|this, _, window, cx| this.new_row(None, window, cx)));
    state.action(new).into_any_element()
}

impl Surface {
    pub fn list(&mut self, width: f32, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        self.lay_list(cx);
        if !cx.has_active_drag() && self.list.held.take().is_some() {
            self.list.slides.clear();
        }
        let sections = self.list.sections.clone();
        if sections.iter().all(|section| section.group.is_none() && section.rows.is_empty()) {
            let words = "Pages added to this database show up here, one per line.";
            return nothing(self, "List", "No pages yet", words, cx);
        }
        let grouped = sections.iter().any(|section| section.group.is_some());
        let end = sections.last().map_or(0., Section::bottom) + if grouped { APART } else { 0. };
        let can_edit = self.data.read(cx).can_edit();
        let height = end + if can_edit { NEW } else { 0. };
        let surface = cx.entity();
        div()
            .id("list")
            .role(Role::List)
            .relative()
            .w(px(width))
            .h(px(height))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| {
                    window.focus(&this.focus, cx);
                    this.grid.ticked.clear();
                    cx.notify();
                }),
            )
            .on_drag_move(cx.listener(|this, event: &DragMoveEvent<DragLine>, _, cx| {
                let drag = event.drag(cx);
                let (row, section, from) = (drag.row.clone(), drag.section, drag.from);
                let middle =
                    f32::from(event.event.position.y - drag.grab.get() - event.bounds.top());
                let Some(at) = this.list.sections.get(section) else {
                    return;
                };
                let last = at.rows.len().saturating_sub(1);
                let to = ((middle - at.top()) / LINE).round().clamp(0., last as f32) as usize;
                this.list.held = Some(Held { row, section, from, to });
                cx.notify();
            }))
            .on_drop(cx.listener(|this, _: &DragLine, _, cx| this.drop_line_of_list(cx)))
            .on_hover(cx.listener(|this, on: &bool, _, cx| {
                if !on && this.list.hovered.take().is_some() {
                    cx.notify();
                }
            }))
            .child(tiles(Some(width), height, move |seen, window, cx| {
                surface.update(cx, |this, cx| this.draw_list(seen, width, end, window, cx))
            }))
            .into_any_element()
    }

    fn lay_list(&mut self, cx: &Context<Self>) {
        let data = self.data.read(cx);
        let made_for = Some((data.revision, data.view_id.clone()));
        let Some(rows) = data.rows.as_ref().filter(|_| self.list.made_for != made_for) else {
            return;
        };
        let ids = |rows: &[Row]| rows.iter().map(|row| row.id.clone()).collect::<Vec<Id>>();
        let mut sections = Vec::new();
        match &rows.groups {
            None => sections.push(Section {
                y: 0.,
                group: None,
                rows: ids(&rows.rows),
                more: rows.next_cursor.is_some(),
            }),
            Some(groups) => {
                let mut y = 0.;
                for group in groups {
                    let bare =
                        RowGroup { rows: Vec::new(), sub_groups: Vec::new(), ..group.clone() };
                    let section = Section {
                        y,
                        group: Some(bare),
                        rows: ids(&group.rows),
                        more: group.next_cursor.is_some(),
                    };
                    y = section.bottom() + APART;
                    sections.push(section);
                }
            }
        }
        let mut seen = std::collections::HashSet::new();
        let every = sections.iter().flat_map(|section| section.rows.iter().cloned());
        self.grid.order = every.filter(|id| seen.insert(id.clone())).collect();
        self.list.made_for = made_for;
        self.list.sections = Rc::new(sections);
    }

    fn drop_line_of_list(&mut self, cx: &mut Context<Self>) {
        let Some(held) = self.list.held.take() else {
            return;
        };
        self.list.slides.clear();
        cx.notify();
        if held.from == held.to {
            return;
        }
        let key = self.list.sections.get(held.section).and_then(Section::key);
        self.data.update(cx, |data, cx| {
            data.move_row(&held.row, key.as_deref(), key.as_deref(), held.to, cx);
        });
    }

    fn draw_list(
        &mut self,
        seen: Seen,
        width: f32,
        end: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Tile> {
        let sections = self.list.sections.clone();
        let data = self.data.clone();
        let (can_edit, sortable, by) = {
            let data = data.read(cx);
            let view = data.view();
            let sorted = view.is_some_and(|view| !view.sorts.is_empty());
            let by = view.and_then(|v| data.property(&v.group.as_ref()?.property_id)).cloned();
            (data.can_edit(), data.can_edit() && !sorted, by)
        };
        let mut drawn = Vec::new();
        for (place, section) in sections.iter().enumerate() {
            if section.y > seen.bottom || section.bottom() < seen.top {
                continue;
            }
            if let Some(group) = &section.group {
                let head = div()
                    .h(px(28.))
                    .px(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(group_label(group, by.as_ref(), cx))
                    .child(count(group.count, cx));
                drawn.push(Tile::new(0., section.y, width, 28., head));
            }
            let top = section.top();
            let held = self.list.held.as_ref().filter(|held| held.section == place);
            let held = held.map(|held| (held.from, held.to));
            let first = ((seen.top - top) / LINE).floor().max(0.) as usize;
            let last = ((seen.bottom - top) / LINE).ceil().max(0.) as usize;
            // One more each way, for those on their way past the edge.
            let near = first.saturating_sub(1)..(last + 1).min(section.rows.len());
            for ix in near {
                let id = &section.rows[ix];
                let line = {
                    let data = data.read(cx);
                    let Some(row) = data.row(id) else {
                        continue;
                    };
                    Drawn::of(data, row)
                };
                let slot = match held {
                    Some((from, to)) if ix == from => to,
                    Some((from, to)) if from < ix && ix <= to => ix - 1,
                    Some((from, to)) if to <= ix && ix < from => ix + 1,
                    _ => ix,
                };
                let mut y = slot as f32 * LINE;
                let faded = held.is_some_and(|(from, _)| from == ix);
                if held.is_some() {
                    y = self.list.slides.place((section.key(), id.clone()), y, window, cx);
                }
                let at = (place, ix);
                let line = self.draw_list_line(id, at, line, width, faded, sortable, window, cx);
                drawn.push(Tile::new(0., top + y, width, LINE, line));
            }
            if section.more {
                let y = top + section.rows.len() as f32 * LINE;
                self.want_more(section.key().as_ref(), y, seen, cx);
                let line = div()
                    .size_full()
                    .flex()
                    .items_center()
                    .px(px(8.))
                    .text_size(px(13.))
                    .text_color(cx.theme().text_tertiary)
                    .child("Loading more…");
                drawn.push(Tile::new(0., y, width, LINE, line));
            }
        }
        if can_edit {
            // The plus sits under the icons of the rows above.
            let new = add_line("new", "New", cx).pl(px(if sortable { 26. } else { 14. })).on_click(
                cx.listener(|this, _, window, cx| {
                    this.new_row_at(None, None, Map::new(), window, cx);
                }),
            );
            drawn.push(Tile::new(0., end, 90., NEW, new));
        }
        drawn
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_list_line(
        &self,
        id: &Id,
        at: (usize, usize),
        line: Drawn,
        width: f32,
        faded: bool,
        sortable: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let naming = self.is_naming(id);
        let ticked = self.grid.ticked.contains(id);
        let focused = self.board.at.as_ref() == Some(id) && self.focus.is_focused(window);
        let hovered = self.list.hovered == Some(at) && !cx.has_active_drag();
        let name = match &naming {
            Some(state) => Input::new(state).into_any_element(),
            None => line.name(cx),
        };
        let content = line.draw(name, window, cx);
        let theme = cx.theme();
        let (wash, picked, faint) = (theme.bg_hover, theme.accent_bg, theme.text_tertiary);
        let ring = theme.focus_ring();
        let grip = div().w(px(if sortable { 16. } else { 4. })).flex_none();
        let grip = grip.when(sortable && hovered && naming.is_none(), |this| {
            let drag = DragLine {
                row: id.clone(),
                section: at.0,
                from: at.1,
                grab: Rc::new(Cell::new(px(0.))),
            };
            let (menu, lifted) = (id.clone(), line.clone());
            this.child(
                quiet_button("grip", "GripVertical", "Drag to move, click for more", 24., cx)
                    .w(px(16.))
                    .text_color(faint)
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |this, event: &gpui_kit::ClickEvent, window, cx| {
                        this.row_menu(&menu, event.position(), window, cx);
                    }))
                    .on_drag(drag, move |drag, at, _, cx| {
                        drag.grab.set(at.y + px(5.));
                        let line = lifted.clone();
                        let ghost: Entity<Lifted> =
                            cx.new(|_| Lifted { line, width, left: px(0.) });
                        ghost
                    }),
            )
        });
        let whole = div()
            .id(SharedString::from(format!("line-{}-{}", at.0, at.1)))
            .role(Role::ListItem)
            .aria_label(line.title.clone())
            .size_full()
            .flex()
            .items_center()
            .gap(px(4.))
            .pr(px(8.))
            .rounded(px(6.))
            .when(ticked, |this| this.bg(picked))
            .when(!ticked && hovered, |this| this.bg(wash))
            .when(focused || naming.is_some(), |this| this.shadow(ring))
            .when(faded, |this| this.opacity(0.4))
            .on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, _, cx| {
                if this.list.hovered != Some(at) {
                    this.list.hovered = Some(at);
                    cx.notify();
                }
            }))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(grip)
            .child(content);
        if naming.is_some() {
            return self.naming_keys(whole, cx).into_any_element();
        }
        let (open, menu) = (id.clone(), id.clone());
        whole
            .cursor_pointer()
            .on_click(cx.listener(move |this, event, window, cx| {
                this.press_card(&open, event, window, cx);
            }))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.row_menu(&menu, event.position, window, cx);
                }),
            )
            .into_any_element()
    }
}
