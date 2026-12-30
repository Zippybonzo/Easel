//! Tables: laying them out, picking cells, and the handles that add, move and remove rows and
//! columns.

use crate::editor::{Caret, Editor};
use crate::gesture::Gesture;
use crate::handle::{Colors, color_menu, does};
use crate::view::Look;
use gpui_kit::{
    AnyElement, App, AvailableSpace, Bounds, ClickEvent, Context, Div, Element, ElementId,
    FontWeight, GlobalElementId, Hsla, InspectorElementId, InteractiveElement, IntoElement,
    LayoutId, MouseButton, MouseDownEvent, ParentElement, Pixels, Point, SharedString, Size,
    StatefulInteractiveElement, Style, Styled, TextAlign, Window, div, fill, point,
    prelude::FluentBuilder, px, size,
};
use phoenix_doc::{Block, BlockId, Rect, Table};
use phoenix_ui::{ActiveTheme, Menu, Place, icon};
use std::rc::Rc;
use std::sync::Arc;

/// The least a column can be.
pub(crate) const NARROWEST: f32 = 120.;
/// Room for the handles that sit on the table's edge, and for the bars that add to it.
const HANDLES: Pixels = px(10.);
const BARS: Pixels = px(20.);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct CellPick {
    pub table: BlockId,
    pub from: (usize, usize),
    pub to: (usize, usize),
}

impl CellPick {
    /// All of any merged cell it touches.
    fn area(&self, table: &Table) -> Rect {
        let (a, b) = (self.from, self.to);
        table.grid().whole(Rect {
            top: a.0.min(b.0),
            left: a.1.min(b.1),
            bottom: a.0.max(b.0) + 1,
            right: a.1.max(b.1) + 1,
        })
    }
}

/// Where a table's lines were drawn, in window coordinates: one more than it has rows and columns.
#[derive(Clone, Debug, Default)]
pub(crate) struct Tracks {
    pub xs: Vec<Pixels>,
    pub ys: Vec<Pixels>,
}

impl Tracks {
    fn index(edges: &[Pixels], at: Pixels) -> usize {
        let last = edges.len().saturating_sub(2);
        edges.iter().skip(1).position(|edge| at < *edge).unwrap_or(last).min(last)
    }

    pub fn cell(&self, at: Point<Pixels>) -> (usize, usize) {
        (Self::index(&self.ys, at.y), Self::index(&self.xs, at.x))
    }

    fn bounds(&self) -> Option<Bounds<Pixels>> {
        let first = point(*self.xs.first()?, *self.ys.first()?);
        Some(Bounds::from_corners(first, point(*self.xs.last()?, *self.ys.last()?)))
    }
}

struct Cell {
    area: Rect,
    /// Its text with the space around it. Laid out to the width of its columns.
    child: AnyElement,
    background: Hsla,
    id: BlockId,
}

/// Something that belongs to a line of the table, placed once those are known.
struct Fixture {
    child: AnyElement,
    at: Box<dyn Fn(&Tracks) -> Bounds<Pixels>>,
}

struct TableGrid {
    id: BlockId,
    lines: crate::line::Lines,
    columns: Vec<Pixels>,
    rows: usize,
    cells: Vec<Cell>,
    edge: Hsla,
    accent: Hsla,
    tint: Hsla,
    /// The cell being typed in.
    active: Option<Rect>,
    /// Cells picked together.
    picked: Option<Rect>,
    before: Size<Pixels>,
    after: Size<Pixels>,
    fixtures: Vec<Fixture>,
}

impl Element for TableGrid {
    /// How tall each row is.
    type RequestLayoutState = Vec<Pixels>;
    type PrepaintState = Tracks;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Vec<Pixels>) {
        let mut heights = vec![px(0.); self.rows];
        let mut tall = Vec::new();
        for cell in &mut self.cells {
            let width: Pixels = self.columns[cell.area.left..cell.area.right].iter().copied().sum();
            let space = size(AvailableSpace::Definite(width), AvailableSpace::MinContent);
            // Its own padding and text, and the rule under it.
            let height = cell.child.layout_as_root(space, window, cx).height + px(1.);
            if cell.area.bottom - cell.area.top == 1 {
                heights[cell.area.top] = heights[cell.area.top].max(height);
            } else {
                tall.push((cell.area, height));
            }
        }
        // What a merged cell needs beyond its rows goes to the last of them.
        for (area, height) in tall {
            let have: Pixels = heights[area.top..area.bottom].iter().copied().sum();
            heights[area.bottom - 1] += (height - have).max(px(0.));
        }
        let own = size(
            self.columns.iter().copied().sum::<Pixels>() + self.before.width + self.after.width,
            heights.iter().copied().sum::<Pixels>() + self.before.height + self.after.height,
        );
        let style = Style {
            size: size(own.width.into(), own.height.into()),
            flex_shrink: 0.,
            ..Default::default()
        };
        (window.request_layout(style, [], cx), heights)
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        heights: &mut Vec<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) -> Tracks {
        let scan = |from: Pixels, sizes: &[Pixels]| {
            let mut at = from;
            let mut edges = vec![at];
            edges.extend(sizes.iter().map(|size| {
                at += *size;
                at
            }));
            edges
        };
        let tracks = Tracks {
            xs: scan(bounds.left() + self.before.width, &self.columns),
            ys: scan(bounds.top() + self.before.height, heights),
        };
        for cell in &mut self.cells {
            let area = area_of(&tracks, cell.area);
            self.lines.mark_area(cell.id.clone(), area);
            cell.child.prepaint_at(area.origin, window, cx);
        }
        for fixture in &mut self.fixtures {
            let area = (fixture.at)(&tracks);
            let space = area.size.map(AvailableSpace::Definite);
            fixture.child.prepaint_as_root(area.origin, space, window, cx);
        }
        self.lines.mark_tracks(self.id.clone(), Rc::new(tracks.clone()));
        tracks
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut Vec<Pixels>,
        tracks: &mut Tracks,
        window: &mut Window,
        cx: &mut App,
    ) {
        let one = px(1.);
        for cell in &self.cells {
            window.paint_quad(fill(area_of(tracks, cell.area), cell.background));
        }
        for cell in &self.cells {
            let area = area_of(tracks, cell.area);
            // Each draws its right and bottom rule; the first ones the others too.
            let rule = |x: Pixels, y: Pixels, width: Pixels, height: Pixels| {
                fill(Bounds { origin: point(x, y), size: size(width, height) }, self.edge)
            };
            window.paint_quad(rule(area.right() - one, area.top(), one, area.size.height));
            window.paint_quad(rule(area.left(), area.bottom() - one, area.size.width, one));
            if cell.area.left == 0 {
                window.paint_quad(rule(
                    area.left() - one,
                    area.top() - one,
                    one,
                    area.size.height + one,
                ));
            }
            if cell.area.top == 0 {
                window.paint_quad(rule(area.left(), area.top() - one, area.size.width, one));
            }
        }
        for cell in &mut self.cells {
            cell.child.paint(window, cx);
        }
        let ring = |area: Bounds<Pixels>, tint: Hsla| {
            let area =
                Bounds { origin: area.origin - point(one, one), size: area.size + size(one, one) };
            gpui_kit::quad(area, px(2.), tint, px(2.), self.accent, Default::default())
        };
        if let Some(area) = self.picked {
            window.paint_quad(ring(area_of(tracks, area), self.tint));
        } else if let Some(area) = self.active {
            window.paint_quad(ring(area_of(tracks, area), gpui_kit::transparent_black()));
        }
        for fixture in &mut self.fixtures {
            fixture.child.paint(window, cx);
        }
    }
}

fn area_of(tracks: &Tracks, area: Rect) -> Bounds<Pixels> {
    Bounds::from_corners(
        point(tracks.xs[area.left], tracks.ys[area.top]),
        point(tracks.xs[area.right], tracks.ys[area.bottom]),
    )
}

/// Widths for the columns, the way a browser gives them out: what's in them on one line if there's
/// room for that, and otherwise what room there is, shared by how much each could use.
fn share(columns: &[(Option<f32>, f32)], room: f32) -> Vec<Pixels> {
    let wanted: Vec<f32> =
        (columns.iter()).map(|(set, natural)| set.unwrap_or(*natural).max(NARROWEST)).collect();
    let total: f32 = wanted.iter().sum();
    let give: f32 = (columns.iter().zip(&wanted))
        .filter(|((set, _), _)| set.is_none())
        .map(|(_, wanted)| wanted - NARROWEST)
        .sum();
    let over = (total - room).max(0.).min(give);
    (columns.iter().zip(wanted))
        .map(|((set, _), wanted)| match set {
            None if give > 0. => px((wanted - over * (wanted - NARROWEST) / give).round()),
            _ => px(wanted.round()),
        })
        .collect()
}

impl Editor {
    pub(crate) fn table(
        &self,
        id: &BlockId,
        table: &Arc<Table>,
        look: &Look,
        own: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme().clone();
        let mut look = look.clone();
        look.size = (look.size * 0.875).max(px(13.));
        look.line_height = look.size * 1.5;
        look.align = TextAlign::Left;
        let grid = table.grid();
        let edits = self.can_edit() && own;
        let mut natural = vec![0_f32; grid.columns];
        let mut cells = Vec::new();
        for (row, index, area) in &grid.cells {
            let cell = &table.rows[*row][*index];
            let header = cell.kind == phoenix_doc::Kind::TableHeader;
            let mut look = look.clone();
            if header {
                look.font.weight = FontWeight::MEDIUM;
            }
            if let Some(color) = theme.text_color(cell.props.str("textColor")) {
                look.color = color;
            }
            look.align = match cell.props.str("textAlignment") {
                "center" => TextAlign::Center,
                "right" => TextAlign::Right,
                _ => TextAlign::Left,
            };
            let background = theme
                .background_color(cell.props.str("backgroundColor"))
                .unwrap_or(if header { theme.bg_secondary } else { theme.bg_primary });
            let line = self.line(own.then_some(&cell.id), &cell.text, &look, None, window, cx);
            if area.right - area.left == 1
                && table.widths.get(area.left).copied().flatten().is_none()
            {
                let width = f32::from(line.natural_width(window)) + 19.;
                natural[area.left] = natural[area.left].max(width.ceil());
            }
            cells.push(Cell {
                area: *area,
                child: div().px(px(9.)).py(px(7.)).child(line).into_any_element(),
                background,
                id: cell.id.clone(),
            });
        }
        let room = self.room.borrow().get(id).copied().unwrap_or(crate::view::COLUMN);
        let sizing = self.sizing.as_ref().filter(|(table, ..)| table == id);
        let columns: Vec<(Option<f32>, f32)> = (0..grid.columns)
            .map(|c| {
                let set = sizing.filter(|(_, at, _)| *at == c).map(|(_, _, width)| *width);
                (set.or(table.widths.get(c).copied().flatten()), natural[c])
            })
            .collect();
        let active = self.caret().and_then(|caret| table.place(&caret.block));
        let picked = self.cells.as_ref().filter(|pick| pick.table == *id);
        let reserve = if edits { (HANDLES, BARS) } else { (px(1.), px(0.)) };
        let element = TableGrid {
            id: id.clone(),
            lines: self.lines.clone(),
            columns: share(&columns, f32::from(room)),
            rows: grid.rows,
            cells,
            edge: theme.border_strong,
            accent: theme.accent,
            tint: theme.selection,
            active: active.filter(|_| edits && self.focus.is_focused(window)),
            picked: picked.map(|pick| pick.area(table)),
            before: size(reserve.0, reserve.0),
            after: size(reserve.1, reserve.1),
            fixtures: if edits { self.table_fixtures(id, table, cx) } else { Vec::new() },
        };
        let (rooms, key, notify) = (self.room.clone(), id.clone(), cx.entity_id());
        div()
            .relative()
            .ml(-reserve.0)
            .mt(-reserve.0)
            .mb(-reserve.1)
            .child(
                div()
                    .id(SharedString::from(format!("table-{id}")))
                    .overflow_x_scroll()
                    .child(element),
            )
            .child(
                gpui_kit::canvas(
                    move |bounds, window, cx| {
                        let room = bounds.size.width - reserve.0;
                        if rooms.borrow_mut().insert(key, room) != Some(room) {
                            // It was laid out for a guess.
                            window.on_next_frame(move |_, cx| cx.notify(notify));
                        }
                        let _ = cx;
                    },
                    |_, (), _, _| {},
                )
                .absolute()
                .top_0()
                .left_0()
                .w_full()
                .h_0(),
            )
    }

    /// The handles and bars around the cell under the pointer.
    fn table_fixtures(&self, id: &BlockId, table: &Table, cx: &mut Context<Self>) -> Vec<Fixture> {
        let theme = cx.theme().clone();
        let grid = table.grid();
        let mut out = Vec::new();
        // The rules between columns can be dragged.
        for column in 0..grid.columns {
            let table = id.clone();
            let accent = theme.accent;
            let live = self.sizing.as_ref().is_some_and(|(t, c, _)| t == id && *c == column);
            let child = div()
                .id(SharedString::from(format!("size-{id}-{column}")))
                .size_full()
                .flex()
                .justify_center()
                .cursor_col_resize()
                .group("size")
                .child(
                    div()
                        .w(px(3.))
                        .h_full()
                        .when(live, |this| this.bg(accent))
                        .group_hover("size", move |s| s.bg(accent)),
                )
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                        cx.stop_propagation();
                        window.prevent_default();
                        let tracks = this.lines.tracks(&table);
                        let width = tracks.map(|t| f32::from(t.xs[column + 1] - t.xs[column]));
                        let from = event.position.x;
                        if let Some(width) = width {
                            let table = table.clone();
                            this.begin(Gesture::Column { table, column, from, width }, window, cx);
                        }
                    }),
                );
            out.push(Fixture {
                child: child.into_any_element(),
                at: Box::new(move |tracks| Bounds {
                    origin: point(tracks.xs[column + 1] - px(4.), tracks.ys[0]),
                    size: size(px(7.), *tracks.ys.last().unwrap() - tracks.ys[0]),
                }),
            });
        }
        let carried = match &self.gesture {
            Some(Gesture::Track { table, row, at, .. }) if table == id => Some((*row, *at)),
            Some(_) => return out,
            None => None,
        };
        let over = self.over_cell.as_ref().filter(|(table, ..)| table == id);
        let over = over.map(|(_, row, column)| (*row, *column));
        for by_row in [true, false] {
            let at = carried.filter(|(row, _)| *row == by_row).map(|(_, at)| at);
            let at = at.or(over
                .filter(|_| carried.is_none())
                .map(|(row, column)| if by_row { row } else { column }));
            let count = if by_row { grid.rows } else { grid.columns };
            if let Some(at) = at.filter(|at| *at < count) {
                out.push(self.track_handle(id, by_row, at, carried.is_some(), cx));
            }
        }
        let Some((row, column)) = over.filter(|_| carried.is_none()) else {
            return out;
        };
        for by_row in [true, false] {
            // Only from the last row or column, as the web app has it.
            if (by_row && row + 1 != grid.rows) || (!by_row && column + 1 != grid.columns) {
                continue;
            }
            let table = id.clone();
            let (hover, count) = (theme.bg_active, if by_row { grid.rows } else { grid.columns });
            let label = if by_row { "Add a row" } else { "Add a column" };
            let child = div()
                .id(SharedString::from(format!("add-{by_row}-{id}")))
                .role(gpui_kit::Role::Button)
                .aria_label(label)
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .bg(theme.bg_hover)
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .child(icon("Plus").size(px(14.)).color(theme.text_tertiary))
                .on_mouse_down(MouseButton::Left, |_, window, cx| {
                    window.prevent_default();
                    cx.stop_propagation();
                })
                .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                    this.add_track(&table, by_row, count, cx);
                }));
            out.push(Fixture {
                child: child.into_any_element(),
                at: Box::new(move |tracks| {
                    let all = tracks.bounds().unwrap_or_default();
                    if by_row {
                        Bounds {
                            origin: point(all.left(), all.bottom() + px(4.)),
                            size: size(all.size.width, px(16.)),
                        }
                    } else {
                        Bounds {
                            origin: point(all.right() + px(4.), all.top()),
                            size: size(px(16.), all.size.height),
                        }
                    }
                }),
            });
        }
        if let Some((_, _, area)) = grid.at(row, column) {
            let table = id.clone();
            let hover = theme.text_secondary;
            let child = div()
                .id(SharedString::from(format!("cell-menu-{id}")))
                .role(gpui_kit::Role::Button)
                .aria_label("Cell options")
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .border_1()
                .border_color(theme.border_strong)
                .bg(theme.bg_primary)
                .cursor_pointer()
                .text_color(theme.text_tertiary)
                .hover(move |s| s.text_color(hover))
                .child(icon("ChevronDown").size(px(10.)))
                .on_mouse_down(MouseButton::Left, |_, window, cx| {
                    window.prevent_default();
                    cx.stop_propagation();
                })
                .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                    let place = Place::at(event.position() + point(px(0.), px(8.)));
                    this.open_cell_menu(table.clone(), (row, column), place, window, cx);
                }));
            out.push(Fixture {
                child: child.into_any_element(),
                at: Box::new(move |tracks| {
                    let area = area_of(tracks, area);
                    Bounds {
                        origin: point(area.right() - px(20.), area.top() + px(3.)),
                        size: size(px(16.), px(16.)),
                    }
                }),
            });
        }
        out
    }

    fn track_handle(
        &self,
        id: &BlockId,
        by_row: bool,
        at: usize,
        carried: bool,
        cx: &mut Context<Self>,
    ) -> Fixture {
        let theme = cx.theme();
        let table = id.clone();
        let hover = theme.text_secondary;
        let (fill, ink, edge) = if carried {
            (theme.accent, Hsla::white(), theme.accent)
        } else {
            (theme.bg_primary, theme.text_tertiary, theme.border_strong)
        };
        let child = div()
            .id(SharedString::from(format!("track-{by_row}-{id}")))
            .role(gpui_kit::Role::Button)
            .aria_label(if by_row { "Row options" } else { "Column options" })
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(4.))
            .border_1()
            .border_color(edge)
            .bg(fill)
            .text_color(ink)
            .when(!carried, |this| this.cursor_grab().hover(move |s| s.text_color(hover)))
            .children(
                phoenix_ui::Icon::lucide(if by_row { "grip-vertical" } else { "grip-horizontal" })
                    .map(|icon| icon.size(px(12.))),
            )
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    window.prevent_default();
                    let gesture = Gesture::Track {
                        table: table.clone(),
                        row: by_row,
                        at,
                        from: event.position,
                        going: false,
                        to: None,
                    };
                    this.begin(gesture, window, cx);
                }),
            );
        Fixture {
            child: child.into_any_element(),
            at: Box::new(move |tracks| {
                let (own, x, y) = if by_row {
                    let middle = (tracks.ys[at] + tracks.ys[at + 1]) / 2.;
                    (size(px(14.), px(22.)), tracks.xs[0], middle)
                } else {
                    let middle = (tracks.xs[at] + tracks.xs[at + 1]) / 2.;
                    (size(px(22.), px(14.)), middle, tracks.ys[0])
                };
                Bounds { origin: point(x - own.width / 2., y - own.height / 2.), size: own }
            }),
        }
    }

    pub(crate) fn track_near(
        &self,
        table: &BlockId,
        row: bool,
        at: Point<Pixels>,
    ) -> Option<usize> {
        let (y, x) = self.lines.tracks(table)?.cell(at);
        Some(if row { y } else { x })
    }

    /// Where a dragged row or column would land.
    pub(crate) fn track_edge(
        &self,
        table: &BlockId,
        row: bool,
        at: usize,
        after: bool,
    ) -> Option<Bounds<Pixels>> {
        let tracks = self.lines.tracks(table)?;
        let all = tracks.bounds()?;
        let ix = at + usize::from(after);
        Some(if row {
            let y = *tracks.ys.get(ix)? - px(1.5);
            Bounds { origin: point(all.left(), y), size: size(all.size.width, px(2.)) }
        } else {
            let x = *tracks.xs.get(ix)? - px(1.5);
            Bounds { origin: point(x, all.top()), size: size(px(2.), all.size.height) }
        })
    }

    /// Follows the pointer from cell to cell. The bars beside a table count as its last ones.
    pub(crate) fn hover_cell(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        let over = self.lines.each_tracks().into_iter().find_map(|(id, tracks)| {
            let all = tracks.bounds()?;
            let reach = Bounds::from_corners(
                all.origin - point(px(10.), px(10.)),
                point(all.right() + BARS + px(4.), all.bottom() + BARS + px(4.)),
            );
            let (row, column) = tracks.cell(at);
            reach.contains(&at).then_some((id, row, column))
        });
        if self.over_cell != over {
            self.over_cell = over;
            cx.notify();
        }
    }

    pub(crate) fn pick_cells(
        &mut self,
        table: BlockId,
        from: (usize, usize),
        to: (usize, usize),
        cx: &mut Context<Self>,
    ) {
        let pick = CellPick { table, from, to };
        if self.cells.as_ref() == Some(&pick) {
            return;
        }
        self.drop_picks(cx);
        self.close_popups(cx);
        self.composing = None;
        self.selection = None;
        self.cells = Some(pick);
        cx.notify();
    }

    /// The table with cells picked, those cells, and what area they cover.
    fn picked_cells(&self) -> Option<(BlockId, Vec<BlockId>, Rect)> {
        let pick = self.cells.as_ref()?;
        let block = self.block(&pick.table)?;
        let table = block.table.as_ref()?;
        let area = pick.area(table);
        let grid = table.grid();
        let within = grid.cells.iter().filter(|(_, _, cell)| area.contains(cell.top, cell.left));
        let ids = within.map(|(row, index, _)| table.rows[*row][*index].id.clone()).collect();
        Some((pick.table.clone(), ids, area))
    }

    pub(crate) fn clear_picked_cells(&mut self, cx: &mut Context<Self>) -> bool {
        let Some((_, ids, _)) = self.picked_cells() else {
            return false;
        };
        if self.can_edit() {
            self.change(cx, |doc| {
                doc.end_undo_group();
                doc.clear_cells(&ids);
            });
        }
        true
    }

    /// Steps the picked cells, or lets go of them for a caret in the one the key leads to.
    pub(crate) fn step_cells(
        &mut self,
        (down, right): (isize, isize),
        extend: bool,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(pick) = self.cells.clone() else {
            return false;
        };
        let Some(block) = self.block(&pick.table) else {
            return false;
        };
        let Some(grid) = block.table.as_ref().map(|table| table.grid()) else {
            return false;
        };
        let go = |at: usize, by: isize, count: usize| {
            at.saturating_add_signed(by).min(count.saturating_sub(1))
        };
        let to = (go(pick.to.0, down, grid.rows), go(pick.to.1, right, grid.columns));
        if extend {
            self.pick_cells(pick.table, pick.from, to, cx);
        } else {
            self.caret_in_cell(&pick.table, to, cx);
        }
        true
    }

    fn caret_in_cell(&mut self, table: &BlockId, at: (usize, usize), cx: &mut Context<Self>) {
        let cell = self.block(table).and_then(|block| {
            block.table.as_ref()?.cell(at.0, at.1).map(|cell| (cell.id.clone(), cell.text.len()))
        });
        if let Some((block, offset)) = cell {
            self.place_caret(Caret { block, offset }, cx);
        }
    }

    /// The table a cell is in, and the cell's place in it.
    pub(crate) fn cell_place(&self, id: &str) -> Option<(BlockId, Arc<Block>, Rect)> {
        let table = self.doc.as_ref()?.table_of(id)?;
        let block = self.block(&table)?;
        let area = block.table.as_ref()?.place(id)?;
        Some((table, block, area))
    }

    /// The text above or below a cell in its column. `None` at the table's edge.
    pub(crate) fn cell_beside(&self, id: &str, down: bool) -> Option<BlockId> {
        let (_, block, area) = self.cell_place(id)?;
        let table = block.table.as_ref()?;
        let row = if down { area.bottom } else { area.top.checked_sub(1)? };
        table.cell(row, area.left).map(|cell| cell.id.clone())
    }

    /// Tab in a table: on to the next cell, past the last to a new row. True if the caret is in one.
    pub(crate) fn tab_cell(&mut self, back: bool, cx: &mut Context<Self>) -> bool {
        let at = self.cells.as_ref().map(|pick| (pick.table.clone(), pick.to));
        let at = at.or_else(|| {
            let (table, _, area) = self.cell_place(&self.caret()?.block)?;
            Some((table, (area.top, area.left)))
        });
        let Some((table, (row, column))) = at else {
            return false;
        };
        let Some(block) = self.block(&table) else {
            return false;
        };
        let Some(grid) = block.table.as_ref().map(|table| table.grid()) else {
            return false;
        };
        let here = grid.at(row, column).map(|(row, index, _)| (row, index));
        let ix = grid.cells.iter().position(|(row, index, _)| Some((*row, *index)) == here);
        let ix = ix.unwrap_or(0);
        if back && ix == 0 {
            // Nothing before it, so the table itself moves out.
            self.nest(&[table], true, cx);
            return true;
        }
        let next = if back { ix - 1 } else { ix + 1 };
        match grid.cells.get(next) {
            Some((_, _, area)) => {
                let cell = block.table.as_ref().and_then(|t| t.cell(area.top, area.left));
                if let Some(cell) = cell {
                    let anchor = Caret { block: cell.id.clone(), offset: 0 };
                    let head = Caret { block: cell.id.clone(), offset: cell.text.len() };
                    self.select(crate::editor::Selection { anchor, head }, cx);
                }
            }
            None if self.can_edit() => {
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    doc.insert_row(&table, grid.rows)
                });
                self.caret_in_cell(&table, (grid.rows, 0), cx);
            }
            None => {}
        }
        true
    }

    fn add_track(&mut self, table: &BlockId, row: bool, at: usize, cx: &mut Context<Self>) {
        let place = self.caret().and_then(|caret| self.cell_place(&caret.block));
        let place =
            place.filter(|(own, ..)| own == table).map(|(_, _, area)| (area.top, area.left));
        self.change(cx, |doc| {
            doc.end_undo_group();
            if row { doc.insert_row(table, at) } else { doc.insert_column(table, at) }
        });
        let (r, c) = place.unwrap_or((0, 0));
        self.caret_in_cell(table, if row { (at, c) } else { (r, at) }, cx);
    }

    pub(crate) fn move_track(
        &mut self,
        table: &BlockId,
        row: bool,
        from: usize,
        to: usize,
        cx: &mut Context<Self>,
    ) {
        let selection = self.selection.clone();
        self.change(cx, |doc| {
            doc.end_undo_group();
            if row { doc.move_row(table, from, to) } else { doc.move_column(table, from, to) }
        });
        self.keep(selection, cx);
    }

    /// The menu of a row's or a column's handle.
    pub(crate) fn open_track_menu(
        &mut self,
        table: BlockId,
        row: bool,
        at: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(block) = self.block(&table) else {
            return;
        };
        let Some(own) = block.table.clone() else {
            return;
        };
        let grid = own.grid();
        let count = if row { grid.rows } else { grid.columns };
        let from = if row { (at, 0) } else { (0, at) };
        let to = if row {
            (at, grid.columns.saturating_sub(1))
        } else {
            (grid.rows.saturating_sub(1), at)
        };
        self.pick_cells(table.clone(), from, to, cx);
        let ids = self.picked_cells().map(|(_, ids, _)| ids).unwrap_or_default();
        let colors = self.cell_colors(&ids);
        let header = if row { own.header_rows > 0 } else { own.header_cols > 0 };
        let this = cx.weak_entity();
        let act = |run: fn(&mut Self, &BlockId, bool, usize, &mut Context<Self>)| {
            let table = table.clone();
            does(&this, move |this, _, cx| run(this, &table, row, at, cx))
        };
        let (above, below) =
            if row { ("Insert above", "Insert below") } else { ("Insert left", "Insert right") };
        let place = self.pointer;
        Menu::show(Place::at(place + point(px(0.), px(12.))), window, cx, |menu| {
            menu.item(
                if row { "ArrowUp" } else { "ArrowLeft" },
                above,
                act(|this, table, row, at, cx| this.add_track(table, row, at, cx)),
            )
            .item(
                if row { "ArrowDown" } else { "ArrowRight" },
                below,
                act(|this, table, row, at, cx| this.add_track(table, row, at + 1, cx)),
            )
            .rule()
            .when(at == 0, |menu| {
                menu.item(
                    if row { "PanelTop" } else { "PanelLeft" },
                    if row { "Header row" } else { "Header column" },
                    act(|this, table, row, _, cx| this.toggle_header(table, row, cx)),
                )
                .checked(header)
            })
            .submenu("Palette", "Color", color_menu(&this, Colors::Cells(ids.clone()), colors))
            .item("SquareSlash", "Clear contents", {
                does(&this, move |this, _, cx| {
                    this.change(cx, |doc| {
                        doc.end_undo_group();
                        doc.clear_cells(&ids);
                    })
                })
            })
            .when(count > 1, |menu| {
                menu.rule()
                    .item(
                        "Trash2",
                        if row { "Delete row" } else { "Delete column" },
                        act(|this, table, row, at, cx| {
                            this.cells = None;
                            this.change(cx, |doc| {
                                doc.end_undo_group();
                                if row {
                                    doc.remove_row(table, at)
                                } else {
                                    doc.remove_column(table, at)
                                }
                            });
                            this.caret_in_cell(
                                table,
                                if row {
                                    (at.saturating_sub(1), 0)
                                } else {
                                    (0, at.saturating_sub(1))
                                },
                                cx,
                            );
                        }),
                    )
                    .danger()
            })
        });
    }

    pub(crate) fn toggle_header(&mut self, id: &BlockId, row: bool, cx: &mut Context<Self>) {
        let Some(table) = self.block(id).and_then(|block| block.table.clone()) else {
            return;
        };
        let flip = |on: usize| usize::from(on == 0);
        let (rows, columns) = match row {
            true => (flip(table.header_rows), table.header_cols),
            false => (table.header_rows, flip(table.header_cols)),
        };
        self.change(cx, |doc| {
            doc.end_undo_group();
            doc.set_table_headers(id, rows, columns)
        });
    }

    /// The colours cells have in common.
    fn cell_colors(&self, ids: &[BlockId]) -> (String, String) {
        let cells: Vec<_> = ids.iter().filter_map(|id| self.block(id)).collect();
        let same = |name: &str| {
            let mut all = cells.iter().map(|cell| cell.props.str_or(name, "default"));
            let first = all.next().unwrap_or("default").to_string();
            if all.all(|color| color == first) { first } else { String::new() }
        };
        (same("textColor"), same("backgroundColor"))
    }

    fn open_cell_menu(
        &mut self,
        table: BlockId,
        at: (usize, usize),
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // The cells already picked, if it's one of those.
        let within =
            self.picked_cells().filter(|(own, _, area)| *own == table && area.contains(at.0, at.1));
        let (ids, area) = match within {
            Some((_, ids, area)) => (ids, area),
            None => {
                let Some(own) = self.block(&table).and_then(|block| block.table.clone()) else {
                    return;
                };
                let (Some(cell), Some((_, _, area))) =
                    (own.cell(at.0, at.1), own.grid().at(at.0, at.1))
                else {
                    return;
                };
                (vec![cell.id.clone()], area)
            }
        };
        let merged = ids.len() == 1 && (area.bottom - area.top > 1 || area.right - area.left > 1);
        let many = ids.len() > 1;
        let colors = self.cell_colors(&ids);
        let this = cx.weak_entity();
        let (joined, split) = (table.clone(), table);
        Menu::show(place, window, cx, |menu| {
            menu.submenu("Palette", "Color", color_menu(&this, Colors::Cells(ids.clone()), colors))
                .when(many, |menu| {
                    menu.item(
                        "SplitSquareVertical",
                        "Merge cells",
                        does(&this, move |this, _, cx| {
                            this.change(cx, |doc| {
                                doc.end_undo_group();
                                doc.merge_cells(&joined, area)
                            });
                            this.caret_in_cell(&joined, (area.top, area.left), cx);
                        }),
                    )
                })
                .when(merged, |menu| {
                    menu.item(
                        "SplitSquareVertical",
                        "Split cell",
                        does(&this, move |this, _, cx| {
                            this.change(cx, |doc| {
                                doc.end_undo_group();
                                doc.split_cell(&split, area.top, area.left)
                            });
                        }),
                    )
                })
                .item(
                    "SquareSlash",
                    "Clear contents",
                    does(&this, move |this, _, cx| {
                        this.change(cx, |doc| {
                            doc.end_undo_group();
                            doc.clear_cells(&ids);
                        });
                    }),
                )
        });
    }

    /// Picked cells as a table of their own, and as lines with tabs for a spreadsheet.
    pub(crate) fn copy_cells(&mut self, cut: bool, cx: &mut Context<Self>) -> bool {
        let Some((id, _, area)) = self.picked_cells() else {
            return false;
        };
        let Some(table) = self.block(&id).and_then(|block| block.table.clone()) else {
            return false;
        };
        let text: Vec<String> = (area.top..area.bottom)
            .map(|row| {
                let cells = (area.left..area.right).map(|column| {
                    let own = table.grid().at(row, column).map(|(.., own)| own);
                    let first = own.is_some_and(|own| (own.top, own.left) == (row, column));
                    let cell = table.cell(row, column).filter(|_| first);
                    let text = cell.map(|cell| cell.text.readable(0..cell.text.len()));
                    text.unwrap_or_default().replace(['\n', '\t'], " ")
                });
                cells.collect::<Vec<_>>().join("\t")
            })
            .collect();
        cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(text.join("\n")));
        if cut {
            self.clear_picked_cells(cx);
        }
        true
    }

    /// Rows and columns from a spreadsheet fill the cells from the caret on, adding what's missing.
    /// Elsewhere they become a table.
    pub(crate) fn paste_cells(&mut self, text: &str, cx: &mut Context<Self>) -> bool {
        let at = self.cells.as_ref().map(|pick| {
            (pick.table.clone(), (pick.from.0.min(pick.to.0), pick.from.1.min(pick.to.1)))
        });
        let at = at.or_else(|| {
            let (table, _, area) = self.cell_place(&self.caret()?.block)?;
            Some((table, (area.top, area.left)))
        });
        let grid = grid_from_text(text);
        let Some((table, (top, left))) = at else {
            let caret = self.caret().filter(|caret| caret.block.as_ref() != crate::editor::TITLE);
            let code = |id: &str| self.block(id).is_some_and(|block| block.kind.is_code());
            let (Some(rows), Some(caret)) = (grid, caret.filter(|caret| !code(&caret.block)))
            else {
                return false;
            };
            self.put(&caret.block, phoenix_doc::NewBlock::table(&rows, 1), cx);
            return true;
        };
        let rows = match grid {
            Some(rows) => rows,
            // One value goes in every cell picked.
            None if self.cells.is_some() => {
                let Some((_, ids, _)) = self.picked_cells() else {
                    return false;
                };
                let text = text.trim_end_matches('\n');
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    doc.clear_cells(&ids);
                    for id in &ids {
                        doc.insert_text(id, 0, text, None);
                    }
                });
                return true;
            }
            None => return false,
        };
        if !self.can_edit() {
            return true;
        }
        let Some(own) = self.block(&table).and_then(|block| block.table.clone()) else {
            return false;
        };
        let grid = own.grid();
        let wide = rows.iter().map(Vec::len).max().unwrap_or(0);
        self.change(cx, |doc| {
            doc.end_undo_group();
            for at in grid.rows..top + rows.len() {
                doc.insert_row(&table, at);
            }
            for at in grid.columns..left + wide {
                doc.insert_column(&table, at);
            }
            let Some(now) = doc.block(&table).and_then(|block| block.table.clone()) else {
                return;
            };
            for (r, row) in rows.iter().enumerate() {
                for (c, text) in row.iter().enumerate() {
                    if let Some(cell) = now.cell(top + r, left + c) {
                        doc.clear_cells(std::slice::from_ref(&cell.id));
                        doc.insert_text(&cell.id, 0, text, None);
                    }
                }
            }
        });
        let end = (top + rows.len() - 1, left + wide.saturating_sub(1));
        self.pick_cells(table, (top, left), end, cx);
        true
    }
}

/// Text from a spreadsheet as rows of cells. `None` if it isn't that.
fn grid_from_text(text: &str) -> Option<Vec<Vec<String>>> {
    let text = text.trim_end_matches('\n');
    if !text.contains('\t') || !text.contains('\n') {
        return None;
    }
    let rows: Vec<Vec<String>> = parse_tabs(text);
    let width = rows.iter().map(Vec::len).max()?;
    let full = rows.iter().filter(|row| row.len() == width).count();
    // A spreadsheet's range is rectangular; text that merely has a tab in it isn't.
    (width >= 2 && rows.len() >= 2 && full * 5 >= rows.len() * 4).then_some(rows)
}

/// Cells apart by tabs, with quotes around those that hold tabs or lines of their own.
fn parse_tabs(text: &str) -> Vec<Vec<String>> {
    let mut rows = vec![vec![String::new()]];
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let cell = rows.last_mut().unwrap().last_mut().unwrap();
        match c {
            '"' if quoted && chars.next_if_eq(&'"').is_some() => cell.push('"'),
            '"' if quoted => quoted = false,
            '"' if cell.is_empty() => quoted = true,
            '\t' if !quoted => rows.last_mut().unwrap().push(String::new()),
            '\n' if !quoted => rows.push(vec![String::new()]),
            c => cell.push(c),
        }
    }
    rows.iter_mut().flatten().for_each(|cell| *cell = cell.trim().to_string());
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_out_the_room() {
        let widths = |columns: &[(Option<f32>, f32)], room| -> Vec<f32> {
            share(columns, room).into_iter().map(f32::from).collect()
        };
        assert_eq!(widths(&[(None, 50.), (None, 200.)], 700.), [120., 200.]);
        // 320 and 620 don't fit, so each gives up a share of what it has over the least.
        assert_eq!(widths(&[(None, 320.), (None, 620.)], 700.), [251., 449.]);
        // A width someone set stands, and the table scrolls if it has to.
        assert_eq!(widths(&[(Some(600.), 0.), (None, 900.)], 700.), [600., 120.]);
    }

    #[test]
    fn tells_a_spreadsheet_from_text() {
        let rows = grid_from_text("a\tb\n1\t\"two\nlines\"\n").unwrap();
        assert_eq!(rows, [["a", "b"], ["1", "two\nlines"]]);
        assert!(grid_from_text("just\ta tab").is_none());
        assert!(grid_from_text("one\ntwo\n\tthree\nfour\nfive").is_none());
    }
}
