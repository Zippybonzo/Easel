//! A paragraph of a message: words, mentions, emoji and code wrapped together.
//!
//! GPUI's own wrapped text has nowhere to put a picture or a padded chip, so this shapes each run
//! once, fills the rows itself and paints the glyphs it already has. Shaping happens the first
//! time a paragraph is drawn and wrapping when its width changes; scrolling past one only paints.

use crate::body::{Marks, Mention, Part};
use crate::rooms::Rooms;
use gpui_kit::{
    AnyElement, App, AvailableSpace, Bounds, CursorStyle, DispatchPhase, Element, ElementId,
    FontStyle, FontWeight, GlobalElementId, Hitbox, HitboxBehavior, Hsla, InspectorElementId,
    InteractiveElement, IntoElement, LayoutId, Length, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, ObjectFit, ParentElement, Pixels, Point, ShapedLine, SharedString, Size,
    StrikethroughStyle, Style, Styled, StyledImage, TextAlign, TextRun, UnderlineStyle, Window,
    div, fill, font, img, point, px, quad, relative, size, transparent_black,
};
use phoenix_ui::{ActiveTheme, INLINE_MONO, Icon, Images, MONO, SANS, Theme, icon, page_icon};
use std::cell::{Cell, RefCell};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use unicode_linebreak::{BreakOpportunity, linebreaks};
use unicode_segmentation::UnicodeSegmentation;

/// Stands in the text for something that isn't text.
const OBJECT: char = '\u{FFFC}';

/// What clicking a piece of a message does.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Does {
    Person(Arc<str>),
    Room(Arc<str>),
    Page(Arc<str>),
    Link(Arc<str>),
    /// Handled here: nobody else needs to know.
    Reveal(usize),
}

type Make = Rc<dyn Fn(&mut Window, &mut App) -> AnyElement>;

enum Piece {
    Text {
        range: Range<usize>,
        runs: Vec<TextRun>,
        pad: Pixels,
    },
    /// Takes one [`OBJECT`] in the text.
    Object {
        at: usize,
        make: Make,
        name: String,
    },
}

/// Part of the text with a wash behind it, or something a click does.
struct Zone {
    range: Range<usize>,
    back: Option<Hsla>,
    hover: Option<Hsla>,
    /// How tall the wash is, for code, which is smaller than the line. The whole line otherwise.
    height: Option<Pixels>,
    does: Option<Does>,
}

struct Spoiler {
    range: Range<usize>,
    shown: Cell<bool>,
}

#[derive(Clone)]
pub(crate) struct TextStyle {
    pub size: Pixels,
    pub line_height: Pixels,
    pub color: Hsla,
    pub weight: FontWeight,
    /// Emoji on their own are drawn large.
    pub jumbo: bool,
}

impl TextStyle {
    pub fn new(size: f32, line_height: f32, color: Hsla) -> Self {
        Self {
            size: px(size),
            line_height: px(line_height),
            color,
            weight: FontWeight::NORMAL,
            jumbo: false,
        }
    }
}

pub(crate) struct Paragraph {
    text: String,
    pieces: Vec<Piece>,
    zones: Vec<Zone>,
    spoilers: Vec<Spoiler>,
    style: TextStyle,
    cover: Hsla,
    selection: Hsla,
    /// Code scrolls sideways instead.
    wrap: bool,
    shaped: RefCell<Option<Rc<Vec<Run>>>>,
    laid: RefCell<Option<(Option<Pixels>, Rc<Laid>)>>,
    hovered: Cell<Option<usize>>,
    pressed: Cell<Option<(usize, Point<Pixels>)>>,
}

/// A piece once it's shaped, and where it starts if nothing wraps.
struct Run {
    range: Range<usize>,
    x: Pixels,
    pad: Pixels,
    width: Pixels,
    /// `None` for an object.
    line: Option<ShapedLine>,
}

impl Run {
    fn x_for(&self, offset: usize) -> Pixels {
        if offset <= self.range.start {
            return self.x;
        }
        match &self.line {
            Some(line) if offset < self.range.end => {
                self.x + self.pad + line.x_for_index(offset - self.range.start)
            }
            _ => self.x + self.width,
        }
    }
}

struct Bit {
    range: Range<usize>,
    x: Range<Pixels>,
    /// Where the glyphs start, past the padding.
    text_x: Pixels,
    /// Down from the row's top, so every font sits on one baseline.
    dy: Pixels,
    line: Option<ShapedLine>,
    piece: usize,
}

struct Row {
    range: Range<usize>,
    bits: Vec<Bit>,
}

impl Row {
    fn x_for(&self, offset: usize) -> Pixels {
        let after = self.bits.partition_point(|bit| bit.range.end <= offset);
        let Some(bit) = self.bits.get(after) else {
            return self.bits.last().map_or(px(0.), |bit| bit.x.end);
        };
        match &bit.line {
            Some(line) if offset > bit.range.start => {
                bit.text_x + line.x_for_index(offset - bit.range.start)
            }
            _ => bit.x.start,
        }
    }

    fn offset_for(&self, x: Pixels) -> usize {
        let after = self.bits.partition_point(|bit| bit.x.end <= x);
        let Some(bit) = self.bits.get(after) else {
            return self.range.end;
        };
        match &bit.line {
            Some(line) => bit.range.start + line.closest_index_for_x(x - bit.text_x),
            None if x - bit.x.start < (bit.x.end - bit.x.start) / 2. => bit.range.start,
            None => bit.range.end,
        }
    }
}

pub(crate) struct Laid {
    rows: Vec<Row>,
    size: Size<Pixels>,
    line_height: Pixels,
}

impl Laid {
    fn top(&self, row: usize) -> Pixels {
        self.line_height * row as f32
    }

    /// The boxes a range covers, one a row, relative to the paragraph.
    fn boxes(&self, range: &Range<usize>) -> Vec<Bounds<Pixels>> {
        let mut out = Vec::new();
        for (i, row) in self.rows.iter().enumerate() {
            let (from, to) = (range.start.max(row.range.start), range.end.min(row.range.end));
            if from >= to {
                continue;
            }
            let (left, right) = (row.x_for(from), row.x_for(to));
            if right > left {
                out.push(Bounds {
                    origin: point(left, self.top(i)),
                    size: size(right - left, self.line_height),
                });
            }
        }
        out
    }

    /// The offset nearest a point relative to the paragraph.
    fn offset(&self, at: Point<Pixels>, text: &str) -> usize {
        let row = ((at.y / self.line_height).max(0.) as usize).min(self.rows.len() - 1);
        let row = &self.rows[row];
        let mut offset = row.offset_for(at.x);
        // The newline that ends a row is past its last place to be.
        if offset == row.range.end && text[..offset].ends_with('\n') && offset > row.range.start {
            offset -= 1;
        }
        offset
    }
}

// ----- Putting one together ---------------------------------------------------------------------

/// What a paragraph's words are written with.
pub(crate) struct Pen<'a> {
    pub rooms: &'a Rooms,
    pub me: &'a str,
    pub theme: &'a Theme,
}

struct Builder<'a> {
    pen: &'a Pen<'a>,
    out: Paragraph,
}

fn heavier(a: FontWeight, b: FontWeight) -> FontWeight {
    FontWeight(a.0.max(b.0))
}

fn text_font(style: &TextStyle, marks: Marks) -> gpui_kit::Font {
    let mut font = font(SANS);
    font.weight = if marks.bold { heavier(FontWeight::BOLD, style.weight) } else { style.weight };
    font.style = if marks.italic { FontStyle::Italic } else { FontStyle::Normal };
    font
}

impl Paragraph {
    fn empty(style: TextStyle, theme: &Theme) -> Self {
        Self {
            text: String::new(),
            pieces: Vec::new(),
            zones: Vec::new(),
            spoilers: Vec::new(),
            style,
            cover: theme.bg_primary.blend(theme.text_primary),
            selection: theme.selection,
            wrap: true,
            shaped: RefCell::default(),
            laid: RefCell::default(),
            hovered: Cell::default(),
            pressed: Cell::default(),
        }
    }

    /// `before` is a name that leads the words. `after` follows them, small and grey, and isn't
    /// part of them.
    pub fn new(
        parts: &[Part],
        style: TextStyle,
        pen: &Pen,
        before: Option<&str>,
        after: Option<&str>,
    ) -> Self {
        let mut builder = Builder { pen, out: Self::empty(style, pen.theme) };
        if let Some(before) = before {
            let weight = std::mem::replace(&mut builder.out.style.weight, FontWeight::MEDIUM);
            builder.text(before, Marks::default(), pen.theme.text_primary, false, px(0.));
            builder.out.style.weight = weight;
        }
        builder.parts(parts, None);
        if let Some(after) = after {
            builder.after(after);
        }
        builder.out
    }

    /// A block of code: every space kept, and it never wraps.
    pub fn code(code: &str, style: TextStyle, theme: &Theme) -> Self {
        let mut out = Self::empty(style, theme);
        out.wrap = false;
        let run = |len| TextRun {
            len,
            font: font(MONO),
            color: out.style.color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let mut pieces = Vec::new();
        for line in code.split_inclusive('\n') {
            let from = out.text.len();
            let words = line.trim_end_matches(['\n', '\r']).replace('\t', "    ");
            out.text.push_str(&words);
            let range = from..out.text.len();
            if !range.is_empty() {
                pieces.push(Piece::Text { runs: vec![run(range.len())], range, pad: px(0.) });
            }
            if line.ends_with('\n') {
                out.text.push('\n');
            }
        }
        out.pieces = pieces;
        out
    }

    /// What's copied when `range` is selected.
    pub fn copied(&self, range: Range<usize>) -> String {
        let mut out = String::new();
        let mut from = range.start;
        for piece in &self.pieces {
            if let Piece::Object { at, name, .. } = piece
                && range.contains(at)
            {
                out.push_str(&self.text[from..*at]);
                out.push_str(name);
                from = at + OBJECT.len_utf8();
            }
        }
        out.push_str(&self.text[from.min(range.end)..range.end]);
        out
    }

    pub fn len(&self) -> usize {
        self.text.len()
    }

    /// The word around `offset`, for a double click.
    pub fn word(&self, offset: usize) -> Range<usize> {
        self.text
            .split_word_bound_indices()
            .map(|(at, word)| at..at + word.len())
            .find(|range| range.contains(&offset))
            .unwrap_or(offset..offset)
    }
}

impl Builder<'_> {
    /// `link` is what everything inside a link does.
    fn parts(&mut self, parts: &[Part], link: Option<&Arc<str>>) {
        let theme = self.pen.theme;
        for part in parts {
            match part {
                Part::Text(text, marks) => {
                    let color =
                        if link.is_some() { theme.accent_text } else { self.out.style.color };
                    self.text(text, *marks, color, link.is_some(), px(0.));
                }
                Part::Code(code) => {
                    let from = self.out.text.len();
                    let run = TextRun {
                        len: code.len(),
                        font: font(INLINE_MONO),
                        color: theme.code_inline_text,
                        background_color: None,
                        underline: None,
                        strikethrough: None,
                    };
                    self.out.text.push_str(code);
                    let range = from..self.out.text.len();
                    self.out.zones.push(Zone {
                        range: range.clone(),
                        back: Some(theme.code_inline_bg),
                        hover: None,
                        height: Some((self.out.style.size * 1.3).round()),
                        does: None,
                    });
                    self.out.pieces.push(Piece::Text { range, runs: vec![run], pad: px(4.) });
                }
                Part::Link { label, to } => {
                    let from = self.out.text.len();
                    self.parts(label, Some(to));
                    self.out.zones.push(Zone {
                        range: from..self.out.text.len(),
                        back: None,
                        hover: None,
                        height: None,
                        does: Some(Does::Link(to.clone())),
                    });
                }
                Part::Mention(mention, marks) => self.mention(mention, *marks),
                Part::Emoji { name, file } => self.emoji(name, file),
                Part::Icon { name, color } => self.icon(name, color.as_deref()),
                Part::Spoiler(inside) => {
                    let from = self.out.text.len();
                    self.parts(inside, link);
                    let range = from..self.out.text.len();
                    let index = self.out.spoilers.len();
                    self.out
                        .spoilers
                        .push(Spoiler { range: range.clone(), shown: Cell::default() });
                    self.out.zones.push(Zone {
                        range,
                        back: Some(theme.bg_hover),
                        hover: None,
                        height: None,
                        does: Some(Does::Reveal(index)),
                    });
                }
            }
        }
    }

    fn text(&mut self, text: &str, marks: Marks, color: Hsla, link: bool, pad: Pixels) {
        let font = text_font(&self.out.style, marks);
        for line in text.split_inclusive('\n') {
            let words = line.strip_suffix('\n').unwrap_or(line);
            if !words.is_empty() {
                let from = self.out.text.len();
                self.out.text.push_str(words);
                let run = TextRun {
                    len: words.len(),
                    font: font.clone(),
                    color,
                    background_color: None,
                    underline: (marks.underline || link).then(|| UnderlineStyle {
                        thickness: px(1.),
                        color: Some(if link { color.opacity(0.4) } else { color }),
                        wavy: false,
                    }),
                    strikethrough: marks
                        .strike
                        .then_some(StrikethroughStyle { thickness: px(1.), color: Some(color) }),
                };
                // Runs of plain text are shaped together, so words kern across a change of colour.
                match self.out.pieces.last_mut() {
                    Some(Piece::Text { range, runs, pad: of })
                        if range.end == from && *of == pad && pad == px(0.) =>
                    {
                        range.end = self.out.text.len();
                        runs.push(run);
                    }
                    _ => {
                        let range = from..self.out.text.len();
                        self.out.pieces.push(Piece::Text { range, runs: vec![run], pad });
                    }
                }
            }
            if line.ends_with('\n') {
                self.out.text.push('\n');
            }
        }
    }

    fn object(&mut self, name: String, make: Make) {
        let at = self.out.text.len();
        self.out.text.push(OBJECT);
        self.out.pieces.push(Piece::Object { at, make, name });
    }

    fn after(&mut self, words: &str) {
        let (words, color) = (SharedString::from(words.to_string()), self.pen.theme.text_tertiary);
        self.object(
            String::new(),
            Rc::new(move |_, _| {
                div()
                    .pl(px(4.))
                    .text_size(px(11.))
                    .line_height(px(17.))
                    .text_color(color)
                    .font_family(SANS)
                    .child(words.clone())
                    .into_any_element()
            }),
        );
    }

    fn chip(&mut self, label: &str, marks: Marks, color: Hsla, back: Hsla, does: Option<Does>) {
        let from = self.out.text.len();
        let weight = self.out.style.weight;
        self.out.style.weight = heavier(FontWeight::MEDIUM, weight);
        self.text(label, marks, color, false, px(3.));
        self.out.style.weight = weight;
        let theme = self.pen.theme;
        self.out.zones.push(Zone {
            range: from..self.out.text.len(),
            back: Some(back),
            hover: does.is_some().then(|| {
                if back == theme.accent_bg { theme.accent_bg_hover } else { back.opacity(0.8) }
            }),
            height: None,
            does,
        });
    }

    fn mention(&mut self, mention: &Mention, marks: Marks) {
        let (theme, rooms) = (self.pen.theme, self.pen.rooms);
        let own = self.out.style.color;
        match mention {
            Mention::Person(id) => {
                let name = rooms.person(id).map_or("someone", |person| &person.name);
                let me = id.as_ref() == self.pen.me;
                let (color, back) = if me {
                    (own, theme.mention_bg_strong)
                } else {
                    (theme.accent_text, theme.accent_bg)
                };
                let does = Some(Does::Person(id.clone()));
                self.chip(&format!("@{name}"), marks, color, back, does);
            }
            Mention::Agent(id) => {
                let name = rooms.agent(id).map_or("agent", |agent| &agent.name);
                let (color, back) = (theme.color_text_purple, theme.color_bg_purple);
                self.chip(&format!("@{name}"), marks, color, back, None);
            }
            Mention::Room(id) => match rooms.room(id).and_then(|room| room.name.clone()) {
                Some(name) => {
                    let does = Some(Does::Room(id.clone()));
                    let (color, back) = (theme.accent_text, theme.accent_bg);
                    self.chip(&format!("#{name}"), marks, color, back, does);
                }
                None => {
                    let (color, back) = (theme.text_tertiary, theme.bg_hover);
                    self.chip("#private-channel", marks, color, back, None);
                }
            },
            Mention::Here | Mention::Channel => {
                let label = if *mention == Mention::Here { "@here" } else { "@channel" };
                let marks = Marks { bold: true, ..marks };
                self.chip(label, marks, own, theme.mention_bg_strong, None);
            }
            Mention::Page(id) => self.page(id),
        }
    }

    fn page(&mut self, id: &Arc<str>) {
        let page = self.pen.rooms.page(id).cloned();
        let at = self.out.text.len();
        let (height, size) = (self.out.style.line_height, self.out.style.size);
        let title: SharedString = match &page {
            None => "Page".into(),
            Some(page) if page.no_access => "Private page".into(),
            Some(page) if page.title.is_empty() => "Untitled".into(),
            Some(page) => page.title.to_string().into(),
        };
        let open = page.as_ref().is_some_and(|page| !page.no_access);
        let name = title.to_string();
        self.object(
            name,
            Rc::new(move |_, cx| {
                let theme = cx.theme();
                let chip = div()
                    .h(height)
                    .max_w(px(320.))
                    .pl(px(3.))
                    .pr(px(5.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .text_size(size)
                    .line_height(height)
                    .font_family(SANS)
                    .font_weight(FontWeight::MEDIUM);
                let label = div().min_w_0().truncate().child(title.clone());
                match &page {
                    None => chip.text_color(transparent_black()).child(label),
                    Some(page) if page.no_access => chip
                        .text_color(theme.text_tertiary)
                        .child(icon("Lock").size(px(12.)))
                        .child(label),
                    Some(page) => {
                        let gone = page.archived;
                        let label = if gone { label.line_through() } else { label };
                        chip.text_color(if gone { theme.text_tertiary } else { theme.text_primary })
                            .child(page_icon(page.icon.as_ref(), "FileText", px(14.)))
                            .child(label)
                    }
                }
                .into_any_element()
            }),
        );
        let theme = self.pen.theme;
        self.out.zones.push(Zone {
            range: at..self.out.text.len(),
            back: Some(theme.bg_hover),
            hover: open.then_some(theme.bg_active),
            height: None,
            does: open.then(|| Does::Page(id.clone())),
        });
    }

    fn emoji(&mut self, name: &Arc<str>, file: &Arc<str>) {
        let side = if self.out.style.jumbo { px(48.) } else { self.out.style.size * 1.375 };
        let height = self.out.style.line_height.max(side);
        let address = SharedString::from(format!("/api/files/{file}?v=thumb"));
        let id: SharedString = file.to_string().into();
        self.object(
            format!(":{name}:"),
            Rc::new(move |window, cx| {
                let slot = div().h(height).w(side + px(2.)).flex().items_center().justify_center();
                match Images::get(&address, window, cx) {
                    Some(image) => slot
                        .child(img(image).id(id.clone()).size(side).object_fit(ObjectFit::Contain)),
                    None => slot,
                }
                .into_any_element()
            }),
        );
    }

    fn icon(&mut self, name: &Arc<str>, color: Option<&str>) {
        let side = if self.out.style.jumbo { px(40.) } else { px(16.) };
        let height = self.out.style.line_height;
        let theme = self.pen.theme;
        let color = color.and_then(|name| theme.text_color(name)).unwrap_or(theme.text_secondary);
        let known = name.clone();
        self.object(
            name.replace('-', " "),
            Rc::new(move |_, _| {
                let glyph = Icon::lucide(&known).map(|icon| icon.size(side).color(color));
                div()
                    .h(height)
                    .w(side + px(2.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .children(glyph)
                    .into_any_element()
            }),
        );
    }
}

// ----- Laying it out ----------------------------------------------------------------------------

/// How far down a font's baseline sits in a line, whatever the line's height.
fn baseline(line: &ShapedLine) -> Pixels {
    (line.ascent - line.descent) / 2.
}

impl Paragraph {
    fn shape(&self, window: &mut Window, cx: &mut App) -> Rc<Vec<Run>> {
        if let Some(shaped) = self.shaped.borrow().as_ref() {
            return shaped.clone();
        }
        let mut x = px(0.);
        let runs = self.pieces.iter().map(|piece| {
            let run = match piece {
                Piece::Text { range, runs, pad } => {
                    let text = SharedString::from(self.text[range.clone()].to_string());
                    let line = window.text_system().shape_line(text, self.style.size, runs, None);
                    let width = line.width() + *pad * 2.;
                    Run { range: range.clone(), x, pad: *pad, width, line: Some(line) }
                }
                Piece::Object { at, make, .. } => {
                    let space = size(AvailableSpace::MaxContent, AvailableSpace::MaxContent);
                    let width = make(window, cx).layout_as_root(space, window, cx).width;
                    let range = *at..at + OBJECT.len_utf8();
                    Run { range, x, pad: px(0.), width, line: None }
                }
            };
            x += run.width;
            run
        });
        let runs = Rc::new(runs.collect::<Vec<_>>());
        *self.shaped.borrow_mut() = Some(runs.clone());
        runs
    }

    fn lay(&self, width: Option<Pixels>, window: &mut Window, cx: &mut App) -> Rc<Laid> {
        let width = width.filter(|_| self.wrap);
        if let Some((of, laid)) = self.laid.borrow().as_ref()
            && *of == width
        {
            return laid.clone();
        }
        let runs = self.shape(window, cx);
        // Where one run ends the next starts, so an offset between them is one place.
        let ends = break_rows(&self.text, width, |offset| {
            let at = runs.partition_point(|run| run.range.end < offset);
            runs.get(at).map_or_else(
                || runs.last().map_or(px(0.), |run| run.x + run.width),
                |run| run.x_for(offset),
            )
        });

        let normal = window.text_system().shape_line(
            " ".into(),
            self.style.size,
            &[TextRun {
                len: 1,
                font: font(if self.wrap { SANS } else { MONO }),
                color: self.style.color,
                background_color: None,
                underline: None,
                strikethrough: None,
            }],
            None,
        );
        let normal = baseline(&normal);
        let mut rows = Vec::with_capacity(ends.len());
        let mut widest = px(0.);
        let (mut from, mut piece) = (0, 0);
        // What's left of the piece the last row ended in.
        let mut rest: Option<(usize, ShapedLine)> = None;
        for end in ends {
            let mut bits = Vec::new();
            let mut x = px(0.);
            while let Some(run) = runs.get(piece).filter(|run| run.range.start < end) {
                let (left, done) = (from.max(run.range.start), run.range.end <= end);
                let right = run.range.end.min(end);
                let line = run.line.as_ref().map(|line| {
                    let line = match rest.take() {
                        Some((_, rest)) => rest,
                        None => line.clone(),
                    };
                    if done {
                        return line;
                    }
                    let (line, after) = line.split_at(right - left);
                    rest = Some((right, after));
                    line
                });
                let before = if left == run.range.start { run.pad } else { px(0.) };
                let after = if done { run.pad } else { px(0.) };
                let text_width = line.as_ref().map_or(run.width, |line| line.width());
                let next = x + before + text_width + after;
                bits.push(Bit {
                    range: left..right,
                    x: x..next,
                    text_x: x + before,
                    dy: line.as_ref().map_or(px(0.), |line| normal - baseline(line)),
                    line,
                    piece,
                });
                x = next;
                if !done {
                    break;
                }
                piece += 1;
            }
            widest = widest.max(x);
            rows.push(Row { range: from..end, bits });
            from = end;
        }
        let height = self.style.line_height * rows.len() as f32;
        let laid =
            Rc::new(Laid { rows, size: size(widest, height), line_height: self.style.line_height });
        *self.laid.borrow_mut() = Some((width, laid.clone()));
        laid
    }
}

/// Where each row ends. Words stay whole unless one is wider than the paragraph.
fn break_rows(text: &str, width: Option<Pixels>, x_for: impl Fn(usize) -> Pixels) -> Vec<usize> {
    let mut ends = Vec::new();
    let (mut start, mut last) = (0, 0);
    for (stop, kind) in linebreaks(text) {
        if let Some(width) = width {
            loop {
                // Spaces at the end of a row hang past the edge.
                let seen = start + text[start..stop].trim_end().len();
                let left = x_for(start);
                if x_for(seen) - left <= width + px(0.01) {
                    break;
                }
                if last > start {
                    ends.push(last);
                    start = last;
                    continue;
                }
                // One word wider than the row: as many characters of it as fit.
                let mut cut = start;
                for (at, piece) in text[start..seen].grapheme_indices(true) {
                    let next = start + at + piece.len();
                    if cut > start && x_for(next) - left > width {
                        break;
                    }
                    cut = next;
                }
                if cut >= seen {
                    break;
                }
                ends.push(cut);
                (start, last) = (cut, cut);
            }
        }
        last = stop;
        if kind == BreakOpportunity::Mandatory {
            ends.push(stop);
            start = stop;
        }
    }
    if ends.last() != Some(&text.len()) || text.is_empty() || text.ends_with('\n') {
        ends.push(text.len());
    }
    ends
}

// ----- Selecting across paragraphs --------------------------------------------------------------

/// A paragraph's place in the conversation.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct FlowKey {
    pub message: Arc<str>,
    pub block: usize,
}

struct Shown {
    key: FlowKey,
    bounds: Bounds<Pixels>,
    paragraph: Rc<Paragraph>,
    laid: Rc<Laid>,
}

/// Every paragraph on screen in the last frame, for turning the pointer into a place in the text.
#[derive(Clone, Default)]
pub(crate) struct Flows(Rc<RefCell<Vec<Shown>>>);

impl Flows {
    pub fn clear(&self) {
        self.0.borrow_mut().clear();
    }

    /// The place in the text nearest a point, and whether the point is on that paragraph.
    pub fn hit(&self, at: Point<Pixels>) -> Option<(FlowKey, usize, bool)> {
        let shown = self.0.borrow();
        let gap = |v: Pixels, low: Pixels, high: Pixels| {
            f32::from((low - v).max(v - high).max(px(0.))) as i64
        };
        let flow = shown.iter().min_by_key(|flow| {
            gap(at.y, flow.bounds.top(), flow.bounds.bottom()) * 10_000
                + gap(at.x, flow.bounds.left(), flow.bounds.right())
        })?;
        // Above the first line is its start and below the last is its end.
        let offset = if at.y < flow.bounds.top() {
            0
        } else if at.y > flow.bounds.bottom() {
            flow.paragraph.len()
        } else {
            flow.laid.offset(at - flow.bounds.origin, &flow.paragraph.text)
        };
        Some((flow.key.clone(), offset, flow.bounds.contains(&at)))
    }

    pub fn word(&self, key: &FlowKey, offset: usize) -> Option<Range<usize>> {
        let shown = self.0.borrow();
        shown.iter().find(|flow| flow.key == *key).map(|flow| flow.paragraph.word(offset))
    }
}

// ----- Drawing ----------------------------------------------------------------------------------

pub(crate) type Act = Rc<dyn Fn(&Does, Point<Pixels>, &mut Window, &mut App)>;

pub(crate) struct Flow {
    paragraph: Rc<Paragraph>,
    place: Option<(FlowKey, Flows)>,
    selected: Option<Range<usize>>,
    act: Option<Act>,
}

impl Flow {
    pub fn new(paragraph: Rc<Paragraph>) -> Self {
        Self { paragraph, place: None, selected: None, act: None }
    }

    /// Lets its text be selected.
    pub fn place(mut self, key: FlowKey, flows: &Flows, selected: Option<Range<usize>>) -> Self {
        self.place = Some((key, flows.clone()));
        self.selected = selected;
        self
    }

    pub fn act(mut self, act: Act) -> Self {
        self.act = Some(act);
        self
    }
}

pub(crate) struct Prepared {
    laid: Rc<Laid>,
    text: Hitbox,
    /// By zone: its boxes, and what to hit if a click does something.
    zones: Vec<(Vec<Bounds<Pixels>>, Vec<Hitbox>)>,
    objects: Vec<AnyElement>,
}

impl Element for Flow {
    type RequestLayoutState = ();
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
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let paragraph = self.paragraph.clone();
        // Chips measure themselves, which can't be done from inside the measuring below.
        paragraph.shape(window, cx);
        let width = if paragraph.wrap { relative(1.).into() } else { Length::Auto };
        let mut style = Style { size: size(width, Length::Auto), ..Default::default() };
        style.flex_shrink = if paragraph.wrap { 1. } else { 0. };
        let id = window.request_measured_layout(style, move |known, available, window, cx| {
            let width = known.width.or(match available.width {
                AvailableSpace::Definite(width) => Some(width),
                AvailableSpace::MinContent => Some(px(0.)),
                AvailableSpace::MaxContent => None,
            });
            paragraph.lay(width, window, cx).size
        });
        (id, ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Prepared {
        let paragraph = &self.paragraph;
        let laid = paragraph.lay(Some(bounds.size.width), window, cx);
        if let Some((key, flows)) = &self.place {
            flows.0.borrow_mut().push(Shown {
                key: key.clone(),
                bounds,
                paragraph: paragraph.clone(),
                laid: laid.clone(),
            });
        }
        let text = window.insert_hitbox(bounds, HitboxBehavior::Normal);
        let mut objects = Vec::new();
        for (i, row) in laid.rows.iter().enumerate() {
            for bit in &row.bits {
                let Piece::Object { make, .. } = &paragraph.pieces[bit.piece] else {
                    continue;
                };
                let mut object = make(window, cx);
                let width = AvailableSpace::Definite(bit.x.end - bit.x.start);
                let tall = object
                    .layout_as_root(size(width, AvailableSpace::MaxContent), window, cx)
                    .height;
                let middle = (laid.line_height - tall) / 2.;
                object.prepaint_at(
                    bounds.origin + point(bit.x.start, laid.top(i) + middle),
                    window,
                    cx,
                );
                objects.push(object);
            }
        }
        let zones = paragraph.zones.iter().map(|zone| {
            let mut boxes = laid.boxes(&zone.range);
            for area in &mut boxes {
                area.origin += bounds.origin;
            }
            let live = match &zone.does {
                Some(Does::Reveal(i)) => !paragraph.spoilers[*i].shown.get(),
                Some(_) => self.act.is_some(),
                None => false,
            };
            let hits = if live { boxes.as_slice() } else { &[] };
            let hits = hits
                .iter()
                .map(|area| window.insert_hitbox(*area, HitboxBehavior::Normal))
                .collect();
            (boxes, hits)
        });
        let zones = zones.collect();
        Prepared { laid, text, zones, objects }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        prepared: &mut Prepared,
        window: &mut Window,
        cx: &mut App,
    ) {
        let paragraph = &self.paragraph;
        let laid = &prepared.laid;
        if self.place.is_some() {
            window.set_cursor_style(CursorStyle::IBeam, &prepared.text);
        }
        let hovered = prepared
            .zones
            .iter()
            .rposition(|(_, hits)| hits.iter().any(|hit| hit.is_hovered(window)));
        paragraph.hovered.set(hovered);
        let block = |area: Bounds<Pixels>, color: Hsla, window: &mut Window| {
            let none = Default::default();
            window.paint_quad(quad(area, px(4.), color, px(0.), transparent_black(), none));
        };
        for (i, (zone, (boxes, hits))) in paragraph.zones.iter().zip(&prepared.zones).enumerate() {
            for hit in hits {
                window.set_cursor_style(CursorStyle::PointingHand, hit);
            }
            let color = zone.hover.filter(|_| hovered == Some(i)).or(zone.back);
            let Some(color) = color else {
                continue;
            };
            for area in boxes {
                let mut area = *area;
                if let Some(height) = zone.height {
                    area.origin.y += ((area.size.height - height) / 2.).round();
                    area.size.height = height;
                }
                block(area, color, window);
            }
        }
        if let Some(selected) = &self.selected {
            for mut area in laid.boxes(selected) {
                area.origin += bounds.origin;
                window.paint_quad(fill(area, paragraph.selection));
            }
        }
        for (i, row) in laid.rows.iter().enumerate() {
            for bit in &row.bits {
                if let Some(line) = &bit.line {
                    let origin = bounds.origin + point(bit.text_x, laid.top(i) + bit.dy);
                    let _ = line.paint(origin, laid.line_height, TextAlign::Left, None, window, cx);
                }
            }
        }
        for object in &mut prepared.objects {
            object.paint(window, cx);
        }
        for spoiler in paragraph.spoilers.iter().filter(|spoiler| !spoiler.shown.get()) {
            let zone = paragraph.zones.iter().rposition(|zone| {
                matches!(&zone.does, Some(Does::Reveal(i))
                    if std::ptr::eq(&paragraph.spoilers[*i], spoiler))
            });
            let lit = zone.is_some() && zone == hovered;
            for mut area in laid.boxes(&spoiler.range) {
                area.origin += bounds.origin;
                block(area, paragraph.cover.opacity(if lit { 0.92 } else { 1. }), window);
            }
        }
        if prepared.zones.iter().all(|(_, hits)| hits.is_empty()) {
            return;
        }
        let hits: Rc<Vec<Vec<Hitbox>>> =
            Rc::new(prepared.zones.iter().map(|(_, hits)| hits.clone()).collect());
        let under = {
            let hits = hits.clone();
            move |window: &Window| {
                hits.iter().rposition(|hits| hits.iter().any(|hit| hit.is_hovered(window)))
            }
        };
        let view = window.current_view();
        window.on_mouse_event({
            let (paragraph, under) = (paragraph.clone(), under.clone());
            move |_: &MouseMoveEvent, phase, window, cx| {
                if phase == DispatchPhase::Bubble && under(window) != paragraph.hovered.get() {
                    cx.notify(view);
                }
            }
        });
        window.on_mouse_event({
            let (paragraph, under) = (paragraph.clone(), under.clone());
            move |event: &MouseDownEvent, phase, window, _| {
                if phase == DispatchPhase::Capture && event.button == MouseButton::Left {
                    paragraph.pressed.set(under(window).map(|zone| (zone, event.position)));
                }
            }
        });
        let (paragraph, act) = (paragraph.clone(), self.act.clone());
        window.on_mouse_event(move |event: &MouseUpEvent, phase, window, cx| {
            if phase != DispatchPhase::Bubble || event.button != MouseButton::Left {
                return;
            }
            let Some((zone, from)) = paragraph.pressed.take() else {
                return;
            };
            let moved = event.position - from;
            // A drag across a mention selects it.
            if under(window) != Some(zone) || moved.x.abs() + moved.y.abs() > px(4.) {
                return;
            }
            match &paragraph.zones[zone].does {
                Some(Does::Reveal(i)) => {
                    paragraph.spoilers[*i].shown.set(true);
                    cx.notify(view);
                }
                Some(does) => {
                    if let Some(act) = &act {
                        act(does, event.position, window, cx);
                    }
                }
                None => {}
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Rows of `text` when every byte is 10px wide.
    fn rows(text: &str, width: f32) -> Vec<&str> {
        let mut from = 0;
        break_rows(text, Some(px(width)), |offset| px(offset as f32 * 10.))
            .into_iter()
            .map(|end| &text[std::mem::replace(&mut from, end)..end])
            .collect()
    }

    #[test]
    fn fills_rows() {
        assert_eq!(rows("", 50.), [""]);
        assert_eq!(rows("one two three", 80.), ["one two ", "three"]);
        // A space that doesn't fit hangs past the edge.
        assert_eq!(rows("one two three", 70.), ["one two ", "three"]);
        assert_eq!(rows("one two three", 69.), ["one ", "two ", "three"]);
        assert_eq!(rows("a\n\nb", 50.), ["a\n", "\n", "b"]);
        assert_eq!(rows("a\n", 50.), ["a\n", ""]);
        // A word longer than the row starts on its own and is cut where it has to be.
        assert_eq!(rows("hi abcdefghij k", 40.), ["hi ", "abcd", "efgh", "ij k"]);
        assert_eq!(rows("abc", 5.), ["a", "b", "c"]);
        // Pictures can be broken around.
        assert_eq!(rows("ab\u{FFFC}cd", 30.), ["ab", "\u{FFFC}", "cd"]);
    }
}
