//! What a conversation has behind it: soft colours, patterns, or a picture faded towards the
//! page's own colour so the words on it stay easy to read (apps/web/src/lib/chat/background.ts).

use gpui_kit::{
    AnyElement, App, AsyncApp, Bounds, Corners, Global, Hsla, Image, IntoElement, ObjectFit,
    ParentElement, Pixels, RenderImage, Rgba, SharedString, Styled, StyledImage, Window, canvas,
    div, img, point, prelude::FluentBuilder, px, rgba, size,
};
use image::{Frame, RgbaImage, imageops};
use phoenix_model::{ChatBackground, Room};
use phoenix_ui::{ActiveTheme, Images, Theme};
use std::collections::HashMap;
use std::sync::Arc;

pub(crate) const PRESETS: [(&str, &str); 13] = [
    ("aurora", "Aurora"),
    ("sunrise", "Sunrise"),
    ("dusk", "Dusk"),
    ("ocean", "Ocean"),
    ("meadow", "Meadow"),
    ("orchid", "Orchid"),
    ("ember", "Ember"),
    ("mist", "Mist"),
    ("spotlight", "Spotlight"),
    ("dots", "Dots"),
    ("grid", "Grid"),
    ("stripes", "Stripes"),
    ("confetti", "Confetti"),
];

pub(crate) const BLUR_MAX: f32 = 20.;
pub(crate) const DIM_MIN: f32 = 25.;
pub(crate) const DIM_MAX: f32 = 90.;

/// Colours this soft lose nothing by being drawn small and stretched.
const SOFT: (u32, u32) = (256, 160);
/// Patterns are drawn sharp, in squares that repeat.
const SHARP: u32 = 2;
/// How many made pictures to hold before starting again.
const KEEP: usize = 24;

/// Where the picture of a `ChatBackground::Image` comes from.
#[derive(Clone)]
pub(crate) enum Picture {
    At(SharedString),
    /// Just picked, and not uploaded yet.
    Local(Arc<Image>),
}

/// Pictures made here: presets, and photos with their blur.
#[derive(Default)]
struct Made(HashMap<String, Option<Arc<RenderImage>>>);

impl Global for Made {}

/// What's behind this room, as this person sees it.
pub(crate) fn behind(room: &Room, window: &mut Window, cx: &mut App) -> Option<AnyElement> {
    let background = room.background.as_ref()?;
    Some(draw(background, address(room, background), window, cx))
}

/// The room's picture comes from the room, which everyone in it may ask. Your own is a file.
fn address(room: &Room, background: &ChatBackground) -> Option<Picture> {
    let ChatBackground::Image { file_id, .. } = background else {
        return None;
    };
    Some(picture_at(room, file_id, room.background_source.as_deref() == Some("shared")))
}

pub(crate) fn picture_at(room: &Room, file: &str, shared: bool) -> Picture {
    Picture::At(match shared {
        true => format!("/api/chat/rooms/{}/background?f={file}", room.id).into(),
        false => format!("/api/files/{file}").into(),
    })
}

pub(crate) fn draw(
    background: &ChatBackground,
    picture: Option<Picture>,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    let theme = cx.theme().clone();
    let layer = div().absolute().inset_0().overflow_hidden();
    match background {
        ChatBackground::Color { color } => {
            let base = Rgba::from(theme.bg_primary);
            let color = Rgba::try_from(color.as_ref()).unwrap_or(base);
            let mix = |a: f32, b: f32| a * 0.22 + b * 0.78;
            layer
                .bg(Rgba {
                    r: mix(color.r, base.r),
                    g: mix(color.g, base.g),
                    b: mix(color.b, base.b),
                    a: 1.,
                })
                .into_any_element()
        }
        ChatBackground::Preset { id } => {
            let key = format!("{id}-{:?}-{:?}", theme.text_primary, theme.accent);
            let pattern = Pattern::of(id, &theme);
            let made = cx.default_global::<Made>().0.get(&key).cloned().flatten();
            let made = made.unwrap_or_else(|| {
                let made = pattern.map_or_else(|| soft(id, &theme), Pattern::draw);
                keep(key, Some(made.clone()), window, cx);
                made
            });
            match pattern {
                Some(_) => layer.child(tiled(made).size_full()).into_any_element(),
                None => layer
                    .child(img(made).size_full().object_fit(ObjectFit::Fill))
                    .into_any_element(),
            }
        }
        ChatBackground::Image { blur, dim, .. } => {
            let scrim = div()
                .absolute()
                .inset_0()
                .bg(theme.bg_primary.opacity(dim.clamp(DIM_MIN, DIM_MAX) / 100.));
            let shown = picture.and_then(|picture| photo(picture, *blur, window, cx));
            // Until it's here the page is plain, not a scrim over nothing.
            layer
                .when_some(shown, |layer, shown| layer.child(shown).child(scrim))
                .into_any_element()
        }
    }
}

fn keep(key: String, made: Option<Arc<RenderImage>>, window: &mut Window, cx: &mut App) {
    let held = &mut cx.default_global::<Made>().0;
    let old = if held.len() >= KEEP { std::mem::take(held) } else { HashMap::new() };
    held.insert(key, made);
    for image in old.into_values().flatten() {
        cx.drop_image(image, Some(window));
    }
}

fn photo(picture: Picture, blur: f32, window: &mut Window, cx: &mut App) -> Option<AnyElement> {
    let (key, image) = match picture {
        Picture::At(address) => (address.to_string(), Images::get(&address, window, cx)?),
        Picture::Local(image) => (format!("local-{:?}", image.id()), image),
    };
    let cover = |source: gpui_kit::ImageSource| {
        img(source).size_full().object_fit(ObjectFit::Cover).into_any_element()
    };
    if blur < 0.5 {
        return Some(cover(image.into()));
    }
    let key = format!("{key}-{}", blur.round());
    if let Some(made) = cx.default_global::<Made>().0.get(&key) {
        // Until it's done, or if it can't be, the picture as it is.
        return Some(cover(made.clone().map_or_else(|| image.into(), Into::into)));
    }
    // Blurring takes a moment, so it's done elsewhere, once.
    keep(key.clone(), None, window, cx);
    let handle = window.window_handle();
    let picture = image.clone();
    let work = cx.background_executor().spawn(async move { blurred(&picture.bytes, blur) });
    cx.spawn(async move |cx: &mut AsyncApp| {
        let made = work.await;
        let _ = handle.update(cx, |_, window, cx| {
            keep(key, made.map(rendered), window, cx);
            window.refresh();
        });
    })
    .detach();
    Some(cover(image.into()))
}

fn blurred(bytes: &[u8], blur: f32) -> Option<RgbaImage> {
    const WIDE: u32 = 480;
    let picture = image::load_from_memory(bytes).ok()?.thumbnail(WIDE, WIDE).into_rgba8();
    // The blur is in the page's pixels, on a pane about this wide.
    let sigma = blur * picture.width() as f32 / 1100.;
    Some(imageops::fast_blur(&picture, sigma.max(0.5)))
}

fn rendered(mut picture: RgbaImage) -> Arc<RenderImage> {
    // The renderer wants blue first.
    for pixel in picture.pixels_mut() {
        pixel.0.swap(0, 2);
    }
    Arc::new(RenderImage::new(vec![Frame::new(picture)]))
}

fn tiled(tile: Arc<RenderImage>) -> gpui_kit::Canvas<()> {
    let across = px(tile.size(0).width.0 as f32 / SHARP as f32);
    canvas(
        |_, _, _| {},
        move |bounds: Bounds<Pixels>, _, window, _| {
            let mut y = bounds.top();
            while y < bounds.bottom() {
                let mut x = bounds.left();
                while x < bounds.right() {
                    let at = Bounds::new(point(x, y), size(across, across));
                    let none = Corners::default();
                    let _ = window.paint_image(at, at, none, tile.clone(), 0, false);
                    x += across;
                }
                y += across;
            }
        },
    )
}

/// A repeating pattern: how wide its square is, and what's at a point in it.
#[derive(Clone, Copy)]
struct Pattern {
    side: u32,
    kind: Kind,
}

#[derive(Clone, Copy)]
enum Kind {
    Dots(Hsla),
    Grid(Hsla),
    Stripes(Hsla),
    Confetti,
}

impl Pattern {
    fn of(id: &str, theme: &Theme) -> Option<Self> {
        let ink = theme.text_primary;
        let (side, kind) = match id {
            "dots" => (280, Kind::Dots(ink.opacity(0.16))),
            "grid" => (280, Kind::Grid(ink.opacity(0.08))),
            "stripes" => (280, Kind::Stripes(ink.opacity(0.08))),
            "confetti" => (288, Kind::Confetti),
            _ => return None,
        };
        Some(Self { side, kind })
    }

    fn draw(self) -> Arc<RenderImage> {
        let side = self.side * SHARP;
        rendered(RgbaImage::from_fn(side, side, |x, y| {
            let at = |v: u32| (v as f32 + 0.5) / SHARP as f32;
            pixel(self.at(at(x), at(y)))
        }))
    }

    fn at(self, x: f32, y: f32) -> Rgba {
        let faded = |color: Hsla, by: f32| Rgba::from(color.opacity(by.clamp(0., 1.)));
        match self.kind {
            Kind::Dots(ink) => {
                let from = (x % 20. - 10.).hypot(y % 20. - 10.);
                faded(ink, (1.6 - from) / 0.4)
            }
            Kind::Grid(ink) => {
                let on = x % 28. < 1. || y % 28. < 1.;
                faded(ink, if on { 1. } else { 0. })
            }
            Kind::Stripes(ink) => {
                // Seven across a square lean at 45° and meet the next square's.
                let along = (x + y).rem_euclid(20.) / std::f32::consts::SQRT_2;
                faded(ink, (2.5 - along).min(along + 0.5))
            }
            Kind::Confetti => {
                const BITS: [(f32, f32, u32); 5] = [
                    (0.20, 0.30, 0xf43f5e59),
                    (0.70, 0.20, 0xfacc1566),
                    (0.45, 0.70, 0x22c55e59),
                    (0.85, 0.80, 0x38bdf866),
                    (0.10, 0.85, 0xa855f759),
                ];
                let mut best = rgba(0);
                for (bx, by, color) in BITS {
                    let from = (x % 96. - bx * 96.).hypot(y % 96. - by * 96.);
                    let color = rgba(color);
                    let alpha = color.a * (4. - from).clamp(0., 1.);
                    if alpha > best.a {
                        best = Rgba { a: alpha, ..color };
                    }
                }
                best
            }
        }
    }
}

fn pixel(color: Rgba) -> image::Rgba<u8> {
    let byte = |v: f32| (v.clamp(0., 1.) * 255.).round() as u8;
    image::Rgba([byte(color.r), byte(color.g), byte(color.b), byte(color.a)])
}

/// One soft patch of colour, brightest in the middle: its middle and reach as parts of the
/// whole, and how far out it's gone.
struct Glow(f32, f32, f32, f32, Rgba, f32);

fn soft(id: &str, theme: &Theme) -> Arc<RenderImage> {
    let glow = |rx: f32, ry: f32, x: f32, y: f32, color: u32| {
        Glow(rx / 100., ry / 100., x / 100., y / 100., rgba(color), 0.7)
    };
    // How much bigger than the pane it's drawn, as the web app's `background-size`.
    let (mut spread, mut glows, mut sweep) = (1., Vec::new(), None);
    match id {
        "sunrise" => {
            spread = 1.5;
            glows = vec![
                glow(70., 60., 20., 105., 0xfb923c57),
                glow(60., 55., 85., 100., 0xf43f5e42),
                glow(60., 50., 50., -10., 0xfacc1533),
            ];
        }
        "dusk" => sweep = Some((180., vec![(0., 0x6366f142), (0.7, 0xec48992e), (1., 0xfb923c29)])),
        "ocean" => {
            sweep = Some((160., vec![(0., 0x0ea5e942), (0.6, 0x14b8a633), (1., 0x22c55e24)]))
        }
        "meadow" => {
            glows =
                vec![glow(80., 60., 0., 100., 0x84cc1642), glow(70., 60., 100., 0., 0x22c55e33)];
        }
        "orchid" => {
            glows =
                vec![glow(70., 60., 100., 100., 0xd946ef42), glow(70., 60., 0., 0., 0x8b5cf63d)];
        }
        "ember" => {
            glows =
                vec![glow(80., 70., 50., 120., 0xef44444d), glow(50., 40., 85., 10., 0xfb923c2e)];
        }
        "mist" => {
            let ink = u32::from(Rgba::from(theme.text_primary.opacity(0.05)));
            sweep = Some((180., vec![(0., ink), (0.55, ink & !0xff)]));
        }
        "spotlight" => {
            let accent = Rgba::from(theme.accent.opacity(0.3));
            glows = vec![Glow(0.55, 0.45, 0.5, 0., accent, 0.75)];
        }
        _ => {
            spread = 1.6;
            glows = vec![
                glow(60., 55., 12., 8., 0x7c5cff4d),
                glow(55., 50., 92., 18., 0x22d3ee42),
                glow(70., 60., 55., 105., 0x34d39942),
            ];
        }
    }
    let (wide, high) = SOFT;
    rendered(RgbaImage::from_fn(wide, high, |x, y| {
        let (u, v) = ((x as f32 + 0.5) / wide as f32, (y as f32 + 0.5) / high as f32);
        if let Some((angle, stops)) = &sweep {
            return pixel(swept(*angle, stops, u, v));
        }
        let (u, v) = (u / spread, v / spread);
        let mut out = Rgba { r: 0., g: 0., b: 0., a: 0. };
        // Back to front: the first listed is on top.
        for Glow(rx, ry, cx, cy, color, reach) in glows.iter().rev() {
            let from = ((u - cx) / rx).hypot((v - cy) / ry);
            out = over(Rgba { a: color.a * (1. - from / reach).clamp(0., 1.), ..*color }, out);
        }
        pixel(out)
    }))
}

fn swept(angle: f32, stops: &[(f32, u32)], u: f32, v: f32) -> Rgba {
    let (wide, high) = (SOFT.0 as f32, SOFT.1 as f32);
    let (sin, cos) = angle.to_radians().sin_cos();
    let length = (wide * sin).abs() + (high * cos).abs();
    let along = ((u - 0.5) * wide * sin - (v - 0.5) * high * cos) / length + 0.5;
    let after = stops.iter().position(|(at, _)| *at > along).unwrap_or(stops.len());
    let (from, to) = (&stops[after.saturating_sub(1)], &stops[after.min(stops.len() - 1)]);
    let t = ((along - from.0) / (to.0 - from.0).max(1e-4)).clamp(0., 1.);
    let (a, b) = (rgba(from.1), rgba(to.1));
    let mix = |a: f32, b: f32| a + (b - a) * t;
    Rgba { r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b), a: mix(a.a, b.a) }
}

fn over(top: Rgba, under: Rgba) -> Rgba {
    let a = top.a + under.a * (1. - top.a);
    if a <= 0. {
        return under;
    }
    let mix = |t: f32, u: f32| (t * top.a + u * under.a * (1. - top.a)) / a;
    Rgba { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lays_colours_over_each_other() {
        let (red, blue) = (rgba(0xff000080), rgba(0x0000ffff));
        let both = over(red, blue);
        assert!((both.a - 1.).abs() < 0.01 && (both.r - 0.5).abs() < 0.01);
        assert_eq!(over(rgba(0xff000000), blue), blue);
    }

    #[test]
    fn sweeps_from_top_to_bottom() {
        let stops = [(0., 0xff0000ff), (1., 0x0000ffff)];
        let (top, bottom) = (swept(180., &stops, 0.5, 0.), swept(180., &stops, 0.5, 1.));
        assert!(top.r > 0.99 && bottom.b > 0.99);
        assert!((swept(180., &stops, 0., 0.5).r - 0.5).abs() < 0.01);
    }
}
