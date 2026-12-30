//! Where a message is written: names after an `@`, Markdown marks, pictures, emoji, GIFs and
//! stickers, and the message being replied to.

use crate::bits::{agent_avatar, badge, person_avatar};
use crate::body::{Pair, excerpt, to_tokens};
use crate::pickers::{GifPicker, Picked, StickerPicker};
use crate::rooms::Rooms;
use crate::typing::{Change, FORMATS, Format, Kind, Trigger, apply, linked, trigger};
use gpui_kit::base::input::{
    Enter, Escape, IndentInline, InputEvent, MoveDown, MoveUp, Paste, Textarea, TextareaState,
};
use gpui_kit::{
    Action, AnyElement, App, AppContext, AsyncApp, BoxShadow, ClipboardEntry, Context, Div, Entity,
    EventEmitter, ExternalPaths, FontWeight, Hsla, Image, ImageFormat, InteractiveElement,
    IntoElement, KeyBinding, MouseButton, ObjectFit, ParentElement, PathPromptOptions, Render,
    Role, ScrollHandle, SharedString, Stateful, StatefulInteractiveElement, Styled, StyledImage,
    Subscription, Task, Window, deferred, div, img, prelude::FluentBuilder, px, relative,
};
use phoenix_client::Cache;
use phoenix_core::store;
use phoenix_model::{CHAT_BODY_MAX, ChatAgent, ChatPerson, Message, PageChip, RoomKind};
use phoenix_ui::{
    ActiveTheme, EmojiPicked, EmojiPicker, Hint, Icon, IconButton, MarksSpot, Place, SANS, Spinner,
    Spot, Theme, custom_emoji, emoji_glyph, every_emoji, icon, keys, motion, open_popover,
    page_icon, tooltip,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

const PICTURES: usize = 10;
const PICTURE_MAX: usize = 25 * 1024 * 1024;
const SAVE_AFTER: Duration = Duration::from_millis(300);
const HINT: Duration = Duration::from_millis(2500);
const CONTEXT: &str = "ChatComposer";

/// Marks the selected words. The number is its place in `FORMATS`.
#[derive(Clone, Debug, PartialEq, Action)]
#[action(namespace = chat, no_json)]
struct MarkWords(usize);

/// A message being written, kept while its room isn't on screen.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub(crate) struct Draft {
    pub text: String,
    #[serde(default)]
    pub pairs: Vec<Pair>,
}

#[derive(Clone, Debug)]
pub(crate) struct Reply {
    pub message: Message,
    pub ping: bool,
}

#[allow(clippy::large_enum_variant)] // Few, and short-lived.
pub(crate) enum ComposerEvent {
    Send {
        body: String,
        reply: Option<Reply>,
    },
    Typing,
    /// Up in an empty box edits the last message sent.
    EditLast,
    Escape,
}

enum Upload {
    Going,
    Done(Arc<str>),
    Failed(SharedString),
}

struct Attachment {
    key: usize,
    name: SharedString,
    preview: Arc<Image>,
    size: (u32, u32),
    upload: Upload,
}

#[derive(Clone)]
enum Suggestion {
    Person {
        person: ChatPerson,
        here: bool,
    },
    Agent(ChatAgent),
    Room {
        id: Arc<str>,
        name: Arc<str>,
        topic: Option<Arc<str>>,
        private: bool,
    },
    Page(PageChip),
    /// `here` or `channel`.
    Everyone(&'static str),
    Emoji {
        name: SharedString,
        glyph: &'static str,
    },
    OwnEmoji {
        name: Arc<str>,
        file: Arc<str>,
    },
}

impl Suggestion {
    fn section(&self) -> &'static str {
        match self {
            Self::Person { here: true, .. } | Self::Agent(_) => "In this conversation",
            Self::Person { .. } => "Not in this conversation",
            Self::Room { .. } => "Channels",
            Self::Page(_) => "Pages",
            Self::Everyone(_) => "Notify",
            Self::Emoji { .. } | Self::OwnEmoji { .. } => "Emoji",
        }
    }
}

pub(crate) struct Composer {
    placeholder: SharedString,
    room: Arc<str>,
    rooms: Entity<Rooms>,
    input: Entity<TextareaState>,
    pairs: Vec<Pair>,
    reply: Option<Reply>,
    pictures: Vec<Attachment>,
    next_key: usize,
    hint: Option<SharedString>,
    hint_ends: Task<()>,
    trigger: Option<Trigger>,
    suggestions: Vec<Suggestion>,
    picked: usize,
    dismissed: Option<usize>,
    pages: Vec<PageChip>,
    finding: Task<()>,
    /// Everyone in the channel, whose summary only names a few. With how many there were then.
    members: Option<(u32, HashSet<Arc<str>>)>,
    asking_members: bool,
    /// People most active here first.
    pub active: Vec<Arc<str>>,
    list: ScrollHandle,
    plus: Spot,
    gifs: Spot,
    stickers: Spot,
    emoji: Spot,
    saving: Task<()>,
    cache: Cache,
    _subscriptions: [Subscription; 3],
}

impl EventEmitter<ComposerEvent> for Composer {}

fn bind_keys(cx: &mut App) {
    struct Bound;
    impl gpui_kit::Global for Bound {}
    if cx.has_global::<Bound>() {
        return;
    }
    cx.set_global(Bound);
    let bindings = FORMATS.iter().enumerate();
    cx.bind_keys(bindings.map(|(ix, format)| {
        KeyBinding::new(keys(&format.keys.replace('+', "-")), MarkWords(ix), Some(CONTEXT))
    }));
}

impl Composer {
    pub fn new(
        room: Arc<str>,
        rooms: Entity<Rooms>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        bind_keys(cx);
        let cache = store(cx).read(cx).cache.clone();
        let kept = rooms.read(cx).drafts.get(&room).cloned();
        let draft: Draft = kept.or_else(|| cache.read_json(&draft_name(&room))).unwrap_or_default();
        let input = cx.new(|cx| {
            let mut input = TextareaState::new(window, cx).auto_grow(1, 16).submit_on_enter(true);
            if !draft.text.is_empty() {
                input = input.default_value(draft.text);
            }
            input
        });
        let subscriptions = [
            cx.subscribe_in(&input, window, Self::on_input),
            cx.observe(&input, |this, _, cx| this.suggest(cx)),
            cx.observe(&rooms, |this, _, cx| {
                if this.trigger.is_some() {
                    this.fill(cx);
                }
                cx.notify();
            }),
        ];
        Self {
            placeholder: SharedString::default(),
            room,
            rooms,
            input,
            pairs: draft.pairs,
            reply: None,
            pictures: Vec::new(),
            next_key: 0,
            hint: None,
            hint_ends: Task::ready(()),
            trigger: None,
            suggestions: Vec::new(),
            picked: 0,
            dismissed: None,
            pages: Vec::new(),
            finding: Task::ready(()),
            members: None,
            asking_members: false,
            active: Vec::new(),
            list: ScrollHandle::new(),
            plus: Spot::default(),
            gifs: Spot::default(),
            stickers: Spot::default(),
            emoji: Spot::default(),
            saving: Task::ready(()),
            cache,
            _subscriptions: subscriptions,
        }
    }

    pub fn focus(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    pub fn is_empty(&self, cx: &App) -> bool {
        self.input.read(cx).value().is_empty()
    }

    pub fn reply(&mut self, message: Message, window: &mut Window, cx: &mut Context<Self>) {
        self.reply = Some(Reply { message, ping: true });
        self.focus(window, cx);
        cx.notify();
    }

    /// Puts text in where the caret is.
    pub fn insert(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        let text = text.to_string();
        self.input.update(cx, |input, cx| {
            input.replace(text, window, cx);
            input.focus(window, cx);
        });
    }

    fn change(&mut self, change: Change, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| {
            input.set_selected_range(change.replace, cx);
            input.replace(change.with, window, cx);
            input.set_selected_range(change.select, cx);
            input.focus(window, cx);
        });
    }

    fn on_input(
        &mut self,
        _: &Entity<TextareaState>,
        event: &InputEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            InputEvent::Change => {
                self.dismissed = None;
                self.hint = None;
                if !self.is_empty(cx) {
                    cx.emit(ComposerEvent::Typing);
                }
                self.keep(cx);
                cx.notify();
            }
            InputEvent::PressEnter { shift: false, .. } => self.send(window, cx),
            InputEvent::PressEnter { .. } => {}
            InputEvent::Focus | InputEvent::Blur => cx.notify(),
        }
    }

    // ----- Drafts -----------------------------------------------------------------------------------

    fn draft(&self, cx: &App) -> Draft {
        Draft { text: self.input.read(cx).value().to_string(), pairs: self.pairs.clone() }
    }

    /// Keeps what's typed: here at once, on disk in a moment.
    fn keep(&mut self, cx: &mut Context<Self>) {
        let draft = self.draft(cx);
        self.rooms.update(cx, |rooms, _| {
            if draft.text.is_empty() {
                rooms.drafts.remove(&self.room);
            } else {
                rooms.drafts.insert(self.room.clone(), draft);
            }
        });
        self.saving = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SAVE_AFTER).await;
            let _ = this.update(cx, |this, cx| this.save(cx));
        });
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let (cache, name, draft) = (self.cache.clone(), draft_name(&self.room), self.draft(cx));
        cx.background_spawn(async move {
            if draft.text.is_empty() {
                cache.remove(&name)
            } else {
                cache.write_json(&name, &draft)
            }
        })
        .detach();
    }

    /// Its room has left the screen: what was typed is saved now.
    pub fn put_away(&mut self, cx: &mut Context<Self>) {
        self.saving = Task::ready(());
        self.save(cx);
    }

    // ----- Sending ----------------------------------------------------------------------------------

    fn uploading(&self) -> bool {
        self.pictures.iter().any(|picture| matches!(picture.upload, Upload::Going))
    }

    fn uploaded(&self) -> impl Iterator<Item = String> {
        self.pictures.iter().filter_map(|picture| match &picture.upload {
            Upload::Done(id) => {
                Some(format!("<img:{}x{}:{id}>", side(picture.size.0), side(picture.size.1)))
            }
            _ => None,
        })
    }

    fn say(&mut self, hint: &'static str, cx: &mut Context<Self>) {
        self.hint = Some(hint.into());
        self.hint_ends = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(HINT).await;
            let _ = this.update(cx, |this, cx| {
                this.hint = None;
                cx.notify();
            });
        });
        cx.notify();
    }

    fn send(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.input.read(cx).is_composing() {
            return;
        }
        let words = to_tokens(&self.input.read(cx).value(), &self.pairs).trim().to_string();
        // Pictures go below the words.
        let pictures = self.uploaded().collect::<Vec<_>>().join("\n");
        let body = [words, pictures].into_iter().filter(|part| !part.is_empty());
        let body = body.collect::<Vec<_>>().join("\n");
        if self.uploading() {
            return self.say("Waiting for the picture to finish uploading…", cx);
        }
        if body.is_empty() {
            return;
        }
        if body.chars().count() > CHAT_BODY_MAX {
            return self.say("Message is too long", cx);
        }
        cx.emit(ComposerEvent::Send { body, reply: self.reply.take() });
        self.pairs.clear();
        // One that failed stays to be tried again or dropped.
        self.pictures.retain(|picture| !matches!(picture.upload, Upload::Done(_)));
        self.input.update(cx, |input, cx| input.set_value("", window, cx));
        self.trigger = None;
        self.keep(cx);
        cx.notify();
    }

    /// A GIF or a sticker is a message of its own and leaves what's being written alone.
    fn send_alone(&mut self, body: &str, window: &mut Window, cx: &mut Context<Self>) {
        cx.emit(ComposerEvent::Send { body: body.into(), reply: self.reply.take() });
        self.focus(window, cx);
        cx.notify();
    }

    // ----- Pictures ---------------------------------------------------------------------------------

    pub fn attach_files(&mut self, paths: &[PathBuf], cx: &mut Context<Self>) {
        for path in paths {
            let (path, name) = (path.clone(), path.file_name().unwrap_or_default().to_os_string());
            let name = name.to_string_lossy().into_owned();
            let bytes = cx.background_spawn(async move { std::fs::read(path) });
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                if let Ok(bytes) = bytes.await {
                    let _ = this.update(cx, |this, cx| this.attach(name, bytes, cx));
                }
            })
            .detach();
        }
    }

    /// Uploads start straight away, so they're usually done by the time it's sent.
    fn attach(&mut self, name: String, bytes: Vec<u8>, cx: &mut Context<Self>) {
        let Some((format, mime)) = picture_format(&bytes) else {
            return self.say("Only pictures can be added to a message", cx);
        };
        if self.pictures.len() >= PICTURES {
            return self.say("A message holds 10 pictures at most", cx);
        }
        let reader = image::ImageReader::new(std::io::Cursor::new(&bytes));
        let size = reader.with_guessed_format().ok().and_then(|r| r.into_dimensions().ok());
        self.next_key += 1;
        let key = self.next_key;
        let too_big = bytes.len() > PICTURE_MAX;
        self.pictures.push(Attachment {
            key,
            name: name.clone().into(),
            preview: Arc::new(Image::from_bytes(format, bytes.clone())),
            size: size.unwrap_or((400, 300)),
            upload: match too_big {
                true => Upload::Failed("Images can be 25 MB at most".into()),
                false => Upload::Going,
            },
        });
        cx.notify();
        if too_big {
            return;
        }
        let reply = store(cx).read(cx).client.upload(&name, mime, bytes);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let upload = match reply.await {
                Ok(id) => Upload::Done(id),
                Err(error) => Upload::Failed(error.to_string().into()),
            };
            let _ = this.update(cx, |this, cx| {
                if let Some(picture) = this.pictures.iter_mut().find(|p| p.key == key) {
                    picture.upload = upload;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    pub fn choose_pictures(&mut self, cx: &mut Context<Self>) {
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Add".into()),
        });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            if let Ok(Ok(Some(paths))) = chosen.await {
                let _ = this.update(cx, |this, cx| this.attach_files(&paths, cx));
            }
        })
        .detach();
    }

    fn paste(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = cx.read_from_clipboard() else {
            return;
        };
        // Words copied from a document can come with a picture of themselves. The words win.
        let text = item.text().filter(|text| !text.trim().is_empty());
        let mut took = false;
        for entry in item.entries() {
            match entry {
                ClipboardEntry::Image(image) if text.is_none() => {
                    self.attach("Image".into(), image.bytes.clone(), cx);
                    took = true;
                }
                ClipboardEntry::ExternalPaths(paths) => {
                    self.attach_files(paths.paths(), cx);
                    took = true;
                }
                _ => {}
            }
        }
        if took {
            return cx.stop_propagation();
        }
        let input = self.input.read(cx);
        let selected = input.selected_range();
        let link = text.and_then(|text| linked(&input.value()[selected.clone()], &text));
        if let Some(link) = link {
            cx.stop_propagation();
            let end = selected.start + link.len();
            self.change(Change { replace: selected, with: link, select: end..end }, window, cx);
        }
    }

    // ----- Suggestions ------------------------------------------------------------------------------

    fn open(&self) -> Option<&Trigger> {
        let shown = |t: &&Trigger| Some(t.start) != self.dismissed && !self.suggestions.is_empty();
        self.trigger.as_ref().filter(shown)
    }

    /// The caret moved or the text changed.
    fn suggest(&mut self, cx: &mut Context<Self>) {
        let input = self.input.read(cx);
        let found = match input.selected_range() {
            at if at.is_empty() => trigger(&input.value(), at.start),
            _ => None,
        };
        if found == self.trigger {
            return cx.notify();
        }
        self.picked = 0;
        self.trigger = found;
        let Some(trigger) = self.trigger.clone() else {
            self.suggestions.clear();
            self.pages.clear();
            return cx.notify();
        };
        match trigger.kind {
            Kind::Mention => {
                self.rooms.update(cx, |rooms, cx| rooms.load_everyone(cx));
                self.load_members(cx);
                self.find_pages(trigger.query, cx);
            }
            Kind::Emoji => self.rooms.update(cx, |rooms, cx| rooms.load_emoji(cx)),
            Kind::Room => {}
        }
        self.fill(cx);
    }

    fn load_members(&mut self, cx: &mut Context<Self>) {
        let Some(room) = self.rooms.read(cx).room(&self.room) else {
            return;
        };
        let count = room.member_count;
        let known = self.members.as_ref().is_some_and(|(of, _)| *of == count);
        if room.kind != RoomKind::Channel || known || self.asking_members {
            return;
        }
        self.asking_members = true;
        let reply = store(cx).read(cx).client.room_members(&self.room);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let members = reply.await.unwrap_or_default();
            let _ = this.update(cx, |this, cx| {
                this.asking_members = false;
                this.members = Some((count, members.into_iter().map(|p| p.id).collect()));
                this.fill(cx);
            });
        })
        .detach();
    }

    fn find_pages(&mut self, query: String, cx: &mut Context<Self>) {
        if query.trim().is_empty() {
            self.pages.clear();
            self.finding = Task::ready(());
            return;
        }
        let client = store(cx).read(cx).client.clone();
        self.finding = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(160)).await;
            let pages = client.find_pages(&query).await.unwrap_or_default();
            let _ = this.update(cx, |this, cx| {
                this.pages = pages;
                this.fill(cx);
            });
        });
    }

    fn fill(&mut self, cx: &mut Context<Self>) {
        let Some(trigger) = &self.trigger else {
            return;
        };
        let typed = trigger.query.to_lowercase();
        let rooms = self.rooms.read(cx);
        self.suggestions = match trigger.kind {
            Kind::Emoji => {
                let mut own: Vec<_> = rooms.emoji.iter().flatten().collect();
                own.retain(|emoji| emoji.name.to_lowercase().contains(&typed));
                own.sort_by_key(|emoji| !emoji.name.to_lowercase().starts_with(&typed));
                let own = own.into_iter().map(|emoji| Suggestion::OwnEmoji {
                    name: emoji.name.clone(),
                    file: emoji.file_id.clone(),
                });
                let all = emoji_named(&typed)
                    .map(|(glyph, name)| Suggestion::Emoji { name: name.into(), glyph });
                own.chain(all).take(8).collect()
            }
            Kind::Room => {
                let mut found: Vec<_> = rooms
                    .channels()
                    .into_iter()
                    .flat_map(|(_, channels)| channels)
                    .filter_map(|room| Some((fit(room.name.as_deref()?, &typed)?, room)))
                    .collect();
                found.sort_by_key(|(close, _)| *close);
                let found = found.into_iter().take(8);
                found
                    .map(|(_, room)| Suggestion::Room {
                        id: room.id.clone(),
                        name: room.name.clone().unwrap_or_default(),
                        topic: room.topic.clone().filter(|topic| !topic.is_empty()),
                        private: room.is_private(),
                    })
                    .collect()
            }
            Kind::Mention => self.people(&typed, rooms),
        };
        self.picked = self.picked.min(self.suggestions.len().saturating_sub(1));
        cx.notify();
    }

    fn people(&self, typed: &str, rooms: &Rooms) -> Vec<Suggestion> {
        let Some(room) = rooms.room(&self.room) else {
            return Vec::new();
        };
        // Whoever is around comes first.
        let rank = |id: &Arc<str>| self.active.iter().position(|have| have == id);
        let rank = |id: &Arc<str>| rank(id).unwrap_or(usize::MAX);
        let mut agents: Vec<_> = room
            .agents
            .iter()
            .filter_map(|id| rooms.agent(id))
            .filter_map(|agent| Some((fit(&agent.name, typed)?, rank(&agent.id), agent)))
            .collect();
        agents.sort_by_key(|(close, rank, _)| (*close, *rank));

        let channel = room.kind == RoomKind::Channel;
        let is_here = |id: &Arc<str>| {
            room.members.iter().any(|person| person.id == *id)
                || self.members.as_ref().is_some_and(|(_, members)| members.contains(id))
                // Anyone who spoke or is here is in it, even if the members haven't come yet.
                || channel && self.active.contains(id)
        };
        let me = rooms.me();
        let mut seen = HashSet::new();
        let everyone = room.members.iter().chain(rooms.everyone().into_iter().flatten());
        let mut people: Vec<_> = everyone
            .filter(|person| person.id != *me && seen.insert(&person.id))
            .filter_map(|person| Some((fit(&person.name, typed)?, rank(&person.id), person)))
            .collect();
        people.sort_by(|a, b| (a.0, a.1, &a.2.name).cmp(&(b.0, b.1, &b.2.name)));
        let (here, away): (Vec<_>, Vec<_>) =
            people.into_iter().partition(|(.., person)| is_here(&person.id));

        let person = |here: bool| {
            move |(_, _, person): (_, _, &ChatPerson)| Suggestion::Person {
                person: person.clone(),
                here,
            }
        };
        let mut found: Vec<_> =
            agents.into_iter().map(|(.., agent)| Suggestion::Agent(agent.clone())).collect();
        found.extend(here.into_iter().take(6).map(person(true)));
        found.truncate(7);
        if room.kind != RoomKind::Dm {
            let small = room.kind == RoomKind::Group || room.can_manage || room.member_count <= 20;
            if "here".starts_with(typed) {
                found.push(Suggestion::Everyone("here"));
            }
            if small && ("channel".starts_with(typed) || "everyone".starts_with(typed)) {
                found.push(Suggestion::Everyone("channel"));
            }
        }
        found
            .extend(away.into_iter().take(if typed.is_empty() { 2 } else { 4 }).map(person(false)));
        found.extend(self.pages.iter().take(5).cloned().map(Suggestion::Page));
        found
    }

    fn choose(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(trigger), Some(suggestion)) =
            (self.trigger.clone(), self.suggestions.get(ix).cloned())
        else {
            return;
        };
        let (label, token) = match suggestion {
            Suggestion::Person { person, .. } => {
                (format!("@{}", person.name), Some(format!("<@{}>", person.id)))
            }
            Suggestion::Agent(agent) => {
                (format!("@{}", agent.name), Some(format!("<@agent:{}>", agent.id)))
            }
            Suggestion::Room { id, name, .. } => (format!("#{name}"), Some(format!("<#{id}>"))),
            Suggestion::Page(page) => {
                let title = if page.title.is_empty() { "Untitled" } else { &page.title };
                let named = (format!("@{title}"), Some(format!("<@page:{}>", page.id)));
                self.rooms.update(cx, |rooms, _| rooms.remember_page(page.clone()));
                named
            }
            Suggestion::Everyone(who) => (format!("@{who}"), None),
            Suggestion::Emoji { glyph, .. } => (glyph.to_string(), None),
            Suggestion::OwnEmoji { name, file } => {
                (format!(":{name}:"), Some(format!("<:{name}:{file}>")))
            }
        };
        if let Some(token) = token {
            self.pair(label.clone(), token);
        }
        let input = self.input.read(cx);
        let (text, caret) = (input.value(), input.cursor());
        // The rest of the word the caret is in goes too.
        let rest = &text[caret..];
        let end = caret + rest.find(char::is_whitespace).unwrap_or(rest.len());
        let with = format!("{label} ");
        let after = trigger.start + with.len();
        self.change(Change { replace: trigger.start..end, with, select: after..after }, window, cx);
        self.trigger = None;
        self.suggestions.clear();
        cx.notify();
    }

    fn pair(&mut self, label: String, token: String) {
        // The last one named that way is who's meant.
        self.pairs.retain(|pair| pair.label != label);
        self.pairs.push(Pair { label, token });
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let count = self.suggestions.len() as isize;
        self.picked = (self.picked as isize + by).rem_euclid(count) as usize;
        self.list.scroll_to_item(self.picked);
        cx.notify();
        cx.stop_propagation();
    }

    // ----- Keys -------------------------------------------------------------------------------------

    fn mark_words(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some(format) = FORMATS.get(ix) else {
            return;
        };
        let input = self.input.read(cx);
        let selected = input.selected_range();
        // With nothing selected, this one is quick find's.
        if format.format == Format::Link && selected.is_empty() {
            return cx.propagate();
        }
        let change = apply(&input.value(), selected, format.format);
        self.change(change, window, cx);
    }

    fn escape(&mut self, cx: &mut Context<Self>) {
        cx.stop_propagation();
        if let Some(start) = self.open().map(|trigger| trigger.start) {
            self.dismissed = Some(start);
        } else if self.reply.is_some() {
            self.reply = None;
        } else {
            cx.emit(ComposerEvent::Escape);
        }
        cx.notify();
    }

    // ----- Drawing ----------------------------------------------------------------------------------

    fn suggestion(&self, ix: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let suggestion = &self.suggestions[ix];
        let small = |text: SharedString| {
            div().truncate().text_size(px(12.)).text_color(theme.text_tertiary).child(text)
        };
        let mut note = None;
        let mut color = theme.text_primary;
        let (mark, label): (AnyElement, SharedString) = match suggestion {
            Suggestion::Person { person, here } => {
                if !here {
                    color = theme.text_secondary;
                }
                let face = div().when(!here, |face| face.opacity(0.75));
                let face = face.child(person_avatar(Some(person), px(20.)));
                (face.into_any_element(), person.name.to_string().into())
            }
            Suggestion::Agent(agent) => {
                note = Some(badge("Agent", cx).into_any_element());
                (agent_avatar(agent, px(20.)).into_any_element(), agent.name.to_string().into())
            }
            Suggestion::Page(page) => {
                let mark = page_icon(page.icon.as_ref(), "FileText", px(16.));
                let title = if page.title.is_empty() { "Untitled" } else { &page.title };
                (mark.into_any_element(), title.to_string().into())
            }
            Suggestion::Room { name, topic, private, .. } => {
                note = topic.as_ref().map(|t| small(t.to_string().into()).into_any_element());
                let mark = icon(if *private { "Lock" } else { "Hash" });
                let mark = mark.size(px(15.)).color(theme.text_tertiary);
                (mark.into_any_element(), name.to_string().into())
            }
            Suggestion::Everyone(who) => {
                let channel = self.rooms.read(cx).room(&self.room).map(|room| room.kind);
                let about = match (*who, channel) {
                    ("here", _) => "Everyone here who’s online now",
                    (_, Some(RoomKind::Channel)) => "Everyone in this channel",
                    _ => "Everyone in this group",
                };
                note = Some(small(about.into()).into_any_element());
                let mark = div()
                    .size(px(20.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .bg(theme.accent_bg)
                    .child(icon("AtSign").size(px(13.)).color(theme.accent_text));
                (mark.into_any_element(), (*who).into())
            }
            Suggestion::Emoji { name, glyph } => {
                (emoji_glyph(*glyph, px(20.), window, cx), format!(":{name}:").into())
            }
            Suggestion::OwnEmoji { name, file } => {
                (custom_emoji(file, px(20.), window, cx), format!(":{name}:").into())
            }
        };
        let picked = ix == self.picked;
        let row = div()
            .id(("suggestion", ix))
            .role(Role::ListBoxOption)
            .aria_label(label.clone())
            .aria_selected(picked)
            .h(px(34.))
            .w_full()
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(color)
            .when(picked, |row| row.bg(theme.bg_hover))
            .child(div().w(px(20.)).flex().flex_none().justify_center().child(mark))
            .child(div().truncate().child(label))
            .children(note)
            .on_mouse_move(cx.listener(move |this, _, _, cx| {
                if this.picked != ix {
                    this.picked = ix;
                    cx.notify();
                }
            }))
            // Before a click would take the keyboard from the text.
            .on_mouse_down(MouseButton::Left, move |_, window, _| window.prevent_default())
            .on_click(cx.listener(move |this, _, window, cx| this.choose(ix, window, cx)));
        let section = suggestion.section();
        let first = ix == 0 || self.suggestions[ix - 1].section() != section;
        div()
            .flex()
            .flex_col()
            .when(first, |group| {
                let head = div()
                    .flex()
                    .px(px(8.))
                    .pt(px(8.))
                    .pb(px(3.))
                    .text_size(px(11.))
                    .line_height(px(16.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_tertiary)
                    .child(section.to_uppercase());
                let away = matches!(suggestion, Suggestion::Person { here: false, .. });
                group.child(head.when(away, |head| {
                    head.child(div().whitespace_nowrap().child(" · won’t be notified"))
                }))
            })
            .child(row)
            .into_any_element()
    }

    fn suggestion_list(&self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows: Vec<_> =
            (0..self.suggestions.len()).map(|ix| self.suggestion(ix, window, cx)).collect();
        let list = div()
            .id("suggestions")
            .role(Role::ListBox)
            .aria_label("Suggestions")
            .max_h(px(320.))
            .overflow_y_scroll()
            .track_scroll(&self.list)
            .p(px(4.))
            .children(rows);
        floating(cx).left_0().right_0().rounded(px(10.)).overflow_hidden().child(list)
    }

    fn format_bar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (wash, ink) = (theme.bg_hover, theme.text_secondary);
        let buttons: Vec<_> = FORMATS
            .iter()
            .enumerate()
            .map(|(ix, format)| {
                div()
                    .id(("format", ix))
                    .role(Role::Button)
                    .aria_label(format.name)
                    .size(px(28.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(wash))
                    .tooltip(Hint::new(format.name).keys(format.keys).build())
                    .children(Icon::lucide(format.icon).map(|i| i.size(px(15.)).color(ink)))
                    .on_mouse_down(MouseButton::Left, move |_, window, _| window.prevent_default())
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.mark_words(ix, window, cx);
                    }))
            })
            .collect();
        let bar = floating(cx).left(px(8.)).rounded(px(8.)).p(px(3.)).flex().gap(px(1.));
        motion::rise_in(bar.children(buttons), "format-bar", cx)
    }

    fn reply_bar(&self, reply: &Reply, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let rooms = self.rooms.read(cx);
        let message = &reply.message;
        let agent = message.agent_id.as_ref().and_then(|id| rooms.agent(id));
        let name = agent.map(|agent| &agent.name);
        let name = name.or_else(|| rooms.person(&message.author_id).map(|person| &person.name));
        let name = name.map_or("someone".to_string(), |name| name.to_string());
        let words = excerpt(&message.body, 80, rooms);
        let pings = message.agent_id.is_some() || message.author_id != *rooms.me();
        let ping = reply.ping;
        let about = match (agent.is_some(), ping) {
            (true, true) => format!("{name} will answer. Click to reply quietly"),
            (true, false) => format!("{name} won’t answer. Click to ping"),
            (false, true) => format!("Pinging {name}. Click to reply quietly"),
            (false, false) => format!("Not pinging {name}. Click to ping"),
        };
        let ink = if ping { theme.accent_text } else { theme.text_tertiary };
        let wash = theme.bg_hover;
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .py(px(6.))
            .pl(px(12.))
            .pr(px(8.))
            .border_b_1()
            .border_color(theme.border)
            .rounded_t(px(9.))
            .bg(theme.bg_secondary)
            .text_size(px(12.5))
            .line_height(px(20.))
            .text_color(theme.text_secondary)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .gap(px(4.))
                    .child(div().flex_none().child("Replying to"))
                    .child(
                        div()
                            .flex_none()
                            .max_w(relative(0.5))
                            .truncate()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(theme.text_primary)
                            .child(name),
                    )
                    .child(
                        div()
                            .ml(px(2.))
                            .min_w_0()
                            .truncate()
                            .text_color(theme.text_tertiary)
                            .child(words),
                    ),
            )
            .when(pings, |bar| {
                bar.child(
                    div()
                        .id("reply-ping")
                        .role(Role::Button)
                        .aria_label(if ping { "Ping on" } else { "Ping off" })
                        .h(px(20.))
                        .px(px(6.))
                        .flex()
                        .flex_none()
                        .items_center()
                        .gap(px(2.))
                        .rounded_full()
                        .cursor_pointer()
                        .text_size(px(11.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(ink)
                        .hover(move |s| s.bg(wash))
                        .tooltip(tooltip(about))
                        .child(icon("AtSign").size(px(12.)).color(ink))
                        .child(if ping { "On" } else { "Off" })
                        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
                        .on_click(cx.listener(|this, _, _, cx| {
                            if let Some(reply) = &mut this.reply {
                                reply.ping = !reply.ping;
                                cx.notify();
                            }
                        })),
                )
            })
            .child(
                IconButton::new("cancel-reply", "X", "Cancel reply")
                    .size(px(20.), px(12.))
                    .color(theme.text_tertiary)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.reply = None;
                        this.focus(window, cx);
                        cx.notify();
                    })),
            )
    }

    fn picture(&self, picture: &Attachment, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let key = picture.key;
        let going = matches!(picture.upload, Upload::Going);
        let failed = match &picture.upload {
            Upload::Failed(why) => Some(why.clone()),
            _ => None,
        };
        let edge = if failed.is_some() { theme.danger_text } else { theme.border };
        let group = SharedString::from(format!("picture-{key}"));
        div()
            .id(("picture", key))
            .group(group.clone())
            .relative()
            .size(px(64.))
            .rounded(px(8.))
            .overflow_hidden()
            .bg(theme.bg_hover)
            .tooltip(tooltip(failed.unwrap_or_else(|| picture.name.clone())))
            .child(
                img(picture.preview.clone())
                    .size_full()
                    .rounded(px(8.))
                    .object_fit(ObjectFit::Cover)
                    .when(going, |image| image.opacity(0.5)),
            )
            .child(div().absolute().inset_0().rounded(px(8.)).border_1().border_color(edge))
            .when(going, |tile| {
                let middle = div().absolute().inset_0().flex().items_center().justify_center();
                tile.child(middle.child(Spinner::new(px(18.))))
            })
            .child(
                div()
                    .id("remove")
                    .role(Role::Button)
                    .aria_label(format!("Remove {}", picture.name))
                    .absolute()
                    .top(px(4.))
                    .right(px(4.))
                    .size(px(18.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .cursor_pointer()
                    .bg(Hsla::black().opacity(0.6))
                    .hover(|s| s.bg(Hsla::black().opacity(0.8)))
                    .child(icon("X").size(px(11.)).color(Hsla::white()))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pictures.retain(|picture| picture.key != key);
                        cx.notify();
                    })),
            )
    }

    fn buttons(&self, cx: &mut Context<Self>) -> [AnyElement; 3] {
        let theme = cx.theme();
        let ink = theme.text_tertiary;
        let button = |id: &'static str, name, label: &'static str, spot: &Spot| {
            IconButton::new(id, name, label).size(px(32.), px(18.)).color(ink).spot(spot)
        };
        [
            gif_button(&self.gifs, theme)
                .on_click(cx.listener(|this, _, window, cx| {
                    let picker = cx.new(|cx| GifPicker::new(window, cx));
                    cx.subscribe_in(&picker, window, |this, _, Picked(body), window, cx| {
                        this.send_alone(body, window, cx);
                    })
                    .detach();
                    open_popover(Place::above(&this.gifs).end(), picker, window, cx);
                }))
                .into_any_element(),
            button("stickers", "Sticker", "Stickers", &self.stickers)
                .on_click(cx.listener(|this, _, window, cx| {
                    let rooms = this.rooms.clone();
                    let picker = cx.new(|cx| StickerPicker::new(rooms, window, cx));
                    cx.subscribe_in(&picker, window, |this, _, Picked(body), window, cx| {
                        this.send_alone(body, window, cx);
                    })
                    .detach();
                    open_popover(Place::above(&this.stickers).end(), picker, window, cx);
                }))
                .into_any_element(),
            button("emoji", "SmilePlus", "Emoji", &self.emoji)
                .on_click(cx.listener(|this, _, window, cx| {
                    let picker = cx.new(|cx| EmojiPicker::new(window, cx));
                    cx.subscribe_in(&picker, window, |this, _, picked, window, cx| match picked {
                        EmojiPicked::Unicode(emoji) => this.put(emoji, cx, window),
                        EmojiPicked::Custom { file_id, name } => {
                            let label = format!(":{name}:");
                            this.pair(label.clone(), format!("<:{name}:{file_id}>"));
                            this.put(&format!("{label} "), cx, window);
                        }
                    })
                    .detach();
                    open_popover(Place::above(&this.emoji).end(), picker, window, cx);
                }))
                .into_any_element(),
        ]
    }

    /// Text at the caret without taking the keyboard from the picker it came from.
    fn put(&mut self, text: &str, cx: &mut Context<Self>, window: &mut Window) {
        let text = text.to_string();
        self.input.update(cx, |input, cx| input.replace(text, window, cx));
    }
}

/// A box over the composer's top edge.
fn floating(cx: &App) -> gpui_kit::Div {
    let theme = cx.theme();
    div()
        .absolute()
        .bottom(relative(1.))
        .mb(px(6.))
        .occlude()
        .bg(theme.bg_primary)
        .shadow(theme.shadow_popover.clone())
        .text_size(px(14.))
        .line_height(px(20.))
}

/// How well a name fits what's typed: 0 when it starts so, 1 when a later word does.
fn fit(name: &str, typed: &str) -> Option<u8> {
    let name = name.to_lowercase();
    if name.starts_with(typed) { Some(0) } else { name.contains(typed).then_some(1) }
}

fn draft_name(room: &str) -> String {
    format!("chat-draft-{room}")
}

/// Sides a message may carry, as the web app keeps them.
fn side(length: u32) -> u32 {
    length.clamp(1, 10_000)
}

pub(crate) fn picture_format(bytes: &[u8]) -> Option<(ImageFormat, &'static str)> {
    use image::ImageFormat as Found;
    Some(match image::guess_format(bytes).ok()? {
        Found::Png => (ImageFormat::Png, "image/png"),
        Found::Jpeg => (ImageFormat::Jpeg, "image/jpeg"),
        Found::Gif => (ImageFormat::Gif, "image/gif"),
        Found::WebP => (ImageFormat::Webp, "image/webp"),
        _ => return None,
    })
}

impl Render for Composer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let room = self.rooms.read(cx).room(&self.room);
        let placeholder: SharedString = match room {
            Some(room) => format!("Message {}", room.title()).into(),
            None => "Message".into(),
        };
        let input = self.input.read(cx);
        let focused = gpui_kit::Focusable::focus_handle(input, cx).is_focused(window);
        let text = input.value();
        let selecting = focused && !input.selected_range().is_empty();
        if self.placeholder != placeholder {
            self.placeholder = placeholder.clone();
            self.input.update(cx, |input, cx| input.set_placeholder(placeholder, window, cx));
        }
        let count = text.chars().count();
        let over = count > CHAT_BODY_MAX;
        let ready = (!text.trim().is_empty() || self.uploaded().next().is_some())
            && !over
            && !self.uploading();
        let suggesting = self.open().is_some() && focused;
        let edge = if focused { theme.accent.opacity(0.65) } else { theme.border_strong };
        let ring = |width: f32, color: Hsla| BoxShadow {
            spread_radius: px(width),
            ..BoxShadow::new(px(0.), px(0.), color)
        };
        let glow = if focused { vec![ring(3., theme.accent_bg)] } else { Vec::new() };
        let (accent, accent_lit) = (theme.accent_fill, theme.accent_fill_hover);

        let send = div()
            .id("send")
            .role(Role::Button)
            .aria_label("Send")
            .size(px(32.))
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(px(8.))
            .tooltip(Hint::new("Send").keys("enter").build())
            .when(ready, |button| {
                button.bg(accent).cursor_pointer().hover(move |s| s.bg(accent_lit)).on_click(
                    cx.listener(|this, _, window, cx| {
                        this.send(window, cx);
                        this.focus(window, cx);
                    }),
                )
            })
            .child(icon("SendHorizontal").size(px(16.)).color(match ready {
                true => Hsla::white(),
                false => theme.text_quaternary,
            }));

        let line = div()
            .flex()
            .items_end()
            .gap(px(4.))
            .px(px(8.))
            .py(px(6.))
            .child(crate::activities::plus_button(
                &self.plus,
                &self.room,
                self.pictures.len() < PICTURES,
                window,
                cx,
            ))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .min_h(px(34.))
                    .p(px(6.))
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .child(Textarea::new(&self.input)),
            )
            .when(over, |line| {
                line.child(
                    div()
                        .self_center()
                        .px(px(4.))
                        .text_size(px(12.))
                        .text_color(theme.danger_text)
                        .child(format!("{}", CHAT_BODY_MAX as i64 - count as i64)),
                )
            })
            .children(self.buttons(cx))
            .child(send);

        let pictures: Vec<_> = self.pictures.iter().map(|p| self.picture(p, cx)).collect();
        let reply = self.reply.as_ref().map(|reply| self.reply_bar(reply, cx));
        let accent = theme.accent_fill;
        let dropping = move |s: gpui_kit::StyleRefinement| s.border_2().border_color(accent);
        div()
            .key_context(CONTEXT)
            .font_family(SANS)
            .relative()
            .w_full()
            .capture_action(cx.listener(|this, _: &MoveDown, _, cx| {
                if this.open().is_some() {
                    this.step(1, cx);
                }
            }))
            .capture_action(cx.listener(|this, _: &MoveUp, _, cx| {
                if this.open().is_some() {
                    this.step(-1, cx);
                } else if this.is_empty(cx) {
                    cx.stop_propagation();
                    cx.emit(ComposerEvent::EditLast);
                }
            }))
            .capture_action(cx.listener(|this, enter: &Enter, window, cx| {
                if this.open().is_some() && !enter.shift {
                    cx.stop_propagation();
                    this.choose(this.picked, window, cx);
                }
            }))
            .capture_action(cx.listener(|this, _: &IndentInline, window, cx| {
                if this.open().is_some() {
                    cx.stop_propagation();
                    this.choose(this.picked, window, cx);
                }
            }))
            .capture_action(cx.listener(|this, _: &Escape, _, cx| this.escape(cx)))
            .capture_action(cx.listener(|this, _: &Paste, window, cx| this.paste(window, cx)))
            .on_action(cx.listener(|this, mark: &MarkWords, window, cx| {
                this.mark_words(mark.0, window, cx);
            }))
            .on_drop(cx.listener(|this, files: &ExternalPaths, window, cx| {
                this.attach_files(files.paths(), cx);
                this.focus(window, cx);
            }))
            .child(
                div()
                    .rounded(px(10.))
                    .border_1()
                    .border_color(edge)
                    // Solid, or the glow shows through it.
                    .bg(theme.bg_primary)
                    .shadow(glow)
                    .drag_over::<ExternalPaths>(move |s, _, _, _| dropping(s))
                    .children(reply)
                    .when(!pictures.is_empty(), |field| {
                        field.child(
                            div()
                                .flex()
                                .flex_wrap()
                                .gap(px(8.))
                                .px(px(12.))
                                .pt(px(10.))
                                .pb(px(2.))
                                .children(pictures),
                        )
                    })
                    .child(line),
            )
            .children(self.hint.clone().map(|hint| {
                div()
                    .px(px(14.))
                    .pt(px(4.))
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(theme.text_secondary)
                    .child(hint)
            }))
            .when(suggesting, |this| this.child(deferred(self.suggestion_list(window, cx))))
            .when(selecting && !suggesting, |this| this.child(deferred(self.format_bar(cx))))
    }
}

/// Drawn like the other tools, but the word is the icon.
fn gif_button(spot: &Spot, theme: &Theme) -> Stateful<Div> {
    let (wash, lit, open) = (theme.bg_hover, theme.text_primary, spot.is_open());
    let ink = if open { lit } else { theme.text_tertiary };
    div()
        .id("gifs")
        .role(Role::Button)
        .aria_label("GIFs")
        .size(px(32.))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(6.))
        .cursor_pointer()
        .text_color(ink)
        .border_color(ink)
        .when(open, |button| button.bg(wash))
        .hover(move |s| s.bg(wash).text_color(lit).border_color(lit))
        .tooltip(tooltip("GIFs"))
        .spot(spot)
        .child(
            div()
                .px(px(3.))
                .border(px(1.5))
                .border_color(ink)
                .rounded(px(4.))
                .text_size(px(9.5))
                .line_height(px(12.))
                .font_weight(FontWeight::EXTRA_BOLD)
                .child("GIF"),
        )
}

/// Emoji whose short name (`joy`) or meaning fits what was typed after a `:`, the closest first,
/// with that name.
fn emoji_named(typed: &str) -> impl Iterator<Item = (&'static str, &'static str)> + use<> {
    let mut found: Vec<_> = every_emoji()
        .filter_map(|(glyph, words)| {
            let mut words = words.split(' ');
            let name = words.next()?;
            let close = if name == typed {
                0
            } else if name.starts_with(typed) {
                1
            } else if name.contains(typed) {
                2
            } else if words.any(|word| word.starts_with(typed)) {
                3
            } else {
                return None;
            };
            Some((close, name.len(), glyph, name))
        })
        .collect();
    found.sort_by_key(|(close, long, ..)| (*close, *long));
    found.into_iter().map(|(_, _, glyph, name)| (glyph, name))
}
