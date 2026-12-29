//! The pieces, as shapes rather than letters: the fonts that have chess symbols differ from one
//! computer to the next, and these don't. The outlines are from DejaVu Sans, whose licence allows
//! it (https://dejavu-fonts.github.io/License.html).
//!
//! Each fills the square it stands on, a hundred units across.

use super::rules::{Color, Piece};
use gpui_kit::{
    App, Bounds, Hsla, Pixels, Point, SharedString, TransformationMatrix, Window, px, rgb,
};
use phoenix_ui::ActiveTheme;
use std::sync::LazyLock;

/// A piece's three layers: its shadow, its edge and itself.
struct Shape {
    layers: [(SharedString, Vec<u8>); 3],
}

static SHAPES: LazyLock<[Shape; 6]> = LazyLock::new(|| {
    [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING].map(|outline| {
        let layer = |name: &str, extra: &str, edge: f32| {
            let svg = format!(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 100\">{extra}<path \
                 d=\"{outline}\" stroke=\"#000\" stroke-width=\"{edge}\" \
                 stroke-linejoin=\"round\"{}/></svg>",
                if extra.is_empty() { "" } else { " filter=\"url(#soft)\"" },
            );
            (format!("chess/{name}/{}", &outline[..12]).into(), svg.into_bytes())
        };
        let soft = "<filter id=\"soft\" x=\"-20%\" y=\"-20%\" width=\"140%\" \
                    height=\"140%\"><feGaussianBlur stdDeviation=\"1.6\"/></filter>";
        let layers = [layer("shadow", soft, 2.4), layer("edge", "", 2.4), layer("body", "", 0.)];
        Shape { layers }
    })
});

/// Draws a piece on the square at `bounds`, with its shadow `drop` below it.
pub(super) fn paint(
    piece: Piece,
    color: Color,
    bounds: Bounds<Pixels>,
    drop: Option<Pixels>,
    window: &mut Window,
    cx: &App,
) {
    let light = !cx.theme().dark;
    let (body, edge): (Hsla, Hsla) = match color {
        Color::White => (rgb(0xfdfdfb).into(), rgb(0x2a2926).into()),
        // A taken black piece stands on the card, not the board, so it needs to be seen there.
        Color::Black if drop.is_none() && !light => (rgb(0x8a8982).into(), rgb(0x0d0d0c).into()),
        Color::Black => (rgb(0x2b2a27).into(), rgb(0x0d0d0c).into()),
    };
    let shape = &SHAPES[piece as usize];
    let inks =
        [(gpui_kit::black().opacity(0.35), drop), (edge, Some(px(0.))), (body, Some(px(0.)))];
    for ((name, svg), (ink, by)) in shape.layers.iter().zip(inks) {
        let Some(by) = by else {
            continue;
        };
        let at = Bounds { origin: bounds.origin + Point { x: px(0.), y: by }, ..bounds };
        let whole = TransformationMatrix::unit();
        let _ = window.paint_svg(at, name.clone(), Some(svg), whole, ink, cx);
    }
}

#[rustfmt::skip]
mod outlines {
    pub const PAWN: &str = "M25.5 78.8Q25.1 76.5 25.1 74.2Q25.1 67.7 28.4 61.7Q31.8 55.8 37.7 52.6Q39.2 51.7 40.9 51.1Q39.6 50 38.8 48.4Q37.1 45.4 37.1 42Q37.1 38.7 38.8 35.6Q40.5 32.5 43.7 30.8Q44.8 30.3 45.9 29.8Q44.9 29.1 44.3 27.9Q43.3 26.3 43.3 24.6Q43.3 22.9 44.2 21.3Q45.1 19.8 46.7 18.9Q48.3 18.1 50 18.1Q51.6 18.1 53.2 18.9Q54.8 19.8 55.7 21.3Q56.6 22.9 56.6 24.6Q56.6 26.3 55.7 27.9Q55 29.1 54 29.9Q55.1 30.3 56.3 30.8Q59.4 32.5 61.1 35.6Q62.9 38.7 62.9 42Q62.9 45.4 61.2 48.4Q60.3 50 59.1 51.1Q60.6 51.8 62.2 52.6Q68.2 55.8 71.5 61.7Q74.9 67.7 74.9 74.2Q74.9 76.5 74.4 78.8Z";
    pub const KNIGHT: &str = "M44.8 27.9Q46.3 26.9 46.3 25.3Q46.3 24.3 45.7 23.2Q45.1 22 45.1 21.1Q45.1 19.2 47.4 18Q50.9 21.3 51.2 23.1Q51.5 24.9 51.5 25.5Q51.5 27.4 50.1 27.9H50.3Q50.3 27.9 50.2 27.9Q72 41.7 73.8 78.8H34.4Q33.9 76.5 33.9 74.2Q33.9 67.7 42.1 61.9Q50.3 56.2 50.3 51.6Q50.3 51.3 50.3 51Q47.6 57.8 42.8 57.8Q42.8 57.8 42.4 57.8Q38.8 63.7 34.6 63.7Q34.4 63.7 34.3 63.7L36.3 59.5L31.9 62.7Q27.3 61.6 26.2 58.2Q29.8 48.9 29.8 41.2Q29.8 40.1 29.7 39Q31.6 34.6 35.7 30.4Q35.8 30 35.8 29.6Q35.8 28.5 34.9 27.9Q34 27.4 34 26Q34 24.5 34.8 21.8Q39 22.9 41.3 27.9ZM34.4 38.2V38.9Q34.5 40.1 34.8 40.1H35.7Q38.5 40.1 38.5 38.1Q38.5 36.7 40.2 34.8H40Q36.1 34.8 34.6 37.4ZM29.9 56.5V57.5Q29.9 58.7 31.1 58.7H31.5Q34.4 58 34.4 55.9L34.1 54.5Q31.6 54.5 29.9 56.5ZM50.2 31.1 52.3 34.7Q67.5 45.7 67.8 76.7H70.9Q69.1 42.2 50.2 31.1Z";
    pub const BISHOP: &str = "M40.5 57.9Q40.5 55.5 41.8 53.3Q42.1 52.6 42.6 52.1Q40.1 50.5 38.7 48Q37 45 37 41.8V41.6Q37 38.4 38.7 35.4Q40.4 32.4 43.6 30.7Q44.7 30.1 45.9 29.7Q44.9 29 44.2 27.8Q43.3 26.2 43.3 24.5Q43.3 22.8 44.2 21.3Q45.1 19.7 46.7 18.9Q48.3 18 50 18Q51.7 18 53.2 18.9Q54.8 19.7 55.7 21.3Q56.7 22.8 56.7 24.5Q56.7 26.2 55.8 27.8Q55.2 29 54.1 29.7Q55.2 30.1 56.4 30.7Q59.5 32.4 61.3 35.4Q63 38.4 63.1 41.6V41.8Q63 45 61.3 48Q59.8 50.5 57.5 52Q57.9 52.6 58.2 53.3Q59.5 55.5 59.5 57.9Q59.5 60.3 58.2 62.5L69.5 78.8H30.5L41.5 62.4Q40.5 60.2 40.5 57.9ZM52.4 48.8V43.8H59.4V39.4H52.4V34.4H47.6V39.4H40.6V43.8H47.6V48.8Z";
    pub const ROOK: &str = "M63 31.8V28H37V31.8ZM66 71.5V67H34V71.5ZM44.2 18.1H55.5V24.4H62.4V18.1H73.4V24.7H68.7V30.5L65 36.6V60.4L68.7 66.5V72.3H73.4V78.9H26.6V72.3H31.2V66.5L35 60.3H35V36.7H35L31.2 30.5V24.7H26.6V18.1H37.3V24.4H44.2ZM71.2 76.6V74.4H28.8V76.6Z";
    pub const QUEEN: &str = "M26.2 37.4Q22.4 37.3 21.9 33.5Q21.9 32.3 22.5 31.3Q23.1 30.3 24.2 29.7Q25.3 29.1 26.4 29.1Q27.6 29.1 28.7 29.7Q29.8 30.3 30.3 31.3Q30.9 32.3 30.9 33.5Q30.7 36.1 28.4 37L38.1 57.5L36 29Q32.7 29 31.9 25.2Q31.9 24.1 32.5 23.1Q33.1 22 34.2 21.5Q35.3 20.9 36.5 20.9Q37.6 20.9 38.7 21.5Q39.8 22 40.4 23.1Q41 24.1 41 25.2Q40.9 27 39 28.4L46.7 58.8L48.5 25.5Q45.7 24.3 45.7 22.3Q45.7 21.2 46.3 20.1Q46.9 19.1 47.9 18.6Q49 18 50.1 18Q51.3 18 52.4 18.6Q53.5 19.1 54.1 20.1Q54.7 21.2 54.7 22.3Q54.5 24.5 51.8 25.5L53.4 58.9L60.9 28.8Q59 26.9 59 25.2Q59 24.1 59.6 23.1Q60.2 22 61.3 21.5Q62.4 20.9 63.5 20.9Q64.7 20.9 65.8 21.5Q66.9 22 67.5 23.1Q68.1 24.1 68.1 25.2Q67.6 28.7 64.1 29.3L60.4 57.5L70.8 36.6Q69.1 35.2 69.1 33.5Q69.1 32.3 69.7 31.3Q70.3 30.3 71.3 29.7Q72.4 29.2 73.6 29.2Q74.8 29.2 75.9 29.7Q76.9 30.3 77.5 31.3Q78.1 32.3 78.1 33.5Q77.6 37.3 73.6 37.3L67.1 56.1V78.8H32.1V56.1ZM64.7 64.3V61.2H35.2V64.3ZM64.7 76.4V73.2H35.2V76.4Z";
    pub const KING: &str = "M47.2 39.5Q47.2 39.4 47.3 39.3Q45.9 37.5 43.8 36.4Q40.8 34.7 37.6 34.7Q34.4 34.7 31.5 36.4Q28.5 38 26.8 41Q25.1 44.1 25.1 47.3Q25.1 50.6 26.7 53.6Q28.4 56.5 31.4 58.2Q32.3 58.7 33.2 59.1H47.2ZM52.9 59.1H66.8Q67.8 58.7 68.6 58.2Q71.7 56.5 73.3 53.6Q74.9 50.6 74.9 47.3Q74.9 44.1 73.3 41Q71.6 38 68.6 36.4Q65.6 34.7 62.4 34.7Q59.3 34.7 56.3 36.4Q54.1 37.5 52.8 39.3Q52.8 39.4 52.9 39.5ZM34.6 63.2V75.6H65.4V63.2ZM31.3 78.8V63.2Q29.6 62.7 28.1 61.8Q25.3 59.6 23.1 55.6Q20.9 51.7 20.9 47.3Q20.9 42.9 23.1 38.9Q25.3 34.9 29.4 32.8Q33.4 30.6 37.6 30.6Q40.9 30.6 43.9 31.9V31.8Q43.9 30.3 44.7 29.1Q45.4 27.8 46.7 27Q47.2 26.8 47.9 26.6V24.4H43.5V21.6H47.9V18H52.2V21.6H56.5V24.4H52.2V26.6Q52.8 26.8 53.3 27Q54.6 27.8 55.3 29.1Q56.1 30.3 56.1 31.8V31.9Q59.2 30.6 62.4 30.6Q66.6 30.6 70.6 32.8Q74.7 34.9 76.9 38.9Q79.1 42.9 79.1 47.3Q79.1 51.7 76.9 55.6Q74.7 59.6 72 61.8Q70.4 62.7 68.7 63.2V78.8ZM46.2 32.1Q46.2 33.1 46.7 34Q47.2 34.9 48.2 35.4Q49.1 35.9 50 35.9Q51 35.9 51.9 35.4Q52.8 34.9 53.3 34Q53.8 33.1 53.8 32.1Q53.8 31.1 53.3 30.2Q52.8 29.3 51.9 28.9Q51 28.4 50 28.4Q49.1 28.4 48.2 28.9Q47.2 29.3 46.7 30.2Q46.2 31.1 46.2 32.1ZM63.3 65.4V73.5H36.8V65.4ZM45.1 57H33.8Q33 56.7 32.3 56.2Q29.8 54.9 28.5 52.4Q27.2 50 27.2 47.2Q27.2 44.6 28.5 42.1Q29.9 39.6 32.3 38.2Q34.8 36.8 37.4 36.8Q39.9 36.8 42.4 38.2Q44 39.1 45.2 40.6Q45.1 40.7 45.1 40.8ZM54.9 40.8Q54.9 40.7 54.8 40.6Q56 39.1 57.7 38.2Q60.2 36.8 62.6 36.8Q65.3 36.8 67.7 38.2Q70.1 39.6 71.5 42.1Q72.9 44.6 72.9 47.2Q72.9 50 71.5 52.4Q70.2 54.9 67.7 56.2Q67 56.7 66.2 57H54.9Z";
}
use outlines::*;
