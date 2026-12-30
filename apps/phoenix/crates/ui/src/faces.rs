//! What people and agents look like without a picture (apps/web/src/lib/colors.ts and
//! src/ui/ai/agent-avatar.tsx).

use crate::{ActiveTheme, icon};
use gpui_kit::{
    App, Hsla, Image, ImageFormat, IntoElement, ParentElement, Pixels, RenderOnce, SharedString,
    Styled, Window, div, img,
};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};

#[derive(serde::Deserialize)]
struct Faces {
    /// Each doodle, with `BACK` where its background colour goes.
    arts: Vec<(String, String)>,
    colors: Vec<(String, String)>,
}

static FACES: LazyLock<Faces> =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/icons/agents.json")).unwrap());

thread_local! {
    static DRAWN: RefCell<HashMap<(usize, usize), Arc<Image>>> = RefCell::default();
}

/// The web app's string hash, so both pick the same.
fn hash(text: &str) -> u32 {
    text.encode_utf16().fold(0, |hash: u32, c| hash.wrapping_mul(31).wrapping_add(c.into()))
}

/// The colour behind someone's initial, always the same for the same person.
pub fn person_color(id: &str) -> Hsla {
    const COLORS: [u32; 10] = [
        0xeb5757, 0xdd6b20, 0xd9a406, 0x0f9d58, 0x0b8043, 0x2383e2, 0x6940a5, 0xad1a72, 0xc14c8a,
        0x337ea9,
    ];
    gpui_kit::rgb(COLORS[hash(id) as usize % COLORS.len()]).into()
}

/// Which doodle and colour an agent wears: the one picked for it, or one that's always its own.
fn face(icon: Option<&str>, seed: &str) -> Result<(usize, usize), SharedString> {
    let faces = &*FACES;
    if let Some(icon) = icon.filter(|icon| !icon.is_empty()) {
        let Some((art, color)) = icon.strip_prefix("art:").and_then(|rest| rest.split_once(':'))
        else {
            return Err(icon.to_string().into());
        };
        let art = faces.arts.iter().position(|(name, _)| name == art);
        let color = faces.colors.iter().position(|(name, _)| name == color);
        if let (Some(art), Some(color)) = (art, color) {
            return Ok((art, color));
        }
    }
    let seed = if seed.is_empty() { "agent" } else { seed };
    let hash = hash(seed);
    Ok((hash as usize % faces.arts.len(), (hash >> 5) as usize % faces.colors.len()))
}

/// An agent's avatar. `icon` is what's stored for it, and `id` picks one if there's nothing.
#[derive(IntoElement)]
pub struct AgentAvatar {
    id: SharedString,
    icon: Option<SharedString>,
    size: Pixels,
}

impl AgentAvatar {
    pub fn new(id: impl Into<SharedString>, icon: Option<SharedString>, size: Pixels) -> Self {
        Self { id: id.into(), icon, size }
    }
}

impl RenderOnce for AgentAvatar {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let (size, theme) = (self.size, cx.theme());
        let slot = div().size(size).flex_none().flex().items_center().justify_center();
        let slot = slot.rounded_full();
        // Easel's own agent and the one automations speak as.
        match self.id.as_ref() {
            "easel" => {
                let face = icon("Easel").size(size * 0.78).color(theme.text_primary);
                return slot.bg(theme.bg_hover).child(face);
            }
            "bot" => {
                let bolt = icon("Zap").size(size * 0.5).color(theme.accent_text);
                return slot.bg(theme.accent_bg).child(bolt);
            }
            _ => {}
        }
        match face(self.icon.as_deref(), &self.id) {
            Ok(key) => {
                let image = DRAWN.with_borrow_mut(|drawn| {
                    let draw = || {
                        let svg = FACES.arts[key.0].1.replace("BACK", &FACES.colors[key.1].1);
                        Arc::new(Image::from_bytes(ImageFormat::Svg, svg.into_bytes()))
                    };
                    drawn.entry(key).or_insert_with(draw).clone()
                });
                slot.child(img(image).size(size))
            }
            Err(emoji) => slot
                .bg(theme.bg_hover)
                .text_size(size * 0.56)
                .line_height(size)
                .text_color(theme.emoji_ink)
                .child(emoji),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn faces_match_the_web_app() {
        assert_eq!(face(Some("art:bulb:coral"), "x"), Ok((1, 1)));
        assert_eq!(face(Some("🦊"), "x"), Err("🦊".into()));
        // A face that doesn't exist falls back to the agent's own.
        assert_eq!(face(Some("art:nobody:coral"), "x"), face(None, "x"));
        assert_eq!(face(None, "agent"), Ok((92750597 % 20, (92750597 >> 5) % 10)));
    }
}
