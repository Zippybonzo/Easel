use gpui_kit::{
    App, Hsla, IntoElement, ObjectFit, ParentElement, Pixels, SharedString, Styled, StyledImage,
    Window, canvas, div, fill, img, linear_color_stop, linear_gradient, px, relative,
};
use phoenix_model::{Cover, Page};
use phoenix_ui::{ActiveTheme, Images};

/// The web app's cover gradients (src/ui/gradients.ts), all of them at 135°.
const GRADIENTS: [(&str, &[u32]); 12] = [
    ("slate", &[0x8e9eab, 0xeef2f3]),
    ("ember", &[0xf83600, 0xf9d423]),
    ("moss", &[0x134e5e, 0x71b280]),
    ("dusk", &[0x355c7d, 0xc06c84, 0xf67280]),
    ("ink", &[0x0f2027, 0x203a43, 0x2c5364]),
    ("peach", &[0xffecd2, 0xfcb69f]),
    ("iris", &[0xa18cd1, 0xfbc2eb]),
    ("mint", &[0xd4fc79, 0x96e6a1]),
    ("cobalt", &[0x2b5876, 0x4e4376]),
    ("sand", &[0xe6dada, 0x274046]),
    ("rose", &[0xee9ca7, 0xffdde1]),
    ("aurora", &[0x00c6ff, 0x0072ff]),
];

/// Paints a gradient at 135° as CSS draws it, whatever the shape of the box. GPUI leans its angles
/// towards the longer side, so the angle and the stops both have to allow for that.
fn gradient(id: &str) -> impl IntoElement {
    let colors = GRADIENTS.iter().find(|(name, _)| *name == id).unwrap_or(&GRADIENTS[0]).1;
    let color = |i: usize| -> Hsla { gpui_kit::rgb(colors[i]).into() };
    let mut layers = Vec::with_capacity(2);
    if colors.len() == 2 {
        layers.push((color(0), 0., color(1), 1.));
    } else {
        layers.push((color(0), 0., color(1), 0.5));
        layers.push((color(2).opacity(0.), 0.5, color(2), 1.));
    }
    canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            let (w, h) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
            if w <= 0. || h <= 0. {
                return;
            }
            // A hair short of 45°, which settles that the width is the side GPUI measures along.
            let angle = 90. + (0.9999 * w / h).atan().to_degrees();
            let reach = (w + h) * std::f32::consts::FRAC_1_SQRT_2 / w;
            let at = |stop: f32| 0.5 + (stop - 0.5) * reach;
            for (from, start, to, end) in layers {
                let (from, to) =
                    (linear_color_stop(from, at(start)), linear_color_stop(to, at(end)));
                window.paint_quad(fill(bounds, linear_gradient(angle, from, to)));
            }
        },
    )
    .size_full()
}

/// How tall the page's cover is, or `None` if it doesn't show one.
pub fn cover_height(page: &Page, window: &Window) -> Option<Pixels> {
    page.cover_json.as_ref()?;
    let style = page.style_json.clone().unwrap_or_default();
    if style.cover_hidden {
        return None;
    }
    let base = px(280.);
    Some(match style.cover_height.as_deref() {
        Some("short") => base * 0.6,
        Some("tall") => base * 1.4,
        Some("hero") => (base * 1.6).max(window.viewport_size().height * 0.62),
        _ => base,
    })
}

pub fn cover(cover: &Cover, height: Pixels, window: &mut Window, cx: &mut App) -> impl IntoElement {
    let slot = div().w_full().h(height).relative().overflow_hidden();
    let (address, position) = match cover {
        Cover::Gradient { id } => {
            return slot.child(gradient(id));
        }
        Cover::File { file_id, position } => (format!("/api/files/{file_id}"), position),
        Cover::External { url, position } => (url.to_string(), position),
    };
    let _ = position.unwrap_or(50.);
    let picture = Images::get(&SharedString::from(address), window, cx);
    slot.bg(cx.theme().bg_hover).children(
        picture.map(|image| img(image).w_full().h(relative(1.)).object_fit(ObjectFit::Cover)),
    )
}
