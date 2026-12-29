//! What quick find and the search page know before anyone types: the pages you were on, who's in
//! the workspace, and how you left the filters. It's kept on disk, so the first ⌘K after a start
//! has a list in it at once.

use crate::data::{People, Person, Space, Spaces, Start};
use crate::filters::Sort;
use crate::matching;
use gpui_kit::{App, AppContext, AsyncApp, Context, Entity, EntityId, Global, Task};
use phoenix_core::store;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::rc::Rc;
use std::time::Duration;

const PREFS: &str = "quick-find";
/// One quiet try more covers a blip before saying so.
const AGAIN: Duration = Duration::from_millis(1500);

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Prefs {
    sort: String,
    pub filters: bool,
    pub preview: bool,
    pub searches: Vec<String>,
}

impl Default for Prefs {
    fn default() -> Self {
        Self { sort: String::new(), filters: true, preview: true, searches: Vec::new() }
    }
}

pub struct Memory {
    pub prefs: Prefs,
    pub start: Option<Rc<Start>>,
    /// Couldn't get it, and there's no older one.
    pub start_failed: bool,
    pub people: Vec<Person>,
    pub spaces: Vec<Space>,
    loads: [Task<()>; 3],
}

struct Current(EntityId, Entity<Memory>);
impl Global for Current {}

/// The current workspace's.
pub fn memory(cx: &mut App) -> Entity<Memory> {
    let store = store(cx);
    if let Some(Current(of, memory)) = cx.try_global::<Current>()
        && *of == store.entity_id()
    {
        return memory.clone();
    }
    let cache = store.read(cx).cache.clone();
    let people = cache.read_json::<People>("members").unwrap_or_default();
    let spaces = cache.read_json::<Spaces>("teamspaces").unwrap_or_default();
    let memory = cx.new(|_| Memory {
        prefs: cache.read_json(PREFS).unwrap_or_default(),
        start: cache.read_json("search-home").map(Rc::new),
        start_failed: false,
        people: active(people),
        spaces: spaces.teamspaces,
        loads: [Task::ready(()), Task::ready(()), Task::ready(())],
    });
    cx.set_global(Current(store.entity_id(), memory.clone()));
    memory
}

fn active(people: People) -> Vec<Person> {
    people
        .users
        .into_iter()
        .filter(|person| person.status.as_deref() != Some("suspended"))
        .collect()
}

impl Memory {
    pub fn sort(&self) -> Sort {
        Sort::from_name(&self.prefs.sort)
    }

    pub fn set_sort(&mut self, sort: Sort, cx: &mut Context<Self>) {
        self.prefs.sort = sort.name().into();
        self.keep(cx);
    }

    pub fn remember(&mut self, words: &str, cx: &mut Context<Self>) {
        if !words.is_empty() {
            self.prefs.searches = matching::remember(&self.prefs.searches, words);
            self.keep(cx);
        }
    }

    pub fn keep(&mut self, cx: &mut Context<Self>) {
        let (cache, prefs) = (store(cx).read(cx).cache.clone(), self.prefs.clone());
        cx.background_spawn(async move { cache.write_json(PREFS, &prefs) }).detach();
        cx.notify();
    }

    /// Asks for all of it again. What's here stays until the answers come.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        self.refresh_start(cx);
        self.loads[1] = load("/api/members", "members", cx, |this, found: Option<People>| {
            if let Some(found) = found {
                this.people = active(found);
            }
        });
        self.loads[2] = load("/api/teamspaces", "teamspaces", cx, |this, found: Option<Spaces>| {
            if let Some(found) = found {
                this.spaces = found.teamspaces;
            }
        });
    }

    pub fn refresh_start(&mut self, cx: &mut Context<Self>) {
        self.start_failed = false;
        self.loads[0] = load("/api/search/home", "search-home", cx, |this, found| match found {
            Some(found) => this.start = Some(Rc::new(found)),
            None => this.start_failed = this.start.is_none(),
        });
    }
}

fn load<T: DeserializeOwned + 'static>(
    path: &'static str,
    name: &'static str,
    cx: &mut Context<Memory>,
    then: impl FnOnce(&mut Memory, Option<T>) + 'static,
) -> Task<()> {
    let (client, cache) = {
        let store = store(cx).read(cx);
        (store.client.clone(), store.cache.clone())
    };
    cx.spawn(async move |this, cx: &mut AsyncApp| {
        let mut reply = client.get_bytes(path).await;
        if reply.is_err() {
            cx.background_executor().timer(AGAIN).await;
            reply = client.get_bytes(path).await;
        }
        let found = reply.ok().and_then(|bytes| {
            let found = serde_json::from_slice(&bytes).ok()?;
            cx.background_spawn(async move { cache.write(name, &bytes) }).detach();
            Some(found)
        });
        let _ = this.update(cx, |this, cx| {
            then(this, found);
            cx.notify();
        });
    })
}
