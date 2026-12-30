//! Easel Chat, as `/api/chat` sends it (apps/web/src/lib/chat/types.ts).

use crate::{lenient, readable};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;

/// The longest message the server takes, in characters.
pub const CHAT_BODY_MAX: usize = 4000;
/// Easel's own agent, and the one automations answer as. Neither is in the agents table.
pub const EASEL_AGENT: &str = "easel";
pub const BOT_AGENT: &str = "bot";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RoomKind {
    #[default]
    Channel,
    Group,
    Dm,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Notify {
    #[default]
    All,
    Mentions,
    None,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatStatus {
    pub emoji: Option<Arc<str>>,
    pub text: Option<Arc<str>>,
    pub until: Option<Arc<str>>,
    /// `busy` or `away`, when that's what they chose to be.
    pub mode: Option<Arc<str>>,
}

impl ChatStatus {
    pub fn is_empty(&self) -> bool {
        self.emoji.as_deref().unwrap_or_default().is_empty()
            && self.text.as_deref().unwrap_or_default().is_empty()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPerson {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub avatar_url: Option<Arc<str>>,
    #[serde(default)]
    pub color: Arc<str>,
    #[serde(default, deserialize_with = "lenient")]
    pub status: Option<ChatStatus>,
    /// In a room's member list: whether they run it.
    #[serde(default)]
    pub role: Option<Arc<str>>,
}

impl ChatPerson {
    pub fn first_name(&self) -> &str {
        self.name.split_whitespace().next().unwrap_or(&self.name)
    }
}

/// Someone's card, as `/api/profiles` sends it.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub name: Arc<str>,
    pub username: Arc<str>,
    pub avatar_url: Option<Arc<str>>,
    pub banner_url: Option<Arc<str>>,
    pub bio: Option<Arc<str>>,
    pub pronouns: Option<Arc<str>>,
    /// The colours they picked for their card, as `#rrggbb`.
    pub accent: Option<Arc<str>>,
    pub accent2: Option<Arc<str>>,
    pub role: Arc<str>,
    pub member_since: Option<Arc<str>>,
    pub status: Option<ChatStatus>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ChatAgent {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub icon: Option<Arc<str>>,
}

/// A heading that groups channels.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ChatCategory {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub position: i64,
}

/// What's behind a conversation (apps/web/src/lib/chat/background.ts).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ChatBackground {
    Preset {
        id: Arc<str>,
    },
    Color {
        color: Arc<str>,
    },
    Image {
        #[serde(rename = "fileId")]
        file_id: Arc<str>,
        #[serde(default)]
        blur: f32,
        #[serde(default)]
        dim: f32,
    },
}

/// An agent working on a reply, and what it says it's doing.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thinking {
    pub agent_id: Arc<str>,
    #[serde(default)]
    pub reply_to: Arc<str>,
    #[serde(default)]
    pub activity: Option<Arc<str>>,
}

/// One room as one person sees it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Room {
    pub id: Arc<str>,
    pub kind: RoomKind,
    #[serde(default)]
    pub name: Option<Arc<str>>,
    #[serde(default)]
    pub topic: Option<Arc<str>>,
    #[serde(default)]
    pub icon: Option<Arc<str>>,
    #[serde(default)]
    pub visibility: Arc<str>,
    #[serde(default)]
    pub min_role: Arc<str>,
    #[serde(default)]
    pub post_policy: Arc<str>,
    /// Only this teamspace's members may see it, at this level or above.
    #[serde(default)]
    pub teamspace_id: Option<Arc<str>>,
    #[serde(default)]
    pub teamspace_level: Option<Arc<str>>,
    #[serde(default)]
    pub category_id: Option<Arc<str>>,
    /// For DMs and groups: the other people, at most eight.
    #[serde(default, deserialize_with = "readable")]
    pub members: Vec<ChatPerson>,
    #[serde(default)]
    pub member_count: u32,
    #[serde(default)]
    pub joined: bool,
    #[serde(default, deserialize_with = "lenient")]
    pub notify: Notify,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default, deserialize_with = "lenient")]
    pub background: Option<ChatBackground>,
    /// `own` or `shared`, when there is one.
    #[serde(default)]
    pub background_source: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub shared_background: Option<ChatBackground>,
    #[serde(default)]
    pub can_share_background: bool,
    #[serde(default)]
    pub last_seq: u64,
    #[serde(default)]
    pub last_read_seq: u64,
    #[serde(default)]
    pub last_message_at: Option<Arc<str>>,
    #[serde(default)]
    pub unread: u64,
    #[serde(default)]
    pub mentions: u64,
    #[serde(default)]
    pub can_post: bool,
    #[serde(default)]
    pub can_manage: bool,
    #[serde(default)]
    pub agents: Vec<Arc<str>>,
    #[serde(default)]
    pub created_at: Arc<str>,
    /// Only when the room is asked for by itself.
    #[serde(default, deserialize_with = "readable")]
    pub thinking: Vec<Thinking>,
}

impl Room {
    pub fn is_private(&self) -> bool {
        self.visibility.as_ref() == "private"
    }

    /// `name`, a group's name, or the people in it.
    pub fn label(&self) -> String {
        if self.kind == RoomKind::Channel {
            return self.name.as_deref().unwrap_or("channel").to_string();
        }
        if let Some(name) = self.name.as_deref().filter(|name| !name.is_empty()) {
            return name.to_string();
        }
        match (self.kind, self.members.as_slice()) {
            (RoomKind::Dm, []) => "Just you".into(),
            (_, []) => "Group".into(),
            (RoomKind::Dm, [them, ..]) => them.name.to_string(),
            (_, members) => {
                let first: Vec<_> = members.iter().take(3).map(ChatPerson::first_name).collect();
                let rest = members.len() - first.len();
                let names = first.join(", ");
                if rest > 0 { format!("{names} +{rest}") } else { names }
            }
        }
    }

    /// The label as it's written in a sentence: `#name` for a channel.
    pub fn title(&self) -> String {
        match self.kind {
            RoomKind::Channel => format!("#{}", self.label()),
            _ => self.label(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomList {
    #[serde(deserialize_with = "readable")]
    pub rooms: Vec<Room>,
    #[serde(default, deserialize_with = "readable")]
    pub categories: Vec<ChatCategory>,
    #[serde(default)]
    pub can_manage_categories: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: Arc<str>,
    pub count: u32,
    #[serde(default)]
    pub users: Vec<Arc<str>>,
}

/// The message a reply answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyRef {
    pub id: Arc<str>,
    #[serde(default)]
    pub seq: u64,
    pub author_id: Arc<str>,
    #[serde(default)]
    pub agent_id: Option<Arc<str>>,
    #[serde(default)]
    pub excerpt: Arc<str>,
    #[serde(default)]
    pub deleted: bool,
    /// Whether the reply told its author. On unless it was switched off.
    #[serde(default = "yes")]
    pub ping: bool,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageKind {
    #[default]
    Text,
    /// Something that happened: a join, a rename.
    System,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: Arc<str>,
    #[serde(default)]
    pub room_id: Arc<str>,
    pub seq: u64,
    pub author_id: Arc<str>,
    #[serde(default)]
    pub agent_id: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub kind: MessageKind,
    #[serde(default)]
    pub body: Arc<str>,
    #[serde(default, deserialize_with = "lenient")]
    pub reply_to: Option<ReplyRef>,
    pub created_at: Arc<str>,
    #[serde(default)]
    pub edited_at: Option<Arc<str>>,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub pinned_at: Option<Arc<str>>,
    #[serde(default, deserialize_with = "readable")]
    pub reactions: Vec<Reaction>,
}

/// Everyone and every agent some messages name.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Directory {
    #[serde(default, deserialize_with = "lenient")]
    pub people: HashMap<Arc<str>, ChatPerson>,
    #[serde(default, deserialize_with = "lenient")]
    pub agents: HashMap<Arc<str>, ChatAgent>,
}

/// An automation's answer that only this person sees.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Whisper {
    pub id: Arc<str>,
    pub body: Arc<str>,
    pub created_at: Arc<str>,
    /// It sits after the message with this number.
    #[serde(default)]
    pub after_seq: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagesPage {
    #[serde(deserialize_with = "readable")]
    pub messages: Vec<Message>,
    #[serde(default)]
    pub has_older: bool,
    #[serde(default)]
    pub has_newer: bool,
    #[serde(flatten)]
    pub directory: Directory,
    #[serde(default, deserialize_with = "readable")]
    pub whispers: Vec<Whisper>,
}

/// What comes back from sending.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
    pub message: Message,
    /// Agents now working on a reply.
    #[serde(default)]
    pub woken: Vec<Arc<str>>,
    #[serde(default, deserialize_with = "readable")]
    pub whispers: Vec<Whisper>,
    /// The answer will be a whisper, which no socket carries.
    #[serde(default)]
    pub private_wait: bool,
    /// People it named who aren't in the room.
    #[serde(default)]
    pub not_in_room: Vec<Arc<str>>,
    /// The game a challenge started.
    #[serde(default, deserialize_with = "crate::lenient")]
    pub game: Option<Box<crate::ChessGame>>,
    #[serde(flatten)]
    pub directory: Directory,
}

/// Over a room's socket.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum RoomEvent {
    Message {
        message: Message,
        #[serde(flatten)]
        directory: Directory,
    },
    Edit {
        message: Message,
    },
    Delete {
        id: Arc<str>,
    },
    Reactions {
        id: Arc<str>,
        #[serde(deserialize_with = "readable")]
        reactions: Vec<Reaction>,
    },
    Pin {
        id: Arc<str>,
        #[serde(default, rename = "pinnedAt")]
        pinned_at: Option<Arc<str>>,
    },
    Room,
    Agent {
        #[serde(rename = "agentId")]
        agent_id: Arc<str>,
        state: Arc<str>,
        #[serde(default, rename = "replyTo")]
        reply_to: Option<Arc<str>>,
        #[serde(default)]
        activity: Option<Arc<str>>,
    },
    Typing {
        #[serde(rename = "userId")]
        user_id: Arc<str>,
    },
    Peers {
        users: Vec<Arc<str>>,
    },
    Chess {
        game: Box<crate::ChessGame>,
        #[serde(default)]
        people: HashMap<Arc<str>, ChatPerson>,
    },
    #[serde(other)]
    Unknown,
}

/// Over the workspace's unread stream.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum HubEvent {
    Unread {
        #[serde(rename = "roomId")]
        room_id: Arc<str>,
        seq: u64,
        #[serde(default)]
        ping: bool,
        #[serde(default)]
        from: Option<Arc<str>>,
        #[serde(default)]
        preview: Option<Arc<str>>,
    },
    Rooms,
    /// It's this person's move in a game.
    Turn {
        #[serde(rename = "roomId")]
        room_id: Arc<str>,
        #[serde(default)]
        from: Arc<str>,
        #[serde(default)]
        san: Option<Arc<str>>,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ChatSearchHit {
    pub message: Message,
    pub room: FoundRoom,
    /// The body with `\u{1}…\u{2}` around the words that matched.
    #[serde(default)]
    pub snippet: Arc<str>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FoundRoom {
    pub id: Arc<str>,
    #[serde(default)]
    pub kind: RoomKind,
    #[serde(default)]
    pub name: Option<Arc<str>>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ChatSearch {
    #[serde(default, deserialize_with = "readable")]
    pub hits: Vec<ChatSearchHit>,
    /// There are more past these.
    #[serde(default)]
    pub more: bool,
    #[serde(flatten)]
    pub directory: Directory,
}

/// A rule that answers messages that say a keyword (apps/web/src/lib/chat/automations.ts).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatAutomation {
    pub id: Arc<str>,
    /// The one conversation it watches, or none for all of them.
    pub room_id: Option<Arc<str>>,
    pub include_dms: bool,
    pub name: Arc<str>,
    pub enabled: bool,
    pub keywords: Vec<Arc<str>>,
    /// `word`, `contains` or `exact`.
    #[serde(rename = "match")]
    pub matches: Arc<str>,
    /// `text` or `ai`.
    pub reply: Arc<str>,
    /// `public` or `private`.
    pub visibility: Arc<str>,
    pub text: Arc<str>,
    pub prompt: Arc<str>,
    pub cooldown_seconds: u32,
    pub run_count: u64,
    pub last_error: Option<Arc<str>>,
}

/// A room's automations, and what this person may do about them.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatAutomations {
    #[serde(deserialize_with = "readable")]
    pub automations: Vec<ChatAutomation>,
    /// The workspace's plan has them.
    pub entitled: bool,
    pub can_manage: bool,
    pub can_manage_all: bool,
    pub ai: AiAvailable,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct AiAvailable {
    pub available: bool,
    pub reason: Option<Arc<str>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sticker {
    pub id: Arc<str>,
    pub name: Arc<str>,
    pub file_id: Arc<str>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomEmoji {
    pub name: Arc<str>,
    pub file_id: Arc<str>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gif {
    #[serde(default)]
    pub id: Arc<str>,
    pub url: Arc<str>,
    /// A smaller copy, for the picker.
    #[serde(default)]
    pub preview: Arc<str>,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub title: Arc<str>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct GifPage {
    /// `giphy`, `tenor`, or none when the server has no key for either.
    #[serde(default)]
    pub provider: Option<Arc<str>>,
    #[serde(default, deserialize_with = "readable")]
    pub results: Vec<Gif>,
    #[serde(default, deserialize_with = "lenient")]
    pub next: Option<Arc<str>>,
}

/// A page named in a message, as this reader may see it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageChip {
    pub id: Arc<str>,
    #[serde(default)]
    pub title: Arc<str>,
    #[serde(default, deserialize_with = "lenient")]
    pub icon: Option<crate::PageIcon>,
    #[serde(default, deserialize_with = "crate::flag")]
    pub no_access: bool,
    #[serde(default, deserialize_with = "crate::flag")]
    pub archived: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_live_events() {
        let read = |text: &str| serde_json::from_str::<RoomEvent>(text).unwrap();
        let message = r#"{"t":"message","message":{"id":"m","seq":3,"authorId":"u","createdAt":"2026-01-01T00:00:00Z","body":"hi"},"people":{"u":{"id":"u","name":"Ada Lovelace"}}}"#;
        let RoomEvent::Message { message, directory } = read(message) else { panic!() };
        assert_eq!((message.seq, message.body.as_ref()), (3, "hi"));
        assert_eq!(directory.people["u"].first_name(), "Ada");
        assert!(matches!(read(r#"{"t":"room"}"#), RoomEvent::Room));
        assert!(matches!(read(r#"{"t":"something-new","x":1}"#), RoomEvent::Unknown));
    }

    #[test]
    fn reads_a_room_with_nothing_set() {
        let text = r#"{"rooms":[{"id":"r","kind":"channel","name":"general","topic":null,"icon":null,"visibility":"public","minRole":"member","teamspaceId":null,"teamspaceLevel":null,"postPolicy":"everyone","categoryId":null,"members":[],"memberCount":3,"joined":true,"notify":"all","hidden":false,"background":null,"backgroundSource":null,"sharedBackground":null,"canShareBackground":true,"lastSeq":8,"lastReadSeq":5,"lastMessageAt":null,"unread":3,"mentions":1,"canPost":true,"canManage":true,"agents":[],"createdAt":"2026-12-29T16:47:12.488Z"}]}"#;
        let list: RoomList = serde_json::from_str(text).unwrap();
        assert_eq!(list.rooms.len(), 1);
        assert_eq!(list.rooms[0].unread, 3);
    }

    #[test]
    fn labels_rooms() {
        let person = |name: &str| ChatPerson { name: name.into(), ..Default::default() };
        let mut room = Room { kind: RoomKind::Group, ..Default::default() };
        assert_eq!(room.label(), "Group");
        room.members = ["Ada L", "Kit M", "Sam", "Jo"].map(person).to_vec();
        assert_eq!(room.label(), "Ada, Kit, Sam +1");
        room.kind = RoomKind::Dm;
        assert_eq!(room.label(), "Ada L");
        let channel = Room { name: Some("general".into()), ..Default::default() };
        assert_eq!(channel.title(), "#general");
    }
}
