//! Quick find (quick-find/index.tsx): ⌘K, type, Enter. The list answers from what's already here
//! while the server looks, and the highlight only moves by itself until you move it.

use crate::bar::{self, Bar, Change, Changed, Spots};
use crate::commands;
use crate::data::{Found, Hit};
use crate::filters::{Filters, Key, Kind, Sort};
use crate::memory::{Memory, memory};
use crate::preview::{Left, Opened, PreviewPane, Seed};
use crate::results;
use crate::sections::{self, Entry, PageRow, Section, Simple, State};
use crate::syntax::{self, Context as Known, Does, Suggestion};
use gpui_kit::base::input::{Input, InputEvent, InputState};
use gpui_kit::base::{Transition, transition};
use gpui_kit::{
    Action, AnyElement, App, AppContext, AsyncApp, ClipboardItem, Context, DismissEvent, Div,
    Entity, EventEmitter, FocusHandle, Focusable, FontWeight, HighlightStyle, InteractiveElement,
    IntoElement, KeyBinding, MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, Render,
    Role, ScrollHandle, SharedString, Stateful, StatefulInteractiveElement, Styled, StyledText,
    Subscription, Task, Window, actions, div, prelude::FluentBuilder, px,
};
use phoenix_core::{Config, Route, go, go_in_new_tab, store};
use phoenix_ui::{
    ActiveTheme, Avatar, Button, IconButton, MONO, Menu, Skeleton, Spinner, Toast, icon, keys,
    motion, open_dialog_at, page_icon, scrollbar, shortcut, tooltip,
};
use serde_json::json;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

const WAIT: Duration = Duration::from_millis(120);
/// How long nothing is shown before the grey bars are.
const SLOW: Duration = Duration::from_millis(200);
const MOST: usize = 30;
/// Narrower than this, there's no room for the preview.
const ROOM_FOR_PREVIEW: f32 = 768.;

actions!(
    quick_find,
    [
        Next,
        Previous,
        First,
        Last,
        PageDown,
        PageUp,
        Open,
        OpenTab,
        NextKind,
        PreviousKind,
        NextSort,
        GoToFilters,
        IntoPreview,
        TakeOff
    ]
);

#[derive(Clone, PartialEq, Action)]
#[action(namespace = quick_find, no_json)]
struct PickKind(usize);

pub fn bind_keys(cx: &mut App) {
    let field = Some("QuickFind > Input");
    let whole = Some("QuickFind");
    cx.bind_keys([
        KeyBinding::new("down", Next, field),
        KeyBinding::new("up", Previous, field),
        KeyBinding::new("ctrl-n", Next, field),
        KeyBinding::new("ctrl-p", Previous, field),
        KeyBinding::new("ctrl-j", Next, field),
        KeyBinding::new("ctrl-k", Previous, field),
        KeyBinding::new("home", First, field),
        KeyBinding::new("end", Last, field),
        KeyBinding::new("pagedown", PageDown, field),
        KeyBinding::new("pageup", PageUp, field),
        KeyBinding::new("enter", Open, field),
        KeyBinding::new(keys("mod-enter"), OpenTab, field),
        KeyBinding::new("tab", NextKind, field),
        KeyBinding::new("shift-tab", PreviousKind, field),
        KeyBinding::new("right", IntoPreview, field),
        KeyBinding::new("backspace", TakeOff, field),
        KeyBinding::new("alt-s", NextSort, whole),
        KeyBinding::new("alt-f", GoToFilters, whole),
        // ⌘K again steps down, so ⌘K ⌘K ↵ goes back two pages.
        KeyBinding::new(keys("mod-k"), Next, whole),
        KeyBinding::new(keys("mod-shift-k"), Previous, whole),
        KeyBinding::new("alt-s", NextSort, field),
        KeyBinding::new("alt-f", GoToFilters, field),
        KeyBinding::new(keys("mod-k"), Next, field),
        KeyBinding::new(keys("mod-shift-k"), Previous, field),
    ]);
    if cfg!(target_os = "macos") {
        cx.bind_keys([KeyBinding::new("cmd-p", Next, field)]);
    }
    let page = Some("SearchPage > Input");
    cx.bind_keys([
        KeyBinding::new("down", Next, page),
        KeyBinding::new("up", Previous, page),
        KeyBinding::new("enter", Open, page),
        KeyBinding::new(keys("mod-enter"), OpenTab, page),
    ]);
    for (ix, key) in ["alt-1", "alt-2", "alt-3", "alt-4", "alt-5"].into_iter().enumerate() {
        cx.bind_keys([
            KeyBinding::new(key, PickKind(ix), whole),
            KeyBinding::new(key, PickKind(ix), field),
        ]);
    }
}

/// What quick find asks of the window.
#[derive(Clone)]
pub struct Hooks {
    pub theme: Rc<dyn Fn(&mut Window, &mut App)>,
    pub shortcuts: Rc<dyn Fn(&mut Window, &mut App)>,
}

/// Opens it over whatever is on screen. `on` is where that is.
pub fn open_quick_find(on: Route, hooks: Hooks, window: &mut Window, cx: &mut App) {
    let view = cx.new(|cx| QuickFind::new(on, hooks, window, cx));
    open_dialog_at(view, px(980.), 0.1, window, cx);
}

/// A search: the words, and the filters on them.
#[derive(Clone, PartialEq)]
struct Ask {
    words: String,
    filters: Filters,
}

pub struct QuickFind {
    hooks: Hooks,
    memory: Entity<Memory>,
    input: Entity<InputState>,
    text: String,
    filters: Filters,
    /// The filters in the order they were set, so Backspace takes off the latest.
    stack: Vec<Key>,
    here: Option<Arc<str>>,
    known: Rc<Known>,
    sections: Vec<Section>,
    lit: Option<String>,
    /// You moved the highlight, so what arrives next leaves it where it is.
    moved: bool,
    /// Enter came before the answer did: open the top one when it's here.
    waiting: bool,
    /// Making a page or a database. A second Enter doesn't make another.
    making: bool,
    hits: Rc<Vec<Hit>>,
    /// What `hits` answers.
    answered: Option<Ask>,
    pending: Option<Ask>,
    failed: bool,
    slow: bool,
    /// Everything asked since it opened, so going back over your typing doesn't ask again.
    answers: Vec<(Ask, Rc<Vec<Hit>>)>,
    /// Which recent search the arrows are on.
    past: Option<usize>,
    preview: Entity<PreviewPane>,
    spots: Spots,
    first_filter: FocusHandle,
    scroll: ScrollHandle,
    load: Task<()>,
    slower: Task<()>,
    _subscriptions: Vec<Subscription>,
}

impl EventEmitter<DismissEvent> for QuickFind {}

impl Focusable for QuickFind {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.input.focus_handle(cx)
    }
}

impl QuickFind {
    fn new(on: Route, hooks: Hooks, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let memory = memory(cx);
        memory.update(cx, |memory, cx| memory.refresh(cx));
        let input = cx.new(|cx| InputState::new(window, cx));
        let preview = cx.new(PreviewPane::new);
        let subscriptions = vec![
            cx.subscribe_in(&input, window, |this, input, event: &InputEvent, window, cx| {
                if matches!(event, InputEvent::Change) {
                    let text = input.read(cx).value().to_string();
                    if text != this.text {
                        this.past = None;
                        this.typed(text, window, cx);
                    }
                }
            }),
            cx.observe_in(&memory, window, |this, _, window, cx| {
                this.learn(cx);
                // Finish any operator that names someone who has only just arrived.
                this.typed(this.text.clone(), window, cx);
            }),
            cx.subscribe_in(&preview, window, |this, _, Opened(block): &Opened, _, cx| {
                this.open_lit(block.clone(), false, cx);
            }),
            cx.subscribe_in(&preview, window, |this, _, _: &Left, window, cx| {
                this.focus_input(window, cx);
            }),
        ];
        let mut this = Self {
            hooks,
            filters: Filters { sort: memory.read(cx).sort(), ..Filters::default() },
            memory,
            input,
            text: String::new(),
            stack: Vec::new(),
            here: match on {
                Route::Page(id) => Some(id),
                _ => None,
            },
            known: Rc::default(),
            sections: Vec::new(),
            lit: None,
            moved: false,
            waiting: false,
            making: false,
            hits: Rc::default(),
            answered: None,
            pending: None,
            failed: false,
            slow: false,
            answers: Vec::new(),
            past: None,
            preview,
            spots: Spots::default(),
            first_filter: cx.focus_handle(),
            scroll: ScrollHandle::new(),
            load: Task::ready(()),
            slower: Task::ready(()),
            _subscriptions: subscriptions,
        };
        this.learn(cx);
        this.hint(window, cx);
        this.list(cx);
        this
    }

    /// Takes in who's here and what the teamspaces are called.
    fn learn(&mut self, cx: &mut Context<Self>) {
        let memory = self.memory.read(cx);
        let store = store(cx);
        let store = store.read(cx);
        self.known = Rc::new(Known {
            me: store.user.id.clone(),
            people: memory.people.clone(),
            spaces: memory.spaces.clone(),
            here: self.here.clone().map(|id| {
                let title = store.known(&id).map(|(title, _)| title.to_string());
                (id, title.unwrap_or_default().into())
            }),
        });
    }

    fn hint(&self, window: &mut Window, cx: &mut Context<Self>) {
        let hint = if self.filters.count() > 0 {
            "Search with these filters…".to_string()
        } else {
            format!("Search {}…", store(cx).read(cx).workspace.name)
        };
        self.input.update(cx, |input, cx| input.set_placeholder(hint, window, cx));
    }

    fn focus_input(&self, window: &mut Window, cx: &mut App) {
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    // What's asked for.

    fn typed(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        let same = text == self.text;
        if !same {
            self.moved = false;
            self.waiting = false;
        }
        match syntax::apply(&text, &self.filters, &self.known) {
            Some((rest, filters, changed)) => {
                self.write(rest, window, cx);
                self.change(filters, changed, window, cx);
            }
            None => {
                self.text = text;
                self.ask(false, cx);
                self.list(cx);
            }
        }
    }

    /// Puts text in the field, with the caret at its end.
    fn write(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| {
            input.set_value(text.clone(), window, cx);
            let end = text.len();
            input.set_selected_range(end..end, cx);
        });
        self.text = text;
    }

    fn change(
        &mut self,
        filters: Filters,
        changed: Changed,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.moved = false;
        if filters.sort != self.filters.sort {
            self.memory.update(cx, |memory, cx| memory.set_sort(filters.sort, cx));
        }
        self.stack.retain(|key| filters.is_set(*key));
        for key in changed.into_iter().flatten().filter(|key| filters.is_set(*key)) {
            self.stack.retain(|have| *have != key);
            self.stack.push(key);
        }
        self.filters = filters;
        self.hint(window, cx);
        self.ask(false, cx);
        self.list(cx);
    }

    fn wanted(&self) -> Option<Ask> {
        let words = sections::words(&self.text);
        let some = !self.text.starts_with('>') && (!words.is_empty() || self.filters.count() > 0);
        some.then(|| Ask { words: words.into(), filters: self.filters.clone() })
    }

    fn ask(&mut self, at_once: bool, cx: &mut Context<Self>) {
        let Some(ask) = self.wanted() else {
            self.load = Task::ready(());
            (self.pending, self.answered, self.failed) = (None, None, false);
            self.hits = Rc::default();
            return;
        };
        if self.pending.as_ref() == Some(&ask) && !at_once {
            return;
        }
        if self.answered.as_ref() == Some(&ask) {
            (self.pending, self.failed) = (None, false);
            self.load = Task::ready(());
            return;
        }
        if let Some((_, hits)) = self.answers.iter().find(|(have, _)| *have == ask) {
            self.hits = hits.clone();
            self.answered = Some(ask);
            (self.pending, self.failed) = (None, false);
            self.load = Task::ready(());
            return;
        }
        if self.pending.is_none() {
            self.slow = false;
            self.slower = cx.spawn(async move |this, cx: &mut AsyncApp| {
                cx.background_executor().timer(SLOW).await;
                let _ = this.update(cx, |this, cx| {
                    this.slow = true;
                    cx.notify();
                });
            });
        }
        self.failed = false;
        self.pending = Some(ask.clone());
        let path = ask.filters.api(&ask.words, &jiff::ZonedDateTime::now(), MOST, 0);
        let client = store(cx).read(cx).client.clone();
        self.load = cx.spawn(async move |this, cx: &mut AsyncApp| {
            if !at_once {
                cx.background_executor().timer(WAIT).await;
            }
            let reply = client.get::<Found>(&path).await;
            let _ = this.update(cx, |this, cx| {
                this.pending = None;
                match reply {
                    Ok(found) => {
                        this.hits = Rc::new(found.hits);
                        this.answers.push((ask.clone(), this.hits.clone()));
                        this.answered = Some(ask);
                    }
                    Err(_) => this.failed = true,
                }
                this.list(cx);
                if std::mem::take(&mut this.waiting) && !this.failed {
                    this.lit = this.first();
                    this.run_later(cx);
                }
            });
        });
    }

    fn list(&mut self, cx: &mut Context<Self>) {
        let memory = self.memory.read(cx);
        let commands = commands::commands(cx.theme().dark);
        let current = self.wanted().is_some() && self.wanted() == self.answered;
        self.sections = sections::build(&State {
            input: &self.text,
            filters: &self.filters,
            ctx: &self.known,
            start: memory.start.as_deref(),
            searches: &memory.prefs.searches,
            hits: &self.hits,
            current,
            commands: &commands,
            now: &jiff::ZonedDateTime::now(),
        });
        let still = self.lit.as_ref().is_some_and(|lit| self.keys().any(|key| key == *lit));
        if !self.moved || !still {
            self.lit = self.first();
            self.scroll.set_offset(Default::default());
        }
        self.look(cx);
        cx.notify();
    }

    fn keys(&self) -> impl Iterator<Item = String> {
        self.sections.iter().flat_map(|section| &section.entries).map(Entry::key)
    }

    fn first(&self) -> Option<String> {
        self.keys().next()
    }

    fn lit_entry(&self) -> Option<&Entry> {
        let lit = self.lit.as_ref()?;
        self.sections.iter().flat_map(|section| &section.entries).find(|entry| entry.key() == *lit)
    }

    /// Shows the lit page beside the list.
    fn look(&mut self, cx: &mut Context<Self>) {
        let seed = match self.lit_entry() {
            Some(Entry::Page(page)) => Some(Seed {
                id: page.id.clone(),
                title: page.title.clone(),
                muted: page.muted,
                icon: page.icon.clone(),
                kind: page.kind.clone(),
                crumb: page.crumb.clone(),
            }),
            _ => None,
        };
        let shown = self.memory.read(cx).prefs.preview;
        self.preview.update(cx, |preview, cx| preview.show(seed.filter(|_| shown), cx));
    }

    // Moving about.

    fn light(&mut self, key: String, cx: &mut Context<Self>) {
        self.moved = true;
        if self.lit.as_ref() != Some(&key) {
            self.lit = Some(key);
            self.look(cx);
            cx.notify();
        }
    }

    /// One step goes round at the ends; a longer one stops there.
    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let all: Vec<_> = self.keys().collect();
        self.moved = true;
        let count = all.len() as isize;
        if count == 0 {
            return;
        }
        let at = self.lit.as_ref().and_then(|lit| all.iter().position(|key| key == lit));
        let to = at.map_or(0, |at| at as isize + by);
        let to = if by.abs() == 1 { to.rem_euclid(count) } else { to.clamp(0, count - 1) };
        let (mut child, mut seen) = (0, 0);
        for section in &self.sections {
            let (first, headed) = (seen, section.heading.is_some() as isize);
            seen += section.entries.len() as isize;
            if to < seen {
                // The first row brings its heading with it.
                let inside = to - first;
                child += if inside == 0 { 0 } else { inside + headed };
                break;
            }
            child += section.entries.len() as isize + headed;
        }
        self.scroll.scroll_to_item(child as usize);
        self.light(all[to as usize].clone(), cx);
    }

    fn pick_kind(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let kind = ix.checked_sub(1).and_then(|ix| Kind::ALL.get(ix).copied());
        let filters = Filters { kind, ..self.filters.clone() };
        self.change(filters, vec![Some(Key::Kind)], window, cx);
    }

    /// Tab finishes a suggestion, or goes on to the next kind of page.
    fn tab(&mut self, by: isize, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(Entry::Suggestion(suggestion, _)) = self.lit_entry() {
            let suggestion = suggestion.clone();
            if by > 0 {
                self.accept(&suggestion, window, cx);
            }
        } else if sections::open_operator(&self.text).is_none() {
            let at = Kind::ALL.iter().position(|kind| Some(*kind) == self.filters.kind);
            let at = at.map_or(0, |at| at as isize + 1);
            self.pick_kind((at + by).rem_euclid(5) as usize, window, cx);
        }
    }

    fn take_off(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let last = self.stack.last().copied();
        let last = last.or_else(|| Key::ALL.into_iter().rfind(|key| self.filters.is_set(*key)));
        match last.filter(|_| self.text.is_empty()) {
            Some(key) => {
                self.change(self.filters.clone().without(key), vec![Some(key)], window, cx);
            }
            None => cx.propagate(),
        }
    }

    fn next_sort(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let at = Sort::ALL.iter().position(|sort| *sort == self.filters.sort).unwrap_or(0);
        let sort = Sort::ALL[(at + 1) % Sort::ALL.len()];
        self.change(Filters { sort, ..self.filters.clone() }, vec![None], window, cx);
    }

    fn accept(&mut self, suggestion: &Suggestion, window: &mut Window, cx: &mut Context<Self>) {
        match &suggestion.does {
            Does::Complete(name) => {
                let from = syntax::open_word(&self.text).map_or(self.text.len(), |(_, at)| at);
                let text = format!("{}{name}", &self.text[..from]);
                self.write(text.clone(), window, cx);
                self.moved = false;
                self.typed(text, window, cx);
            }
            Does::Filter(key, apply) => {
                let open = sections::open_operator(&self.text).map(|(_, _, at)| at);
                let before = self.text[..open.unwrap_or(self.text.len())].trim_end();
                let text = if before.is_empty() { String::new() } else { format!("{before} ") };
                self.write(text, window, cx);
                self.change(apply(self.filters.clone()), vec![*key], window, cx);
            }
        }
        self.focus_input(window, cx);
    }

    fn step_past(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        let past = self.memory.read(cx).prefs.searches.clone();
        let next = match (self.past, back) {
            (None, true) => Some(0),
            (Some(at), true) => Some(at + 1),
            (Some(at), false) => at.checked_sub(1),
            (None, false) => return,
        };
        if next.is_some_and(|at| at >= past.len()) {
            return;
        }
        self.past = next;
        let text = next.map(|at| past[at].clone()).unwrap_or_default();
        self.write(text.clone(), window, cx);
        self.moved = false;
        self.typed(text, window, cx);
        self.focus_input(window, cx);
    }

    // Doing what's lit.

    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // What's coming may push this row down, so don't open it by accident.
        let settled = self.moved
            || match self.lit_entry() {
                Some(Entry::Page(page)) => page.local,
                Some(Entry::Command(..) | Entry::Suggestion(..)) => true,
                _ => false,
            };
        if self.pending.is_some() && !settled {
            self.waiting = true;
            return;
        }
        if let Some(entry) = self.lit_entry().cloned() {
            self.run(entry, window, cx);
        }
    }

    /// From an answer, where there's no window to hand.
    fn run_later(&mut self, cx: &mut Context<Self>) {
        match self.lit_entry().cloned() {
            Some(Entry::Page(_)) => self.open_lit(None, false, cx),
            Some(Entry::Create(title, _)) => self.make_page(title, cx),
            _ => {}
        }
    }

    fn run(&mut self, entry: Entry, window: &mut Window, cx: &mut Context<Self>) {
        match entry {
            Entry::Page(page) => {
                self.lit = Some(format!("page:{}", page.id));
                self.open_lit(self.preview.read(cx).target(), false, cx);
            }
            Entry::Command("new-page", _) => self.make_page("".into(), cx),
            Entry::Command("new-database", _) => self.make_database(cx),
            Entry::Command("theme", _) => {
                cx.emit(DismissEvent);
                (self.hooks.theme.clone())(window, cx);
            }
            Entry::Command("shortcuts", _) => {
                cx.emit(DismissEvent);
                let show = self.hooks.shortcuts.clone();
                window.defer(cx, move |window, cx| show(window, cx));
            }
            Entry::Command("bases" | "members", _) => {
                let members = matches!(&entry, Entry::Command("members", _));
                let path = if members { "/settings/members" } else { "/bases" };
                let slug = store(cx).read(cx).workspace.slug.clone();
                cx.emit(DismissEvent);
                if let Ok(url) = cx.global::<Config>().server.join(&format!("/w/{slug}{path}")) {
                    cx.open_url(url.as_str());
                }
            }
            Entry::Command(id, _) => {
                if let Some(route) = commands::route(id) {
                    cx.emit(DismissEvent);
                    go(route, cx);
                }
            }
            Entry::Suggestion(suggestion, _) => self.accept(&suggestion, window, cx),
            Entry::Saved(text) => {
                self.write(text.to_string(), window, cx);
                self.moved = false;
                self.typed(text.to_string(), window, cx);
                self.focus_input(window, cx);
            }
            Entry::AllCommands => {
                self.write(">".into(), window, cx);
                self.moved = false;
                self.typed(">".into(), window, cx);
                self.focus_input(window, cx);
            }
            Entry::Create(title, _) => self.make_page(title, cx),
            Entry::SeeAll => {
                self.remember(cx);
                let words = sections::words(&self.text).to_string();
                results::look_for(words, self.filters.clone(), cx);
                cx.emit(DismissEvent);
                go(Route::Search, cx);
            }
        }
    }

    fn remember(&mut self, cx: &mut Context<Self>) {
        let words = sections::words(&self.text).to_string();
        self.memory.update(cx, |memory, cx| memory.remember(&words, cx));
    }

    fn open_lit(&mut self, block: Option<Arc<str>>, in_tab: bool, cx: &mut Context<Self>) {
        let Some(Entry::Page(page)) = self.lit_entry() else {
            return;
        };
        let route = Route::Page(page.id.clone());
        let id = page.id.clone();
        self.remember(cx);
        if let Some(block) = block {
            phoenix_core::go_to_block(&id, block, cx);
        }
        cx.emit(DismissEvent);
        if in_tab {
            go_in_new_tab(route, true, cx);
        } else {
            go(route, cx);
        }
    }

    fn make_page(&mut self, title: SharedString, cx: &mut Context<Self>) {
        let (kind, parent, _) = sections::new_page_place(&self.filters, &self.known);
        let body = json!({ "parentType": kind, "parentId": parent, "title": title });
        self.make("/api/pages", body, "id", "Couldn’t create the page", cx);
    }

    fn make_database(&mut self, cx: &mut Context<Self>) {
        let body = json!({
            "parentType": "workspace_private", "parentId": null,
            "title": "Untitled", "layout": "table",
        });
        self.make("/api/databases", body, "databaseId", "Couldn’t create the database", cx);
    }

    fn make(
        &mut self,
        path: &'static str,
        body: serde_json::Value,
        id: &'static str,
        sorry: &'static str,
        cx: &mut Context<Self>,
    ) {
        if std::mem::replace(&mut self.making, true) {
            return;
        }
        let store = store(cx);
        let made = store.read(cx).client.send::<serde_json::Value>(
            phoenix_client::Method::POST,
            path,
            &body,
        );
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = made.await;
            let _ = this.update(cx, |this, cx| {
                this.making = false;
                match made.as_ref().ok().and_then(|made| made[id].as_str()) {
                    Some(page) => {
                        store.update(cx, |store, cx| store.refresh_sidebar(cx));
                        this.remember(cx);
                        cx.emit(DismissEvent);
                        go(Route::Page(page.into()), cx);
                    }
                    None => {
                        Toast::new(sorry).error().show(cx);
                    }
                }
            });
        })
        .detach();
    }

    fn row_menu(
        &mut self,
        page: &PageRow,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let id = page.id.clone();
        self.light(format!("page:{id}"), cx);
        let this = cx.weak_entity();
        let open = move |in_tab: bool| {
            let this = this.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| this.open_lit(None, in_tab, cx));
            }
        };
        Menu::show(event.position, window, cx, move |menu| {
            menu.item("FileText", "Open", open(false))
                .keys("enter")
                .item("ExternalLink", "Open in new tab", open(true))
                .keys("mod+enter")
                .rule()
                .item("Link2", "Copy link", move |_, cx| copy_link(&id, None, cx))
        });
    }

    fn set_prefs(
        &mut self,
        change: impl FnOnce(&mut crate::memory::Prefs),
        cx: &mut Context<Self>,
    ) {
        self.memory.update(cx, |memory, cx| {
            change(&mut memory.prefs);
            memory.keep(cx);
        });
    }
}

pub fn copy_link(page: &str, block: Option<&str>, cx: &mut App) {
    let block = block.map(|id| format!("#block-{id}")).unwrap_or_default();
    if let Ok(url) = cx.global::<Config>().server.join(&format!("/{page}{block}")) {
        cx.write_to_clipboard(ClipboardItem::new_string(url.into()));
        Toast::new("Link copied").show(cx);
    }
}

// How it looks.

fn marked(text: &SharedString, bold: &[Range<usize>]) -> StyledText {
    let style = HighlightStyle { font_weight: Some(FontWeight::SEMIBOLD), ..Default::default() };
    StyledText::new(text.clone()).with_highlights(bold.iter().map(|at| (at.clone(), style)))
}

fn row_shell(id: SharedString, lit: bool, cx: &App) -> Stateful<Div> {
    let wash = cx.theme().bg_hover;
    div()
        .id(id)
        .role(Role::ListBoxOption)
        .aria_selected(lit)
        .flex_none()
        .flex()
        .items_start()
        .gap(px(10.))
        .rounded(px(6.))
        .px(px(8.))
        .py(px(8.))
        .cursor_pointer()
        .when(lit, |this| this.bg(wash))
}

fn slot() -> Div {
    div().size(px(20.)).flex_none().flex().items_center().justify_center()
}

/// A page in a list of results, here and on the search page.
pub fn page_row(page: &PageRow, lit: bool, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    let (strong, dim, faint, glow) =
        (theme.text_primary, theme.text_secondary, theme.text_tertiary, theme.search_highlight);
    let plain = match &*page.kind {
        "database" => "Database",
        "base" => "Table2",
        _ => "FileText",
    };
    let snippet = page.snippet.as_ref().map(|(text, marks)| {
        let style = HighlightStyle {
            background_color: Some(glow),
            color: Some(strong),
            ..Default::default()
        };
        div().truncate().text_size(px(12.)).line_height(px(16.)).text_color(dim).child(
            StyledText::new(text.clone())
                .with_highlights(marks.iter().map(|at| (at.clone(), style))),
        )
    });
    row_shell(format!("page:{}", page.id).into(), lit, cx)
        .aria_label(page.title.clone())
        .child(slot().child(page_icon(page.icon.as_ref(), plain, px(18.))))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .flex()
                        .items_baseline()
                        .gap(px(6.))
                        .child(
                            div()
                                .flex_none()
                                .max_w(gpui_kit::relative(0.8))
                                .truncate()
                                .text_size(px(14.))
                                .line_height(px(20.))
                                .text_color(if page.muted { faint } else { strong })
                                .child(marked(&page.title, &page.bold)),
                        )
                        .child(
                            div()
                                .min_w_0()
                                .truncate()
                                .text_size(px(12.))
                                .line_height(px(20.))
                                .text_color(faint)
                                .child(page.crumb.clone()),
                        ),
                )
                .children(snippet),
        )
        .child(
            div()
                .flex_none()
                .pl(px(8.))
                .text_size(px(12.))
                .line_height(px(20.))
                .text_color(faint)
                .child(page.time.clone()),
        )
}

fn simple_row(id: String, row: &Simple, mark: AnyElement, lit: bool, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    let (strong, faint) = (theme.text_primary, theme.text_tertiary);
    row_shell(id.into(), lit, cx)
        .aria_label(row.title.clone())
        .child(slot().text_color(theme.text_secondary).child(mark))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .flex()
                .items_baseline()
                .gap(px(6.))
                .text_size(px(13.))
                .line_height(px(20.))
                .text_color(strong)
                .child(div().min_w_0().truncate().child(marked(&row.title, &row.bold)))
                .child(
                    div()
                        .flex_none()
                        .max_w(gpui_kit::relative(0.6))
                        .truncate()
                        .text_size(px(12.))
                        .text_color(faint)
                        .child(row.detail.clone()),
                ),
        )
        .children(row.keys.map(|combo| {
            div()
                .flex_none()
                .text_size(px(12.))
                .line_height(px(20.))
                .text_color(faint)
                .child(shortcut(combo))
        }))
}

pub fn heading(text: SharedString, cx: &App) -> Div {
    div()
        .flex_none()
        .h(px(28.))
        .flex()
        .items_end()
        .px(px(8.))
        .pb(px(4.))
        .text_size(px(12.))
        .line_height(px(18.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(cx.theme().text_secondary)
        .child(text)
}

fn key_cap(key: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .h(px(18.))
        .min_w(px(18.))
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .border_1()
        .border_color(cx.theme().border)
        .px(px(4.))
        .text_size(px(10.5))
        .line_height(px(12.))
        .text_color(cx.theme().text_secondary)
        .child(key.into())
}

fn key_hint(keys: &[&str], label: &'static str, cx: &App) -> Div {
    div()
        .flex_none()
        .flex()
        .items_center()
        .gap(px(4.))
        .children(keys.iter().map(|key| key_cap(key.to_string(), cx)))
        .child(label)
}

/// Grey bars where the rows will be.
pub fn bars() -> Div {
    div().flex().flex_col().px(px(4.)).pt(px(28.)).children((0..5usize).map(|ix| {
        div()
            .h(px(36.))
            .flex()
            .items_center()
            .gap(px(10.))
            .px(px(8.))
            .child(Skeleton::new(("bar-icon", ix), px(18.), px(18.)))
            .child(Skeleton::new(("bar", ix), px(330. - ix as f32 * 46.), px(14.)))
    }))
}

impl QuickFind {
    /// What's said in place of, or above, the list.
    fn message(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let theme = cx.theme();
        let dim = theme.text_secondary;
        let accent = theme.accent_text;
        let asked = self.wanted();
        let commanding = self.text.starts_with('>');
        let operator = sections::open_operator(&self.text);
        let empty = self.sections.is_empty();
        let home = asked.is_none() && !commanding && operator.is_none();
        let memory = self.memory.read(cx);
        if asked.is_some() && self.failed || home && memory.start_failed {
            let title = if home { "Couldn’t load your recent pages" } else { "Search failed" };
            return Some(sorry(
                title,
                cx.listener(move |this, _, _, cx| {
                    if home {
                        this.memory.update(cx, |memory, cx| {
                            memory.refresh_start(cx);
                            cx.notify();
                        });
                    } else {
                        this.ask(true, cx);
                        cx.notify();
                    }
                }),
                cx,
            ));
        }
        let pages =
            self.sections.iter().flat_map(|s| &s.entries).any(|e| matches!(e, Entry::Page(_)));
        let loading = asked.is_some() && self.pending.is_some();
        let old = self.answered.is_some();
        if loading && self.slow && !old && !pages || home && memory.start.is_none() {
            return Some(bars().into_any_element());
        }
        let say = |text: String| {
            let text = div().px(px(8.)).py(px(12.)).text_size(px(13.)).text_color(dim).child(text);
            Some(motion::fade_in(text, "message", cx))
        };
        if commanding && empty {
            return say("No commands match. Press Backspace to search pages instead.".into());
        }
        if let Some((_, value, _)) = operator {
            return if empty {
                say(format!(
                    "Nothing matches “{value}”. Keep typing, or add a space to search for it as text."
                ))
            } else {
                None
            };
        }
        let ask = asked.filter(|_| !loading && !pages)?;
        let set = ask.filters.count();
        let words = if ask.words.is_empty() {
            "No pages match".to_string()
        } else {
            format!("No pages match “{}”", ask.words)
        };
        let with = ["", " with this filter", " with these filters"][set.min(2)];
        let clear = (set > 0).then(|| {
            div()
                .id("clear-from-message")
                .role(Role::Button)
                .font_weight(FontWeight::MEDIUM)
                .text_color(accent)
                .cursor_pointer()
                .hover(|style| style.underline())
                .child("Clear filters")
                .on_click(cx.listener(|this, _, window, cx| {
                    let sort = this.filters.sort;
                    this.change(Filters { sort, ..Filters::default() }, Vec::new(), window, cx);
                }))
        });
        let message = div()
            .flex()
            .flex_col()
            .items_start()
            .gap(px(4.))
            .px(px(8.))
            .pb(px(4.))
            .pt(px(12.))
            .text_size(px(13.))
            .line_height(px(20.))
            .text_color(dim)
            .child(format!("{words}{with}."))
            .children(clear);
        Some(motion::fade_in(message, "message", cx))
    }

    fn rows(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let total: usize = self.sections.iter().map(|section| section.entries.len()).sum();
        let loading = self.pending.is_some();
        let line = cx.theme().border;
        let mut out = Vec::new();
        for section in &self.sections {
            let fade = if section.old && loading { 0.55 } else { 1. };
            if let Some(text) = &section.heading {
                out.push(heading(text.clone(), cx).opacity(fade).into_any_element());
            }
            let apart = section.heading.is_none() && total > section.entries.len();
            for (ix, entry) in section.entries.iter().enumerate() {
                let row = self.row(entry, cx).opacity(fade);
                // Set apart from the results above by a line that's part of the first row, so
                // that every row is still one child of the list.
                if apart && ix == 0 {
                    let above = div()
                        .flex_none()
                        .mt(px(6.))
                        .pt(px(6.))
                        .border_t_1()
                        .border_color(line)
                        .child(row);
                    out.push(above.into_any_element());
                } else {
                    out.push(row.into_any_element());
                }
            }
        }
        out
    }

    fn row(&self, entry: &Entry, cx: &mut Context<Self>) -> Stateful<Div> {
        let key = entry.key();
        let lit = self.lit.as_ref() == Some(&key);
        let small = |name| icon(name).size(px(15.)).into_any_element();
        let plain = |icon, title: &SharedString, detail: &SharedString| Simple {
            icon,
            title: title.clone(),
            bold: Vec::new(),
            detail: detail.clone(),
            keys: None,
        };
        let none = SharedString::default();
        let row = match entry {
            Entry::Page(page) => {
                let menu = page.clone();
                page_row(page, lit, cx).on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |this, event, window, cx| {
                        this.row_menu(&menu, event, window, cx);
                    }),
                )
            }
            Entry::Command(_, simple) => {
                simple_row(key.clone(), simple, small(simple.icon), lit, cx)
            }
            Entry::Suggestion(suggestion, person) => {
                let simple = sections::suggestion_row(suggestion);
                let mark = match person {
                    Some(person) => Avatar::new(person.name.clone(), px(18.))
                        .picture(person.avatar_url.clone().map(Into::into))
                        .into_any_element(),
                    None => icon(simple.icon).size(px(14.)).into_any_element(),
                };
                simple_row(key.clone(), &simple, mark, lit, cx)
            }
            Entry::Saved(text) => {
                simple_row(key.clone(), &plain("Clock", text, &none), small("Clock"), lit, cx)
            }
            Entry::AllCommands => {
                let row = plain("SquareTerminal", &"All commands".into(), &"Type >".into());
                simple_row(key.clone(), &row, small("SquareTerminal"), lit, cx)
            }
            Entry::Create(title, place) => {
                let title = SharedString::from(format!("Create “{title}”"));
                simple_row(key.clone(), &plain("Plus", &title, place), small("Plus"), lit, cx)
            }
            Entry::SeeAll => {
                let row = plain(
                    "CornerDownRight",
                    &"See all results".into(),
                    &"on the search page".into(),
                );
                simple_row(key.clone(), &row, small("CornerDownRight"), lit, cx)
            }
        };
        let entry = entry.clone();
        row.on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, _, cx| {
            this.light(key.clone(), cx);
        }))
        // The caret stays in the field.
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .on_click(cx.listener(move |this, event: &gpui_kit::ClickEvent, window, cx| {
            match &entry {
                Entry::Page(page) if event.modifiers().secondary(cx) => {
                    this.lit = Some(format!("page:{}", page.id));
                    this.open_lit(None, true, cx);
                }
                entry => this.run(entry.clone(), window, cx),
            }
        }))
    }

    /// The filters you can type, offered under the list you start on.
    fn tokens(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (line, wash, faint, dim, strong) = (
            theme.border,
            theme.bg_hover,
            theme.text_tertiary,
            theme.text_secondary,
            theme.text_primary,
        );
        div()
            .flex_none()
            .mt(px(8.))
            .flex()
            .flex_wrap()
            .items_center()
            .gap_x(px(6.))
            .gap_y(px(4.))
            .border_t_1()
            .border_color(line)
            .px(px(8.))
            .pt(px(10.))
            .pb(px(4.))
            .text_size(px(12.))
            .line_height(px(18.))
            .text_color(faint)
            .child(icon("Filter").size(px(12.)))
            .child("Filter as you type:")
            .children(syntax::HELP.iter().take(5).map(|help| {
                div()
                    .id(help.key)
                    .role(Role::Button)
                    .rounded(px(4.))
                    .bg(wash)
                    .px(px(4.))
                    .font_family(MONO)
                    .text_color(dim)
                    .cursor_pointer()
                    .hover(move |style| style.text_color(strong))
                    .tooltip(tooltip(help.means))
                    .child(help.key)
                    .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
                    .on_click(cx.listener(|this, _, window, cx| {
                        let gap = !this.text.is_empty() && !this.text.ends_with(' ');
                        let text =
                            format!("{}{}{}", this.text, if gap { " " } else { "" }, help.key);
                        this.write(text.clone(), window, cx);
                        this.typed(text, window, cx);
                        this.focus_input(window, cx);
                    }))
            }))
    }

    /// Fills the preview's side while there's nothing to preview.
    fn tips(&self, cx: &App) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (strong, faint) = (theme.text_primary, theme.text_tertiary);
        let alt = |key: &str| shortcut(&format!("alt+{key}")).to_string();
        let title = |text: &'static str| {
            div()
                .mb(px(2.))
                .line_height(px(18.))
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(strong)
                .child(text)
        };
        let examples = syntax::HELP.iter().map(|help| (help.example, help.means));
        let keys: [(Vec<String>, &str); 6] = [
            (vec!["Tab".into(), "⇧Tab".into()], "Next or previous type"),
            (vec![alt("1") + "–5"], "All, pages, rows, databases, bases"),
            (vec![alt("f")], "Go to the filters"),
            (vec![alt("s")], "Change the sort"),
            (vec!["⌫".into()], "Remove the last filter"),
            (vec![">".into()], "Commands"),
        ];
        let line = |left: AnyElement, wide: f32, right: &'static str| {
            div()
                .flex()
                .items_center()
                .gap(px(12.))
                .min_h(px(20.))
                .child(div().w(px(wide)).flex_none().flex().gap(px(4.)).child(left))
                .child(div().flex_1().min_w_0().child(right))
        };
        let example = |text: &'static str| {
            let text = div().font_family(MONO).text_size(px(12.)).text_color(strong).child(text);
            text.into_any_element()
        };
        div()
            .id("tips")
            .size_full()
            .overflow_y_scroll()
            .p(px(20.))
            .flex()
            .flex_col()
            .gap(px(20.))
            .text_size(px(13.))
            .line_height(px(20.))
            .text_color(theme.text_secondary)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(6.))
                    .child(title("Filter as you type"))
                    .children(examples.map(|(text, means)| line(example(text), 94., means)))
                    .child(line(example("@ada"), 94., "Created by Ada"))
                    .child(div().mt(px(2.)).text_size(px(12.)).line_height(px(18.)).text_color(faint).child(
                        "A filter is added when you type a space after it, or pick a suggestion.",
                    )),
            )
            .child(div().flex().flex_col().gap(px(6.)).child(title("Keys")).children(
                keys.into_iter().map(|(caps, means)| {
                    let caps = caps.into_iter().map(|key| key_cap(key, cx));
                    line(div().flex().gap(px(4.)).children(caps).into_any_element(), 72., means)
                }),
            ))
    }

    fn head(
        &self,
        wide: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (dim, faint, accent, line) =
            (theme.text_secondary, theme.text_tertiary, theme.accent_text, theme.border);
        let memory = self.memory.read(cx);
        let (filters, preview) = (memory.prefs.filters, memory.prefs.preview);
        let past = memory.prefs.searches.len();
        let back = self.past.map_or(past > 0, |at| at + 1 < past);
        let forward = self.past.is_some();
        let sign = if self.text.starts_with('>') {
            icon("SquareTerminal").size(px(20.)).color(accent)
        } else {
            icon("Search").size(px(20.)).color(dim)
        };
        let tool = |id: &'static str, name, label: &'static str, on: bool| {
            IconButton::new(id, name, label).size(px(32.), px(18.)).color(if on {
                accent
            } else {
                faint
            })
        };
        let history = (back || forward).then(|| {
            div()
                .flex()
                .items_center()
                .gap(px(2.))
                .child(
                    tool("past-back", "ArrowLeft", "Previous search", false)
                        .disabled(!back)
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.step_past(true, window, cx);
                        })),
                )
                .child(
                    tool("past-forward", "ArrowRight", "Next search", false)
                        .disabled(!forward)
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.step_past(false, window, cx);
                        })),
                )
                .child(div().mx(px(6.)).w(px(1.)).h(px(20.)).bg(line))
        });
        let _ = window;
        div()
            .flex_none()
            .flex()
            .items_center()
            .gap(px(12.))
            .pl(px(20.))
            .pr(px(12.))
            .pt(px(16.))
            .pb(px(6.))
            .child(sign)
            .child(
                div()
                    .h(px(40.))
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .items_center()
                    .text_size(px(18.))
                    .line_height(px(27.))
                    .child(Input::new(&self.input)),
            )
            .child(
                div()
                    .size(px(16.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .when(self.pending.is_some(), |this| {
                        this.child(Spinner::new(px(14.)).color(faint))
                    }),
            )
            .child(
                div()
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(2.))
                    .children(history)
                    .children(wide.then(|| {
                        let label = if preview { "Hide preview" } else { "Show preview" };
                        tool("toggle-preview", "PanelRight", label, preview).on_click(cx.listener(
                            |this, _, window, cx| {
                                this.set_prefs(|prefs| prefs.preview = !prefs.preview, cx);
                                this.look(cx);
                                this.focus_input(window, cx);
                            },
                        ))
                    }))
                    .child({
                        let label = if filters { "Hide filters" } else { "Show filters" };
                        let on = filters || self.filters.count() > 0;
                        let button = tool("toggle-filters", "ListFilter", label, on)
                            .size(px(32.), px(11.))
                            .keys("alt+f")
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.set_prefs(|prefs| prefs.filters = !prefs.filters, cx);
                                this.focus_input(window, cx);
                            }));
                        let ring = div()
                            .absolute()
                            .top(px(8.))
                            .left(px(8.))
                            .size(px(16.))
                            .rounded_full()
                            .border(px(1.5))
                            .border_color(if on { accent } else { faint });
                        div().relative().child(button).child(ring)
                    }),
            )
    }

    fn filter_row(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (active, strong, line) = (theme.bg_active, theme.text_primary, theme.border_strong);
        let this = cx.weak_entity();
        let change: Change = Rc::new(move |filters, changed, window, cx| {
            let _ = this.update(cx, |this, cx| {
                this.change(filters, changed, window, cx);
                this.focus_input(window, cx);
            });
        });
        let known = self.known.clone();
        let store = store(cx);
        let titles: Vec<_> =
            self.hits.iter().map(|h| (h.page_id.clone(), h.title.clone())).collect();
        let kept = match &self.filters.place {
            Some(crate::filters::Where::Within(id)) => {
                store.read(cx).known(id).map(|(title, _)| title.to_string())
            }
            _ => None,
        };
        let bar = Bar {
            filters: &self.filters,
            ctx: &self.known,
            spots: &self.spots,
            change,
            page: Rc::new(move |id| {
                bar::page_name(&known, id)
                    .map(|title| title.to_string())
                    .or_else(|| kept.clone())
                    .or_else(|| {
                        let hit = titles.iter().find(|(have, _)| **have == *id);
                        hit.map(|(_, title)| title.to_string())
                    })
                    .unwrap_or_else(|| "a page".into())
            }),
            first: Some(&self.first_filter),
        };
        div()
            .id("filters")
            .overflow_x_scroll()
            .flex()
            .items_center()
            .px(px(16.))
            .pt(px(4.))
            .pb(px(12.))
            .child(
                div()
                    .h(px(32.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .rounded_full()
                    .px(px(12.))
                    .bg(active)
                    .text_size(px(13.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(strong)
                    .child("Pages"),
            )
            .child(div().flex_none().mx(px(10.)).w(px(1.)).h(px(16.)).bg(line))
            .child(bar.draw(cx).flex_1())
    }

    fn foot(&self, wide: bool, cx: &App) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let operator = sections::open_operator(&self.text).is_some();
        let commanding = self.text.starts_with('>');
        let group = || div().min_w_0().flex().items_center().gap(px(14.));
        let modifier = shortcut("mod").to_string();
        let left = if operator {
            group().child(key_hint(&["↵"], "Add filter", cx)).child(key_hint(
                &["Tab"],
                "Complete",
                cx,
            ))
        } else if commanding {
            group().child(key_hint(&["↵"], "Run", cx))
        } else {
            group()
                .child(key_hint(&["↑", "↓"], "Move", cx))
                .child(key_hint(&["↵"], "Open", cx))
                .child(key_hint(&[&modifier, "↵"], "New tab", cx))
                .children(wide.then(|| key_hint(&["→"], "Preview", cx)))
        };
        let plain = !operator && !commanding;
        let set = self.filters.count() > 0 && self.text.is_empty();
        let right = group()
            .children((plain && set).then(|| key_hint(&["⌫"], "Remove filter", cx)))
            .children(plain.then(|| key_hint(&["Tab"], "Type", cx)))
            .child(key_hint(&["esc"], "Close", cx));
        div()
            .h(px(36.))
            .flex_none()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(16.))
            .overflow_hidden()
            .border_t_1()
            .border_color(theme.border)
            .px(px(12.))
            .text_size(px(12.))
            .line_height(px(18.))
            .text_color(theme.text_secondary)
            .child(left)
            .child(right)
    }
}

/// Something didn't load, and a way to try again.
pub fn sorry(
    title: &'static str,
    again: impl Fn(&gpui_kit::ClickEvent, &mut Window, &mut App) + 'static,
    cx: &App,
) -> AnyElement {
    let theme = cx.theme();
    let notice = div()
        .flex()
        .items_center()
        .gap(px(12.))
        .px(px(8.))
        .py(px(12.))
        .text_size(px(13.))
        .line_height(px(20.))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(div().font_weight(FontWeight::MEDIUM).child(title))
                .child(div().text_color(theme.text_secondary).child("Check your connection.")),
        )
        .child(Button::new("again", "Try again").small().on_click(again));
    motion::fade_in(notice, "sorry", cx)
}

impl Render for QuickFind {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let size = window.viewport_size();
        let wide = size.width >= px(ROOM_FOR_PREVIEW);
        let prefs = self.memory.read(cx).prefs.clone();
        let side = (wide && prefs.preview).then(|| {
            let seeded = matches!(self.lit_entry(), Some(Entry::Page(_)));
            div()
                .w(if size.width >= px(1024.) { px(420.) } else { px(320.) })
                .h_full()
                .flex_none()
                .border_l_1()
                .border_color(cx.theme().border)
                .map(|this| {
                    if seeded {
                        this.child(self.preview.clone())
                    } else {
                        this.child(self.tips(cx))
                    }
                })
        });
        let unfold = Transition::new(motion::COLLAPSE).ease(motion::ease_out);
        let open = if prefs.filters { 1. } else { 0. };
        let open = transition("filter-row", open, unfold, window, cx);
        let line = cx.theme().border;
        let home = self.wanted().is_none()
            && !self.text.starts_with('>')
            && sections::open_operator(&self.text).is_none();
        let message = self.message(cx);
        let rows = self.rows(cx);
        div()
            .id("quick-find")
            .key_context("QuickFind")
            .aria_label("Quick find")
            .w_full()
            .h((size.height * 0.84).min(px(660.)))
            .flex()
            .flex_col()
            .on_action(cx.listener(|this, _: &Next, _, cx| this.step(1, cx)))
            .on_action(cx.listener(|this, _: &Previous, _, cx| this.step(-1, cx)))
            .on_action(cx.listener(|this, _: &First, _, cx| this.step(-9999, cx)))
            .on_action(cx.listener(|this, _: &Last, _, cx| this.step(9999, cx)))
            .on_action(cx.listener(|this, _: &PageDown, _, cx| this.step(8, cx)))
            .on_action(cx.listener(|this, _: &PageUp, _, cx| this.step(-8, cx)))
            .on_action(cx.listener(|this, _: &Open, window, cx| this.enter(window, cx)))
            .on_action(cx.listener(|this, _: &OpenTab, _, cx| {
                let target = this.preview.read(cx).target();
                this.open_lit(target, true, cx);
            }))
            .on_action(cx.listener(|this, _: &NextKind, window, cx| this.tab(1, window, cx)))
            .on_action(cx.listener(|this, _: &PreviousKind, window, cx| this.tab(-1, window, cx)))
            .on_action(cx.listener(|this, _: &NextSort, window, cx| this.next_sort(window, cx)))
            .on_action(cx.listener(|this, PickKind(ix): &PickKind, window, cx| {
                this.pick_kind(*ix, window, cx);
            }))
            .on_action(cx.listener(|this, _: &GoToFilters, window, cx| {
                if !this.memory.read(cx).prefs.filters {
                    this.set_prefs(|prefs| prefs.filters = true, cx);
                }
                window.focus(&this.first_filter, cx);
            }))
            .on_action(cx.listener(|this, _: &TakeOff, window, cx| this.take_off(window, cx)))
            .on_action(cx.listener(|this, _: &IntoPreview, window, cx| {
                let input = this.input.read(cx);
                let end = input.selected_range() == (this.text.len()..this.text.len());
                let shown = this.memory.read(cx).prefs.preview;
                if !(end && shown && this.preview.update(cx, |pane, cx| pane.enter(window, cx))) {
                    cx.propagate();
                }
            }))
            .child(self.head(wide, window, cx))
            .children((open > 0.).then(|| {
                div()
                    .flex_none()
                    .h(px(48. * open))
                    .overflow_hidden()
                    .opacity(open)
                    .child(self.filter_row(cx))
            }))
            .child(div().h(px(1.)).flex_none().bg(line))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .flex()
                    .child(
                        div()
                            .relative()
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .child(
                                div()
                                    .id("results")
                                    .role(Role::ListBox)
                                    .size_full()
                                    .overflow_y_scroll()
                                    .track_scroll(&self.scroll)
                                    .flex()
                                    .flex_col()
                                    .px(px(6.))
                                    .pt(px(2.))
                                    .pb(px(8.))
                                    .children(message)
                                    .children(rows)
                                    .children(home.then(|| self.tokens(cx))),
                            )
                            .child(scrollbar("results-scrollbar", &self.scroll)),
                    )
                    .children(side),
            )
            .child(self.foot(wide, cx))
    }
}
