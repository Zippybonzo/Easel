//! Small pieces that only Mail has.

use crate::line::Folder;
use crate::types::Label;
use gpui_kit::{
    AnyElement, App, FontWeight, Hsla, IntoElement, ParentElement, Pixels, SharedString, Styled,
    div, prelude::FluentBuilder, px, rgb,
};
use phoenix_model::PageIcon;
use phoenix_model::database::View;
use phoenix_ui::{ActiveTheme, Avatar, icon, page_icon};
use std::sync::Arc;

const FACES: [u32; 10] = [
    0xeb5757, 0xdd6b20, 0xd9a406, 0x0f9d58, 0x0b8043, 0x2383e2, 0x6940a5, 0xad1a72, 0xc14c8a,
    0x337ea9,
];

/// The same address always gets the same colour, and the same one as on the web.
pub fn face_color(address: &str) -> Hsla {
    let seed = address.to_lowercase();
    let hash = seed
        .encode_utf16()
        .fold(0u32, |hash, unit| hash.wrapping_mul(31).wrapping_add(unit.into()));
    rgb(FACES[hash as usize % FACES.len()]).into()
}

/// "Ada Lovelace" as "AL", or an address by what's before the @.
pub fn initials(name: &str, address: &str) -> String {
    let source = match name.trim() {
        "" => address.split('@').next().unwrap_or("?"),
        name => name,
    };
    let split = |c: char| c.is_whitespace() || matches!(c, '.' | '_' | '-');
    let words: Vec<&str> = source.split(split).filter(|word| !word.is_empty()).collect();
    let first = |word: &str| word.chars().next();
    let letters = match words.as_slice() {
        [] => vec!['?'],
        [one] => first(one).into_iter().collect(),
        [one, .., last] => first(one).into_iter().chain(first(last)).collect(),
    };
    letters.into_iter().flat_map(char::to_uppercase).collect()
}

/// A letter or two on the sender's colour, or their picture when they're someone here.
pub fn face(name: &str, address: &str, picture: Option<SharedString>, size: Pixels) -> AnyElement {
    if picture.is_some() {
        return Avatar::new(name.to_string(), size).picture(picture).into_any_element();
    }
    let text = if size < px(24.) {
        initials(name, address).chars().take(1).collect()
    } else {
        initials(name, address)
    };
    div()
        .size(size)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded_full()
        .bg(face_color(if address.is_empty() { name } else { address }))
        .text_color(Hsla::white())
        .text_size((size * 0.4).max(px(9.)))
        .line_height(size)
        .font_weight(FontWeight::SEMIBOLD)
        .child(text)
        .into_any_element()
}

/// A label's tag, with a sparkle when the AI files mail under it.
pub fn label_chip(
    name: impl Into<SharedString>,
    color: &str,
    auto: bool,
    height: f32,
    text: f32,
    cx: &App,
) -> gpui_kit::Div {
    let theme = cx.theme();
    div()
        .h(px(height))
        .max_w(px(160.))
        .flex_none()
        .flex()
        .items_center()
        .gap(px(4.))
        .px(px(6.))
        .rounded(px(4.))
        .bg(theme.chip_color(color))
        .text_color(ink(color, cx))
        .text_size(px(text))
        .line_height(px(height))
        .font_weight(FontWeight::NORMAL)
        .when(auto, |this| {
            this.child(icon("Sparkles").size(px(10.)).color(ink(color, cx).opacity(0.7)))
        })
        .child(div().min_w_0().truncate().child(name.into()))
}

/// The text colour that goes on a tag.
pub fn ink(color: &str, cx: &App) -> Hsla {
    cx.theme().named(&format!("chip-text-{color}")).unwrap_or(cx.theme().chip_text_default)
}

pub fn chip_of(label: &Label, cx: &App) -> gpui_kit::Div {
    label_chip(label.name.clone(), &label.color, label.auto, 20., 12., cx)
}

/// An account's colour.
pub fn dot(color: &str, size: f32, cx: &App) -> impl IntoElement + use<> {
    let color = if color == "default" { "gray" } else { color };
    div().size(px(size)).flex_none().rounded_full().bg(cx.theme().dot_color(color))
}

/// What a view's icon is kept as: an emoji, `lucide:Name:colour`, `file:id`, or a bare name.
pub fn parse_icon(text: &str) -> PageIcon {
    let named = |rest: &str| {
        let (name, color) = rest.rsplit_once(':').unwrap_or((rest, "default"));
        PageIcon::Lucide {
            name: name.into(),
            color: Some(Arc::from(color)).filter(|color: &Arc<str>| &**color != "default"),
        }
    };
    if let Some(rest) = text.strip_prefix("lucide:") {
        named(rest)
    } else if let Some(id) = text.strip_prefix("file:") {
        PageIcon::File { file_id: id.into() }
    } else if text.starts_with(|c: char| c.is_ascii_alphabetic()) {
        named(text)
    } else {
        PageIcon::Emoji { emoji: text.into() }
    }
}

pub fn write_icon(icon: &PageIcon) -> String {
    match icon {
        PageIcon::Emoji { emoji } => emoji.to_string(),
        PageIcon::File { file_id } => format!("file:{file_id}"),
        PageIcon::Lucide { name, color } => match color.as_deref().filter(|c| *c != "default") {
            Some(color) => format!("lucide:{name}:{color}"),
            None => format!("lucide:{name}"),
        },
    }
}

/// A view's own icon, or its folder's.
pub fn view_icon(view: &View, size: f32) -> AnyElement {
    let fallback = Folder::of(view).map_or("view.table", Folder::icon);
    let own = view.icon.as_deref().filter(|icon| !icon.is_empty()).map(parse_icon);
    page_icon(own.as_ref(), fallback, px(size)).into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icons_come_back_as_they_were_kept() {
        for text in ["🏷️", "lucide:Inbox", "lucide:Inbox:red", "file:01ABC"] {
            assert_eq!(write_icon(&parse_icon(text)), text);
        }
        assert!(matches!(parse_icon("Inbox"), PageIcon::Lucide { name, .. } if &*name == "Inbox"));
    }

    #[test]
    fn faces_match_the_web() {
        // avatarColor and initialsOf in src/lib/mail/ui.ts.
        assert_eq!(initials("Ada Lovelace", ""), "AL");
        assert_eq!(initials("", "no-reply@bank.example"), "NR");
        assert_eq!(initials("", ""), "?");
        assert_eq!(face_color("a"), rgb(FACES[97 % 10]).into());
    }
}
