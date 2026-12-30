use gpui_kit::{
    App, IntoElement, ObjectFit, ParentElement, Pixels, SharedString, Styled, StyledImage, Window,
    div, img, px, relative,
};
use phoenix_model::{Cover, Page};
use phoenix_ui::{ActiveTheme, Images, cover_gradient};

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
            return slot.child(cover_gradient(id));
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
