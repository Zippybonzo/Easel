//! Chess in Easel Chat (apps/web/src/lib/chess/types.ts). The server keeps the rules; the app
//! only draws a game and offers moves.

use crate::ChatPerson;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChessStatus {
    #[default]
    Pending,
    Active,
    Finished,
    Declined,
    Cancelled,
    Expired,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChessClock {
    pub kind: ClockKind,
    /// The whole bank, or the time for each move of a daily game.
    pub base_ms: i64,
    #[serde(default)]
    pub inc_ms: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClockKind {
    Fischer,
    Daily,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChessGame {
    pub id: Arc<str>,
    pub room_id: Arc<str>,
    #[serde(default)]
    pub message_id: Option<Arc<str>>,
    pub status: ChessStatus,
    pub challenger_id: Arc<str>,
    #[serde(default)]
    pub opponent_id: Option<Arc<str>>,
    #[serde(default)]
    pub challenger_color: Arc<str>,
    #[serde(default, deserialize_with = "crate::flag")]
    pub rated: bool,
    #[serde(default)]
    pub white_id: Option<Arc<str>>,
    #[serde(default)]
    pub black_id: Option<Arc<str>>,
    pub fen: Arc<str>,
    /// Every move so far, in SAN.
    #[serde(default)]
    pub moves: Vec<Arc<str>>,
    #[serde(default)]
    pub ply: usize,
    #[serde(default)]
    pub rev: u64,
    #[serde(default)]
    pub draw_offer_by: Option<Arc<str>>,
    #[serde(default)]
    pub result: Option<Arc<str>>,
    #[serde(default)]
    pub reason: Option<Arc<str>>,
    #[serde(default)]
    pub white_rating: Option<i32>,
    #[serde(default)]
    pub black_rating: Option<i32>,
    #[serde(default)]
    pub white_delta: Option<i32>,
    #[serde(default)]
    pub black_delta: Option<i32>,
    #[serde(default, deserialize_with = "crate::lenient")]
    pub clock: Option<ChessClock>,
    #[serde(default)]
    pub white_ms: Option<i64>,
    #[serde(default)]
    pub black_ms: Option<i64>,
    /// When the side to move runs out of time, on the server's clock.
    #[serde(default)]
    pub deadline_at: Option<i64>,
    #[serde(default)]
    pub server_now: i64,
    #[serde(default)]
    pub created_at: Arc<str>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum ChessReply {
    Game {
        game: Box<ChessGame>,
        #[serde(default)]
        people: HashMap<Arc<str>, ChatPerson>,
    },
    Unchanged {
        #[allow(dead_code)]
        unchanged: bool,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChessStanding {
    pub user_id: Arc<str>,
    #[serde(default)]
    pub rank: u32,
    #[serde(default)]
    pub rating: i32,
    #[serde(default)]
    pub games: u32,
    #[serde(default)]
    pub wins: u32,
    #[serde(default)]
    pub losses: u32,
    #[serde(default)]
    pub draws: u32,
    #[serde(default)]
    pub provisional: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ChessLeaderboard {
    #[serde(default, deserialize_with = "crate::readable")]
    pub standings: Vec<ChessStanding>,
    #[serde(default, deserialize_with = "crate::lenient")]
    pub me: Option<ChessStanding>,
    #[serde(default)]
    pub people: HashMap<Arc<str>, ChatPerson>,
}

/// One of this person's games under way.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChessTurn {
    pub game_id: Arc<str>,
    pub room_id: Arc<str>,
    #[serde(default)]
    pub message_id: Option<Arc<str>>,
    pub opponent_id: Arc<str>,
    #[serde(default)]
    pub your_move: bool,
    #[serde(default)]
    pub deadline_at: Option<i64>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ChessTurns {
    #[serde(default, deserialize_with = "crate::readable")]
    pub games: Vec<ChessTurn>,
    #[serde(default)]
    pub people: HashMap<Arc<str>, ChatPerson>,
}
