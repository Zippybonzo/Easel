use crate::{ActiveTheme, Icon, Images, icon};
use gpui_kit::{
    App, IntoElement, ObjectFit, ParentElement, Pixels, RenderOnce, SharedString, Styled,
    StyledImage, Window, div, img, px,
};
use phoenix_model::PageIcon;

/// A page's icon in a square of `size`, or the plain icon for what it is.
pub fn page_icon(icon: Option<&PageIcon>, fallback: &'static str, size: Pixels) -> PageIconView {
    PageIconView { icon: icon.cloned(), fallback, size }
}

#[derive(IntoElement)]
pub struct PageIconView {
    icon: Option<PageIcon>,
    fallback: &'static str,
    size: Pixels,
}

impl RenderOnce for PageIconView {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let size = self.size;
        let slot = div().size(size).flex_none().flex().items_center().justify_center();
        let fallback = |cx: &App| icon(self.fallback).size(size).color(cx.theme().text_tertiary);
        match self.icon {
            Some(PageIcon::Emoji { emoji }) => slot
                // Emoji glyphs are wider than their font size.
                .text_size(size * 0.86)
                .line_height(size)
                .text_color(cx.theme().emoji_ink)
                .child(SharedString::from(emoji)),
            Some(PageIcon::Lucide { name, color }) => {
                let color = color
                    .and_then(|name| cx.theme().text_color(&name))
                    .unwrap_or(cx.theme().text_secondary);
                match Icon::lucide(&name) {
                    Some(icon) => slot.child(icon.size(size).color(color)),
                    None => slot.child(fallback(cx)),
                }
            }
            Some(PageIcon::File { file_id }) => {
                let address = SharedString::from(format!("/api/files/{file_id}?v=thumb"));
                match Images::get(&address, window, cx) {
                    Some(image) => slot
                        .child(img(image).size(size).rounded(px(3.)).object_fit(ObjectFit::Cover)),
                    None => slot,
                }
            }
            None => slot.child(fallback(cx)),
        }
    }
}
