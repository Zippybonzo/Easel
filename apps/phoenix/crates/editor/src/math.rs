//! Equations. RaTeX reads LaTeX and sets it as KaTeX does, in KaTeX's own fonts, so both apps
//! show the same thing. It works in ems, so one layout does for every size.

use gpui_kit::{
    App, Bounds, Element, ElementId, FillOptions, FillRule, FontId, FontStyle, FontWeight,
    GlobalElementId, GlyphId, Hsla, InspectorElementId, IntoElement, LayoutId, PathBuilder,
    PathStyle, Pixels, Point, Rgba, SharedString, Style, TextRun, Window, fill, font, point, px,
    size,
};
use ratex_font::{FontId as Face, katex_ttf_glyph_char};
use ratex_layout::{LayoutOptions, layout, to_display_list};
use ratex_types::color::Color;
use ratex_types::display_item::{DisplayItem, DisplayList};
use ratex_types::math_style::MathStyle;
use ratex_types::path_command::PathCommand;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// The longest equation worth setting, so that nothing pasted in one can stall the page.
const MOST: usize = 10_000;

const FACES: [&str; 20] = [
    "AMS-Regular",
    "Caligraphic-Bold",
    "Caligraphic-Regular",
    "Fraktur-Bold",
    "Fraktur-Regular",
    "Main-Bold",
    "Main-BoldItalic",
    "Main-Italic",
    "Main-Regular",
    "Math-BoldItalic",
    "Math-Italic",
    "SansSerif-Bold",
    "SansSerif-Italic",
    "SansSerif-Regular",
    "Script-Regular",
    "Size1-Regular",
    "Size2-Regular",
    "Size3-Regular",
    "Size4-Regular",
    "Typewriter-Regular",
];

/// An equation, set and ready to draw.
pub(crate) struct Math {
    list: DisplayList,
}

/// How much bigger KaTeX sets equations than the text around them.
pub(crate) const LARGER: f32 = 1.21;

impl Math {
    /// KaTeX's complaint if it can't be read.
    pub fn new(latex: &str, display: bool) -> Result<Self, String> {
        if latex.len() > MOST {
            return Err("This equation is too long to show.".into());
        }
        // A bug in reading somebody's equation shouldn't take the page down.
        std::panic::catch_unwind(|| {
            let nodes = ratex_parser::parse(latex).map_err(|error| error.to_string())?;
            let style = if display { MathStyle::Display } else { MathStyle::Text };
            let options = LayoutOptions::default().with_style(style);
            Ok(Self { list: to_display_list(&layout(&nodes, &options)) })
        })
        .unwrap_or_else(|_| Err("This equation can’t be shown.".into()))
    }

    /// The same equation drawn twice is only set once.
    pub fn cached(latex: &str, display: bool) -> Result<Rc<Self>, String> {
        type Made = Result<Rc<Math>, String>;
        thread_local! {
            static MADE: RefCell<HashMap<(String, bool), Made>> = RefCell::default();
        }
        let key = (latex.to_string(), display);
        MADE.with_borrow_mut(|made| {
            if made.len() > 2000 {
                made.clear();
            }
            made.entry(key).or_insert_with(|| Self::new(latex, display).map(Rc::new)).clone()
        })
    }

    pub fn ems(&self) -> f32 {
        self.list.width as f32
    }

    pub fn width(&self, size: Pixels) -> Pixels {
        size * self.ems()
    }

    pub fn height(&self, size: Pixels) -> Pixels {
        size * self.list.total_height() as f32
    }

    /// `at` is the start of its baseline.
    pub fn paint(
        &self,
        at: Point<Pixels>,
        size: Pixels,
        ink: Hsla,
        window: &mut Window,
        cx: &mut App,
    ) {
        let em = |v: f64| size * v as f32;
        let top = at - point(px(0.), em(self.list.height));
        let place = |x: f64, y: f64| top + point(em(x), em(y));
        let tint = |color: &Color| {
            // Black is "nobody said".
            if *color == Color::BLACK {
                return ink;
            }
            Hsla::from(Rgba { r: color.r, g: color.g, b: color.b, a: color.a })
        };
        let scale = window.scale_factor();
        for item in &self.list.items {
            match item {
                DisplayItem::GlyphPath { x, y, scale, font, char_code, color } => {
                    let (at, size) = (place(*x, *y), em(*scale));
                    let Some(face) = Face::parse(font) else {
                        continue;
                    };
                    let c = katex_ttf_glyph_char(face, *char_code);
                    match glyph(face.as_str(), c, window, cx) {
                        Drawn::Glyph(font, glyph) => {
                            let _ = window.paint_glyph(at, font, glyph, size, tint(color));
                        }
                        Drawn::Outline(outline) => outline.paint(at, size, tint(color), window),
                    }
                }
                DisplayItem::Line { x, y, width, thickness, color, dashed } => {
                    // Whole pixels, or a fraction's bar comes out faint.
                    let thick = px((f32::from(em(*thickness)) * scale).round().max(1.) / scale);
                    let mut at = place(*x, *y) - point(px(0.), thick / 2.);
                    at.y = px((f32::from(at.y) * scale).round() / scale);
                    let (dash, all) = (size * 0.1, em(*width));
                    if !dashed {
                        window.paint_quad(fill(Bounds::new(at, gpui_kit::size(all, thick)), tint(color)));
                        continue;
                    }
                    let mut from = px(0.);
                    while from < all {
                        let piece = gpui_kit::size(dash.min(all - from), thick);
                        window.paint_quad(fill(
                            Bounds::new(at + point(from, px(0.)), piece),
                            tint(color),
                        ));
                        from += dash * 2.;
                    }
                }
                DisplayItem::Rect { x, y, width, height, color } => {
                    let area = Bounds::new(place(*x, *y), gpui_kit::size(em(*width), em(*height)));
                    window.paint_quad(fill(area, tint(color)));
                }
                DisplayItem::Path { x, y, commands, fill, color } => {
                    // Each part on its own: overlapping ones would cancel out.
                    let starts = |c: &PathCommand| matches!(c, PathCommand::MoveTo { .. });
                    let mut from = 0;
                    for i in 1..=commands.len() {
                        if i == commands.len() || *fill && starts(&commands[i]) {
                            let part = Outline(commands[from..i].to_vec());
                            let color = tint(color);
                            if *fill {
                                part.paint(place(*x, *y), size, color, window);
                            } else {
                                part.stroke(place(*x, *y), size, color, window);
                            }
                            from = i;
                        }
                    }
                }
            }
        }
    }
}

/// A shape in ems, `y` down.
struct Outline(Vec<PathCommand>);

impl Outline {
    fn trace(&self, mut path: PathBuilder, at: Point<Pixels>, size: Pixels, window: &mut Window, color: Hsla) {
        let place = |x: f64, y: f64| at + point(size * x as f32, size * y as f32);
        for command in &self.0 {
            match *command {
                PathCommand::MoveTo { x, y } => path.move_to(place(x, y)),
                PathCommand::LineTo { x, y } => path.line_to(place(x, y)),
                PathCommand::QuadTo { x1, y1, x, y } => path.curve_to(place(x, y), place(x1, y1)),
                PathCommand::CubicTo { x1, y1, x2, y2, x, y } => {
                    path.cubic_bezier_to(place(x, y), place(x1, y1), place(x2, y2));
                }
                PathCommand::Close => path.close(),
            }
        }
        if let Ok(path) = path.build() {
            window.paint_path(path, color);
        }
    }

    fn paint(&self, at: Point<Pixels>, size: Pixels, color: Hsla, window: &mut Window) {
        let options = FillOptions { fill_rule: FillRule::NonZero, ..Default::default() };
        let path = PathBuilder::fill().with_style(PathStyle::Fill(options));
        self.trace(path, at, size, window, color);
    }

    fn stroke(&self, at: Point<Pixels>, size: Pixels, color: Hsla, window: &mut Window) {
        self.trace(PathBuilder::stroke((size * 0.04).max(px(1.))), at, size, window, color);
    }
}

#[derive(Clone)]
enum Drawn {
    Glyph(FontId, GlyphId),
    Outline(Rc<Outline>),
}

/// The system's text drawing is sharpest, but it won't take a font without an "m" on Linux, which
/// is all of the ones with only big brackets in them. Those are drawn as shapes.
fn glyph(face: &'static str, c: char, window: &mut Window, cx: &mut App) -> Drawn {
    thread_local! {
        static LOADED: RefCell<bool> = const { RefCell::new(false) };
        static SEEN: RefCell<HashMap<(&'static str, char), Drawn>> = RefCell::default();
    }
    if !LOADED.replace(true) {
        let fonts = FACES.iter().filter_map(|face| ttf(face)).collect();
        if let Err(error) = cx.text_system().add_fonts(fonts) {
            tracing::warn!(%error, "couldn't load the equation fonts");
        }
    }
    if let Some(drawn) = SEEN.with_borrow(|seen| seen.get(&(face, c)).cloned()) {
        return drawn;
    }
    let drawn = system_glyph(face, c, window).unwrap_or_else(|| {
        Drawn::Outline(Rc::new(outline(face, c).unwrap_or(Outline(Vec::new()))))
    });
    SEEN.with_borrow_mut(|seen| seen.insert((face, c), drawn.clone()));
    drawn
}

fn ttf(face: &str) -> Option<std::borrow::Cow<'static, [u8]>> {
    ratex_katex_fonts::ttf_bytes(&format!("KaTeX_{face}.ttf"))
}

fn system_glyph(face: &'static str, c: char, window: &mut Window) -> Option<Drawn> {
    let bytes = ttf(face)?;
    let has = |c| ttf_parser::Face::parse(&bytes, 0).ok()?.glyph_index(c);
    has('m').and(has(c))?;
    let (family, style) = face.split_once('-')?;
    let mut font = font(SharedString::from(format!("KaTeX_{family}")));
    if style.starts_with("Bold") {
        font.weight = FontWeight::BOLD;
    }
    if style.ends_with("Italic") {
        font.style = FontStyle::Italic;
    }
    let text = SharedString::from(c.to_string());
    let run = TextRun {
        len: text.len(),
        font,
        color: Hsla::black(),
        background_color: None,
        underline: None,
        strikethrough: None,
    };
    let line = window.text_system().shape_line(text, px(16.), &[run], None);
    let run = line.runs.first()?;
    Some(Drawn::Glyph(run.font_id, run.glyphs.first()?.id))
}

fn outline(face: &str, c: char) -> Option<Outline> {
    struct Pen(Vec<PathCommand>, f64);
    impl ttf_parser::OutlineBuilder for Pen {
        fn move_to(&mut self, x: f32, y: f32) {
            let e = self.1;
            self.0.push(PathCommand::MoveTo { x: x as f64 / e, y: -y as f64 / e });
        }
        fn line_to(&mut self, x: f32, y: f32) {
            let e = self.1;
            self.0.push(PathCommand::LineTo { x: x as f64 / e, y: -y as f64 / e });
        }
        fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
            let e = self.1;
            let [x1, y1, x, y] = [x1, -y1, x, -y].map(|v| v as f64 / e);
            self.0.push(PathCommand::QuadTo { x1, y1, x, y });
        }
        fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
            let e = self.1;
            let [x1, y1, x2, y2, x, y] = [x1, -y1, x2, -y2, x, -y].map(|v| v as f64 / e);
            self.0.push(PathCommand::CubicTo { x1, y1, x2, y2, x, y });
        }
        fn close(&mut self) {
            self.0.push(PathCommand::Close);
        }
    }
    let bytes = ttf(face)?;
    let font = ttf_parser::Face::parse(&bytes, 0).ok()?;
    let mut pen = Pen(Vec::new(), font.units_per_em() as f64);
    font.outline_glyph(font.glyph_index(c)?, &mut pen)?;
    Some(Outline(pen.0))
}

/// An equation on a line of its own.
pub(crate) struct MathView {
    pub math: Rc<Math>,
    pub size: Pixels,
    pub color: Hsla,
}

impl IntoElement for MathView {
    type Element = Self;
    fn into_element(self) -> Self {
        self
    }
}

impl Element for MathView {
    type RequestLayoutState = ();
    type PrepaintState = ();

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
        let area = size(self.math.width(self.size).into(), self.math.height(self.size).into());
        let style = Style { size: area, flex_shrink: 0., ..Default::default() };
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        _: &mut Window,
        _: &mut App,
    ) {
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        let baseline = self.size * self.math.list.height as f32;
        let at = bounds.origin + point(px(0.), baseline);
        self.math.paint(at, self.size, self.color, window, cx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sets_equations_and_says_whats_wrong() {
        let simple = Math::new("x^2", false).unwrap();
        assert!((0.8..1.3).contains(&simple.ems()), "{}", simple.ems());
        let tall = Math::new(r"\frac{a}{\sqrt{b}} = \int_0^\infty e^{-x} dx", true).unwrap();
        assert!(tall.height(px(10.)) > simple.height(px(10.)));
        assert!(Math::new(r"\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}", true).is_ok());
        assert!(Math::new(r"\frac{a}{", false).is_err());
        assert!(Math::new(&"x".repeat(MOST + 1), false).is_err());
    }

    #[test]
    fn every_face_is_there() {
        for face in FACES {
            assert!(ttf(face).is_some(), "{face}");
            assert_eq!(Face::parse(face).map(|f| f.as_str()), Some(face));
        }
        assert!(outline("Size4-Regular", '(').is_some_and(|shape| !shape.0.is_empty()));
    }
}
