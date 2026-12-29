//! One conversation: its messages, what's happening in it, and everything done to them.
//! `rows.rs` draws the messages and `live.rs` keeps them up to date.

use crate::body::{Body, excerpt, to_display};
use crate::composer::{Composer, ComposerEvent, Reply};
use crate::edit::{EditBox, EditEvent};
use crate::flow::{Act, Does, FlowKey, Flows, Pen};
use crate::history::{History, Sending, new_id, with_reaction};
use crate::live::Live;
use crate::panels::{Panel, PanelKind};
use crate::rooms::{Rooms, RoomsEvent, rooms};
use crate::words::{Words, in_app};
use gpui_kit::{
    App, AppContext, AsyncApp, Bounds, ClipboardItem, Context, Entity, FocusHandle, Focusable,
    ListAlignment, ListOffset, ListState, Pixels, Point, SharedString, Subscription, Task, Window,
    px,
};
use phoenix_client::{Error, Messages, Reply as Answer};
use phoenix_core::{Config, Route, Screen, StoreEvent, follow, store, time_label};
use phoenix_model::{
    CHAT_BODY_MAX, Message, MessageKind, MessagesPage, ReplyRef, Room, RoomKind, Thinking,
};
use phoenix_ui::{ActiveTheme, Confirm, Spot, Toast};
use std::cell::RefCell;
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// This close to the end counts as being there.
const NEAR_BOTTOM: Pixels = px(120.);
/// How long something has to be on screen to have been read.
const READ_AFTER: Duration = Duration::from_millis(600);
/// How many messages are kept for next time: about what the server sends as a page.
const KEEP: usize = 60;
pub(crate) const FLASH: Duration = Duration::from_millis(2400);

pub(crate) enum Trouble {
    /// Private, archived, or left.
    Missing,
    Failed(SharedString),
}

/// A place in the conversation's text.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Spotted {
    pub key: FlowKey,
    pub offset: usize,
}

#[derive(Default)]
pub(crate) struct Selection {
    pub ends: Option<(Spotted, Spotted)>,
    pub dragging: bool,
}

/// Where each message was drawn in the last frame, to know which one the pointer is on.
pub(crate) type Marks = Rc<RefCell<Vec<(Arc<str>, Bounds<Pixels>)>>>;

pub(crate) struct RoomView {
    pub id: Arc<str>,
    pub me: Arc<str>,
    pub rooms: Entity<Rooms>,
    pub focus: FocusHandle,
    pub history: History,
    pub loaded: bool,
    pub loading_older: bool,
    loading_newer: bool,
    pub trouble: Option<Trouble>,
    /// What had been read when the room was opened. "New" stays there while it's read.
    pub read_mark: Option<u64>,
    /// The newest message that's been told to the server as read.
    sent_read: u64,
    /// "Mark unread" was used when this was the last message, so reading waits for a newer one.
    unread_hold: Option<u64>,
    reading: Task<()>,
    pub list: ListState,
    /// The rows as the list last knew them, to tell it only what changed.
    drawn: Vec<(Arc<str>, u64)>,
    pub words: HashMap<Arc<str>, (u64, Rc<Words>)>,
    pub flows: Flows,
    pub marks: Marks,
    pub selection: Selection,
    pub hovered: Option<Arc<str>>,
    pub lit: Option<(Arc<str>, Instant)>,
    pub editing: Option<(Arc<str>, Entity<EditBox>, Subscription)>,
    pub composer: Entity<Composer>,
    pub thinking: Vec<Thinking>,
    /// Who's writing, and until when that's believed.
    pub typing: Vec<(Arc<str>, Instant)>,
    /// People a message named who aren't in the room, so never heard.
    pub outside: Vec<Arc<str>>,
    pub new_below: usize,
    pub was_at_bottom: bool,
    pub joining: bool,
    pub panel: Option<Entity<Panel>>,
    pub more: Spot,
    pub react_bar: Spot,
    pub react_row: Spot,
    pub act: Act,
    pub live: Live,
    pub on_screen: bool,
    /// Which answer to a reaction counts: only the last one asked for.
    react_turns: HashMap<Arc<str>, usize>,
    names: u64,
    pub games: HashMap<Arc<str>, Entity<crate::chess::GameCard>>,
    opened: Instant,
    _subscriptions: Vec<Subscription>,
}

pub(crate) fn open(id: Arc<str>, window: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|cx| RoomView::new(id, window, cx));
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, window, cx| {
        let _ = shown.update(cx, |this, cx| this.shown(on, window, cx));
    })
}

impl Focusable for RoomView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl RoomView {
    fn new(id: Arc<str>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let rooms = rooms(cx);
        let me = store(cx).read(cx).user.id.clone();
        let composer = cx.new(|cx| Composer::new(id.clone(), rooms.clone(), window, cx));
        let subscriptions = vec![
            cx.subscribe_in(&composer, window, Self::on_composer),
            cx.subscribe(&rooms, Self::on_rooms),
            cx.subscribe(&store(cx), |this, _, event, cx| {
                if matches!(event, StoreEvent::PresenceChanged) {
                    this.follow(cx);
                }
            }),
            cx.observe_window_activation(window, |this, window, cx| {
                if window.is_window_active() && this.on_screen {
                    this.read_soon(cx);
                    this.catch_up(cx);
                }
            }),
        ];
        let list = ListState::new(2, ListAlignment::Bottom, px(800.));
        list.set_follow_mode(gpui_kit::FollowMode::Tail);
        let weak = cx.weak_entity();
        let act: Act = Rc::new(move |does, at, window, cx| {
            let _ = weak.update(cx, |this, cx| this.act_on(does, at, window, cx));
        });
        let mut this = Self {
            id,
            me,
            rooms,
            focus: cx.focus_handle(),
            history: History::default(),
            loaded: false,
            loading_older: false,
            loading_newer: false,
            trouble: None,
            read_mark: None,
            sent_read: 0,
            unread_hold: None,
            reading: Task::ready(()),
            list,
            drawn: Vec::new(),
            words: HashMap::new(),
            flows: Flows::default(),
            marks: Marks::default(),
            selection: Selection::default(),
            hovered: None,
            lit: None,
            editing: None,
            composer,
            thinking: Vec::new(),
            typing: Vec::new(),
            outside: Vec::new(),
            new_below: 0,
            was_at_bottom: true,
            joining: false,
            panel: None,
            more: Spot::default(),
            react_bar: Spot::default(),
            react_row: Spot::default(),
            act,
            live: Live::default(),
            on_screen: false,
            react_turns: HashMap::new(),
            names: 0,
            games: HashMap::new(),
            opened: Instant::now(),
            _subscriptions: subscriptions,
        };
        let id = this.id.clone();
        if let Some(page) = this.rooms.update(cx, |rooms, cx| rooms.recall(&id, cx)) {
            this.history.has_older = page.has_older;
            this.history.replace(page.messages.clone());
            this.loaded = true;
            this.sync(cx);
            tracing::debug!(us = this.opened.elapsed().as_micros() as u64, "room filled from kept");
        }
        this
    }

    pub fn room<'a>(&self, cx: &'a App) -> Option<&'a Room> {
        self.rooms.read(cx).room(&self.id)
    }

    pub fn can_post(&self, cx: &App) -> bool {
        self.room(cx).is_some_and(|room| room.can_post && (room.joined || !is_channel(room)))
    }

    pub fn can_moderate(&self, cx: &App) -> bool {
        self.room(cx).is_some_and(|room| room.can_manage || !is_channel(room))
    }

    fn place(&self) -> Arc<str> {
        format!("chat:{}", self.id).into()
    }

    // ----- Coming and going -----------------------------------------------------------------------

    fn shown(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        let place = self.place();
        if !on {
            self.on_screen = false;
            self.reading = Task::ready(());
            store(cx).update(cx, |store, cx| store.leave_place(&place, cx));
            self.rooms.update(cx, |rooms, cx| {
                if rooms.active() == Some(&self.id) {
                    rooms.set_active(None, cx);
                }
            });
            self.composer.update(cx, |composer, cx| composer.put_away(cx));
            self.keep(cx);
            self.follow(cx);
            return;
        }
        // Called again once a session that opened from disk is signed in.
        let arriving = !std::mem::replace(&mut self.on_screen, true);
        store(cx).update(cx, |store, cx| store.set_place(Some(place), cx));
        if arriving {
            self.unread_hold = None;
            self.sent_read = 0;
            self.new_below = 0;
            self.read_mark = self.room(cx).map(|room| room.last_read_seq);
            self.start_at_unread();
            let composer = self.composer.clone();
            composer.update(cx, |composer, cx| composer.focus(window, cx));
        }
        let id = self.id.clone();
        self.rooms.update(cx, |rooms, cx| rooms.set_active(Some(id), cx));
        if store(cx).read(cx).client.session().is_none() {
            return;
        }
        if !self.take_aim(cx) {
            self.load_newest(cx);
        }
        self.load_room(cx);
        self.follow(cx);
        self.read_soon(cx);
        cx.notify();
    }

    /// At the first message that hasn't been read, or the newest.
    fn start_at_unread(&mut self) {
        let unread = self.first_new();
        match unread {
            Some(at) if self.loaded => {
                self.list.scroll_to(ListOffset { item_ix: at + 1, offset_in_item: px(0.) });
                self.was_at_bottom = false;
            }
            _ => self.go_to_end(),
        }
    }

    fn first_new(&self) -> Option<usize> {
        let read = self.read_mark?;
        self.history.entries.iter().position(|entry| {
            entry.settled() && entry.message.seq > read && entry.message.author_id != self.me
        })
    }

    pub fn go_to_end(&mut self) {
        self.list.set_follow_mode(gpui_kit::FollowMode::Tail);
        self.was_at_bottom = true;
        self.new_below = 0;
    }

    /// Asks for something and does something with the answer, or says why it couldn't.
    pub fn ask<T: Send + 'static>(
        &self,
        answer: Answer<T>,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Self, Result<T, Error>, &mut Context<Self>) + 'static,
    ) {
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let answer = answer.await;
            let _ = this.update(cx, |this, cx| then(this, answer, cx));
        })
        .detach();
    }

    pub fn load_newest(&mut self, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.messages(&self.id, &Messages::Newest);
        self.ask(reply, cx, |this, page, cx| match page {
            Ok(page) => this.take_newest(page, cx),
            Err(error) => this.trouble_from(error, cx),
        });
    }

    pub fn trouble_from(&mut self, error: Error, cx: &mut Context<Self>) {
        match error {
            Error::Refused { status: 403 | 404, .. } => self.gone(cx),
            // What's here already is worth more than an apology.
            error if !self.loaded => {
                self.trouble = Some(Trouble::Failed(error.to_string().into()));
            }
            _ => {}
        }
        cx.notify();
    }

    pub fn gone(&mut self, cx: &mut Context<Self>) {
        self.trouble = Some(Trouble::Missing);
        let id = self.id.clone();
        self.rooms.update(cx, |rooms, cx| rooms.drop_room(&id, cx));
        cx.notify();
    }

    fn take_newest(&mut self, page: MessagesPage, cx: &mut Context<Self>) {
        self.trouble = None;
        let first = !std::mem::replace(&mut self.loaded, true);
        if first {
            tracing::debug!(us = self.opened.elapsed().as_micros() as u64, "room filled");
        }
        self.rooms.update(cx, |rooms, cx| rooms.learn(page.directory, cx));
        // Reading back through the past: this page belongs somewhere further on.
        if self.history.has_newer {
            return;
        }
        let from = page.messages.first().map_or(0, |message| message.seq);
        let known = self.history.last_seq();
        if first || from > known + 1 {
            self.history.replace(page.messages);
            self.history.has_older = page.has_older;
        } else {
            let older = self.history.first_seq().is_some_and(|first| first < from);
            self.history.merge(page.messages, false);
            if !older {
                self.history.has_older = page.has_older;
            }
        }
        self.history.whispers = page.whispers;
        self.changed(cx);
        if first {
            if self.read_mark.is_none() {
                self.read_mark = self.room(cx).map(|room| room.last_read_seq);
            }
            self.start_at_unread();
        }
        self.keep(cx);
        self.read_soon(cx);
    }

    pub fn load_room(&mut self, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        self.ask(client.chat_room(&self.id), cx, |this, room, cx| match room {
            Ok(mut room) => {
                let thinking = std::mem::take(&mut room.thinking);
                this.read_mark.get_or_insert(room.last_read_seq);
                this.rooms.update(cx, |rooms, cx| rooms.put(room, cx));
                if !thinking.is_empty() && this.thinking.is_empty() {
                    this.thinking = thinking;
                    this.wait_for_agents(false, cx);
                }
                cx.notify();
            }
            Err(error) => this.trouble_from(error, cx),
        });
        self.ask(client.room_agents(&self.id), cx, |this, agents, cx| {
            if let Ok(agents) = agents {
                let agents = agents.into_iter().map(|agent| (agent.id.clone(), agent)).collect();
                let learned = phoenix_model::Directory { agents, ..Default::default() };
                this.rooms.update(cx, |rooms, cx| rooms.learn(learned, cx));
            }
        });
    }

    /// Gets what was said since the last message here.
    pub fn catch_up(&mut self, cx: &mut Context<Self>) {
        if self.history.has_newer || !self.loaded {
            return;
        }
        let since = Messages::After(self.history.last_seq());
        let reply = store(cx).read(cx).client.messages(&self.id, &since);
        self.ask(reply, cx, |this, page, cx| {
            if let Ok(page) = page {
                this.take_live(page, cx);
            }
        });
    }

    /// Messages that just happened.
    pub fn take_live(&mut self, page: MessagesPage, cx: &mut Context<Self>) {
        self.rooms.update(cx, |rooms, cx| rooms.learn(page.directory, cx));
        if self.history.has_newer || page.messages.is_empty() {
            return;
        }
        for message in &page.messages {
            if let Some(agent) = &message.agent_id {
                self.agent_done(&agent.clone());
            }
        }
        let news = page
            .messages
            .iter()
            .filter(|m| m.author_id != self.me || m.agent_id.is_some())
            .filter(|m| self.history.find(&m.id).is_none())
            .count();
        if !self.at_bottom() {
            self.new_below += news;
        }
        self.history.has_newer = page.has_newer;
        self.history.merge(page.messages, true);
        self.after_live(cx);
    }

    pub fn after_live(&mut self, cx: &mut Context<Self>) {
        if let Some(last) = self.history.entries.iter().rfind(|entry| entry.settled()) {
            let (seq, at) = (last.message.seq, last.message.created_at.clone());
            self.rooms.update(cx, |rooms, cx| {
                rooms.patch(
                    &self.id,
                    |room| {
                        if seq > room.last_seq {
                            (room.last_seq, room.last_message_at) = (seq, Some(at));
                        }
                    },
                    cx,
                );
            });
        }
        self.changed(cx);
        self.read_soon(cx);
    }

    fn load_older(&mut self, cx: &mut Context<Self>) {
        let Some(first) = self.history.first_seq() else {
            return;
        };
        self.loading_older = true;
        let reply = store(cx).read(cx).client.messages(&self.id, &Messages::Before(first));
        self.ask(reply, cx, |this, page, cx| {
            this.loading_older = false;
            if let Ok(page) = page {
                this.history.has_older = page.has_older;
                this.rooms.update(cx, |rooms, cx| rooms.learn(page.directory, cx));
                this.history.merge(page.messages, false);
                this.changed(cx);
            }
        });
    }

    fn load_newer(&mut self, cx: &mut Context<Self>) {
        self.loading_newer = true;
        let since = Messages::After(self.history.last_seq());
        let reply = store(cx).read(cx).client.messages(&self.id, &since);
        self.ask(reply, cx, |this, page, cx| {
            this.loading_newer = false;
            if let Ok(page) = page {
                this.list.set_follow_mode(gpui_kit::FollowMode::Normal);
                this.history.has_newer = page.has_newer;
                this.rooms.update(cx, |rooms, cx| rooms.learn(page.directory, cx));
                this.history.merge(page.messages, false);
                this.changed(cx);
            }
        });
    }

    /// The newest messages, wherever the history has been read back to.
    pub fn go_to_present(&mut self, cx: &mut Context<Self>) {
        if self.history.has_newer {
            let reply = store(cx).read(cx).client.messages(&self.id, &Messages::Newest);
            self.ask(reply, cx, |this, page, cx| match page {
                Ok(page) => {
                    this.history.has_newer = false;
                    this.history.replace(Vec::new());
                    this.take_newest(page, cx);
                    this.go_to_end();
                }
                Err(_) => Toast::new("Couldn’t load the newest messages").error().show(cx),
            });
        }
        self.go_to_end();
        cx.notify();
    }

    /// Goes to the message a link or a search was for, if one was.
    fn take_aim(&mut self, cx: &mut Context<Self>) -> bool {
        let id = self.id.clone();
        let message = self.rooms.update(cx, |rooms, _| rooms.take_aim(&id));
        if let Some(message) = &message {
            self.jump(message, cx);
        }
        message.is_some()
    }

    /// Brings a message into view and lights it up, fetching what's around it if it isn't here.
    pub fn jump(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        if let Some(at) = self.history.find(id) {
            self.show_message(at, cx);
            return;
        }
        let around = Messages::Around(id.clone());
        let reply = store(cx).read(cx).client.messages(&self.id, &around);
        let id = id.clone();
        self.ask(reply, cx, move |this, page, cx| match page {
            Ok(page) => {
                this.loaded = true;
                this.rooms.update(cx, |rooms, cx| rooms.learn(page.directory, cx));
                this.history.replace(page.messages);
                (this.history.has_older, this.history.has_newer) = (page.has_older, page.has_newer);
                this.changed(cx);
                if let Some(at) = this.history.find(&id) {
                    this.show_message(at, cx);
                }
            }
            Err(error) => Toast::new(error.to_string()).error().show(cx),
        });
    }

    fn show_message(&mut self, at: usize, cx: &mut Context<Self>) {
        self.list.set_follow_mode(gpui_kit::FollowMode::Normal);
        let half = self.list.viewport_bounds().size.height / 2.;
        // In the middle, or as near as its neighbours' heights are known.
        self.list.scroll_to(ListOffset { item_ix: at + 1, offset_in_item: px(0.) });
        if half > px(0.) {
            self.list.scroll_by(-half + px(40.));
        }
        self.was_at_bottom = false;
        self.lit = Some((self.history.entries[at].message.id.clone(), Instant::now()));
        cx.notify();
    }

    /// Keeps the newest messages for the next time the room opens.
    fn keep(&mut self, cx: &mut Context<Self>) {
        if self.history.has_newer || !self.loaded {
            return;
        }
        let settled = self.history.entries.iter().filter(|entry| entry.settled());
        let count = settled.clone().count();
        let messages: Vec<_> =
            settled.skip(count.saturating_sub(KEEP)).map(|entry| entry.message.clone()).collect();
        let page = MessagesPage {
            has_older: self.history.has_older || count > KEEP,
            messages,
            ..Default::default()
        };
        let id = self.id.clone();
        self.rooms.update(cx, |rooms, cx| rooms.keep(&id, page, cx));
    }

    fn on_rooms(&mut self, _: Entity<Rooms>, event: &RoomsEvent, cx: &mut Context<Self>) {
        match event {
            RoomsEvent::Changed => cx.notify(),
            RoomsEvent::Names => {
                // Words with a name in them may wrap differently now.
                let names = self.rooms.read(cx).names_version();
                if std::mem::replace(&mut self.names, names) != names {
                    self.list.remeasure();
                }
                cx.notify();
            }
            RoomsEvent::News(room) if *room == self.id && !self.live.is_open() => self.catch_up(cx),
            RoomsEvent::Aimed => {
                if self.on_screen {
                    self.take_aim(cx);
                }
            }
            RoomsEvent::Started(sent) if sent.message.room_id == self.id => {
                self.history.merge(vec![sent.message.clone()], true);
                self.settle_sent((**sent).clone(), cx);
            }
            RoomsEvent::News(_) | RoomsEvent::ChessTurn | RoomsEvent::Started(_) => {}
        }
    }

    // ----- Rows -----------------------------------------------------------------------------------

    /// Something about the messages changed: redraws, and tells the list which rows did.
    pub fn changed(&mut self, cx: &mut Context<Self>) {
        self.sync(cx);
        cx.notify();
    }

    fn sync(&mut self, _: &mut Context<Self>) {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let rows: Vec<_> = (0..self.history.entries.len())
            .map(|at| {
                let (entry, mut hash) = (&self.history.entries[at], DefaultHasher::new());
                let message = &entry.message;
                self.history.sits(at, self.read_mark, &self.me).hash(&mut hash);
                (&message.body, &message.edited_at, &message.pinned_at).hash(&mut hash);
                (message.deleted, entry.sending == Sending::Failed).hash(&mut hash);
                for reaction in &message.reactions {
                    (&reaction.emoji, reaction.count, &reaction.users).hash(&mut hash);
                }
                for whisper in self.history.whispers_after(at) {
                    whisper.id.hash(&mut hash);
                }
                let editing = self.editing.as_ref();
                editing.is_some_and(|(id, ..)| *id == message.id).hash(&mut hash);
                (message.id.clone(), hash.finish())
            })
            .collect();
        let known = &self.drawn;
        let same = known.iter().zip(&rows).take_while(|(a, b)| a == b).count();
        let after =
            known[same..].iter().rev().zip(rows[same..].iter().rev()).take_while(|(a, b)| a == b);
        let after = after.count();
        let (was, is) = (known.len() - after, rows.len() - after);
        if (was, is) != (same, same) {
            let ids = |rows: &[(Arc<str>, u64)]| {
                rows.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>()
            };
            if ids(&known[same..was]) == ids(&rows[same..is]) {
                self.list.remeasure_items(same + 1..is + 1);
            } else {
                // The first row is what's above the messages.
                self.list.splice(same + 1..was + 1, is - same);
            }
        }
        self.drawn = rows;
        let words = &mut self.words;
        if words.len() > self.drawn.len() + 100 {
            let here: std::collections::HashSet<_> = self.drawn.iter().map(|(id, _)| id).collect();
            words.retain(|id, _| here.contains(id));
        }
    }

    /// What's under the messages changed height: thinking agents.
    pub fn tail_changed(&mut self, cx: &mut Context<Self>) {
        let at = self.list.item_count().saturating_sub(1);
        self.list.remeasure_items(at..at + 1);
        cx.notify();
    }

    /// Far enough up that the way back is worth a button.
    pub fn is_far(&self) -> bool {
        self.new_below > 0 || self.from_bottom() > self.list.viewport_bounds().size.height
    }

    pub fn has_selection(&self) -> bool {
        self.selected().is_some()
    }

    pub fn from_bottom(&self) -> Pixels {
        let (whole, at) =
            (self.list.max_offset_for_scrollbar().y, self.list.scroll_px_offset_for_scrollbar().y);
        (whole + at).max(px(0.))
    }

    pub fn at_bottom(&self) -> bool {
        self.was_at_bottom && !self.history.has_newer
    }

    /// After a scroll: whether that was the end, and what to fetch next.
    pub fn look(&mut self, cx: &mut Context<Self>) {
        if !self.loaded {
            return;
        }
        let bottom = self.list.is_following_tail() || self.from_bottom() < NEAR_BOTTOM;
        if bottom != self.was_at_bottom {
            self.was_at_bottom = bottom;
            if bottom {
                self.new_below = 0;
            } else {
                self.unread_hold = None;
            }
            self.read_soon(cx);
        }
        let top = self.list.logical_scroll_top();
        if top.item_ix <= 6 && self.history.has_older && !self.loading_older {
            self.load_older(cx);
        }
        if bottom && self.history.has_newer && !self.loading_newer {
            self.load_newer(cx);
        }
    }

    // ----- Reading --------------------------------------------------------------------------------

    /// The newest message whose end is on screen.
    fn visible_seq(&self) -> u64 {
        let bottom = self.list.viewport_bounds().bottom() + px(4.);
        let marks = self.marks.borrow();
        let seen = marks.iter().filter(|(_, bounds)| bounds.bottom() <= bottom);
        let seq = |id: &str| {
            let entry = &self.history.entries[self.history.find(id)?];
            entry.settled().then_some(entry.message.seq)
        };
        seen.filter_map(|(id, _)| seq(id)).max().unwrap_or(0)
    }

    pub fn read_soon(&mut self, cx: &mut Context<Self>) {
        if !self.on_screen || !self.loaded {
            return;
        }
        self.reading = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(READ_AFTER).await;
            let _ = this.update(cx, |this, cx| this.read(false, cx));
        });
    }

    /// Tells the server what's been read: whatever has been on screen, or `everything`.
    pub fn read(&mut self, everything: bool, cx: &mut Context<Self>) {
        let active = cx.active_window().is_some();
        let Some(room) = self.room(cx).filter(|room| room.joined && (active || everything)) else {
            return;
        };
        let known = self.history.last_seq();
        if everything {
            self.unread_hold = None;
        }
        if self.unread_hold.is_some_and(|last| known <= last) {
            return;
        }
        let last = if everything { room.last_seq.max(known) } else { known };
        let seq = if everything || self.at_bottom() { last } else { self.visible_seq() };
        let caught_up = seq <= room.last_read_seq && room.unread == 0 && room.mentions == 0;
        if seq == 0 || seq <= self.sent_read || caught_up {
            return;
        }
        let all = seq >= room.last_seq.max(last);
        let read = room.last_read_seq;
        let passed = self.history.entries.iter().filter(|entry| {
            let message = &entry.message;
            entry.settled()
                && message.seq > read
                && message.seq <= seq
                && message.author_id != self.me
        });
        let passed = passed.count() as u64;
        self.unread_hold = None;
        let before = std::mem::replace(&mut self.sent_read, seq);
        self.rooms.update(cx, |rooms, cx| {
            rooms.patch(
                &self.id,
                |room| {
                    room.last_read_seq = room.last_read_seq.max(seq);
                    room.unread = if all { 0 } else { room.unread.saturating_sub(passed) };
                    if all {
                        room.mentions = 0;
                    }
                },
                cx,
            );
        });
        let reply = store(cx).read(cx).client.mark_read(&self.id, seq, false);
        self.ask(reply, cx, move |this, saved, _| {
            if saved.is_err() && this.sent_read == seq {
                this.sent_read = before;
            }
        });
    }

    pub fn mark_unread(&mut self, message: &Message, cx: &mut Context<Self>) {
        let seq = message.seq;
        self.reading = Task::ready(());
        self.unread_hold = Some(self.history.last_seq());
        self.sent_read = seq - 1;
        self.read_mark = Some(seq - 1);
        self.rooms.update(cx, |rooms, cx| {
            rooms.patch(
                &self.id,
                |room| {
                    room.last_read_seq = seq - 1;
                    room.unread = (room.last_seq + 1).saturating_sub(seq).max(1);
                },
                cx,
            );
        });
        let reply = store(cx).read(cx).client.mark_read(&self.id, seq, true);
        self.ask(reply, cx, |_, _, _| {});
        self.changed(cx);
    }

    // ----- Writing --------------------------------------------------------------------------------

    fn on_composer(
        &mut self,
        _: &Entity<Composer>,
        event: &ComposerEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            ComposerEvent::Send { body, reply } => self.send(body.clone(), reply.as_ref(), cx),
            ComposerEvent::Typing => self.live.say_typing(),
            ComposerEvent::EditLast => {
                let mine = self
                    .history
                    .entries
                    .iter()
                    .rfind(|entry| entry.settled() && self.is_editable(&entry.message));
                if let Some(id) = mine.map(|entry| entry.message.id.clone()) {
                    self.edit(&id, window, cx);
                }
            }
            ComposerEvent::Escape => self.read(true, cx),
        }
    }

    fn send(&mut self, body: String, reply: Option<&Reply>, cx: &mut Context<Self>) {
        let reply_to = reply.map(|Reply { message, ping }| ReplyRef {
            id: message.id.clone(),
            seq: message.seq,
            author_id: message.author_id.clone(),
            agent_id: message.agent_id.clone(),
            excerpt: message.body.chars().take(200).collect::<String>().into(),
            deleted: false,
            ping: *ping,
        });
        self.send_message(
            Message {
                id: new_id(),
                room_id: self.id.clone(),
                seq: u64::MAX,
                author_id: self.me.clone(),
                body: body.chars().take(CHAT_BODY_MAX).collect::<String>().into(),
                reply_to,
                created_at: jiff::Timestamp::now().to_string().into(),
                ..Default::default()
            },
            cx,
        );
        if self.history.has_newer {
            self.go_to_present(cx);
        }
    }

    pub fn retry(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(at) = self.history.find(id) {
            let message = self.history.entries[at].message.clone();
            self.send_message(message, cx);
        }
    }

    fn send_message(&mut self, message: Message, cx: &mut Context<Self>) {
        let reply = message.reply_to.as_ref();
        let reply = store(cx).read(cx).client.send_message(
            &self.id,
            &message.id,
            &message.body,
            reply.map(|reply| reply.id.as_ref()),
            reply.is_none_or(|reply| reply.ping),
        );
        let id = message.id.clone();
        self.history.send(message);
        self.go_to_end();
        self.changed(cx);
        self.ask(reply, cx, move |this, sent, cx| match sent {
            Ok(sent) => {
                this.history.merge(vec![sent.message.clone()], false);
                this.settle_sent(sent, cx);
            }
            Err(error) => {
                if let Some(at) = this.history.find(&id) {
                    this.history.entries[at].sending = Sending::Failed;
                }
                this.changed(cx);
                Toast::new(error.to_string()).error().show(cx);
            }
        });
    }

    fn settle_sent(&mut self, sent: phoenix_model::Sent, cx: &mut Context<Self>) {
        self.rooms.update(cx, |rooms, cx| {
            rooms.learn(sent.directory, cx);
            rooms.patch(
                &self.id,
                |room| {
                    (room.last_seq, room.last_read_seq) = (sent.message.seq, sent.message.seq);
                    room.last_message_at = Some(sent.message.created_at.clone());
                    (room.unread, room.mentions) = (0, 0);
                    (room.joined, room.hidden) = (true, false);
                },
                cx,
            );
        });
        self.sent_read = sent.message.seq;
        self.outside = sent.not_in_room;
        self.take_whispers(sent.whispers);
        if !sent.woken.is_empty() {
            let alone = sent.private_wait && sent.woken.iter().all(|id| id.as_ref() == "bot");
            for agent_id in sent.woken {
                self.agent_done(&agent_id);
                self.thinking.push(Thinking {
                    agent_id,
                    reply_to: sent.message.id.clone(),
                    activity: None,
                });
            }
            self.wait_for_agents(alone, cx);
            self.tail_changed(cx);
        }
        self.go_to_end();
        self.changed(cx);
    }

    /// Whether any of `whispers` weren't here yet.
    pub fn take_whispers(&mut self, whispers: Vec<phoenix_model::Whisper>) -> bool {
        let known = self.history.whispers.len();
        for whisper in whispers {
            if !self.history.whispers.iter().any(|have| have.id == whisper.id) {
                self.history.whispers.push(whisper);
            }
        }
        self.history.whispers.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        self.history.whispers.len() > known
    }

    pub fn dismiss_whisper(&mut self, id: &str, cx: &mut Context<Self>) {
        self.history.whispers.retain(|whisper| whisper.id.as_ref() != id);
        let reply = store(cx).read(cx).client.dismiss_whisper(&self.id, id);
        self.ask(reply, cx, |_, _, _| {});
        self.changed(cx);
    }

    pub fn discard(&mut self, id: &str, cx: &mut Context<Self>) {
        self.history.entries.retain(|entry| entry.message.id.as_ref() != id);
        self.changed(cx);
    }

    // ----- What's done to a message ---------------------------------------------------------------

    pub fn is_mine(&self, message: &Message) -> bool {
        message.author_id == self.me && message.agent_id.is_none()
    }

    pub fn is_editable(&self, message: &Message) -> bool {
        self.is_mine(message)
            && message.kind == MessageKind::Text
            && !message.deleted
            && !message.body.starts_with("<activity:")
    }

    pub fn message(&self, id: &str) -> Option<&Message> {
        self.history.find(id).map(|at| &self.history.entries[at].message)
    }

    pub fn reply(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(message) = self.message(id).cloned() else {
            return;
        };
        self.editing = None;
        self.composer.update(cx, |composer, cx| composer.reply(message, window, cx));
        self.changed(cx);
    }

    pub fn edit(&mut self, id: &Arc<str>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(message) = self.message(id) else {
            return;
        };
        let body = message.body.clone();
        let rooms = self.rooms.clone();
        let editor = cx.new(|cx| EditBox::new(&body, rooms, window, cx));
        let heard = cx.subscribe_in(&editor, window, |this, _, event, window, cx| match event {
            EditEvent::Cancel => this.stop_editing(window, cx),
            EditEvent::Save(body) => this.save_edit(body, window, cx),
            EditEvent::Grew => {
                if let Some(at) = this.editing.as_ref().and_then(|(id, ..)| this.history.find(id)) {
                    this.list.remeasure_items(at + 1..at + 2);
                    cx.notify();
                }
            }
        });
        self.editing = Some((id.clone(), editor, heard));
        self.changed(cx);
        if let Some(at) = self.history.find(id) {
            self.list.scroll_to_reveal_item(at + 1);
        }
    }

    fn stop_editing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.editing = None;
        self.composer.update(cx, |composer, cx| composer.focus(window, cx));
        self.changed(cx);
    }

    fn save_edit(&mut self, body: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some((id, ..)) = self.editing.take() else {
            return;
        };
        self.stop_editing(window, cx);
        // Saved empty is deleting it, which asks first.
        if body.trim().is_empty() {
            return self.delete(&id, window, cx);
        }
        let Some(before) = self.message(&id).map(|message| message.body.clone()) else {
            return;
        };
        if before.as_ref() == body {
            return;
        }
        self.history.change(&id, |message| {
            message.body = body.into();
            message.edited_at = Some(jiff::Timestamp::now().to_string().into());
        });
        self.changed(cx);
        let reply = store(cx).read(cx).client.edit_message(&self.id, &id, body);
        self.ask(reply, cx, move |this, saved, cx| {
            match saved {
                Ok(saved) => this.history.merge(vec![saved], false),
                Err(error) => {
                    this.history.change(&id, |message| message.body = before);
                    Toast::new(error.to_string()).error().show(cx);
                }
            }
            this.changed(cx);
        });
    }

    pub fn delete(&mut self, id: &Arc<str>, window: &mut Window, cx: &mut Context<Self>) {
        let (this, id) = (cx.weak_entity(), id.clone());
        Confirm::new("Delete this message?")
            .detail("It’s gone for everyone in the conversation.")
            .action("Delete")
            .ask(window, cx, move |_, cx| {
                let _ = this.update(cx, |this, cx| this.delete_now(&id, cx));
            });
    }

    fn delete_now(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        let Some(before) = self.message(id).cloned() else {
            return;
        };
        self.history.change(id, delete);
        self.changed(cx);
        let reply = store(cx).read(cx).client.delete_message(&self.id, id);
        self.ask(reply, cx, move |this, deleted, cx| {
            if let Err(error) = deleted {
                this.history.merge(vec![before], false);
                this.changed(cx);
                Toast::new(error.to_string()).error().show(cx);
            }
        });
    }

    pub fn react(&mut self, id: &Arc<str>, emoji: &str, on: Option<bool>, cx: &mut Context<Self>) {
        let me = self.me.clone();
        let Some(message) = self.message(id) else {
            return;
        };
        let mine = |r: &phoenix_model::Reaction| r.emoji.as_ref() == emoji && r.users.contains(&me);
        let on = on.unwrap_or_else(|| !message.reactions.iter().any(mine));
        self.history.change(id, |message| {
            message.reactions = with_reaction(&message.reactions, emoji, &me, on);
        });
        self.changed(cx);
        let turn = self.react_turns.entry(id.clone()).or_default();
        *turn += 1;
        let turn = *turn;
        let reply = store(cx).read(cx).client.react(&self.id, id, emoji, on);
        let (id, emoji) = (id.clone(), emoji.to_string());
        self.ask(reply, cx, move |this, reactions, cx| {
            match reactions {
                // Quick clicks overlap: an older answer would flicker back.
                Ok(_) if this.react_turns.get(&id) != Some(&turn) => return,
                Ok(reactions) => {
                    this.history.change(&id, |message| message.reactions = reactions);
                }
                Err(error) => {
                    this.history.change(&id, |message| {
                        message.reactions = with_reaction(&message.reactions, &emoji, &me, !on);
                    });
                    Toast::new(error.to_string()).error().show(cx);
                }
            }
            this.changed(cx);
        });
    }

    pub fn pin(&mut self, id: &Arc<str>, pinned: bool, cx: &mut Context<Self>) {
        let Some(before) = self.message(id).map(|message| message.pinned_at.clone()) else {
            return;
        };
        self.history.change(id, |message| {
            message.pinned_at = pinned.then(|| jiff::Timestamp::now().to_string().into());
        });
        self.changed(cx);
        let reply = store(cx).read(cx).client.pin_message(&self.id, id, pinned);
        let id = id.clone();
        self.ask(reply, cx, move |this, saved, cx| {
            if let Err(error) = saved {
                this.history.change(&id, |message| message.pinned_at = before);
                this.changed(cx);
                Toast::new(error.to_string()).error().show(cx);
            }
        });
    }

    pub fn copy_text(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(message) = self.message(id) {
            let words = to_display(&message.body, self.rooms.read(cx)).0;
            cx.write_to_clipboard(ClipboardItem::new_string(words));
            Toast::new("Text copied").show(cx);
        }
    }

    pub fn copy_link(&mut self, id: &str, cx: &mut Context<Self>) {
        let slug = store(cx).read(cx).workspace.slug.clone();
        let path = format!("{}/{id}", Route::Chat(Some(self.id.clone())).path(&slug));
        if let Ok(url) = cx.global::<Config>().server.join(&path) {
            cx.write_to_clipboard(ClipboardItem::new_string(url.to_string()));
            Toast::new("Link copied").show(cx);
        }
    }

    pub fn quote(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(message) = self.message(id) {
            let words = to_display(&message.body, self.rooms.read(cx)).0;
            let quoted: String = words.lines().map(|line| format!("> {line}\n")).collect();
            self.composer.update(cx, |composer, cx| composer.insert(&quoted, window, cx));
        }
    }

    pub fn join(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.joining = true;
        cx.notify();
        let reply = store(cx).read(cx).client.join_room(&self.id);
        cx.spawn_in(window, async move |this, cx| {
            let joined = reply.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.joining = false;
                match joined {
                    Ok(room) => {
                        this.rooms.update(cx, |rooms, cx| rooms.put(room, cx));
                        this.catch_up(cx);
                        this.composer.update(cx, |composer, cx| composer.focus(window, cx));
                    }
                    Err(error) => Toast::new(error.to_string()).error().show(cx),
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub fn add_outside(&mut self, cx: &mut Context<Self>) {
        let people = std::mem::take(&mut self.outside);
        let reply = store(cx).read(cx).client.add_room_members(&self.id, &people);
        self.ask(reply, cx, |this, added, cx| match added {
            Ok(_) => this.load_room(cx),
            Err(error) => Toast::new(error.to_string()).error().show(cx),
        });
        cx.notify();
    }

    pub fn toggle_panel(&mut self, kind: PanelKind, window: &mut Window, cx: &mut Context<Self>) {
        let open = self.panel.as_ref().is_some_and(|panel| panel.read(cx).kind == kind);
        self.panel = (!open).then(|| {
            let this = cx.weak_entity();
            cx.new(|cx| Panel::new(kind, self.id.clone(), self.rooms.clone(), this, window, cx))
        });
        cx.notify();
    }

    fn act_on(
        &mut self,
        does: &Does,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match does {
            Does::Person(id) => crate::person::show(id, at, &self.rooms, window, cx),
            Does::Room(id) => follow(Route::Chat(Some(id.clone())), window.modifiers(), cx),
            Does::Page(id) => follow(Route::Page(id.clone()), window.modifiers(), cx),
            Does::Link(to) => match in_app(to, cx) {
                Some(route) => follow(route, window.modifiers(), cx),
                None => {
                    if let Ok(url) = cx.global::<Config>().server.join(to) {
                        cx.open_url(url.as_str());
                    }
                }
            },
            Does::Reveal(_) => {}
        }
    }

    // ----- Selecting text -------------------------------------------------------------------------

    fn order(&self, spot: &Spotted) -> (usize, usize, usize) {
        let whisper = spot.key.message.strip_prefix("w:");
        let at = match whisper {
            // Whispers come after the message they sit under.
            Some(id) => (0..self.history.entries.len())
                .find(|at| self.history.whispers_after(*at).any(|w| w.id.as_ref() == id))
                .map(|at| at * 2 + 1),
            None => self.history.find(&spot.key.message).map(|at| at * 2),
        };
        (at.unwrap_or(usize::MAX), spot.key.block, spot.offset)
    }

    /// The selection's ends with the earlier one first.
    fn selected(&self) -> Option<[(usize, usize, usize); 2]> {
        let (a, b) = self.selection.ends.as_ref()?;
        let (a, b) = (self.order(a), self.order(b));
        (a != b).then(|| if a < b { [a, b] } else { [b, a] })
    }

    /// The part of a paragraph `len` long that's selected.
    pub fn selected_in(&self, key: &FlowKey, len: usize) -> Option<Range<usize>> {
        let [from, to] = self.selected()?;
        let (at, block, _) = self.order(&Spotted { key: key.clone(), offset: 0 });
        if (at, block) < (from.0, from.1) || (at, block) > (to.0, to.1) {
            return None;
        }
        let start = if (at, block) == (from.0, from.1) { from.2 } else { 0 };
        let end = if (at, block) == (to.0, to.1) { to.2 } else { len };
        (start < end).then_some(start..end.min(len))
    }

    pub fn copy_selection(&mut self, cx: &mut Context<Self>) -> bool {
        let Some([from, to]) = self.selected() else {
            return false;
        };
        let mut out: Vec<String> = Vec::new();
        for at in from.0 / 2..=to.0 / 2 {
            let Some(entry) = self.history.entries.get(at) else {
                break;
            };
            let id = entry.message.id.clone();
            let words = self.words_for(at, cx);
            for block in 0..words.block_count() {
                let Some(paragraph) = words.paragraph(block) else {
                    continue;
                };
                let key = FlowKey { message: id.clone(), block };
                if let Some(range) = self.selected_in(&key, paragraph.len()) {
                    out.push(paragraph.copied(range));
                }
            }
        }
        cx.write_to_clipboard(ClipboardItem::new_string(out.join("\n")));
        true
    }

    /// A message's words, made once and kept until it, or a name in it, changes.
    pub fn words_for(&mut self, at: usize, cx: &mut App) -> Rc<Words> {
        let entry = &self.history.entries[at];
        let look = match entry.message.kind {
            MessageKind::System => Look::System(entry.at),
            _ if entry.sending == Sending::Failed => Look::Failed,
            _ if entry.message.edited_at.is_some() => Look::Edited,
            _ => Look::Plain,
        };
        let (id, body) = (entry.message.id.clone(), entry.message.body.clone());
        let author = entry.message.author_id.clone();
        self.words_of(&id, &body, look, &author, cx)
    }

    pub fn words_of(
        &mut self,
        id: &Arc<str>,
        body: &str,
        look: Look,
        author: &str,
        cx: &mut App,
    ) -> Rc<Words> {
        use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};
        let theme = cx.theme();
        let names = self.rooms.read(cx).names_version();
        let stamp = BuildHasherDefault::<DefaultHasher>::default().hash_one((
            body,
            look,
            names,
            theme.dark,
            theme.mode.name(),
        ));
        if let Some((of, words)) = self.words.get(id)
            && *of == stamp
        {
            return words.clone();
        }
        let theme = theme.clone();
        let rooms = self.rooms.read(cx);
        let pen = Pen { rooms, me: &self.me, theme: &theme };
        let words = Rc::new(match look {
            Look::System(at) => {
                // Some lines start with an agent's name instead.
                let named = body.starts_with("<@agent:") || body.starts_with('♟');
                let who = match rooms.person(author) {
                    _ if named => None,
                    _ if author == self.me.as_ref() => Some("You ".to_string()),
                    person => Some(format!("{} ", person.map_or("Someone", |p| &p.name))),
                };
                let body = Body::parse(body.strip_prefix('♟').unwrap_or(body).trim_start());
                Words::system(&body, who.as_deref(), &time_label(at), &pen)
            }
            _ => {
                let failed = look == Look::Failed;
                let color = if failed { theme.danger_text } else { theme.text_primary };
                let after = (look == Look::Edited).then_some("(edited)");
                Words::new(&Body::parse(body), color, after, &pen)
            }
        });
        self.words.insert(id.clone(), (stamp, words.clone()));
        words
    }
}

/// What a message's words depend on besides what it says.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Look {
    Plain,
    Edited,
    Failed,
    /// Something that happened, and when.
    System(i64),
}

pub(crate) fn is_channel(room: &Room) -> bool {
    room.kind == RoomKind::Channel
}

/// What a message is once it's deleted.
pub(crate) fn delete(message: &mut Message) {
    message.deleted = true;
    message.body = "".into();
    message.reactions.clear();
    message.pinned_at = None;
}

/// One line of what a message says, for a reply to it.
pub(crate) fn one_line(body: &str, rooms: &Rooms) -> String {
    let line = excerpt(body, 120, rooms);
    if line.is_empty() { "…".into() } else { line }
}

/// Whether something that came at `at` is new enough to animate.
pub(crate) fn just_now(at: Option<Instant>) -> bool {
    at.is_some_and(|at| at.elapsed() < Duration::from_millis(500))
}
