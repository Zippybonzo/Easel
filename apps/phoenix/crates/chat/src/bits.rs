//! Small pieces shared by the conversation, the sidebar and the dialogs.

use gpui_kit::{
    Animation, AnimationExt, App, Div, ElementId, FontWeight, Hsla, IntoElement, ParentElement,
    Pixels, RenderOnce, SharedString, Styled, Window, div, px,
};
use phoenix_model::{ChatAgent, ChatPerson, Room, RoomKind};
use phoenix_ui::{ActiveTheme, AgentAvatar, Avatar, icon, person_color};
use std::time::Duration;

/// Someone's picture, or their initial on their own colour.
pub fn person_avatar(person: Option<&ChatPerson>, size: Pixels) -> Avatar {
    let Some(person) = person else {
        return Avatar::new("Someone", size);
    };
    let picture = person.avatar_url.clone().map(SharedString::from);
    Avatar::new(person.name.to_string(), size).picture(picture).color(person_color(&person.id))
}

pub fn agent_avatar(agent: &ChatAgent, size: Pixels) -> AgentAvatar {
    AgentAvatar::new(agent.id.to_string(), agent.icon.clone().map(SharedString::from), size)
}

/// A room's mark: `#` or a lock for a channel, faces for a DM or a group.
#[derive(IntoElement)]
pub struct RoomIcon {
    kind: RoomKind,
    private: bool,
    emoji: Option<SharedString>,
    people: Vec<ChatPerson>,
    size: Pixels,
    color: Option<Hsla>,
}

impl RoomIcon {
    /// `size` is the glyph's. Faces are drawn 4px larger, as the web app does.
    pub fn new(room: &Room, size: Pixels) -> Self {
        let emoji = room.icon.as_deref().filter(|icon| !icon.starts_with("lucide:"));
        Self {
            kind: room.kind,
            private: room.is_private(),
            emoji: emoji.map(|icon| icon.to_string().into()),
            people: room.members.iter().take(2).cloned().collect(),
            size,
            color: None,
        }
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }
}

impl RenderOnce for RoomIcon {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let size = self.size;
        if self.kind == RoomKind::Channel {
            let slot = div().size(size).flex_none().flex().items_center().justify_center();
            return match self.emoji {
                Some(emoji) => slot
                    .text_size(size * 0.9)
                    .line_height(size)
                    .text_color(theme.emoji_ink)
                    .child(emoji),
                None => {
                    let glyph = icon(if self.private { "Lock" } else { "Hash" }).size(size);
                    slot.child(match self.color {
                        Some(color) => glyph.color(color),
                        None => glyph,
                    })
                }
            };
        }
        let face = size + px(4.);
        let slot = div().size(face).flex_none();
        match self.people.as_slice() {
            [] => slot.rounded_full().bg(theme.bg_active),
            [front, back] if self.kind == RoomKind::Group => {
                let small = (face * 0.72).round();
                let ring = theme.bg_primary;
                slot.relative().child(person_avatar(Some(front), small)).child(
                    div()
                        .absolute()
                        .right(px(-1.5))
                        .bottom(px(-1.5))
                        .p(px(1.5))
                        .rounded_full()
                        .bg(ring)
                        .child(person_avatar(Some(back), small)),
                )
            }
            [one, ..] => slot.child(person_avatar(Some(one), face)),
        }
    }
}

/// "3" or "99+", in the red pill unread mentions have.
pub fn count_pill(count: u64, cx: &App) -> Div {
    let theme = cx.theme();
    div()
        .h(px(16.))
        .min_w(px(16.))
        .px(px(4.))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded_full()
        .bg(theme.danger_fill)
        .text_color(Hsla::white())
        .text_size(px(10.5))
        .line_height(px(16.))
        .font_weight(FontWeight::BOLD)
        .child(if count > 99 { "99+".to_string() } else { count.to_string() })
}

/// The label beside an agent's name.
pub(crate) fn badge(label: &'static str, cx: &App) -> Div {
    let theme = cx.theme();
    div()
        .flex_none()
        .px(px(4.))
        .py(px(1.))
        .rounded(px(4.))
        .bg(theme.accent_bg)
        .text_color(theme.accent_text)
        .text_size(px(10.))
        .line_height(px(13.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(label)
}

/// Three dots that breathe while someone's writing.
#[derive(IntoElement)]
pub(crate) struct TypingDots(pub ElementId);

impl RenderOnce for TypingDots {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let color = cx.theme().text_tertiary;
        div().flex().flex_none().items_center().gap(px(3.)).children((0..3).map(|i| {
            div().size(px(5.)).rounded_full().bg(color).with_animation(
                ElementId::NamedInteger(format!("{}", self.0).into(), i),
                Animation::new(Duration::from_millis(1200)).repeat(),
                move |dot, t| {
                    // Each a little behind the one before, up and back in the first half.
                    let t = (t - i as f32 * 0.15).rem_euclid(1.);
                    let lift = if t < 0.6 { (t / 0.6 * std::f32::consts::PI).sin() } else { 0. };
                    dot.opacity(0.35 + 0.65 * lift)
                },
            )
        }))
    }
}

pub(crate) fn plural(count: u64, one: &str, many: &str) -> String {
    if count == 1 { format!("1 {one}") } else { format!("{count} {many}") }
}
