//! What the server sends, as plain data. One file per part of the app.
//!
//! Everything here has to survive a server newer or older than the app: fields the app can do
//! without have a default, and lists drop entries they can't read rather than failing whole.

mod account;
mod chat;
mod chess;
pub mod database;
mod page;
pub mod prefs;
mod sidebar;

pub use account::{Me, User, Workspace};
pub use chat::{
    AiAvailable, BOT_AGENT, CHAT_BODY_MAX, ChatAgent, ChatAutomation, ChatAutomations,
    ChatBackground, ChatCategory, ChatPerson, ChatSearch, ChatSearchHit, ChatStatus, CustomEmoji,
    Directory, EASEL_AGENT, FoundRoom, Gif, GifPage, HubEvent, Message, MessageKind, MessagesPage,
    Notify, PageChip, Profile, Reaction, ReplyRef, Room, RoomEvent, RoomKind, RoomList, Sent,
    Sticker, Thinking, Whisper,
};
pub use chess::{
    ChessClock, ChessGame, ChessLeaderboard, ChessReply, ChessStanding, ChessStatus, ChessTurn,
    ChessTurns, ClockKind,
};
pub use database::OpenDatabase;
pub use page::{Cover, DocumentSnapshot, OpenPage, Page, PageIcon, PageStyle, Trail, TrailStep};
pub use prefs::{
    CHAT_LAYOUT, CustomSection, FOOT, HOME_LAYOUT, Item, Layout, MOST_LAYOUTS, SidebarPrefs,
    built_in_name,
};
pub use sidebar::{Sidebar, SidebarNode, Teamspace, ViewRef};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};

/// A field this version can't read counts as missing.
pub fn lenient<'de, D: Deserializer<'de>, T: DeserializeOwned + Default>(
    from: D,
) -> Result<T, D::Error> {
    let value = serde_json::Value::deserialize(from)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// A list without the entries this version can't read.
pub(crate) fn readable<'de, D: Deserializer<'de>, T: DeserializeOwned>(
    from: D,
) -> Result<Vec<T>, D::Error> {
    let list = Option::<Vec<serde_json::Value>>::deserialize(from)?.unwrap_or_default();
    Ok(list.into_iter().filter_map(|value| serde_json::from_value(value).ok()).collect())
}

/// D1 keeps booleans as 0 and 1, and not every route turns them back.
pub(crate) fn flag<'de, D: Deserializer<'de>>(from: D) -> Result<bool, D::Error> {
    Ok(match serde_json::Value::deserialize(from)? {
        serde_json::Value::Bool(value) => value,
        serde_json::Value::Number(value) => value.as_f64() != Some(0.0),
        _ => false,
    })
}
