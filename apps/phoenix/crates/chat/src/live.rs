//! Keeping an open conversation up to date. A room's socket is only open while someone else is
//! there to say something; alone, there's nothing for it to carry.

use crate::history::Entry;
use crate::room::{RoomView, delete};
use futures::StreamExt;
use gpui_kit::{AsyncApp, Context, Task};
use phoenix_client::{Close, Socket, SocketEvent};
use phoenix_core::store;
use phoenix_model::{Directory, MessageKind, RoomEvent, Thinking};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Someone stepping out for a moment shouldn't cost a reconnect.
const LINGER: Duration = Duration::from_secs(15);
const TYPING_SHOWN: Duration = Duration::from_secs(6);
const TYPING_EVERY: Duration = Duration::from_millis(2500);
const AGENT_POLL: Duration = Duration::from_millis(2500);
const AGENT_WAIT: Duration = Duration::from_secs(120);

pub(crate) struct Live {
    socket: Option<Socket>,
    open: bool,
    listen: Task<()>,
    leaving: Option<Task<()>>,
    said_typing: Option<Instant>,
    /// Who else has the room open.
    pub readers: Vec<Arc<str>>,
    typing_ends: Task<()>,
    agents: Task<()>,
    asked: Option<Instant>,
}

impl Default for Live {
    fn default() -> Self {
        Self {
            socket: None,
            open: false,
            listen: Task::ready(()),
            leaving: None,
            said_typing: None,
            readers: Vec::new(),
            typing_ends: Task::ready(()),
            agents: Task::ready(()),
            asked: None,
        }
    }
}

impl Live {
    pub fn is_open(&self) -> bool {
        self.open
    }

    pub fn say_typing(&mut self) {
        if self.said_typing.is_some_and(|at| at.elapsed() < TYPING_EVERY) {
            return;
        }
        if let Some(socket) = self.socket.as_ref().filter(|_| self.open) {
            self.said_typing = Some(Instant::now());
            socket.send_text(r#"{"t":"typing"}"#);
        }
    }

    fn close(&mut self) {
        self.socket = None;
        self.open = false;
        self.listen = Task::ready(());
        self.leaving = None;
        self.readers.clear();
    }
}

impl RoomView {
    /// Opens or lets go of the socket, by who's here.
    pub fn follow(&mut self, cx: &mut Context<Self>) {
        let place = format!("chat:{}", self.id);
        let handle = store(cx);
        let store = handle.read(cx);
        let mut here: Vec<_> = store.others_in(&place).map(|user| user.user_id.clone()).collect();
        here.dedup();
        let wanted = self.on_screen && !here.is_empty() && store.client.session().is_some();
        let client = store.client.clone();
        if self.on_screen && self.live.readers != here {
            self.live.readers = here;
            cx.notify();
        }
        if !wanted {
            if self.live.socket.is_some() && self.live.leaving.is_none() {
                self.live.leaving = Some(cx.spawn(async move |this, cx: &mut AsyncApp| {
                    cx.background_executor().timer(LINGER).await;
                    let _ = this.update(cx, |this, cx| {
                        this.live.close();
                        cx.notify();
                    });
                }));
            }
            return;
        }
        self.live.leaving = None;
        if self.live.socket.is_some() {
            return;
        }
        let (socket, mut events) = client.socket(&format!("/ws/chat/{}", self.id));
        self.live.socket = Some(socket);
        self.live.listen = cx.spawn(async move |this, cx: &mut AsyncApp| {
            while let Some(event) = events.next().await {
                if this.update(cx, |this, cx| this.on_socket(event, cx)).is_err() {
                    break;
                }
            }
        });
    }

    fn on_socket(&mut self, event: SocketEvent, cx: &mut Context<Self>) {
        match event {
            SocketEvent::Open => {
                self.live.open = true;
                // Whatever was said while nothing was listening.
                self.catch_up(cx);
            }
            SocketEvent::Text(text) => match serde_json::from_str(&text) {
                Ok(event) => self.hear(event, cx),
                Err(error) => tracing::debug!(%error, "room event"),
            },
            SocketEvent::Lost => self.live.open = false,
            SocketEvent::Closed(close) => {
                self.live.close();
                if matches!(close, Close::AccessEnded) {
                    self.gone(cx);
                }
            }
            SocketEvent::Binary(_) => {}
        }
    }

    fn hear(&mut self, event: RoomEvent, cx: &mut Context<Self>) {
        match event {
            RoomEvent::Message { message, directory } => {
                self.rooms.update(cx, |rooms, cx| rooms.learn(directory, cx));
                if self.history.has_newer {
                    self.new_below += 1;
                    cx.notify();
                    return;
                }
                let known = self.history.find(&message.id).is_some();
                let gap = message.seq > self.history.last_seq() + 1 && !known;
                let mine = message.author_id == self.me;
                if let Some(agent) = &message.agent_id {
                    self.agent_done(&agent.clone());
                }
                self.typing.retain(|(id, _)| *id != message.author_id);
                if !self.at_bottom() && !known && (!mine || message.agent_id.is_some()) {
                    self.new_below += 1;
                }
                // Joins, renames and agents coming and going change the room too.
                let changed = message.kind == MessageKind::System;
                self.history.merge(vec![message], true);
                self.after_live(cx);
                if gap {
                    self.catch_up(cx);
                }
                if changed {
                    self.load_room(cx);
                }
            }
            RoomEvent::Edit { message } => {
                if self.history.find(&message.id).is_some_and(|at| self.entry(at).settled()) {
                    self.history.merge(vec![message], false);
                    self.changed(cx);
                }
            }
            RoomEvent::Delete { id } => {
                self.history.change(&id, delete);
                self.changed(cx);
            }
            RoomEvent::Reactions { id, reactions } => {
                self.history.change(&id, |message| message.reactions = reactions);
                self.changed(cx);
            }
            RoomEvent::Pin { id, pinned_at } => {
                self.history.change(&id, |message| message.pinned_at = pinned_at);
                self.changed(cx);
            }
            RoomEvent::Room => self.load_room(cx),
            RoomEvent::Agent { agent_id, state, reply_to, activity } => {
                if state.as_ref() == "thinking" {
                    match self.thinking.iter_mut().find(|busy| busy.agent_id == agent_id) {
                        Some(busy) => busy.activity = activity.or(busy.activity.take()),
                        None => {
                            let reply_to = reply_to.unwrap_or_default();
                            self.thinking.push(Thinking { agent_id, reply_to, activity });
                        }
                    }
                } else {
                    self.agent_done(&agent_id);
                    self.catch_up(cx);
                }
                self.tail_changed(cx);
            }
            RoomEvent::Typing { user_id } => {
                if user_id == self.me {
                    return;
                }
                self.typing.retain(|(id, _)| *id != user_id);
                self.typing.push((user_id, Instant::now() + TYPING_SHOWN));
                self.end_typing(cx);
                cx.notify();
            }
            RoomEvent::Peers { .. } | RoomEvent::Unknown => {}
            RoomEvent::Chess { game, people } => {
                let learned = Directory { people, ..Default::default() };
                self.rooms.update(cx, |rooms, cx| rooms.learn(learned, cx));
                if let Some(card) = self.games.get(&game.id) {
                    card.update(cx, |card, cx| card.take(*game, cx));
                }
            }
        }
    }

    fn entry(&self, at: usize) -> &Entry {
        &self.history.entries[at]
    }

    /// Typing fades out by itself.
    fn end_typing(&mut self, cx: &mut Context<Self>) {
        let Some(next) = self.typing.iter().map(|(_, until)| *until).min() else {
            return;
        };
        self.live.typing_ends = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let wait = next.saturating_duration_since(Instant::now());
            cx.background_executor().timer(wait).await;
            let _ = this.update(cx, |this, cx| {
                let now = Instant::now();
                this.typing.retain(|(_, until)| *until > now);
                this.end_typing(cx);
                cx.notify();
            });
        });
    }

    pub fn agent_done(&mut self, id: &str) {
        self.thinking.retain(|busy| busy.agent_id.as_ref() != id);
        if self.thinking.is_empty() {
            self.live.asked = None;
        }
    }

    /// Alone in the room, no socket brings an agent's answer, so it's asked for every couple of
    /// seconds until it comes. `privately` when only this person will see it, which no socket
    /// ever carries.
    pub fn wait_for_agents(&mut self, privately: bool, cx: &mut Context<Self>) {
        let started = Instant::now();
        self.live.asked = Some(started);
        self.live.agents = cx.spawn(async move |this, cx: &mut AsyncApp| {
            loop {
                cx.background_executor().timer(AGENT_POLL).await;
                let Ok(Some((whispers, thinking))) = this.update(cx, |this, cx| {
                    if this.live.asked != Some(started) || started.elapsed() > AGENT_WAIT {
                        this.thinking.clear();
                        this.tail_changed(cx);
                        return None;
                    }
                    let client = &store(cx).read(cx).client;
                    let whispers = privately.then(|| client.whispers(&this.id));
                    let alone = !privately && !this.live.open;
                    let thinking = alone.then(|| client.thinking(&this.id));
                    if alone {
                        this.catch_up(cx);
                    }
                    Some((whispers, thinking))
                }) else {
                    break;
                };
                if let Some(whispers) = whispers
                    && let Ok(whispers) = whispers.await
                {
                    let _ = this.update(cx, |this, cx| {
                        if this.take_whispers(whispers) {
                            this.thinking.clear();
                            this.live.asked = None;
                            this.go_to_end();
                            this.changed(cx);
                        }
                    });
                }
                if let Some(thinking) = thinking
                    && let Ok(now) = thinking.await
                {
                    let _ = this.update(cx, |this, cx| {
                        for busy in &mut this.thinking {
                            let said = now.iter().find(|said| said.agent_id == busy.agent_id);
                            busy.activity = said.and_then(|said| said.activity.clone());
                        }
                        // An automation can finish with nothing to say.
                        let quiet = !now.iter().any(|busy| busy.agent_id.as_ref() == "bot");
                        if started.elapsed() > Duration::from_secs(6) && quiet {
                            this.agent_done("bot");
                        }
                        this.tail_changed(cx);
                    });
                }
            }
        });
    }
}
