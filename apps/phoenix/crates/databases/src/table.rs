//! The table. Only the cells on screen exist: the lines, the columns and where each one starts are
//! worked out in [`crate::grid`], and everything here is placed by those numbers.
//!
//! The left margin is a box of its own, so it stays put while the columns scroll under the edge of
//! the table, and the pointer is followed by one listener rather than one for every cell.

use crate::cells::{self, Within};
use crate::grid::{ACTION, ADD, GROUP, GUTTER, HEADER, Hit, Line, NARROWEST, Spotted};
use crate::kind::{aggregation_label, property_icon};
use crate::parts::{Ghost, count, group_label, quiet_button};
use crate::surface::{BAR, Surface};
use crate::tiles::{Seen, Tile, tiles};
use crate::value::Shown;
use crate::{editing, value};
use gpui_kit::{
    AnyElement, Context, CursorStyle, DragMoveEvent, FontWeight, InteractiveElement, IntoElement,
    Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, Pixels, Point, Role,
    SharedString, StatefulInteractiveElement, Styled, Window, div, point, prelude::FluentBuilder,
    px,
};
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, RowGroup};
use phoenix_ui::{ActiveTheme, IconButton, MarksSpot, icon, tooltip};
use serde_json::{Map, json};
use std::rc::Rc;
use std::time::Duration;

/// How far below the window rows are fetched ahead of being needed.
const AHEAD: f32 = 1600.;

/// What's being dragged about.
struct DragColumn(Id);
struct DragRow {
    row: Id,
    section: usize,
}
struct SizeColumn {
    column: Id,
    width: f32,
}

/// A row that's on screen, read out before anything is drawn.
struct Ready {
    line: usize,
    y: f32,
    height: f32,
    id: Id,
    section: usize,
    row: usize,
    picture: Option<PageIcon>,
    cells: Vec<(usize, Rc<Shown>)>,
    tint: Option<SharedString>,
    tints: Vec<(usize, SharedString)>,
}

impl Surface {
    pub fn table(
        &mut self,
        side: f32,
        column: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let data = self.data.read(cx);
        self.grid.seen_width = column;
        self.grid.layout_columns(data, column);
        self.grid.layout_lines(data, |shown, property, width| {
            cells::measure(shown, &*property.kind == "title", width, window)
        });
        let more = data.rows.as_ref().is_some_and(|rows| {
            rows.next_cursor.is_some()
                || rows.groups.iter().flatten().any(|g| g.next_cursor.is_some())
        });
        let height = HEADER + self.grid.lines.offsets.total();
        let width = column.max(self.grid.columns.total() + ADD);
        // Rows are on their way before anyone gets to the end of these.
        let below =
            -f32::from(self.scroll.offset().y) + f32::from(self.scroll.bounds().size.height);
        if more && !data.busy && below + AHEAD > height {
            let data = self.data.clone();
            self.grid.more = Some(cx.spawn(async move |_, cx: &mut gpui_kit::AsyncApp| {
                cx.background_executor().timer(Duration::from_millis(1)).await;
                data.update(cx, crate::data::Data::load_more);
            }));
        }
        if !cx.has_active_drag() {
            (self.grid.column_to, self.grid.row_to) = (None, None);
        }
        let (cells, margin) = (cx.entity(), cx.entity());
        div()
            .id("table")
            .role(Role::Grid)
            .relative()
            .ml(px(side - GUTTER))
            .w(px(GUTTER + column))
            .h(px(height))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press_table))
            .on_mouse_down(MouseButton::Right, cx.listener(Self::press_right))
            .on_mouse_move(cx.listener(Self::move_over))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| {
                    this.let_go(window, cx);
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, _, _| {
                    (this.grid.selecting, this.grid.will_edit) = (false, false);
                }),
            )
            .on_hover(cx.listener(|this, on: &bool, _, cx| {
                if !on && this.grid.hovered.take().is_some() {
                    cx.notify();
                }
            }))
            .on_drag_move(cx.listener(|this, event: &DragMoveEvent<SizeColumn>, _, cx| {
                let (id, width) = {
                    let drag = event.drag(cx);
                    (drag.column.clone(), drag.width)
                };
                let from = *this.grid.sizing_from.get_or_insert(event.event.position.x);
                let width = width + f32::from(event.event.position.x - from);
                this.grid.sizing = Some((id, width.max(NARROWEST).round()));
                cx.notify();
            }))
            .on_drag_move(cx.listener(|this, event: &DragMoveEvent<DragColumn>, _, cx| {
                let to = Some(this.grid.gap_at(event.event.position));
                if this.grid.column_to != to {
                    this.grid.column_to = to;
                    cx.notify();
                }
            }))
            .on_drag_move(cx.listener(|this, event: &DragMoveEvent<DragRow>, _, cx| {
                let to = this.grid.drop_line(event.event.position);
                if this.grid.row_to != to {
                    this.grid.row_to = to;
                    cx.notify();
                }
            }))
            .on_drop(cx.listener(|this, drag: &DragColumn, _, cx| this.drop_column(&drag.0, cx)))
            .on_drop(cx.listener(|this, drag: &DragRow, _, cx| this.drop_row(drag, cx)))
            // Wherever a drag of an edge ends, on the table or not, the width is what it is.
            .capture_any_mouse_up(cx.listener(|this, _, _, cx| this.keep_width(cx)))
            .child(
                div()
                    .id("across")
                    .absolute()
                    .left(px(GUTTER))
                    .top_0()
                    .right_0()
                    .bottom_0()
                    .overflow_x_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.across)
                    .child(tiles(Some(width), height, move |seen, window, cx| {
                        cells.update(cx, |this, cx| this.draw_cells(seen, width, window, cx))
                    })),
            )
            .child(div().absolute().left_0().top_0().w(px(GUTTER)).h(px(height)).child(tiles(
                Some(GUTTER),
                height,
                move |seen, window, cx| {
                    margin.update(cx, |this, cx| this.draw_margin(seen, window, cx))
                },
            )))
            .into_any_element()
    }

    /// The heading stays under the top bar once it's scrolled that far.
    fn header_y(&self, seen: Seen) -> f32 {
        let bar = f32::from(self.scroll.bounds().top()) + BAR;
        let end = (self.grid.lines.offsets.total() - ACTION).max(0.);
        (bar - f32::from(seen.origin.y)).clamp(0., end)
    }

    fn ready(&self, seen: Seen, cx: &Context<Self>) -> Vec<Ready> {
        let (grid, data) = (&self.grid, self.data.read(cx));
        let Some(rows) = &data.rows else {
            return Vec::new();
        };
        let (lines, columns) = (&grid.lines, &grid.columns);
        let left = seen.left.max(grid.across + columns.frozen_width());
        let across = columns.offsets.between(left, seen.right);
        let scrolling = across.start.max(columns.frozen)..across.end.max(columns.frozen);
        let rules = crate::rules::Rules::of(data, cx);
        let mut ready = Vec::new();
        for line in lines.offsets.between(seen.top - HEADER, seen.bottom - HEADER) {
            let Line::Row(section, ix) = lines.lines[line] else {
                continue;
            };
            let Some(row) = lines.sections[section].rows(rows).get(ix) else {
                continue;
            };
            let shown = scrolling.clone().chain(0..columns.frozen);
            let colors = rules.colors(row, data);
            ready.push(Ready {
                line,
                y: HEADER + lines.offsets.start(line),
                height: lines.offsets.size(line),
                id: row.id.clone(),
                section,
                row: ix,
                picture: value::icon_of(row).cloned(),
                cells: shown.map(|ix| (ix, data.cell(row, &columns.list[ix].property))).collect(),
                tint: colors.row,
                tints: colors
                    .cells
                    .into_iter()
                    .filter_map(|(id, color)| Some((columns.position(&id)?, color)))
                    .collect(),
            });
        }
        ready
    }

    fn draw_cells(
        &mut self,
        seen: Seen,
        width: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Tile> {
        self.grid.origin = seen.origin;
        self.grid.across = seen.left.max(0.);
        let across = self.grid.across;
        let ready = self.ready(seen, cx);
        let columns = self.grid.columns.clone();
        let lines = self.grid.lines.clone();
        let data = self.data.read(cx);
        let area = data.rows.as_ref().and_then(|rows| self.grid.area(rows));
        let anchor =
            data.rows.as_ref().and_then(|rows| self.grid.find(self.grid.anchor.as_ref()?, rows));
        let view = data.view();
        let ruled = view.and_then(|view| view.flag("showVerticalLines")).unwrap_or(true);
        let icons = view.and_then(|view| view.flag("pageIcons")).unwrap_or(true);
        let editing = self.grid.editing.as_ref().map(|editing| editing.at.clone());
        let theme = cx.theme();
        let (paper, edge, accent) = (theme.bg_primary, theme.border, theme.accent);
        let (picked, hover) = (theme.accent_bg, theme.sidebar_hover);

        // What scrolls goes first, then what's frozen over it.
        let (mut under, mut over) = (Vec::new(), Vec::new());
        for row in &ready {
            let ticked = self.grid.ticked.contains(&row.id);
            let hovered = self.grid.hovered == Some(row.line);
            let theme = cx.theme();
            let tint = row.tint.as_ref().map(|color| theme.chip_color(color));
            let wash = match (ticked, hovered) {
                (true, _) => Some(picked),
                (_, true) => Some(hover),
                _ => None,
            };
            let ground = div()
                .size_full()
                .border_b_1()
                .border_color(edge)
                .when_some(tint, |this, tint| this.bg(tint))
                .when_some(wash, |this, wash| {
                    this.child(div().size_full().bg(if tint.is_some() {
                        wash.opacity(0.5)
                    } else {
                        wash
                    }))
                });
            under.push(Tile::new(0., row.y, width, row.height, ground));
            for (ix, shown) in &row.cells {
                let column = &columns.list[*ix];
                let frozen = *ix < columns.frozen;
                let at = Spotted { section: row.section, row: row.row, column: *ix };
                let ranged = area.as_ref().is_some_and(|area| !area.is_one() && area.has(at));
                let own = row.tints.iter().find(|(column, _)| column == ix);
                let own = own.map(|(_, color)| cx.theme().chip_color(color).opacity(0.8));
                let content = if &*column.property.kind == "title" {
                    let text = match &**shown {
                        Shown::Text(text) => text.clone(),
                        _ => SharedString::default(),
                    };
                    cells::title(row.picture.as_ref(), text, icons, column.wrap, cx)
                        .into_any_element()
                } else {
                    cells::cell(shown, Within::Table { wrap: column.wrap }, window, cx)
                };
                let cell = div()
                    .size_full()
                    .overflow_hidden()
                    .flex()
                    .px(px(8.))
                    .when(column.wrap, |this| this.items_start().py(px(6.)))
                    .when(!column.wrap, |this| this.items_center())
                    .when(ruled, |this| this.border_r_1().border_color(edge))
                    .when_some(own, |this, color| this.bg(color))
                    .when(ranged, |this| this.bg(picked))
                    .child(content);
                if frozen {
                    // Whatever scrolls behind mustn't show through.
                    let solid = div().size_full().bg(paper).border_b_1().border_color(edge).child(
                        div().size_full().when_some(tint, |this, tint| this.bg(tint)).child(
                            div()
                                .size_full()
                                .when_some(wash, |this, wash| this.bg(wash))
                                .child(cell),
                        ),
                    );
                    over.push(Tile::new(column.x + across, row.y, column.width, row.height, solid));
                } else {
                    under.push(Tile::new(column.x, row.y, column.width, row.height - 1., cell));
                }
                if anchor == Some(at) && editing.is_none() {
                    let x = if frozen { column.x + across } else { column.x };
                    let ring = div().size_full().rounded(px(2.)).border_2().border_color(accent);
                    let ring = Tile::new(x, row.y - 1., column.width, row.height + 1., ring);
                    if frozen { over.push(ring) } else { under.push(ring) }
                }
                if hovered && &*column.property.kind == "title" && editing.is_none() {
                    let x = if frozen { column.x + across } else { column.x };
                    let pill = self.open_pill(&row.id, cx);
                    let at = Tile::new(x + column.width - 71., row.y + 5., 64., 22., pill);
                    if frozen { over.push(at) } else { under.push(at) }
                }
            }
        }
        for line in lines.offsets.between(seen.top - HEADER, seen.bottom - HEADER) {
            let y = HEADER + lines.offsets.start(line);
            if let Some(tile) = self.draw_line(lines.lines[line], line, y, width, cx) {
                over.push(tile);
            }
            if lines.lines[line] == Line::Totals {
                over.extend(self.draw_totals(y, seen, cx));
            }
        }
        under.append(&mut over);
        if columns.frozen > 0 && across > 0. {
            let bottom = seen.bottom.min(HEADER + lines.offsets.total() - ACTION);
            let line = div().size_full().bg(cx.theme().border_strong);
            under.push(Tile::new(
                across + columns.frozen_width() - 1.,
                seen.top,
                1.,
                (bottom - seen.top).max(0.),
                line,
            ));
        }
        if let Some(to) = self.grid.row_to
            && cx.has_active_drag()
        {
            let y = HEADER + lines.offsets.start(to);
            let bar = div().size_full().rounded_full().bg(accent);
            under.push(Tile::new(across, y - 1.5, self.grid.seen_width, 2., bar));
        }
        under.extend(self.draw_editor(cx));
        under.extend(self.draw_header(seen, width, cx));
        under
    }

    fn open_pill(&self, row: &Id, cx: &Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (wash, id) = (theme.bg_hover, row.clone());
        div()
            .id("open-row")
            .role(Role::Button)
            .aria_label("Open row")
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .gap(px(4.))
            .rounded(px(6.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_card.clone())
            .text_size(px(12.))
            .line_height(px(18.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(theme.text_secondary)
            .cursor_pointer()
            .hover(move |style| style.bg(wash))
            .child(icon("Maximize2").size(px(14.)))
            .child("Open")
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _, _, cx| this.open_row(&id, cx)))
    }

    /// Everything that isn't a row: headings, "New" and the rest.
    fn draw_line(
        &self,
        line: Line,
        at: usize,
        y: f32,
        width: f32,
        cx: &Context<Self>,
    ) -> Option<Tile> {
        let theme = cx.theme();
        let (across, edge) = (self.grid.across, theme.border);
        let ground = || div().size_full().border_b_1().border_color(edge);
        match line {
            Line::Row(..) | Line::Totals => None,
            Line::Group(ix, sub) => {
                let data = self.data.read(cx);
                let groups = data.rows.as_ref()?.groups.as_ref()?;
                let (group, by) = self.group_at(groups, ix, sub, cx)?;
                let (label, count) = (group_label(group, by, cx), count(group.count, cx));
                let key = groups[ix].key.clone();
                let hovered = self.grid.hovered == Some(at) && sub.is_none() && data.can_edit();
                let content = div()
                    .pl(px(across + if sub.is_some() { 20. } else { 2. }))
                    .size_full()
                    .flex()
                    .items_end()
                    .child(
                        div()
                            .h(px(36.))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .child(label)
                            .child(count)
                            .when(hovered, |this| {
                                this.child(
                                    quiet_button(
                                        "group-new",
                                        "Plus",
                                        "New row in this group",
                                        24.,
                                        cx,
                                    )
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                        cx.stop_propagation();
                                    })
                                    .on_click(cx.listener(
                                        move |this, _, window, cx| {
                                            this.new_row_at(
                                                Some(&key),
                                                Some(0),
                                                Map::new(),
                                                window,
                                                cx,
                                            );
                                        },
                                    )),
                                )
                            }),
                    );
                Some(Tile::new(0., y, width, GROUP, ground().child(content)))
            }
            Line::New(section) => {
                let (wash, dim) = (theme.sidebar_hover, theme.text_secondary);
                let line = ground()
                    .id(SharedString::from(format!("new-{section}")))
                    .role(Role::Button)
                    .aria_label("New row")
                    .pl(px(across + 8.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .cursor_pointer()
                    .text_color(dim)
                    .hover(move |style| style.bg(wash))
                    .child(icon("Plus").size(px(16.)))
                    .child("New")
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.new_row_below(section, window, cx);
                    }));
                Some(Tile::new(0., y, width, ACTION, line))
            }
            Line::More => {
                let line = ground()
                    .pl(px(across + 8.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .text_color(theme.text_tertiary)
                    .child("Loading more…");
                Some(Tile::new(0., y, width, ACTION, line))
            }
            Line::Nothing => {
                let filtered = {
                    let data = self.data.read(cx);
                    !data.search.is_empty()
                        || data.view().is_some_and(|view| {
                            view.filter.as_ref().is_some_and(|f| crate::filters::active(f) > 0)
                        })
                };
                let words = if filtered {
                    "No rows match. Change the filters or the search to see more."
                } else {
                    "No rows yet"
                };
                let line = div()
                    .pl(px(across + 8.))
                    .size_full()
                    .flex()
                    .items_center()
                    .text_size(px(13.))
                    .text_color(theme.text_secondary)
                    .child(words);
                Some(Tile::new(0., y, width, 64., line))
            }
        }
    }

    /// A group or a group within it, and the property its rows are grouped by.
    pub fn group_at<'a>(
        &self,
        groups: &'a [RowGroup],
        ix: usize,
        sub: Option<usize>,
        cx: &'a Context<Self>,
    ) -> Option<(&'a RowGroup, Option<&'a phoenix_model::database::Property>)> {
        let data = self.data.read(cx);
        let group = groups.get(ix)?;
        let (group, by) = match sub {
            Some(sub) => (group.sub_groups.get(sub)?, data.view()?.sub_group.as_ref()),
            None => (group, data.view()?.group.as_ref()),
        };
        Some((group, by.and_then(|by| data.property(&by.property_id))))
    }

    fn draw_totals(&self, y: f32, seen: Seen, cx: &Context<Self>) -> Vec<Tile> {
        let columns = &self.grid.columns;
        let data = self.data.read(cx);
        let (Some(view), Some(rows)) = (data.view(), &data.rows) else {
            return Vec::new();
        };
        let theme = cx.theme();
        let (wash, ink, faint) = (theme.bg_hover, theme.text_primary, theme.text_tertiary);
        let (dim, paper) = (theme.text_secondary, theme.bg_primary);
        let can_shape = data.can_shape();
        let hovered = self.grid.hovered.map(|line| self.grid.lines.lines[line]);
        let across = columns.offsets.between(seen.left, seen.right);
        let shown = (across.start.max(columns.frozen)..across.end).chain(0..columns.frozen);
        shown
            .filter_map(|ix| {
                let column = &columns.list[ix];
                let id = column.property.id.clone();
                let total = view.aggregation(&id);
                if total.is_none() && (hovered != Some(Line::Totals) || !can_shape) {
                    return None;
                }
                let spot = self.spots.totals.get(&id).cloned().unwrap_or_default();
                let button = div()
                    .id(SharedString::from(format!("total-{id}")))
                    .role(Role::Button)
                    .h(px(24.))
                    .max_w_full()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .px(px(6.))
                    .rounded(px(6.))
                    .text_size(px(12.))
                    .text_color(faint)
                    .spot(&spot)
                    .when(can_shape, |this| {
                        this.cursor_pointer()
                            .hover(move |style| style.bg(wash).text_color(dim))
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.totals_menu(&id, window, cx);
                            }))
                    })
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .map(|this| match total {
                        None => this.child("Calculate").child(icon("ChevronDown").size(px(14.))),
                        Some(total) => {
                            let nothing = serde_json::Value::Null;
                            let figure =
                                rows.aggregations.get(&*column.property.id).unwrap_or(&nothing);
                            let figure = value::total(total, figure, Some(&column.property));
                            this.child(
                                div().flex_none().text_color(dim).child(aggregation_label(total)),
                            )
                            .child(
                                div()
                                    .truncate()
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(ink)
                                    .child(figure),
                            )
                        }
                    });
                let frozen = ix < columns.frozen;
                let x = if frozen { column.x + self.grid.across } else { column.x };
                let cell = div()
                    .size_full()
                    .px(px(4.))
                    .flex()
                    .items_center()
                    .justify_end()
                    .overflow_hidden()
                    .when(frozen, |this| this.bg(paper))
                    .child(button);
                Some(Tile::new(x, y, column.width, ACTION, cell))
            })
            .collect()
    }

    fn draw_header(&mut self, seen: Seen, width: f32, cx: &mut Context<Self>) -> Vec<Tile> {
        let y = self.header_y(seen);
        let columns = self.grid.columns.clone();
        let across = self.grid.across;
        let (can_shape, sorts) = {
            let data = self.data.read(cx);
            (data.can_shape(), data.view().map(|v| v.sorts.clone()).unwrap_or_default())
        };
        let theme = cx.theme();
        let (paper, edge, accent) = (theme.bg_primary, theme.border, theme.accent);
        let (dim, faint, wash) = (theme.text_secondary, theme.text_tertiary, theme.bg_hover);
        let ruled = self
            .data
            .read(cx)
            .view()
            .and_then(|view| view.flag("showVerticalLines"))
            .unwrap_or(true);
        // What's scrolled underneath mustn't get the clicks meant for what's on top.
        let bar = div()
            .size_full()
            .block_mouse_except_scroll()
            .bg(paper)
            .border_t_1()
            .border_b_1()
            .border_color(edge);
        let mut drawn = vec![Tile::new(0., y, width, HEADER, bar)];
        let shown = columns.offsets.between(seen.left, seen.right);
        // From the right, so that each edge is above the heading it reaches over.
        let order = (shown.start.max(columns.frozen)..shown.end).rev();
        for ix in order.chain((0..columns.frozen).rev()) {
            let column = &columns.list[ix];
            let id = column.property.id.clone();
            let spot = self.spots.columns.entry(id.clone()).or_default().clone();
            let frozen = ix < columns.frozen;
            let x = if frozen { column.x + across } else { column.x };
            let name = SharedString::from(column.property.name.clone());
            let sorted = sorts
                .iter()
                .find(|sort| sort.property == id)
                .map(|sort| if &*sort.direction == "desc" { "ArrowDown" } else { "ArrowUp" });
            let (open, menu, ghost) = (id.clone(), id.clone(), name.clone());
            let note = column.property.description.clone().filter(|text| !text.is_empty());
            let button = div()
                .id(SharedString::from(format!("column-{id}")))
                .role(Role::ColumnHeader)
                .aria_label(name.clone())
                .h(px(26.))
                .flex_1()
                .min_w_0()
                .flex()
                .items_center()
                .gap(px(6.))
                .px(px(6.))
                .rounded(px(6.))
                .text_color(dim)
                .spot(&spot)
                .child(property_icon(&column.property).size(px(14.)).color(faint))
                .child(div().min_w_0().truncate().child(name))
                .children(sorted.map(|name| icon(name).size(px(12.)).color(faint)))
                .when(can_shape, |this| {
                    this.cursor_pointer()
                        .hover(move |style| style.bg(wash))
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.property_menu(&open, window, cx);
                        }))
                        .on_drag(DragColumn(id.clone()), move |_, from, _, cx| {
                            Ghost::new(ghost.clone(), from, cx)
                        })
                })
                .when_some(note, |this, note| this.tooltip(tooltip(SharedString::from(note))));
            let cell = div()
                .size_full()
                .px(px(4.))
                .flex()
                .items_center()
                .overflow_hidden()
                .when(frozen, |this| this.bg(paper).block_mouse_except_scroll())
                .when(ruled, |this| this.border_r_1().border_color(edge))
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .when(can_shape, |this| {
                    this.on_mouse_down(
                        MouseButton::Right,
                        cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                            cx.stop_propagation();
                            this.column_menu(&menu, event.position, window, cx);
                        }),
                    )
                })
                .child(button);
            drawn.push(Tile::new(x, y + 1., column.width, HEADER - 2., cell));
            if can_shape {
                drawn.push(Tile::new(
                    x + column.width - 5.,
                    y + 1.,
                    9.,
                    HEADER - 2.,
                    self.edge(&id, column.width, cx),
                ));
            }
        }
        if can_shape {
            // Always in reach: after the last column, or at the edge when there are more.
            let x = columns.total().min(across + self.grid.seen_width - ADD);
            let spot = self.spots.add_property.clone();
            let add = div()
                .size_full()
                .block_mouse_except_scroll()
                .bg(paper)
                .flex()
                .items_center()
                .justify_center()
                .child(
                    IconButton::new("add-property", "Plus", "Add a property")
                        .size(px(26.), px(16.))
                        .color(faint)
                        .spot(&spot)
                        .on_click(cx.listener(|this, _, window, cx| this.new_property(window, cx))),
                );
            drawn.push(Tile::new(x, y + 1., ADD, HEADER - 2., add));
        }
        if let Some(to) = self.grid.column_to
            && cx.has_active_drag()
        {
            let x = columns.offsets.start(to)
                + if to <= columns.frozen && columns.frozen > 0 { across } else { 0. };
            let bottom = seen.bottom.min(HEADER + self.grid.lines.offsets.total() - ACTION);
            let bar = div().size_full().bg(accent);
            drawn.push(Tile::new((x - 1.).max(across), y, 2., (bottom - y).max(HEADER), bar));
        }
        drawn
    }

    /// The edge between two headings, which drags to make a column wider.
    fn edge(&self, id: &Id, width: f32, cx: &Context<Self>) -> impl IntoElement + use<> {
        let accent = cx.theme().accent;
        let sizing = self.grid.sizing.as_ref().is_some_and(|(sized, _)| sized == id);
        let fit = id.clone();
        div()
            .id(SharedString::from(format!("edge-{id}")))
            .group("edge")
            .size_full()
            .flex()
            .justify_center()
            .cursor(CursorStyle::ResizeColumn)
            .child(
                div()
                    .w(px(3.))
                    .h_full()
                    .rounded_full()
                    .when(sizing, |this| this.bg(accent))
                    .group_hover("edge", move |style| style.bg(accent.opacity(0.6))),
            )
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    cx.stop_propagation();
                    this.grid.sizing_from = Some(event.position.x);
                }),
            )
            .on_click(cx.listener(move |this, event: &gpui_kit::ClickEvent, window, cx| {
                if event.click_count() == 2 {
                    this.fit_column(&fit, window, cx);
                }
            }))
            .on_drag(SizeColumn { column: id.clone(), width }, |_, _, _, cx| Ghost::none(cx))
    }

    /// The left margin: a row's handle and tick, and what folds a group.
    fn draw_margin(&mut self, seen: Seen, _: &mut Window, cx: &mut Context<Self>) -> Vec<Tile> {
        let lines = self.grid.lines.clone();
        let data = self.data.read(cx);
        let can_edit = data.can_edit();
        let Some(rows) = &data.rows else {
            return Vec::new();
        };
        let folded =
            data.view().and_then(|view| view.group.as_ref()?.collapsed.clone()).unwrap_or_default();
        let faint = cx.theme().text_tertiary;
        let mut drawn = Vec::new();
        for line in lines.offsets.between(seen.top - HEADER, seen.bottom - HEADER) {
            let y = HEADER + lines.offsets.start(line);
            let hovered = self.grid.hovered == Some(line);
            match lines.lines[line] {
                Line::Group(ix, None) => {
                    let Some(group) = rows.groups.as_ref().and_then(|groups| groups.get(ix)) else {
                        continue;
                    };
                    let shut = folded.contains(&group.key);
                    let (name, label) =
                        if shut { ("ChevronRight", "Expand") } else { ("ChevronDown", "Collapse") };
                    let key = group.key.clone();
                    let fold = quiet_button(
                        SharedString::from(format!("fold-{ix}")),
                        name,
                        label,
                        24.,
                        cx,
                    )
                    .text_color(faint)
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |this, _, _, cx| this.fold(&key, cx)));
                    drawn.push(Tile::new(GUTTER - 28., y + 12., 24., 24., fold));
                }
                Line::Row(section, ix) => {
                    let Some(row) = lines.sections[section].rows(rows).get(ix) else {
                        continue;
                    };
                    let ticked = self.grid.ticked.contains(&row.id);
                    let id = row.id.clone();
                    let middle = y + (lines.offsets.size(line).min(33.) - 1.) / 2.;
                    if (hovered || ticked) && self.grid.editing.is_none() {
                        let tick = div()
                            .id(SharedString::from(format!("tick-{line}")))
                            .role(Role::CheckBox)
                            .aria_label("Select row")
                            .size_full()
                            .flex()
                            .items_center()
                            .justify_center()
                            .cursor_pointer()
                            .child(cells::check(ticked, cx))
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(
                                move |this, event: &gpui_kit::ClickEvent, window, cx| {
                                    this.tick_row(&id, event.modifiers().shift, window, cx);
                                },
                            ));
                        drawn.push(Tile::new(GUTTER - 24., middle - 10., 20., 20., tick));
                    }
                    if hovered && can_edit && self.grid.editing.is_none() {
                        let (id, drag) = (row.id.clone(), row.id.clone());
                        let title = data.title(row);
                        let title = if title.is_empty() { "Untitled".into() } else { title };
                        let grip = quiet_button(
                            "grip",
                            "GripVertical",
                            "Drag to move, click for more",
                            20.,
                            cx,
                        )
                        .w(px(18.))
                        .text_color(faint)
                        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                        .on_click(cx.listener(
                            move |this, event: &gpui_kit::ClickEvent, window, cx| {
                                this.row_menu(&id, event.position(), window, cx);
                            },
                        ))
                        .on_drag(DragRow { row: drag, section }, move |_, from, _, cx| {
                            Ghost::new(title.clone(), from, cx)
                        });
                        drawn.push(Tile::new(GUTTER - 43., middle - 10., 18., 20., grip));
                        let add = quiet_button("add-below", "Plus", "Add a row below", 20., cx)
                            .text_color(faint)
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.add_below(section, ix, window, cx);
                            }));
                        drawn.push(Tile::new(GUTTER - 64., middle - 10., 20., 20., add));
                    }
                }
                _ => {}
            }
        }
        // The heading covers the margin too, so handles don't slide past beside it.
        let header = self.header_y(seen);
        if header > 0. {
            let paper = div().size_full().bg(cx.theme().bg_primary);
            drawn.push(Tile::new(0., header, GUTTER, HEADER, paper));
        }
        drawn
    }

    fn draw_editor(&self, cx: &Context<Self>) -> Option<Tile> {
        let editing = self.grid.editing.as_ref()?;
        let data = self.data.read(cx);
        let at = self.grid.find(&editing.at, data.rows.as_ref()?)?;
        let (x, y, width, height) = self.grid.place(at);
        let title = data.title_property().is_some_and(|title| title.id == editing.at.column);
        let title = title.then(|| {
            let icons = data.view().and_then(|view| view.flag("pageIcons")).unwrap_or(true);
            let row = data.row(&editing.at.row).filter(|_| icons)?;
            let picture = crate::value::icon_of(row);
            Some(phoenix_ui::page_icon(picture, "FileText", px(16.)).into_any_element())
        });
        let editor = editing::frame(&editing.state, height, title, cx);
        Some(Tile::new(x, y - 1., width.max(200.), height + 1., editor))
    }

    // ----- the pointer --------------------------------------------------------------------------

    fn move_over(&mut self, event: &MouseMoveEvent, _: &mut Window, cx: &mut Context<Self>) {
        let line = self.grid.line_at(event.position);
        if self.grid.hovered != line {
            self.grid.hovered = line;
            cx.notify();
        }
        if !self.grid.selecting || !event.dragging() {
            return;
        }
        let data = self.data.read(cx);
        let (Hit::Cell(at), Some(rows)) = (self.grid.hit(event.position), &data.rows) else {
            return;
        };
        let to = self.grid.name(at, rows);
        let from = self.grid.anchor.as_ref().and_then(|anchor| self.grid.find(anchor, rows));
        if to != self.grid.focus && from.is_some_and(|from| from.section == at.section) {
            self.grid.focus = to;
            self.grid.will_edit = false;
            cx.notify();
        }
    }

    fn press_table(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let hit = self.grid.hit(event.position);
        self.finish_edit(window, cx);
        window.focus(&self.focus, cx);
        let Hit::Cell(at) = hit else {
            self.grid.pick(None);
            if !self.grid.ticked.is_empty() {
                self.grid.ticked.clear();
            }
            return cx.notify();
        };
        let data = self.data.read(cx);
        let Some((rows, name)) = data.rows.as_ref().and_then(|r| Some((r, self.grid.name(at, r)?)))
        else {
            return;
        };
        let Modifiers { shift, .. } = event.modifiers;
        let ticks = event.modifiers.secondary(cx)
            || (shift && !self.grid.ticked.is_empty() && self.grid.anchor.is_none());
        if ticks {
            self.grid.tick(&name.row, shift, rows);
            self.grid.pick(None);
            return cx.notify();
        }
        self.grid.ticked.clear();
        let kind = self.grid.columns.list[at.column].property.kind.clone();
        let picked = self.grid.anchor.as_ref().and_then(|anchor| self.grid.find(anchor, rows));
        let alone = self.grid.area(rows).is_some_and(|area| area.is_one());
        let again = picked == Some(at) && alone && !shift;
        let on_words = &*kind == "title" && self.on_title(at, event.position, window, cx);
        self.grid.will_edit = !shift && (again || on_words || crate::grid::opens_at_once(&kind));
        if shift && picked.is_some_and(|from| from.section == at.section) {
            self.grid.focus = Some(name);
        } else {
            self.grid.pick(Some(name));
        }
        self.grid.selecting = true;
        if event.click_count == 2 {
            self.grid.will_edit = true;
        }
        cx.notify();
    }

    /// Whether a press is on a title's own words, which starts typing in them at once.
    fn on_title(
        &self,
        at: Spotted,
        press: Point<Pixels>,
        window: &Window,
        cx: &Context<Self>,
    ) -> bool {
        let data = self.data.read(cx);
        let Some(row) = data
            .rows
            .as_ref()
            .and_then(|rows| self.grid.lines.sections[at.section].rows(rows).get(at.row))
        else {
            return false;
        };
        let title = data.title(row);
        let width = cells::width(&title, 14., FontWeight::MEDIUM, window);
        let (x, ..) = self.grid.place(at);
        let from = f32::from(press.x - self.grid.origin.x) - x;
        (24. ..34. + width).contains(&from)
    }

    fn let_go(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let was = std::mem::take(&mut self.grid.selecting);
        let edit = std::mem::take(&mut self.grid.will_edit);
        let Some(at) = self.grid.anchor.clone().filter(|_| was) else {
            return;
        };
        let data = self.data.read(cx);
        let kind = data.property(&at.column).map(|property| property.kind.clone());
        let alone = data
            .rows
            .as_ref()
            .and_then(|rows| self.grid.area(rows))
            .is_some_and(|area| area.is_one());
        if !alone {
            return;
        }
        if kind.is_some_and(|kind| crate::grid::is_pressed(&kind)) || edit {
            self.edit_cell(&at, None, window, cx);
        }
    }

    fn press_right(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let line = self.grid.line_at(event.position).map(|line| self.grid.lines.lines[line]);
        let Some(Line::Row(section, ix)) = line else {
            return;
        };
        let data = self.data.read(cx);
        let Some(row) = data
            .rows
            .as_ref()
            .and_then(|rows| self.grid.lines.sections[section].rows(rows).get(ix))
        else {
            return;
        };
        let id = row.id.clone();
        self.finish_edit(window, cx);
        self.row_menu(&id, event.position, window, cx);
    }

    fn tick_row(&mut self, id: &Id, shift: bool, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.focus, cx);
        if let Some(rows) = &self.data.read(cx).rows {
            self.grid.tick(id, shift, rows);
        }
        self.grid.pick(None);
        cx.notify();
    }

    // ----- what dragging and folding change -----------------------------------------------------

    pub fn fold(&mut self, key: &str, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| {
            let Some(mut group) = data.view().and_then(|view| view.group.clone()) else {
                return;
            };
            let folded = group.collapsed.get_or_insert_default();
            if folded.iter().any(|other| &**other == key) {
                folded.retain(|other| &**other != key);
            } else {
                folded.push(key.into());
            }
            data.change_view(json!({ "group": group }), cx);
        });
    }

    fn keep_width(&mut self, cx: &mut Context<Self>) {
        self.grid.sizing_from = None;
        let Some((id, width)) = self.grid.sizing.take() else {
            return;
        };
        self.set_width(&id, width, cx);
    }

    pub fn set_width(&mut self, id: &Id, width: f32, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| {
            let widths = data.view().and_then(|view| view.options.get("columnWidths")?.as_object());
            let mut widths = widths.cloned().unwrap_or_default();
            widths.insert(id.to_string(), json!(width));
            data.set_option("columnWidths", json!(widths), cx);
        });
        cx.notify();
    }

    /// As wide as the widest thing in it that's on screen.
    pub fn fit_column(&mut self, id: &Id, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let (Some(property), Some(rows)) = (data.property(id), &data.rows) else {
            return;
        };
        let name = SharedString::from(property.name.clone());
        let title = &*property.kind == "title";
        let widest = rows
            .each()
            .take(500)
            .map(|row| cells::natural_width(&data.cell(row, property), title, window))
            .fold(cells::width(&name, 14., FontWeight::NORMAL, window) + 40., f32::max);
        self.set_width(id, (widest + 18.).ceil().clamp(NARROWEST, 600.), cx);
    }

    fn drop_column(&mut self, id: &Id, cx: &mut Context<Self>) {
        if let Some(to) = self.grid.column_to.take() {
            self.move_column(id, to, cx);
        }
        cx.notify();
    }

    /// Puts a column in the gap before the one at `to`.
    pub fn move_column(&mut self, id: &Id, to: usize, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| {
            let mut order: Vec<Id> = data.columns().iter().map(|p| p.id.clone()).collect();
            let Some(from) = order.iter().position(|other| other == id) else {
                return;
            };
            let id = order.remove(from);
            let to = if to > from { to - 1 } else { to }.min(order.len());
            if to == from {
                return;
            }
            order.insert(to, id);
            data.change_view(json!({ "visibleProperties": order }), cx);
        });
    }

    fn drop_row(&mut self, drag: &DragRow, cx: &mut Context<Self>) {
        let Some(line) = self.grid.row_to.take() else {
            return;
        };
        let Some((section, index)) = self.grid.place_in(line) else {
            return;
        };
        self.data.update(cx, |data, cx| {
            let Some(rows) = &data.rows else {
                return;
            };
            let sections = &self.grid.lines.sections;
            let (Some(from), Some(to)) = (sections.get(drag.section), sections.get(section)) else {
                return;
            };
            let (from_key, to_key) = (from.group_key(rows), to.group_key(rows));
            let by = data.view().and_then(|view| view.group.as_ref());
            let by = by.and_then(|group| data.property(&group.property_id));
            if from_key != to_key && by.is_none_or(|by| !crate::data::can_move_between(&by.kind)) {
                return;
            }
            // Its own place closes up behind it.
            let was = to.rows(rows).iter().position(|row| row.id == drag.row);
            let index = index - usize::from(was.is_some_and(|was| was < index));
            if was == Some(index) && from_key == to_key {
                return;
            }
            data.move_row(&drag.row, from_key.as_deref(), to_key.as_deref(), index, cx);
        });
        cx.notify();
    }

    fn new_row_below(&mut self, section: usize, window: &mut Window, cx: &mut Context<Self>) {
        let key = self
            .data
            .read(cx)
            .rows
            .as_ref()
            .and_then(|rows| self.grid.lines.sections.get(section)?.group_key(rows));
        self.finish_edit(window, cx);
        self.new_row_at(key.as_deref(), None, Map::new(), window, cx);
    }

    fn add_below(
        &mut self,
        section: usize,
        ix: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let key = self
            .data
            .read(cx)
            .rows
            .as_ref()
            .and_then(|rows| self.grid.lines.sections.get(section)?.group_key(rows));
        self.finish_edit(window, cx);
        self.new_row_at(key.as_deref(), Some(ix + 1), Map::new(), window, cx);
    }

    /// Scrolls until a cell shows, clear of the heading and the frozen columns.
    pub fn reveal(&mut self, at: Spotted, cx: &mut Context<Self>) {
        let (x, y, width, height) = self.grid.place(at);
        let bounds = self.scroll.bounds();
        let top = f32::from(self.grid.origin.y) + y;
        let (from, to) = (f32::from(bounds.top()) + BAR + HEADER, f32::from(bounds.bottom()) - 40.);
        let mut offset = self.scroll.offset();
        if top < from {
            offset.y += px(from - top);
        } else if top + height > to {
            offset.y -= px(top + height - to);
        }
        self.scroll.set_offset(offset);
        if at.column >= self.grid.columns.frozen {
            let (from, room) = (self.grid.columns.frozen_width(), self.grid.seen_width);
            let start = x - self.grid.across;
            let mut offset = self.across.offset();
            if start < from {
                offset.x += px(from - start);
            } else if start + width > room {
                offset.x -= px((start + width - room).min(start - from));
            }
            self.across.set_offset(point(offset.x.min(px(0.)), px(0.)));
        }
        cx.notify();
    }
}
