//! The rooms someone is in, with what's unread, and everyone and everything messages name. One
//! for the whole window: the sidebar, the chat screen and every open conversation share it.

use crate::body::Names;
use futures::StreamExt;
use gpui_kit::{App, AppContext, AsyncApp, Context, Entity, EntityId, EventEmitter, Global, Task};
use phoenix_client::{Error, Messages, Reply, Socket, SocketEvent};
use phoenix_core::{Store, StoreEvent, go, store};
use phoenix_model::{
    BOT_AGENT, ChatAgent, ChatCategory, ChatPerson, ChessGame, CustomEmoji, Directory, EASEL_AGENT, HubEvent, Sent,
    MessagesPage, Notify, PageChip, Room, RoomKind, RoomList, Sticker,
};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

const LIST: &str = "chat-rooms";
/// Someone stepping away for a moment shouldn't cost a reconnect.
const HUB_LINGER: Duration = Duration::from_secs(20);
/// Messages this new don't need fetching again because the pointer passed over the room.
const FRESH: Duration = Duration::from_secs(8);
/// Rooms whose messages are kept in memory. The rest are on disk.
const KEEP: usize = 40;

pub enum RoomsEvent {
    /// A room, its unread count or the order of things.
    Changed,
    /// What someone or something named in messages is called.
    Names,
    /// Something new in the room on screen, for when it isn't connected itself.
    News(Arc<str>),
    /// A game of chess is waiting for this person's move.
    ChessTurn,
    /// Something was started that says so in a message of its own.
    Started(Box<Sent>),
    /// Someone asked to see one message. See `Rooms::open_at`.
    Aimed,
}

struct Kept {
    page: Arc<MessagesPage>,
    at: Instant,
}

pub struct Rooms {
    list: Vec<Room>,
    /// The list has never arrived, not even from disk.
    loading: bool,
    categories: Vec<ChatCategory>,
    can_manage_categories: bool,
    /// Opened without being in them: public channels being looked at.
    visiting: HashMap<Arc<str>, Room>,
    active: Option<Arc<str>>,
    me: Arc<str>,
    /// A message to show once its room is open.
    aim: Option<(Arc<str>, Arc<str>)>,
    /// The list has been asked for since this opened.
    asked: bool,
    /// What the side panels last listed, so they open with something in them.
    pub(crate) members: HashMap<Arc<str>, Vec<ChatPerson>>,
    pub(crate) pins: HashMap<Arc<str>, Vec<phoenix_model::Message>>,
    /// Every channel there is, as the browser last listed them.
    pub(crate) browsed: Option<Vec<Room>>,
    /// What to look for when the search screen opens.
    pub(crate) searching: String,
    people: HashMap<Arc<str>, ChatPerson>,
    agents: HashMap<Arc<str>, ChatAgent>,
    everyone: Option<Vec<Arc<str>>>,
    pages: HashMap<Arc<str>, PageChip>,
    /// Pages someone tried to draw the name of. Filled in while drawing, so it's in a cell.
    wanted_pages: RefCell<HashSet<Arc<str>>>,
    asking: Cell<bool>,
    /// Goes up whenever a name may have changed, so text drawn with one knows to start again.
    names: u64,
    pub(crate) stickers: Option<Vec<Sticker>>,
    pub(crate) emoji: Option<Vec<CustomEmoji>>,
    kept: HashMap<Arc<str>, Kept>,
    fetching: HashSet<Arc<str>>,
    /// Messages being written, by room.
    pub(crate) drafts: HashMap<Arc<str>, crate::composer::Draft>,
    /// Games of chess seen so far, so one is there at once when its room opens again.
    pub(crate) games: HashMap<Arc<str>, ChessGame>,
    hub: Option<(Socket, Task<()>)>,
    hub_leaving: Option<Task<()>>,
    refresh: Task<()>,
}

impl EventEmitter<RoomsEvent> for Rooms {}

struct Current(EntityId, Entity<Rooms>);
impl Global for Current {}

/// The current workspace's rooms. Asking for them the first time is what starts them.
pub fn rooms(cx: &mut App) -> Entity<Rooms> {
    let store = store(cx);
    if let Some(Current(of, rooms)) = cx.try_global::<Current>()
        && *of == store.entity_id()
    {
        return rooms.clone();
    }
    let rooms = cx.new(|cx| Rooms::new(&store, cx));
    cx.set_global(Current(store.entity_id(), rooms.clone()));
    rooms
}

/// The same, from somewhere that can only read. None until something has asked for them.
pub(crate) fn started(cx: &App) -> Option<Entity<Rooms>> {
    cx.try_global::<Current>().map(|Current(_, rooms)| rooms.clone())
}

impl Rooms {
    fn new(from: &Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.subscribe(from, |this, _, event, cx| {
            if matches!(event, StoreEvent::PresenceChanged) {
                this.follow_hub(cx);
            }
        })
        .detach();
        // A session that opened from disk isn't signed in yet.
        cx.observe(from, |this, _, cx| {
            if !this.asked {
                this.refresh(cx);
                this.follow_hub(cx);
            }
        })
        .detach();
        let kept = from.read(cx).cache.read_json::<RoomList>(LIST);
        let me = &from.read(cx).user;
        let me = ChatPerson {
            id: me.id.clone(),
            name: me.name.clone(),
            avatar_url: me.avatar_url.clone(),
            ..Default::default()
        };
        let agent = |id: &str, name: &str| {
            (Arc::from(id), ChatAgent { id: id.into(), name: name.into(), icon: None })
        };
        let mut this = Self {
            list: Vec::new(),
            loading: kept.is_none(),
            categories: Vec::new(),
            can_manage_categories: false,
            visiting: HashMap::new(),
            active: None,
            me: me.id.clone(),
            aim: None,
            asked: false,
            members: HashMap::new(),
            pins: HashMap::new(),
            browsed: None,
            searching: String::new(),
            people: HashMap::from([(me.id.clone(), me)]),
            agents: HashMap::from([
                agent(BOT_AGENT, "Easel Bot"),
                agent(EASEL_AGENT, "Easel Agent"),
            ]),
            everyone: None,
            pages: HashMap::new(),
            wanted_pages: RefCell::default(),
            asking: Cell::new(false),
            names: 0,
            stickers: None,
            emoji: None,
            kept: HashMap::new(),
            fetching: HashSet::new(),
            drafts: HashMap::new(),
            games: HashMap::new(),
            hub: None,
            hub_leaving: None,
            refresh: Task::ready(()),
        };
        if let Some(kept) = kept {
            this.take_list(kept, cx);
        }
        this.refresh(cx);
        this.follow_hub(cx);
        this
    }

    // ----- The list -----------------------------------------------------------------------------

    pub fn list(&self) -> &[Room] {
        &self.list
    }

    /// The list hasn't arrived even once.
    pub fn loading(&self) -> bool {
        self.loading
    }

    pub fn categories(&self) -> &[ChatCategory] {
        &self.categories
    }

    pub(crate) fn set_categories(&mut self, to: Vec<ChatCategory>, cx: &mut Context<Self>) {
        self.categories = to;
        cx.emit(RoomsEvent::Changed);
        cx.notify();
    }

    pub fn can_manage_categories(&self) -> bool {
        self.can_manage_categories
    }

    /// Any room this window has heard of, joined or not.
    pub fn room(&self, id: &str) -> Option<&Room> {
        self.list.iter().find(|room| room.id.as_ref() == id).or_else(|| self.visiting.get(id))
    }

    /// The room on screen, which never counts as unread.
    pub fn active(&self) -> Option<&Arc<str>> {
        self.active.as_ref()
    }

    /// How many rooms have something new, and how many mentions there are in all of them.
    pub fn totals(&self) -> (usize, u64) {
        let heard = self
            .list
            .iter()
            .filter(|room| self.active.as_ref() != Some(&room.id) && room.notify != Notify::None);
        heard.fold((0, 0), |(unread, mentions), room| {
            (unread + (room.unread > 0) as usize, mentions + room.mentions)
        })
    }

    /// Channels under their categories: loose ones first, then each category in its own order.
    pub fn channels(&self) -> Vec<(Option<&ChatCategory>, Vec<&Room>)> {
        let mut channels: Vec<_> =
            self.list.iter().filter(|room| room.kind == RoomKind::Channel).collect();
        channels.sort_by_cached_key(|room| room.label().to_lowercase());
        let mut categories: Vec<_> = self.categories.iter().collect();
        categories.sort_by_key(|category| category.position);
        let within = |category: Option<&ChatCategory>| {
            channels
                .iter()
                .copied()
                .filter(|room| {
                    let of = categories.iter().find(|c| Some(&c.id) == room.category_id.as_ref());
                    of.map(|c| &c.id) == category.map(|c| &c.id)
                })
                .collect::<Vec<_>>()
        };
        let mut out = vec![(None, within(None))];
        out.extend(categories.iter().map(|category| (Some(*category), within(Some(category)))));
        out
    }

    /// DMs and groups that haven't been closed, newest first.
    pub fn conversations(&self) -> Vec<&Room> {
        let mut rooms: Vec<_> = self
            .list
            .iter()
            .filter(|room| room.kind != RoomKind::Channel && !room.hidden)
            .collect();
        rooms.sort_by(|a, b| latest(b).cmp(latest(a)));
        rooms
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        let store = store(cx).read(cx);
        if store.client.session().is_none() {
            return;
        }
        let (reply, cache) = (store.client.chat_rooms(), store.cache.clone());
        self.asked = true;
        self.refresh = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Ok(list) = reply.await.inspect_err(|error| tracing::debug!(?error, "chat rooms"))
            else {
                return;
            };
            let copy = list.clone();
            cx.background_spawn(async move { cache.write_json(LIST, &copy) }).detach();
            let _ = this.update(cx, |this, cx| {
                this.take_list(list, cx);
                // The rooms with something new are the likeliest to be opened next.
                let next: Vec<_> = this
                    .list
                    .iter()
                    .filter(|room| room.unread > 0 && this.active.as_ref() != Some(&room.id))
                    .map(|room| room.id.clone())
                    .take(3)
                    .collect();
                for id in next {
                    this.prefetch(&id, cx);
                }
            });
        });
    }

    fn take_list(&mut self, list: RoomList, cx: &mut Context<Self>) {
        self.loading = false;
        for room in &list.rooms {
            self.visiting.remove(&room.id);
        }
        let people = list.rooms.iter().flat_map(|room| &room.members).cloned();
        let people = people.map(|person| (person.id.clone(), person)).collect();
        let names = |rooms: &[Room]| {
            rooms.iter().map(|room| (room.id.clone(), room.name.clone())).collect::<HashMap<_, _>>()
        };
        let renamed = names(&self.list) != names(&list.rooms);
        self.list = list.rooms;
        if renamed {
            self.renamed(cx);
        }
        self.categories = list.categories;
        self.can_manage_categories = list.can_manage_categories;
        if let Some(active) = self.active.clone()
            && let Some(room) = self.room_mut(&active)
        {
            (room.unread, room.mentions, room.last_read_seq) = (0, 0, room.last_seq);
        }
        self.learn(Directory { people, agents: HashMap::new() }, cx);
        cx.emit(RoomsEvent::Changed);
        cx.notify();
    }

    fn room_mut(&mut self, id: &str) -> Option<&mut Room> {
        match self.list.iter_mut().find(|room| room.id.as_ref() == id) {
            Some(room) => Some(room),
            None => self.visiting.get_mut(id),
        }
    }

    pub(crate) fn patch(
        &mut self,
        id: &str,
        change: impl FnOnce(&mut Room),
        cx: &mut Context<Self>,
    ) {
        if let Some(room) = self.room_mut(id) {
            let before = room.clone();
            change(room);
            if *room != before {
                cx.emit(RoomsEvent::Changed);
                cx.notify();
            }
        }
    }

    /// A room as the server just described it.
    pub(crate) fn put(&mut self, room: Room, cx: &mut Context<Self>) {
        let people = room.members.iter().map(|p| (p.id.clone(), p.clone())).collect();
        self.learn(Directory { people, agents: HashMap::new() }, cx);
        if room.joined {
            self.visiting.remove(&room.id);
            match self.list.iter_mut().find(|known| known.id == room.id) {
                Some(known) if *known == room => return,
                Some(known) => *known = room,
                None => self.list.push(room),
            }
        } else {
            self.list.retain(|known| known.id != room.id);
            self.visiting.insert(room.id.clone(), room);
        }
        cx.emit(RoomsEvent::Changed);
        cx.notify();
    }

    /// It's been left, archived or closed to this person.
    pub(crate) fn drop_room(&mut self, id: &str, cx: &mut Context<Self>) {
        self.list.retain(|room| room.id.as_ref() != id);
        self.visiting.remove(id);
        self.kept.remove(id);
        store(cx).read(cx).cache.remove(&format!("chat-{id}"));
        cx.emit(RoomsEvent::Changed);
        cx.notify();
    }

    pub(crate) fn set_active(&mut self, id: Option<Arc<str>>, cx: &mut Context<Self>) {
        if self.active != id {
            self.active = id;
            cx.emit(RoomsEvent::Changed);
        }
    }

    // ----- Names --------------------------------------------------------------------------------

    pub fn person(&self, id: &str) -> Option<&ChatPerson> {
        self.people.get(id)
    }

    pub fn agent(&self, id: &str) -> Option<&ChatAgent> {
        self.agents.get(id)
    }

    pub(crate) fn me(&self) -> &Arc<str> {
        &self.me
    }

    pub(crate) fn agents(&self) -> impl Iterator<Item = &ChatAgent> {
        self.agents.values()
    }

    pub(crate) fn names_version(&self) -> u64 {
        self.names
    }

    pub(crate) fn learn(&mut self, from: Directory, cx: &mut Context<Self>) {
        let mut changed = false;
        for (id, mut person) in from.people {
            let known = self.people.get(&id);
            // A role belongs to one room's member list, not the person.
            person.role = None;
            if known != Some(&person) {
                changed = true;
                self.people.insert(id, person);
            }
        }
        for (id, agent) in from.agents {
            if self.agents.get(&id) != Some(&agent) {
                changed = true;
                self.agents.insert(id, agent);
            }
        }
        if changed {
            self.renamed(cx);
        }
    }

    fn renamed(&mut self, cx: &mut Context<Self>) {
        self.names += 1;
        cx.emit(RoomsEvent::Names);
        cx.notify();
    }

    /// Everyone who can chat here, once they've been fetched.
    pub(crate) fn everyone(&self) -> Option<impl Iterator<Item = &ChatPerson>> {
        let ids = self.everyone.as_ref()?;
        Some(ids.iter().filter_map(|id| self.people.get(id)))
    }

    /// Fetches everyone who can chat here, the first time it's needed.
    pub(crate) fn load_everyone(&mut self, cx: &mut Context<Self>) {
        if self.everyone.is_some() {
            return;
        }
        let reply = store(cx).read(cx).client.chat_people();
        self.fetch(reply, cx, |this, people, cx| {
            this.everyone = Some(people.iter().map(|person| person.id.clone()).collect());
            let people = people.into_iter().map(|person| (person.id.clone(), person)).collect();
            this.learn(Directory { people, agents: HashMap::new() }, cx);
            cx.notify();
        });
    }

    pub(crate) fn load_stickers(&mut self, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.stickers();
        self.fetch(reply, cx, |this, stickers, cx| {
            this.stickers = Some(stickers);
            cx.notify();
        });
    }

    pub(crate) fn load_emoji(&mut self, cx: &mut Context<Self>) {
        if self.emoji.is_none() {
            let reply = store(cx).read(cx).client.custom_emoji();
            self.fetch(reply, cx, |this, emoji, cx| {
                this.emoji = Some(emoji);
                cx.notify();
            });
        }
    }

    fn fetch<T: Send + 'static>(
        &mut self,
        reply: Reply<T>,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, T, &mut Context<Self>) + 'static,
    ) {
        cx.spawn(async move |this, cx: &mut AsyncApp| match reply.await {
            Ok(answer) => {
                let _ = this.update(cx, |this, cx| done(this, answer, cx));
            }
            Err(error) => tracing::debug!(?error, "chat"),
        })
        .detach();
    }

    /// A page named in a message. The first time, it's looked up, with any others drawn in the
    /// same frame.
    pub(crate) fn page(&self, id: &Arc<str>) -> Option<&PageChip> {
        let known = self.pages.get(id);
        if known.is_none() {
            self.wanted_pages.borrow_mut().insert(id.clone());
        }
        known
    }

    /// Asks for the names of pages that were drawn without one.
    pub(crate) fn look_up_pages(this: &Entity<Self>, cx: &mut App) {
        let rooms = this.read(cx);
        if rooms.asking.get() || rooms.wanted_pages.borrow().is_empty() {
            return;
        }
        rooms.asking.set(true);
        let ids: Vec<_> = rooms.wanted_pages.borrow_mut().drain().take(100).collect();
        let reply = store(cx).read(cx).client.look_up_pages(&ids);
        this.update(cx, |_, cx| {
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                let found = reply.await.unwrap_or_default();
                let _ = this.update(cx, |this, cx| {
                    this.asking.set(false);
                    // One nobody will say anything about is as good as private.
                    for id in ids {
                        let hidden = PageChip {
                            id: id.clone(),
                            title: "".into(),
                            icon: None,
                            no_access: true,
                            archived: false,
                        };
                        this.pages.insert(id, hidden);
                    }
                    this.pages.extend(found.into_iter().map(|page| (page.id.clone(), page)));
                    this.renamed(cx);
                });
            })
            .detach();
        });
    }

    /// One the composer just found, so it needn't be looked up.
    pub(crate) fn remember_page(&mut self, page: PageChip) {
        self.pages.insert(page.id.clone(), page);
    }

    // ----- Messages, kept so a room opens with them already there --------------------------------

    /// The newest messages as they were last seen, from memory or from disk.
    pub(crate) fn recall(
        &mut self,
        id: &Arc<str>,
        cx: &mut Context<Self>,
    ) -> Option<Arc<MessagesPage>> {
        if let Some(kept) = self.kept.get(id) {
            return Some(kept.page.clone());
        }
        let page: MessagesPage = store(cx).read(cx).cache.read_json(&format!("chat-{id}"))?;
        self.learn(page.directory.clone(), cx);
        let page = Arc::new(page);
        // Old enough that nothing takes it for fresh.
        let at = Instant::now().checked_sub(FRESH).unwrap_or_else(Instant::now);
        self.kept.insert(id.clone(), Kept { page: page.clone(), at });
        Some(page)
    }

    /// Keeps a room's newest messages, in memory now and on disk in a moment.
    pub(crate) fn keep(&mut self, id: &Arc<str>, mut page: MessagesPage, cx: &mut Context<Self>) {
        if page.has_newer {
            return;
        }
        // Only the names these messages use.
        for message in &page.messages {
            let reply = message.reply_to.as_ref();
            for id in std::iter::once(&message.author_id).chain(reply.map(|to| &to.author_id)) {
                if let Some(person) = self.people.get(id) {
                    page.directory.people.insert(id.clone(), person.clone());
                }
            }
            for id in message.agent_id.iter().chain(reply.and_then(|to| to.agent_id.as_ref())) {
                if let Some(agent) = self.agents.get(id) {
                    page.directory.agents.insert(id.clone(), agent.clone());
                }
            }
        }
        page.whispers.clear();
        let page = Arc::new(page);
        self.kept.insert(id.clone(), Kept { page: page.clone(), at: Instant::now() });
        if self.kept.len() > KEEP
            && let Some(oldest) = self.kept.iter().min_by_key(|(_, kept)| kept.at)
        {
            let oldest = oldest.0.clone();
            self.kept.remove(&oldest);
        }
        let (cache, name) = (store(cx).read(cx).cache.clone(), format!("chat-{id}"));
        cx.background_spawn(async move { cache.write_json(&name, page.as_ref()) }).detach();
    }

    /// Gets a room's messages ready: the pointer is on its way there.
    pub fn prefetch(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        let fresh = self.kept.get(id).is_some_and(|kept| kept.at.elapsed() < FRESH);
        if fresh || self.active.as_ref() == Some(id) || !self.fetching.insert(id.clone()) {
            return;
        }
        let reply = store(cx).read(cx).client.messages(id, &Messages::Newest);
        let id = id.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let page = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.fetching.remove(&id);
                if let Ok(page) = page {
                    this.learn(page.directory.clone(), cx);
                    this.keep(&id, page, cx);
                }
            });
        })
        .detach();
    }

    // ----- News from other rooms ----------------------------------------------------------------

    /// The unread stream only runs while someone else is online: alone, nobody's writing.
    fn follow_hub(&mut self, cx: &mut Context<Self>) {
        let store = store(cx).read(cx);
        if store.others_online().next().is_none() {
            if self.hub.is_some() && self.hub_leaving.is_none() {
                self.hub_leaving = Some(cx.spawn(async move |this, cx: &mut AsyncApp| {
                    cx.background_executor().timer(HUB_LINGER).await;
                    let _ = this.update(cx, |this, _| {
                        this.hub = None;
                        this.hub_leaving = None;
                    });
                }));
            }
            return;
        }
        self.hub_leaving = None;
        if self.hub.is_some() || store.client.session().is_none() {
            return;
        }
        let path = format!("/ws/chat-unread?ws={}", store.workspace.id);
        let (socket, mut events) = store.client.socket(&path);
        let listen = cx.spawn(async move |this, cx: &mut AsyncApp| {
            while let Some(event) = events.next().await {
                let alive = this.update(cx, |this, cx| match event {
                    // The list may have moved on while nothing was listening.
                    SocketEvent::Open => this.refresh(cx),
                    SocketEvent::Text(text) => {
                        if let Ok(event) = serde_json::from_str(&text) {
                            this.hear(event, cx);
                        }
                    }
                    SocketEvent::Closed(_) => this.hub = None,
                    _ => {}
                });
                if alive.is_err() {
                    break;
                }
            }
        });
        self.hub = Some((socket, listen));
    }

    fn hear(&mut self, event: HubEvent, cx: &mut Context<Self>) {
        match event {
            HubEvent::Rooms => self.refresh(cx),
            HubEvent::Turn { .. } => cx.emit(RoomsEvent::ChessTurn),
            HubEvent::Unread { room_id, seq, ping, .. } => {
                let here = self.active.as_ref() == Some(&room_id);
                let Some(room) = self.list.iter_mut().find(|room| room.id == room_id) else {
                    return self.refresh(cx);
                };
                if seq <= room.last_seq {
                    return;
                }
                room.last_seq = seq;
                room.hidden = false;
                if here {
                    room.last_read_seq = seq;
                } else {
                    room.unread = seq.saturating_sub(room.last_read_seq);
                    room.mentions += (ping && room.notify != Notify::None) as u64;
                    // Its kept messages are behind now, so the pointer reaching it fetches them.
                    if let Some(kept) = self.kept.get_mut(&room_id) {
                        kept.at = kept.at.checked_sub(FRESH).unwrap_or(kept.at);
                    }
                }
                if here {
                    cx.emit(RoomsEvent::News(room_id));
                }
                cx.emit(RoomsEvent::Changed);
                cx.notify();
            }
            HubEvent::Unknown => {}
        }
    }

    /// Opens a room at one of its messages.
    pub fn open_at(&mut self, room: &Arc<str>, message: &Arc<str>, cx: &mut Context<Self>) {
        self.aim = Some((room.clone(), message.clone()));
        cx.emit(RoomsEvent::Aimed);
        if self.active.as_ref() != Some(room) {
            go(phoenix_core::Route::Chat(Some(room.clone())), cx);
        }
    }

    pub(crate) fn take_aim(&mut self, room: &str) -> Option<Arc<str>> {
        self.aim.take_if(|(of, _)| of.as_ref() == room).map(|(_, message)| message)
    }

    /// Opens the conversation with someone, starting it if there isn't one.
    pub fn message_person(&mut self, id: &str, cx: &mut Context<Self>) -> Task<Result<(), Error>> {
        let known = self
            .list
            .iter()
            .find(|room| {
                room.kind == RoomKind::Dm && room.members.iter().any(|m| m.id.as_ref() == id)
            })
            .map(|room| room.id.clone());
        if let Some(room) = known {
            go(phoenix_core::Route::Chat(Some(room)), cx);
            return Task::ready(Ok(()));
        }
        let reply = store(cx).read(cx).client.open_dm(id);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let room = reply.await?;
            let _ = this.update(cx, |this, cx| {
                let id = room.id.clone();
                this.put(room, cx);
                go(phoenix_core::Route::Chat(Some(id)), cx);
            });
            Ok(())
        })
    }
}

fn latest(room: &Room) -> &str {
    room.last_message_at.as_deref().unwrap_or(&room.created_at)
}

impl Names for Rooms {
    fn person(&self, id: &str) -> Option<Arc<str>> {
        self.people.get(id).map(|person| person.name.clone())
    }

    fn agent(&self, id: &str) -> Option<Arc<str>> {
        self.agents.get(id).map(|agent| agent.name.clone())
    }

    fn room(&self, id: &str) -> Option<Arc<str>> {
        Rooms::room(self, id)?.name.clone()
    }

    fn page(&self, id: &str) -> Option<Arc<str>> {
        self.pages.get(id).filter(|page| !page.no_access).map(|page| page.title.clone())
    }
}
