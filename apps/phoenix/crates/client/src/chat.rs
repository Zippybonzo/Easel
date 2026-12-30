//! Easel Chat's calls (apps/web/app/api/chat).

use crate::http::{Client, Error, Reply, parse};
use phoenix_model::{
    ChatAgent, ChatAutomation, ChatAutomations, ChatBackground, ChatCategory, ChatPerson,
    ChatSearch, ChessLeaderboard, ChessReply, ChessTurns, CustomEmoji, GifPage, Message,
    MessagesPage, Notify, PageChip, PageIcon, Profile, Reaction, Room, RoomList, Sent, Sticker,
    Thinking, Whisper,
};
use reqwest::Method;
use reqwest::header::CONTENT_TYPE;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::Duration;
use url::form_urlencoded::byte_serialize;

/// Which messages of a room to fetch.
#[derive(Clone, Debug)]
pub enum Messages {
    Newest,
    Before(u64),
    After(u64),
    /// A page with this message in the middle.
    Around(Arc<str>),
}

#[derive(Clone, Debug, Default)]
pub struct ChatQuery {
    pub words: String,
    pub room: Option<Arc<str>>,
    /// Only conversations this person is in, not every channel they could be.
    pub joined: bool,
    /// `channels` or `people`, or both.
    pub kind: Option<&'static str>,
    pub from: Option<Arc<str>>,
    /// The first day to look at, as `YYYY-MM-DD`.
    pub after: Option<String>,
    /// The closest matches first, not the newest.
    pub best: bool,
    pub limit: usize,
    pub offset: usize,
}

/// One field out of an answer that wraps it: `{ "room": … }`.
macro_rules! wrapped {
    ($name:ident, $field:ident: $of:ty) => {
        #[derive(Deserialize)]
        struct $name {
            $field: $of,
        }
        impl From<$name> for $of {
            fn from(from: $name) -> Self {
                from.$field
            }
        }
    };
}
wrapped!(OneRoom, room: Room);
wrapped!(OneMessage, message: Message);
wrapped!(Rooms, channels: Vec<Room>);
wrapped!(People, people: Vec<ChatPerson>);
wrapped!(Members, members: Vec<ChatPerson>);
wrapped!(Agents, agents: Vec<ChatAgent>);
wrapped!(Reactions, reactions: Vec<Reaction>);
wrapped!(Whispers, whispers: Vec<Whisper>);
wrapped!(Working, thinking: Vec<Thinking>);
wrapped!(Stickers, stickers: Vec<Sticker>);
wrapped!(Emoji, emoji: Vec<CustomEmoji>);
wrapped!(OneProfile, profile: Profile);
wrapped!(OneCategory, category: ChatCategory);
wrapped!(OneAutomation, automation: ChatAutomation);
wrapped!(Pages, pages: Vec<PageChip>);

fn escaped(text: &str) -> String {
    byte_serialize(text.as_bytes()).collect()
}

impl Client {
    fn unwrapped<W, T>(&self, reply: Reply<W>) -> Reply<T>
    where
        W: DeserializeOwned + Into<T> + Send + 'static,
        T: Send + 'static,
    {
        Box::pin(async move { reply.await.map(Into::into) })
    }

    fn post<T: DeserializeOwned + Send + 'static>(&self, path: &str, body: &Value) -> Reply<T> {
        self.send(Method::POST, path, body)
    }

    pub fn chat_rooms(&self) -> Reply<RoomList> {
        self.get("/api/chat/rooms")
    }

    pub fn chat_room(&self, id: &str) -> Reply<Room> {
        self.unwrapped::<OneRoom, _>(self.get(&format!("/api/chat/rooms/{id}")))
    }

    /// Finds the conversation with `user`, or starts it.
    pub fn open_dm(&self, user: &str) -> Reply<Room> {
        self.create_room(&json!({ "kind": "dm", "userId": user }))
    }

    pub fn create_room(&self, room: &Value) -> Reply<Room> {
        self.unwrapped::<OneRoom, _>(self.post("/api/chat/rooms", room))
    }

    pub fn change_room(&self, id: &str, patch: &Value) -> Reply<Room> {
        self.unwrapped::<OneRoom, _>(self.send(
            Method::PATCH,
            &format!("/api/chat/rooms/{id}"),
            patch,
        ))
    }

    pub fn archive_room(&self, id: &str) -> Reply<Value> {
        self.send(Method::DELETE, &format!("/api/chat/rooms/{id}"), &json!({}))
    }

    pub fn join_room(&self, id: &str) -> Reply<Room> {
        self.unwrapped::<OneRoom, _>(self.post(&format!("/api/chat/rooms/{id}/join"), &json!({})))
    }

    pub fn leave_room(&self, id: &str) -> Reply<Value> {
        self.post(&format!("/api/chat/rooms/{id}/leave"), &json!({}))
    }

    /// Public channels, whether or not this person is in them.
    pub fn browse_channels(&self) -> Reply<Vec<Room>> {
        self.unwrapped::<Rooms, _>(self.get("/api/chat/browse"))
    }

    /// Everyone who can chat here.
    pub fn chat_people(&self) -> Reply<Vec<ChatPerson>> {
        self.unwrapped::<People, _>(self.get("/api/chat/people"))
    }

    pub fn profile(&self, person: &str) -> Reply<Profile> {
        self.unwrapped::<OneProfile, _>(self.get(&format!("/api/profiles/{person}")))
    }

    pub fn room_members(&self, room: &str) -> Reply<Vec<ChatPerson>> {
        self.unwrapped::<Members, _>(self.get(&format!("/api/chat/rooms/{room}/members")))
    }

    /// Answers with the room to show next, when adding to a DM made a group.
    pub fn add_room_members(&self, room: &str, people: &[Arc<str>]) -> Reply<Value> {
        self.post(&format!("/api/chat/rooms/{room}/members"), &json!({ "userIds": people }))
    }

    pub fn remove_room_member(&self, room: &str, person: &str) -> Reply<Value> {
        let path = format!("/api/chat/rooms/{room}/members?userId={}", escaped(person));
        self.send(Method::DELETE, &path, &json!({}))
    }

    pub fn room_agents(&self, room: &str) -> Reply<Vec<ChatAgent>> {
        self.unwrapped::<Agents, _>(self.get(&format!("/api/chat/rooms/{room}/agents")))
    }

    /// Every agent this person may bring into a conversation.
    pub fn chat_agents(&self) -> Reply<Vec<ChatAgent>> {
        self.unwrapped::<Agents, _>(self.get("/api/chat/agents"))
    }

    /// Answers with the agents the room has now.
    pub fn set_room_agent(&self, room: &str, agent: &str, here: bool) -> Reply<Vec<ChatAgent>> {
        let path = format!("/api/chat/rooms/{room}/agents");
        let reply = if here {
            self.post(&path, &json!({ "agentId": agent }))
        } else {
            let path = format!("{path}?agentId={}", escaped(agent));
            self.send(Method::DELETE, &path, &json!({}))
        };
        self.unwrapped::<Agents, _>(reply)
    }

    pub fn add_category(&self, name: &str) -> Reply<ChatCategory> {
        self.unwrapped::<OneCategory, _>(
            self.post("/api/chat/categories", &json!({ "name": name })),
        )
    }

    pub fn rename_category(&self, id: &str, name: &str) -> Reply<Value> {
        let path = format!("/api/chat/categories/{id}");
        self.send(Method::PATCH, &path, &json!({ "name": name }))
    }

    pub fn delete_category(&self, id: &str) -> Reply<Value> {
        self.send(Method::DELETE, &format!("/api/chat/categories/{id}"), &json!({}))
    }

    pub fn order_categories(&self, ids: &[Arc<str>]) -> Reply<Value> {
        self.send(Method::PATCH, "/api/chat/categories", &json!({ "order": ids }))
    }

    pub fn room_automations(&self, room: &str) -> Reply<ChatAutomations> {
        self.get(&format!("/api/chat/rooms/{room}/automations"))
    }

    pub fn add_automation(&self, room: &str, automation: &Value) -> Reply<ChatAutomation> {
        self.unwrapped::<OneAutomation, _>(
            self.post(&format!("/api/chat/rooms/{room}/automations"), automation),
        )
    }

    pub fn change_automation(&self, id: &str, patch: &Value) -> Reply<ChatAutomation> {
        self.unwrapped::<OneAutomation, _>(self.send(
            Method::PATCH,
            &format!("/api/chat/automations/{id}"),
            patch,
        ))
    }

    pub fn delete_automation(&self, id: &str) -> Reply<Value> {
        self.send(Method::DELETE, &format!("/api/chat/automations/{id}"), &json!({}))
    }

    pub fn set_room_notify(&self, room: &str, notify: Notify) -> Reply<Value> {
        self.room_prefs(room, &json!({ "notify": notify }))
    }

    pub fn hide_room(&self, room: &str) -> Reply<Value> {
        self.room_prefs(room, &json!({ "hidden": true }))
    }

    /// The person's own backdrop. `None` leaves it plain.
    pub fn set_own_background(&self, room: &str, to: Option<&ChatBackground>) -> Reply<Value> {
        self.room_prefs(room, &json!({ "background": to }))
    }

    /// The backdrop everyone in the room sees, unless they picked their own.
    pub fn set_shared_background(&self, room: &str, to: Option<&ChatBackground>) -> Reply<Value> {
        let path = format!("/api/chat/rooms/{room}/background");
        self.send(Method::PUT, &path, &json!({ "background": to }))
    }

    /// Your own choice to have nothing, over what everyone else sees.
    pub fn set_no_background(&self, room: &str) -> Reply<Value> {
        self.room_prefs(room, &json!({ "background": { "kind": "none" } }))
    }

    fn room_prefs(&self, room: &str, prefs: &Value) -> Reply<Value> {
        self.send(Method::PATCH, &format!("/api/chat/rooms/{room}/prefs"), prefs)
    }

    pub fn messages(&self, room: &str, which: &Messages) -> Reply<MessagesPage> {
        let query = match which {
            Messages::Newest => String::new(),
            Messages::Before(seq) => format!("?before={seq}"),
            Messages::After(seq) => format!("?after={seq}"),
            Messages::Around(id) => format!("?around={id}"),
        };
        self.get(&format!("/api/chat/rooms/{room}/messages{query}"))
    }

    pub fn pinned_messages(&self, room: &str) -> Reply<MessagesPage> {
        self.get(&format!("/api/chat/rooms/{room}/pins"))
    }

    /// `id` is made here, so a retry can't post it twice.
    pub fn send_message(
        &self,
        room: &str,
        id: &str,
        body: &str,
        reply_to: Option<&str>,
        ping: bool,
    ) -> Reply<Sent> {
        let body = json!({ "id": id, "body": body, "replyTo": reply_to, "ping": ping });
        self.post(&format!("/api/chat/rooms/{room}/messages"), &body)
    }

    pub fn edit_message(&self, room: &str, id: &str, body: &str) -> Reply<Message> {
        self.unwrapped::<OneMessage, _>(self.send(
            Method::PATCH,
            &format!("/api/chat/rooms/{room}/messages/{id}"),
            &json!({ "body": body }),
        ))
    }

    pub fn delete_message(&self, room: &str, id: &str) -> Reply<Value> {
        self.send(Method::DELETE, &format!("/api/chat/rooms/{room}/messages/{id}"), &json!({}))
    }

    pub fn react(&self, room: &str, id: &str, emoji: &str, on: bool) -> Reply<Vec<Reaction>> {
        self.unwrapped::<Reactions, _>(self.post(
            &format!("/api/chat/rooms/{room}/messages/{id}/reactions"),
            &json!({ "emoji": emoji, "on": on }),
        ))
    }

    pub fn pin_message(&self, room: &str, id: &str, pinned: bool) -> Reply<Value> {
        let path = format!("/api/chat/rooms/{room}/messages/{id}/pin");
        self.post(&path, &json!({ "pinned": pinned }))
    }

    /// Everything up to `seq` has been read, or with `unread`, everything from it hasn't.
    pub fn mark_read(&self, room: &str, seq: u64, unread: bool) -> Reply<Value> {
        let mut body = json!({ "seq": seq });
        if unread {
            body["unread"] = true.into();
        }
        self.post(&format!("/api/chat/rooms/{room}/read"), &body)
    }

    pub fn whispers(&self, room: &str) -> Reply<Vec<Whisper>> {
        self.unwrapped::<Whispers, _>(self.get(&format!("/api/chat/rooms/{room}/whispers")))
    }

    pub fn dismiss_whisper(&self, room: &str, id: &str) -> Reply<Value> {
        let path = format!("/api/chat/rooms/{room}/whispers?id={}", escaped(id));
        self.send(Method::DELETE, &path, &json!({}))
    }

    pub fn thinking(&self, room: &str) -> Reply<Vec<Thinking>> {
        self.unwrapped::<Working, _>(self.get(&format!("/api/chat/rooms/{room}/thinking")))
    }

    pub fn search_chat(&self, query: &ChatQuery) -> Reply<ChatSearch> {
        let limit = if query.limit == 0 { 30 } else { query.limit };
        let mut path = format!(
            "/api/chat/search?limit={limit}&offset={}&q={}",
            query.offset,
            escaped(&query.words)
        );
        let mut and = |name: &str, value: &str| path.push_str(&format!("&{name}={value}"));
        if let Some(room) = &query.room {
            and("room", room);
        }
        if query.joined {
            and("scope", "joined");
        }
        if let Some(kind) = query.kind {
            and("kind", kind);
        }
        if let Some(from) = &query.from {
            and("from", &escaped(from));
        }
        if let Some(after) = &query.after {
            and("after", after);
        }
        if query.best {
            and("sort", "best");
        }
        self.get(&path)
    }

    pub fn gifs(&self, words: &str, next: Option<&str>) -> Reply<GifPage> {
        let next = next.map(|next| format!("&next={}", escaped(next))).unwrap_or_default();
        self.get(&format!("/api/chat/gifs?q={}{next}", escaped(words)))
    }

    pub fn stickers(&self) -> Reply<Vec<Sticker>> {
        self.unwrapped::<Stickers, _>(self.get("/api/workspace/stickers"))
    }

    pub fn custom_emoji(&self) -> Reply<Vec<CustomEmoji>> {
        self.unwrapped::<Emoji, _>(self.get("/api/workspace/emoji"))
    }

    /// The names of pages mentioned in messages, as far as this person may see them.
    pub fn look_up_pages(&self, ids: &[Arc<str>]) -> Reply<Vec<PageChip>> {
        self.unwrapped::<Pages, _>(self.get(&format!("/api/pages/lookup?ids={}", ids.join(","))))
    }

    /// Pages whose title fits, for naming one in a message.
    pub fn find_pages(&self, title: &str) -> Reply<Vec<PageChip>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Hit {
            page_id: Arc<str>,
            #[serde(default)]
            title: Arc<str>,
            #[serde(default, deserialize_with = "phoenix_model::lenient")]
            icon: Option<PageIcon>,
            #[serde(default)]
            row: bool,
        }
        wrapped!(Hits, hits: Vec<Hit>);
        let path = format!("/api/search?titleOnly=1&limit=6&q={}", escaped(title));
        let found: Reply<Vec<Hit>> = self.unwrapped::<Hits, _>(self.get(&path));
        self.run(async move {
            let pages = found.await?.into_iter().filter(|hit| !hit.row);
            let page = |hit: Hit| PageChip {
                id: hit.page_id,
                title: hit.title,
                icon: hit.icon,
                no_access: false,
                archived: false,
            };
            Ok(pages.map(page).collect())
        })
    }

    pub fn start_chess(&self, room: &str, challenge: &Value) -> Reply<Sent> {
        self.post(&format!("/api/chat/rooms/{room}/activities/chess"), challenge)
    }

    /// The game, or word that it hasn't changed since `rev`.
    pub fn chess_game(&self, room: &str, id: &str, rev: Option<u64>) -> Reply<ChessReply> {
        let rev = rev.map(|rev| format!("?rev={rev}")).unwrap_or_default();
        self.get(&format!("/api/chat/rooms/{room}/activities/chess/{id}{rev}"))
    }

    pub fn play_chess(&self, room: &str, id: &str, action: &Value) -> Reply<ChessReply> {
        self.post(&format!("/api/chat/rooms/{room}/activities/chess/{id}"), action)
    }

    pub fn chess_turns(&self) -> Reply<ChessTurns> {
        self.get("/api/chat/activities/chess/mine")
    }

    pub fn chess_leaderboard(&self) -> Reply<ChessLeaderboard> {
        self.get("/api/chat/activities/chess/leaderboard")
    }

    /// Tells the workspace where this window is: `chat:<room>`, a page's id, or nowhere. The
    /// server checks it, so what a socket says for itself doesn't count.
    pub fn announce(&self, workspace: &str, connection: &str, place: Option<&str>) -> Reply<Value> {
        let body = json!({ "ws": workspace, "connId": connection, "pageId": place });
        self.post("/api/presence/navigate", &body)
    }

    /// Uploads a file and answers with its id.
    pub fn upload(&self, name: &str, mime: &str, bytes: Vec<u8>) -> Reply<Arc<str>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Presigned {
            file_id: Arc<str>,
            #[serde(default)]
            deduped: bool,
        }
        let (client, name, mime) = (self.clone(), name.to_string(), mime.to_string());
        self.run(async move {
            let digest: String =
                Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect();
            let about = json!({
                "name": name, "mime": mime, "size": bytes.len(), "sha256": digest,
                "teamspaceId": null,
            });
            let presigned: Presigned = client.post("/api/files/presign", &about).await?;
            let id = presigned.file_id;
            if presigned.deduped {
                return Ok(id);
            }
            // Through the server, which takes it on any network that can reach Easel at all.
            let sent = client
                .request(Method::PUT, &format!("/api/files/{id}/upload"))
                .header(CONTENT_TYPE, mime)
                .timeout(Duration::from_secs(300))
                .body(bytes)
                .send()
                .await?;
            if !sent.status().is_success() {
                let status = sent.status().as_u16();
                let said: Value = parse(&sent.bytes().await?).unwrap_or_default();
                let message = said["error"]["message"].as_str().unwrap_or("That upload failed.");
                return Err(Error::Refused { status, message: message.into() });
            }
            let done: Value = client.post(&format!("/api/files/{id}/complete"), &json!({})).await?;
            if done["status"] == "ready" {
                Ok(id)
            } else {
                Err(Error::Refused { status: 422, message: "That upload failed.".into() })
            }
        })
    }
}
