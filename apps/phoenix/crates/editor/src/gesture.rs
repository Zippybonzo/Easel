//! What the pointer is doing with a button held: selecting text, blocks or cells, or carrying
//! something.

use crate::edit::word_at;
use crate::editor::{Caret, Editor, EditorEvent, Selection, TITLE};
use gpui_kit::{
    App, Bounds, Context, MouseDownEvent, MouseUpEvent, Pixels, Point, Window, fill, point, px,
};
use phoenix_doc::{BlockId, Drop};
use phoenix_ui::ActiveTheme;
use std::ops::Range;
use std::time::Duration;

/// How far a press moves before it's a drag.
const SLOP: Pixels = px(4.);
/// How close to the edge a drag scrolls the page.
const EDGE: Pixels = px(48.);
const FASTEST: f32 = 20.;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Grain {
    Character,
    Word,
    Block,
}

#[derive(Clone, Debug)]
pub(crate) enum Gesture {
    Text {
        from: Selection,
        grain: Grain,
    },
    /// A box drawn from empty space, picking the blocks it touches.
    Marquee {
        from: Point<Pixels>,
        scrolled: Pixels,
        going: bool,
        nearest: Option<BlockId>,
    },
    /// Blocks held by their handle.
    Carry {
        ids: Vec<BlockId>,
        from: Point<Pixels>,
        going: bool,
        over: Option<(Drop, Bounds<Pixels>)>,
    },
    /// The edge of a table's column.
    Column {
        table: BlockId,
        column: usize,
        from: Pixels,
        width: f32,
    },
    /// A table's row or column held by its handle.
    Track {
        table: BlockId,
        row: bool,
        at: usize,
        from: Point<Pixels>,
        going: bool,
        to: Option<usize>,
    },
    /// The edge of a picture or an embed.
    Resize {
        block: BlockId,
        edge: Edge,
        /// Both sides move at once when it's in the middle of the page.
        centered: bool,
        from: Point<Pixels>,
        start: f32,
        now: f32,
        most: f32,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Edge {
    Left,
    Right,
    Bottom,
}

impl Editor {
    pub(crate) fn begin(&mut self, gesture: Gesture, window: &Window, cx: &mut Context<Self>) {
        self.gesture = Some(gesture);
        self.scroll_while_dragging(window, cx);
        cx.notify();
    }

    pub(crate) fn press(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        window.focus(&self.focus, cx);
        window.prevent_default();
        self.close_popups(cx);
        self.pointer = event.position;
        self.stir(cx);
        let within = self.lines.within(event.position);
        if within.is_none() && !event.modifiers.shift && event.click_count == 1 {
            // Not on any text. A drag from here draws a box; a click finds the nearest line.
            let nearest = self.block_near(event.position).map(|(id, _)| id);
            let scrolled = self.scrolled();
            let gesture =
                Gesture::Marquee { from: event.position, scrolled, going: false, nearest };
            self.drop_picks(cx);
            return self.begin(gesture, window, cx);
        }
        let Some((block, offset)) = within.or_else(|| self.lines.hit(event.position)) else {
            return;
        };
        if event.modifiers.shift
            && let Some((from, _)) = self.pick_ends.clone()
        {
            let to = self.outer(&block);
            return self.pick_between(&from, &to, cx);
        }
        self.drop_picks(cx);
        self.cells = None;
        let head = Caret { block, offset };
        let grain = match event.click_count {
            1 => Grain::Character,
            2 => Grain::Word,
            _ => Grain::Block,
        };
        if event.modifiers.shift
            && let Some(selection) = &self.selection
        {
            let anchor = selection.anchor.clone();
            let from = Selection { anchor: anchor.clone(), head: anchor };
            self.begin(Gesture::Text { from, grain: Grain::Character }, window, cx);
            return self.drag_to(event.position, cx);
        }
        let selection = self.grown(&head, grain);
        self.goal = None;
        self.begin(Gesture::Text { from: selection.clone(), grain }, window, cx);
        self.select(selection, cx);
        self.reveal = false;
    }

    /// A caret widened to its word or its block.
    fn grown(&self, at: &Caret, grain: Grain) -> Selection {
        let range = match (grain, self.text_of(&at.block)) {
            (Grain::Word, Some(text)) => word_at(&text, at.offset),
            (Grain::Block, Some(text)) => 0..text.len(),
            _ => at.offset..at.offset,
        };
        Selection {
            anchor: Caret { block: at.block.clone(), offset: range.start },
            head: Caret { block: at.block.clone(), offset: range.end },
        }
    }

    /// How far down the page has been scrolled.
    fn scrolled(&self) -> Pixels {
        -self.list.scroll_px_offset_for_scrollbar().y
    }

    pub(crate) fn drag_to(&mut self, position: Point<Pixels>, cx: &mut Context<Self>) {
        self.pointer = position;
        let Some(mut gesture) = self.gesture.take() else {
            return;
        };
        let far = |from: Point<Pixels>| {
            let moved = position - from;
            moved.x.abs().max(moved.y.abs()) >= SLOP
        };
        match &mut gesture {
            Gesture::Text { from, grain } => self.drag_text(&from.clone(), *grain, position, cx),
            Gesture::Marquee { from, scrolled, going, nearest } => {
                *going |= far(*from);
                if *going {
                    let start = point(from.x, from.y - (self.scrolled() - *scrolled));
                    let ids = self.touched(start, position, nearest.as_ref());
                    let ends = ids.first().cloned().zip(ids.last().cloned());
                    self.pick_blocks(ids, cx);
                    self.pick_ends = ends;
                    cx.notify();
                }
            }
            Gesture::Carry { ids, from, going, over } => {
                *going |= far(*from);
                if *going {
                    *over = self.drop_at(ids, position, cx);
                    cx.notify();
                }
            }
            Gesture::Column { table, column, from, width } => {
                let width = (*width + f32::from(position.x - *from)).max(crate::tables::NARROWEST);
                self.sizing = Some((table.clone(), *column, width.round()));
                cx.notify();
            }
            Gesture::Track { table, row, at, from, going, to } => {
                *going |= far(*from);
                if *going {
                    *to = self.track_near(table, *row, position).filter(|to| to != at);
                    cx.notify();
                }
            }
            Gesture::Resize { edge, centered, from, start, now, most, .. } => {
                let (across, down) =
                    (f32::from(position.x - from.x), f32::from(position.y - from.y));
                let twice = if *centered { 2. } else { 1. };
                *now = match edge {
                    Edge::Left => (*start - across * twice).min(*most).max(64.),
                    Edge::Right => (*start + across * twice).min(*most).max(64.),
                    Edge::Bottom => (*start + down).clamp(80., 2000.),
                }
                .round();
                self.list.remeasure();
                cx.notify();
            }
        }
        self.gesture = Some(gesture);
    }

    fn drag_text(
        &mut self,
        from: &Selection,
        grain: Grain,
        position: Point<Pixels>,
        cx: &mut Context<Self>,
    ) {
        let Some((mut block, mut offset)) = self.lines.hit(position) else {
            return;
        };
        let start = &from.anchor.block;
        if start.as_ref() == TITLE && block != *start {
            (block, offset) = (start.clone(), self.title.len());
        }
        if block != *start {
            let cell = |id: &BlockId| self.doc.as_ref().and_then(|doc| doc.table_of(id));
            let place = |table: &BlockId, id: &str| {
                let area = self.block(table)?.table.as_ref()?.place(id)?;
                Some((area.top, area.left))
            };
            if let (Some(a), Some(b)) = (cell(start), cell(&block))
                && a == b
                && let (Some(from), Some(to)) = (place(&a, start), place(&a, &block))
            {
                return self.pick_cells(a, from, to, cx);
            }
            // Out of the block it began in: whole blocks from here on.
            let to = if block.as_ref() == TITLE {
                self.rows.flat.first().map(|flat| flat.id.clone())
            } else {
                Some(self.outer(&block))
            };
            let from = self.outer(start);
            if let Some(to) = to {
                self.pick_between(&from, &to, cx);
            }
            return;
        }
        let to = self.grown(&Caret { block, offset }, grain);
        let next = if to.anchor.offset < from.anchor.offset {
            Selection { anchor: from.head.clone(), head: to.anchor }
        } else {
            Selection { anchor: from.anchor.clone(), head: to.head }
        };
        if self.selection.as_ref() != Some(&next) {
            self.drop_picks(cx);
            self.cells = None;
            self.select(next, cx);
            self.reveal = false;
        }
    }

    /// The blocks a box touches. Those scrolled out of sight count by where they are in the page.
    fn touched(
        &self,
        from: Point<Pixels>,
        to: Point<Pixels>,
        nearest: Option<&BlockId>,
    ) -> Vec<BlockId> {
        let area = Bounds::from_corners(
            point(from.x.min(to.x), from.y.min(to.y)),
            point(from.x.max(to.x), from.y.max(to.y)),
        );
        let seen = self.lines.blocks();
        let mut touched: Vec<usize> = seen
            .iter()
            .filter(|(_, bounds)| bounds.intersects(&area))
            .filter_map(|(id, _)| self.rows.at.get(id).copied())
            .collect();
        let hidden = |at: &usize| !seen.iter().any(|(id, _)| *id == self.rows.flat[*at].id);
        let start = nearest.and_then(|id| self.rows.at.get(id)).copied();
        if let Some(start) = start.filter(hidden) {
            let ends = touched.iter().min().copied().zip(touched.iter().max().copied());
            if let Some((first, last)) = ends {
                touched.extend((start.min(first)..=start.max(last)).filter(hidden));
            }
        }
        touched.sort_unstable();
        touched.dedup();
        // A box around some of a list's items hasn't got hold of what they're nested in, unless it
        // began beside it.
        self.rows.outermost(touched.into_iter())
    }

    pub(crate) fn release(
        &mut self,
        event: &MouseUpEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.autoscroll = gpui_kit::Task::ready(());
        let Some(gesture) = self.gesture.take() else {
            return;
        };
        cx.notify();
        match gesture {
            Gesture::Text { .. } => {
                if self.has_range() || event.click_count != 1 || !self.picked.is_empty() {
                    return;
                }
                if !self.open_atom(event.position, window, cx)
                    && let Some(target) = self.link_under(event.position)
                {
                    cx.emit(target);
                }
            }
            Gesture::Marquee { going: false, nearest, .. } => {
                let area = nearest.as_ref().and_then(|id| self.lines.block(id));
                let on = nearest.filter(|_| area.is_some_and(|a| a.contains(&event.position)));
                let bare = |block: &std::sync::Arc<phoenix_doc::Block>| {
                    !block.kind.has_text() && block.table.is_none() && block.children.is_empty()
                };
                if let Some(id) = on.filter(|id| self.block(id).as_ref().is_some_and(bare)) {
                    self.pick_between(&id, &id, cx);
                } else if let Some((block, offset)) = self.lines.hit(event.position) {
                    self.goal = None;
                    self.place_caret(Caret { block, offset }, cx);
                    self.reveal = false;
                }
            }
            Gesture::Carry { ids, going: false, .. } => self.open_block_menu(ids, window, cx),
            Gesture::Carry { ids, over: Some((to, _)), .. } => self.move_to_drop(&ids, &to, cx),
            Gesture::Column { table, column, .. } => {
                if let Some((_, _, width)) = self.sizing.take() {
                    self.change(cx, |doc| {
                        doc.end_undo_group();
                        doc.set_column_width(&table, column, Some(width))
                    });
                }
            }
            Gesture::Track { table, row, at, going: false, .. } => {
                self.open_track_menu(table, row, at, window, cx);
            }
            Gesture::Track { table, row, at, to: Some(to), .. } => {
                self.move_track(&table, row, at, to, cx);
            }
            Gesture::Resize { block, edge, start, now, .. } if start != now => {
                let prop = if edge == Edge::Bottom { "height" } else { "previewWidth" };
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    doc.set_prop(&block, prop, now);
                });
            }
            _ => {}
        }
    }

    fn link_under(&self, at: Point<Pixels>) -> Option<EditorEvent> {
        let (block, _) = self.lines.within(at)?;
        let (bounds, shaped) = self.lines.get(&block)?;
        let text = self.text_of(&block)?;
        let under = |range: &Range<usize>| {
            shaped
                .boxes(range.clone(), false, bounds.size.width)
                .iter()
                .any(|area| area.contains(&(at - bounds.origin)))
        };
        if let Some(atom) = text.atoms.iter().find(|atom| under(&atom.range)) {
            return match atom.props.str("kind") {
                "page" => Some(EditorEvent::OpenPage(atom.props.str("id").to_string().into())),
                "link" => Some(EditorEvent::OpenUrl(atom.props.str("url").to_string().into())),
                _ => None,
            };
        }
        let span = text.spans.iter().find(|s| s.marks.link.is_some() && under(&s.range))?;
        Some(EditorEvent::OpenUrl(span.marks.link.as_deref()?.to_string().into()))
    }

    /// Keeps the page moving while something is dragged near its edge.
    fn scroll_while_dragging(&mut self, window: &Window, cx: &mut Context<Self>) {
        self.autoscroll = cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(16)).await;
                let going = this.update(cx, |this, cx| {
                    let still = match &this.gesture {
                        None => return false,
                        Some(Gesture::Marquee { going, .. } | Gesture::Carry { going, .. }) => {
                            !going
                        }
                        Some(Gesture::Column { .. } | Gesture::Resize { .. }) => true,
                        Some(_) => false,
                    };
                    let view = this.list.viewport_bounds();
                    let y = this.pointer.y;
                    let into = (y - (view.bottom() - EDGE)).max(px(0.))
                        - (view.top() + EDGE - y).max(px(0.));
                    if still || into == px(0.) {
                        return true;
                    }
                    let by = (into / EDGE).clamp(-1., 1.) * FASTEST;
                    this.list.scroll_by(px(by));
                    this.drag_to(this.pointer, cx);
                    cx.notify();
                    true
                });
                if !matches!(going, Ok(true)) {
                    break;
                }
            }
        });
    }

    /// The box being drawn, or the line where something would land.
    pub(crate) fn paint_gesture(&self, page: Bounds<Pixels>, window: &mut Window, cx: &App) {
        let theme = cx.theme();
        match &self.gesture {
            Some(Gesture::Marquee { from, scrolled, going: true, .. }) => {
                let start = point(from.x, from.y - (self.scrolled() - *scrolled));
                let end = self.pointer;
                let area = Bounds::from_corners(
                    point(start.x.min(end.x), start.y.min(end.y)),
                    point(start.x.max(end.x), start.y.max(end.y)),
                )
                .intersect(&page);
                window.paint_quad(gpui_kit::quad(
                    area,
                    px(2.),
                    theme.accent.opacity(0.08),
                    px(1.),
                    theme.accent.opacity(0.4),
                    Default::default(),
                ));
            }
            Some(Gesture::Carry { going: true, over: Some((_, line)), .. }) => {
                window.paint_quad(fill(*line, theme.accent.opacity(0.5)).corner_radii(px(3.)));
            }
            Some(Gesture::Track { table, row, going: true, at, to: Some(to), .. }) => {
                if let Some(line) = self.track_edge(table, *row, *to, to > at) {
                    window.paint_quad(fill(line, theme.accent));
                }
            }
            _ => {}
        }
    }
}
