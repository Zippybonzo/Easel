//! One block's text: wrapped, styled, with the selection and caret drawn in it.

use crate::math::Math;
use crate::tables::Tracks;
use gpui_kit::{
    App, Bounds, CursorStyle, Element, ElementId, GlobalElementId, Hitbox, HitboxBehavior, Hsla,
    InspectorElementId, LayoutId, Pixels, Point, ShapedLine, SharedString, Size, Style, TextAlign,
    TextRun, Window, WrappedLine, fill, point, px, quad, relative, size, transparent_black,
};
use phoenix_doc::BlockId;
use std::cell::RefCell;
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;

pub(crate) const CARET_WIDTH: Pixels = px(1.5);

/// Where text wraps, one offset has two places: the end of a row and the start of the next.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Side {
    RowEnd,
    RowStart,
}

/// One row of a wrapped line: the text it holds and where that runs in the unwrapped line.
struct RowSpan {
    text: Range<usize>,
    x: Range<Pixels>,
}

fn row_spans(line: &WrappedLine) -> impl Iterator<Item = RowSpan> {
    let layout = line.unwrapped_layout.clone();
    let ends: Vec<_> = line
        .wrap_boundaries()
        .iter()
        .map(|at| {
            let glyph = &layout.runs[at.run_ix].glyphs[at.glyph_ix];
            (glyph.index, glyph.position.x)
        })
        .chain([(layout.len, layout.width)])
        .collect();
    let mut from = (0, px(0.));
    ends.into_iter().map(move |to| {
        let row = RowSpan { text: from.0..to.0, x: from.1..to.1 };
        from = to;
        row
    })
}

/// A block's text once wrapped to a width.
pub(crate) struct Shaped {
    lines: Rc<Vec<WrappedLine>>,
    line_height: Pixels,
    len: usize,
    align: TextAlign,
    /// The width it's aligned within.
    width: Pixels,
}

impl Shaped {
    fn new(
        text: SharedString,
        font_size: Pixels,
        line_height: Pixels,
        runs: &[TextRun],
        width: Option<Pixels>,
        align: TextAlign,
        window: &Window,
    ) -> Self {
        let len = text.len();
        let lines = window
            .text_system()
            .shape_text(text, font_size, runs, width, None)
            .map(|lines| lines.into_vec())
            .unwrap_or_default();
        let mut shaped = Self { lines: Rc::new(lines), line_height, len, align, width: px(0.) };
        shaped.width = width.unwrap_or_else(|| shaped.size().width);
        shaped
    }

    fn line_size(&self, line: &WrappedLine) -> Size<Pixels> {
        line.size(self.line_height)
    }

    pub fn size(&self) -> Size<Pixels> {
        let mut total = size(px(0.), px(0.));
        for line in self.lines.iter() {
            let line = self.line_size(line);
            total.width = total.width.max(line.width);
            total.height += line.height;
        }
        total.height = total.height.max(self.line_height);
        total
    }

    /// Each hard line with the offset it starts at and how far down it is.
    fn placed(&self) -> impl Iterator<Item = (usize, Pixels, &WrappedLine)> {
        let (mut start, mut top) = (0, px(0.));
        self.lines.iter().map(move |line| {
            let here = (start, top, line);
            start += line.len() + 1;
            top += self.line_size(line).height;
            here
        })
    }

    /// How far in a row starts, for text that isn't on the left.
    fn inset(&self, row: &RowSpan) -> Pixels {
        let spare = self.width - (row.x.end - row.x.start);
        match self.align {
            TextAlign::Left => px(0.),
            TextAlign::Center => spare / 2.,
            TextAlign::Right => spare,
        }
    }

    /// The top left of the caret at `offset`.
    pub fn position(&self, offset: usize, side: Side) -> Point<Pixels> {
        let mut last = point(px(0.), px(0.));
        for (start, top, line) in self.placed() {
            if offset < start {
                break;
            }
            let within = (offset - start).min(line.len());
            let x = line.unwrapped_layout.x_for_index(within);
            for (i, row) in row_spans(line).enumerate() {
                if within < row.text.start
                    || (i > 0 && within == row.text.start && side == Side::RowEnd)
                {
                    break;
                }
                let x = x.min(row.x.end) - row.x.start + self.inset(&row);
                last = point(x, top + self.line_height * i as f32);
            }
        }
        last
    }

    pub fn offset(&self, at: Point<Pixels>) -> usize {
        let mut best = 0;
        for (start, top, line) in self.placed() {
            let height = self.line_size(line).height;
            if at.y < top && start > 0 {
                break;
            }
            let row = (((at.y - top) / self.line_height).max(0.) as usize)
                .min(line.wrap_boundaries().len());
            if let Some(row) = row_spans(line).nth(row) {
                let x = at.x - self.inset(&row) + row.x.start;
                let nearest = line.unwrapped_layout.closest_index_for_x(x.max(row.x.start));
                best = start + nearest.clamp(row.text.start, row.text.end);
            }
            if at.y < top + height {
                break;
            }
        }
        best.min(self.len)
    }

    /// The boxes a range covers, one a row, each as wide as its text. `tail` shows that a
    /// selection carries on into the next block, as it does past a line break.
    pub fn boxes(&self, range: Range<usize>, tail: bool) -> Vec<Bounds<Pixels>> {
        self.rows_over(range, tail, true)
    }

    /// The same for a wash of colour, which stops short of the space a row wraps at.
    pub fn snug(&self, range: Range<usize>) -> Vec<Bounds<Pixels>> {
        self.rows_over(range, false, false)
    }

    fn rows_over(&self, range: Range<usize>, tail: bool, spaces: bool) -> Vec<Bounds<Pixels>> {
        let mut out = Vec::new();
        for (start, top, line) in self.placed() {
            let whole = start..start + line.len();
            if range.start > whole.end || range.end < whole.start {
                continue;
            }
            let rows = line.wrap_boundaries().len();
            for (i, row) in row_spans(line).enumerate() {
                let mut text = row.text.clone();
                if i < rows && !spaces {
                    text.end = text.start + line.text[text.clone()].trim_end().len();
                }
                let from = range.start.saturating_sub(start).max(text.start);
                let to = (range.end.saturating_sub(start)).min(text.end);
                let past = i == rows
                    && (range.end > whole.end || tail && range.end == whole.end && spaces);
                if from > to || from == to && !past {
                    continue;
                }
                let x = |at| line.unwrapped_layout.x_for_index(at).min(row.x.end) - row.x.start;
                let (left, right) = (x(from), x(to) + if past { px(6.) } else { px(0.) });
                out.push(Bounds {
                    origin: point(left + self.inset(&row), top + self.line_height * i as f32),
                    size: size(right - left, self.line_height),
                });
            }
        }
        out
    }
}

/// Where everything was drawn in the last frame, for turning a click into a caret and a caret into
/// a place on screen.
#[derive(Clone, Default)]
pub(crate) struct Lines(Rc<RefCell<Drawn>>);

#[derive(Default)]
struct Drawn {
    texts: HashMap<BlockId, (Bounds<Pixels>, Rc<Shaped>)>,
    /// Every block, text or not, without the space around it.
    blocks: HashMap<BlockId, Bounds<Pixels>>,
    /// The room around a text that belongs to it: a cell's padding, a callout's.
    areas: HashMap<BlockId, Bounds<Pixels>>,
    tables: HashMap<BlockId, Rc<Tracks>>,
    /// Buttons and the like that a menu opens beside.
    spots: HashMap<SharedString, Bounds<Pixels>>,
}

impl Lines {
    pub fn clear(&self) {
        let mut drawn = self.0.borrow_mut();
        drawn.texts.clear();
        drawn.blocks.clear();
        drawn.spots.clear();
        drawn.areas.clear();
        drawn.tables.clear();
    }

    fn insert(&self, id: BlockId, bounds: Bounds<Pixels>, shaped: Rc<Shaped>) {
        self.0.borrow_mut().texts.insert(id, (bounds, shaped));
    }

    pub fn get(&self, id: &str) -> Option<(Bounds<Pixels>, Rc<Shaped>)> {
        self.0.borrow().texts.get(id).cloned()
    }

    pub fn mark_block(&self, id: BlockId, bounds: Bounds<Pixels>) {
        self.0.borrow_mut().blocks.insert(id, bounds);
    }

    pub fn block(&self, id: &str) -> Option<Bounds<Pixels>> {
        self.0.borrow().blocks.get(id).copied()
    }

    pub fn blocks(&self) -> Vec<(BlockId, Bounds<Pixels>)> {
        self.0.borrow().blocks.iter().map(|(id, bounds)| (id.clone(), *bounds)).collect()
    }

    pub fn mark_area(&self, id: BlockId, bounds: Bounds<Pixels>) {
        self.0.borrow_mut().areas.insert(id, bounds);
    }

    pub fn mark_tracks(&self, id: BlockId, tracks: Rc<Tracks>) {
        self.0.borrow_mut().tables.insert(id, tracks);
    }

    pub fn tracks(&self, id: &str) -> Option<Rc<Tracks>> {
        self.0.borrow().tables.get(id).cloned()
    }

    pub fn each_tracks(&self) -> Vec<(BlockId, Rc<Tracks>)> {
        self.0.borrow().tables.iter().map(|(id, tracks)| (id.clone(), tracks.clone())).collect()
    }

    pub fn mark_spot(&self, name: SharedString, bounds: Bounds<Pixels>) {
        self.0.borrow_mut().spots.insert(name, bounds);
    }

    pub fn spot(&self, name: &str) -> Option<Bounds<Pixels>> {
        self.0.borrow().spots.get(name).copied()
    }

    /// The box around a range of a block's text, for something to sit above or below.
    pub fn range(&self, id: &str, range: Range<usize>) -> Option<Bounds<Pixels>> {
        let (bounds, shaped) = self.get(id)?;
        let boxes = shaped.boxes(range, false);
        let all = boxes.into_iter().reduce(|all, next| all.union(&next))?;
        Some(Bounds { origin: all.origin + bounds.origin, size: all.size })
    }

    /// The caret at `offset`, in window coordinates.
    pub fn caret(&self, id: &str, offset: usize) -> Option<Bounds<Pixels>> {
        let (bounds, shaped) = self.get(id)?;
        let at = shaped.position(offset, Side::RowStart);
        Some(Bounds { origin: bounds.origin + at, size: size(CARET_WIDTH, shaped.line_height) })
    }

    /// The caret at a point that's on some text, or in the room that belongs to it.
    pub fn within(&self, at: Point<Pixels>) -> Option<(BlockId, usize)> {
        let drawn = self.0.borrow();
        let text = drawn.texts.iter().find(|(_, (bounds, _))| bounds.contains(&at));
        let area = || {
            let (id, _) = drawn.areas.iter().find(|(_, bounds)| bounds.contains(&at))?;
            drawn.texts.get_key_value(id)
        };
        let (id, (bounds, shaped)) = text.or_else(area)?;
        Some((id.clone(), shaped.offset(at - bounds.origin)))
    }

    /// The first line of a block's text, or the top of a block without any, for its handle.
    pub fn first_line(&self, id: &str) -> Option<Bounds<Pixels>> {
        let block = self.block(id)?;
        let drawn = self.0.borrow();
        let (top, height) = match drawn.texts.get(id) {
            Some((bounds, shaped)) => (bounds.top(), shaped.line_height),
            None => (block.top(), block.size.height.min(px(30.))),
        };
        Some(Bounds { origin: point(block.left(), top), size: size(block.size.width, height) })
    }

    /// The caret nearest a point: in the text under it, or the closest text if there is none.
    pub fn hit(&self, at: Point<Pixels>) -> Option<(BlockId, usize)> {
        let drawn = self.0.borrow();
        let (id, (bounds, shaped)) = drawn.texts.iter().min_by_key(|(_, (bounds, _))| {
            let gap = |v: Pixels, low: Pixels, high: Pixels| {
                f32::from((low - v).max(v - high).max(px(0.))) as i64
            };
            // Rows first, then whichever column is nearest.
            gap(at.y, bounds.top(), bounds.bottom()) * 10_000
                + gap(at.x, bounds.left(), bounds.right())
        })?;
        Some((id.clone(), shaped.offset(at - bounds.origin)))
    }
}

/// A rounded wash behind part of the text: inline code and highlights.
#[derive(Clone)]
pub(crate) struct Wash {
    pub range: Range<usize>,
    pub color: Hsla,
    /// A line along the bottom, for text with a comment on it.
    pub edge: Option<Hsla>,
    /// How far it reaches past the text on either side.
    pub pad: Pixels,
}

/// Drawn over the room a mention or an equation keeps at its start.
pub(crate) struct Decor {
    pub range: Range<usize>,
    pub what: Drawing,
    pub color: Hsla,
}

pub(crate) enum Drawing {
    Icon(SharedString),
    /// By its address.
    Picture(SharedString),
    Math(Rc<Math>),
}

/// Somebody else in this block.
pub(crate) struct PeerMark {
    pub caret: Option<usize>,
    pub selection: Option<(Range<usize>, bool)>,
    pub color: Hsla,
    /// Beside their caret while they're moving.
    pub name: Option<ShapedLine>,
}

pub(crate) struct Line {
    /// The block it belongs to, if the caret can go in it.
    pub id: Option<BlockId>,
    pub text: SharedString,
    pub runs: Vec<TextRun>,
    pub font_size: Pixels,
    pub line_height: Pixels,
    pub align: TextAlign,
    /// Shown, muted, while there's no text.
    pub placeholder: Option<(SharedString, TextRun)>,
    pub washes: Vec<Wash>,
    pub links: Vec<Range<usize>>,
    pub decor: Vec<Decor>,
    pub peers: Vec<PeerMark>,
    /// Wrap to the width there is. Code runs on instead, and is scrolled.
    pub wrap: bool,
    pub selection: Option<(Range<usize>, bool)>,
    pub selection_color: Hsla,
    pub caret: Option<(usize, Hsla)>,
    /// Scroll the caret into view.
    pub reveal: Option<usize>,
    pub lines: Lines,
}

#[derive(Default)]
pub(crate) struct Layout(Rc<RefCell<Option<(Option<Pixels>, Rc<Shaped>)>>>);

pub(crate) struct Prepared {
    shaped: Rc<Shaped>,
    text: Hitbox,
    links: Vec<Hitbox>,
}

impl Element for Line {
    type RequestLayoutState = Layout;
    type PrepaintState = Prepared;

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
        _: &mut App,
    ) -> (LayoutId, Layout) {
        let layout = Layout::default();
        let (cell, font_size, line_height) = (layout.0.clone(), self.font_size, self.line_height);
        let align = self.align;
        let (text, runs) = match &self.placeholder {
            Some((text, run)) if self.text.is_empty() => (text.clone(), vec![run.clone()]),
            _ => (self.text.clone(), self.runs.clone()),
        };
        let wrap = self.wrap;
        let auto = gpui_kit::Length::Auto;
        let style = if wrap {
            Style { size: size(relative(1.).into(), auto), ..Default::default() }
        } else {
            Style { min_size: size(relative(1.).into(), auto), ..Default::default() }
        };
        let id = window.request_measured_layout(style, move |known, available, window, _| {
            let width = known.width.or(match available.width {
                gpui_kit::AvailableSpace::Definite(width) => Some(width),
                _ => None,
            });
            let width = width.filter(|_| wrap);
            if let Some((measured, shaped)) = cell.borrow().as_ref()
                && *measured == width
            {
                return shaped.size();
            }
            let shaped =
                Shaped::new(text.clone(), font_size, line_height, &runs, width, align, window);
            let size = shaped.size();
            *cell.borrow_mut() = Some((width, Rc::new(shaped)));
            size
        });
        (id, layout)
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Layout,
        window: &mut Window,
        _: &mut App,
    ) -> Prepared {
        let mut shaped = layout.0.borrow().as_ref().map(|(_, shaped)| shaped.clone());
        if shaped.is_none() {
            shaped = Some(Rc::new(Shaped::new(
                self.text.clone(),
                self.font_size,
                self.line_height,
                &self.runs,
                self.wrap.then_some(bounds.size.width),
                self.align,
                window,
            )));
        }
        let mut shaped = shaped.unwrap();
        if self.text.is_empty() && self.placeholder.is_some() {
            // The placeholder is only paint. The caret goes by the text.
            shaped = Rc::new(Shaped { lines: shaped.lines.clone(), len: 0, ..*shaped });
        }
        if let Some(id) = &self.id {
            self.lines.insert(id.clone(), bounds, shaped.clone());
        }
        if let Some(offset) = self.reveal {
            let at = bounds.origin + shaped.position(offset, Side::RowStart);
            // A little room, so the caret never sits on the very edge.
            window.request_autoscroll(Bounds {
                origin: at - point(px(0.), px(24.)),
                size: size(CARET_WIDTH, self.line_height + px(48.)),
            });
        }
        let links = self
            .links
            .iter()
            .flat_map(|range| shaped.boxes(range.clone(), false))
            .map(|mut area| {
                area.origin += bounds.origin;
                window.insert_hitbox(area, HitboxBehavior::Normal)
            })
            .collect();
        Prepared { shaped, text: window.insert_hitbox(bounds, HitboxBehavior::Normal), links }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut Layout,
        prepared: &mut Prepared,
        window: &mut Window,
        cx: &mut App,
    ) {
        window.set_cursor_style(CursorStyle::IBeam, &prepared.text);
        for link in &prepared.links {
            window.set_cursor_style(CursorStyle::PointingHand, link);
        }
        let shaped = &prepared.shaped;
        for wash in &self.washes {
            let inset = ((self.line_height - self.font_size * 1.3) / 2.).max(px(0.));
            for area in shaped.snug(wash.range.clone()) {
                let area = Bounds {
                    origin: bounds.origin + area.origin + point(-wash.pad, inset),
                    size: size(area.size.width + wash.pad * 2., area.size.height - inset * 2.),
                };
                let Some(edge) = wash.edge else {
                    window.paint_quad(quad(
                        area,
                        px(3.),
                        wash.color,
                        px(0.),
                        transparent_black(),
                        Default::default(),
                    ));
                    continue;
                };
                // Square, so that comments join up where one runs into the next.
                window.paint_quad(fill(area, wash.color));
                let foot = Bounds {
                    origin: point(area.left(), area.bottom() - px(2.)),
                    size: size(area.size.width, px(2.)),
                };
                window.paint_quad(fill(foot, edge));
            }
        }
        if let Some((range, tail)) = &self.selection {
            for mut area in shaped.boxes(range.clone(), *tail) {
                area.origin += bounds.origin;
                window.paint_quad(fill(area, self.selection_color));
            }
        }
        for peer in &self.peers {
            if let Some((range, tail)) = &peer.selection {
                for mut area in shaped.boxes(range.clone(), *tail) {
                    area.origin += bounds.origin;
                    window.paint_quad(fill(area, peer.color.opacity(0.25)));
                }
            }
        }
        for (_, top, line) in shaped.placed() {
            let origin = bounds.origin + point(px(0.), top);
            let area = Bounds { origin, size: size(shaped.width, self.line_height) };
            let _ = line.paint(origin, self.line_height, shaped.align, Some(area), window, cx);
        }
        for decor in &self.decor {
            self.paint_decor(decor, shaped, bounds.origin, window, cx);
        }
        for peer in &self.peers {
            let Some(offset) = peer.caret else {
                continue;
            };
            let at = bounds.origin + shaped.position(offset, Side::RowStart);
            let caret = Bounds {
                origin: at + point(px(-1.), px(1.)),
                size: size(px(2.), self.line_height - px(2.)),
            };
            window.paint_quad(fill(caret, peer.color));
            if let Some(name) = &peer.name {
                let height = px(16.);
                let tag = Bounds {
                    origin: point(caret.left(), caret.top() - height),
                    size: size(name.width + px(8.), height),
                };
                let corners =
                    gpui_kit::Corners { bottom_left: px(0.), ..gpui_kit::Corners::all(px(3.)) };
                // Over whatever comes later on the page, which would otherwise cover it.
                window.paint_layer(|window| {
                    let border = transparent_black();
                    window.paint_quad(quad(
                        tag,
                        corners,
                        peer.color,
                        px(0.),
                        border,
                        Default::default(),
                    ));
                    let at = tag.origin + point(px(4.), px(0.));
                    let _ = name.paint(at, height, TextAlign::Left, None, window, cx);
                });
            }
        }
        if let Some((offset, color)) = self.caret {
            let at = shaped.position(offset, Side::RowStart);
            let height = (self.font_size * 1.3).min(self.line_height);
            let top = (self.line_height - height) / 2.;
            // On a whole pixel, or it's thicker in some places than in others.
            let scale = window.scale_factor();
            let mut origin = bounds.origin + at + point(px(-0.5), top);
            origin.x = px((f32::from(origin.x) * scale).round() / scale);
            window.paint_quad(fill(Bounds { origin, size: size(CARET_WIDTH, height) }, color));
        }
    }
}

impl Line {
    /// How wide it is with nothing wrapped.
    pub fn natural_width(&self, window: &Window) -> Pixels {
        let mut widest = px(0.);
        let mut at = 0;
        for line in self.text.split('\n') {
            let end = at + line.len();
            let mut from = 0;
            let mut runs = Vec::new();
            for run in &self.runs {
                let to = from + run.len;
                let len = to.min(end).saturating_sub(from.max(at));
                if len > 0 {
                    runs.push(TextRun { len, ..run.clone() });
                }
                from = to;
            }
            let text = SharedString::from(line.to_string());
            let shaped = window.text_system().layout_line(&text, self.font_size, &runs, None);
            widest = widest.max(shaped.width);
            at = end + 1;
        }
        widest
    }

    fn paint_decor(
        &self,
        decor: &Decor,
        shaped: &Shaped,
        origin: Point<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let start = shaped.position(decor.range.start, Side::RowStart);
        let end = shaped.position(decor.range.end, Side::RowEnd);
        let at = origin + start;
        let icon = |ratio: f32| {
            let side = self.font_size * ratio;
            let top = (self.line_height - side) / 2.;
            Bounds { origin: at + point(px(1.), top), size: size(side, side) }
        };
        match &decor.what {
            Drawing::Icon(path) => {
                let still = gpui_kit::TransformationMatrix::unit();
                let _ = window.paint_svg(icon(1.), path.clone(), None, still, decor.color, cx);
            }
            Drawing::Picture(address) => {
                let image = phoenix_ui::Images::get(address, window, cx);
                let Some(image) = image.and_then(|i| i.get_render_image(window, cx)) else {
                    return;
                };
                let area = icon(1.125);
                let corners = gpui_kit::Corners::all(px(3.));
                let _ = window.paint_image(area, area, corners, image, 0, false);
            }
            Drawing::Math(math) => {
                let room = if end.y == start.y { end.x - start.x } else { px(0.) };
                let spare = ((room - math.width(self.font_size)) / 2.).max(px(0.));
                // On the text's own baseline, which GPUI centres in the line.
                let ascent = self.font_size * 0.969;
                let descent = self.font_size * 0.242;
                let baseline = (self.line_height - ascent - descent) / 2. + ascent;
                math.paint(at + point(spare, baseline), self.font_size, decor.color, window, cx);
            }
        }
    }
}
