//! The person's own sidebar in one workspace: the layouts, what's in each and in what order. The
//! rules are the web app's (lib/sidebar-prefs.ts), and the server tidies what it's sent, so this
//! only has what editing it needs.

use crate::readable;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;

pub const HOME_LAYOUT: &str = "home";
/// The one that chat screens switch to.
pub const CHAT_LAYOUT: &str = "chat";
pub const MOST_LAYOUTS: usize = 6;
pub const MOST_SECTIONS: usize = 20;
const LONGEST_NAME: usize = 40;

/// Built-in items in their usual order, what they're called, and whether they start out shown.
const BUILT_IN: [(&str, &str, bool); 22] = [
    ("search", "Search", true),
    ("home", "Home", false),
    ("chat", "Chat", true),
    ("calendar", "Calendar", true),
    ("mail", "Mail", true),
    ("messages", "Easel Chat", true),
    ("inbox", "Inbox", true),
    ("new-page", "New page", false),
    ("new-chat", "New chat", false),
    ("new-database", "New database", false),
    ("recents", "Recents", true),
    ("favorites", "Favourites", true),
    ("agents", "Agents", true),
    ("channels", "Channels", false),
    ("direct-messages", "Direct messages", false),
    ("teamspaces", "Teamspaces", true),
    ("shared", "Shared", true),
    ("private", "Private", true),
    ("updates", "Updates", true),
    ("templates", "Templates", true),
    ("trash", "Trash", true),
    ("settings", "Settings", false),
];
const SECTIONS: [&str; 8] = [
    "recents",
    "favorites",
    "agents",
    "channels",
    "direct-messages",
    "teamspaces",
    "shared",
    "private",
];
/// The quieter rows, which sit at the foot.
pub const FOOT: [&str; 4] = ["updates", "templates", "trash", "settings"];

pub fn built_in_name(id: &str) -> Option<&'static str> {
    BUILT_IN.iter().find(|(have, ..)| *have == id).map(|(_, name, _)| *name)
}

/// A section holds pages or conversations; everything else is a single row.
pub fn is_section(id: &str) -> bool {
    SECTIONS.contains(&id) || id.starts_with("teamspace:") || id.starts_with("section:")
}

/// A row or a section, in the person's own order.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: Arc<str>,
    pub visible: bool,
}

pub fn default_items() -> Vec<Item> {
    BUILT_IN.iter().map(|(id, _, visible)| Item { id: (*id).into(), visible: *visible }).collect()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layout {
    pub id: Arc<str>,
    #[serde(default)]
    pub name: Arc<str>,
    #[serde(default)]
    pub icon: Option<Arc<str>>,
    #[serde(default, deserialize_with = "readable")]
    pub items: Vec<Item>,
}

impl Layout {
    fn home() -> Self {
        Self {
            id: HOME_LAYOUT.into(),
            name: "Home".into(),
            icon: Some("home".into()),
            items: default_items(),
        }
    }

    fn chat() -> Self {
        let first = ["search", "messages", "inbox", "channels", "direct-messages"];
        let shown = first.iter().map(|id| Item { id: (*id).into(), visible: true });
        let rest = default_items().into_iter().filter(|item| !first.contains(&&*item.id));
        Self {
            id: CHAT_LAYOUT.into(),
            name: "Chat".into(),
            icon: Some("chat".into()),
            items: shown.chain(rest.map(|item| Item { visible: false, ..item })).collect(),
        }
    }

    pub fn shows(&self, id: &str) -> bool {
        self.items.iter().any(|item| item.visible && &*item.id == id)
    }

    /// Puts something in where people expect it: a row after the last one before the first
    /// section, and a section after the last section.
    pub fn add(&mut self, id: &str) {
        self.items.retain(|item| &*item.id != id);
        let shown: Vec<_> = self.items.iter().filter(|item| item.visible).collect();
        let after = if is_section(id) {
            let section = shown.iter().rev().find(|item| is_section(&item.id));
            section.or_else(|| shown.iter().rev().find(|item| !FOOT.contains(&&*item.id)))
        } else {
            shown.iter().take_while(|item| !is_section(&item.id)).last()
        };
        let after = after.map(|item| item.id.clone());
        let at = self.items.iter().position(|item| Some(&item.id) == after.as_ref());
        let item = Item { id: id.into(), visible: true };
        self.items.insert(at.map_or(0, |at| at + 1), item);
    }

    /// A built-in is only hidden, so it keeps its place.
    pub fn remove(&mut self, id: &str) {
        if built_in_name(id).is_some() {
            for item in self.items.iter_mut().filter(|item| &*item.id == id) {
                item.visible = false;
            }
        } else {
            self.items.retain(|item| &*item.id != id);
        }
    }

    /// Moves one to where another is.
    pub fn shift(&mut self, id: &str, to: &str) {
        let find = |id: &str| self.items.iter().position(|item| &*item.id == id);
        if let (Some(from), Some(to)) = (find(id), find(to))
            && from != to
        {
            let item = self.items.remove(from);
            self.items.insert(to, item);
        }
    }
}

/// A section of the person's own, for conversations and page shortcuts.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CustomSection {
    pub id: Arc<str>,
    #[serde(default)]
    pub name: Arc<str>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SidebarPrefs {
    /// Which arrangement it was saved under.
    pub layout: u32,
    #[serde(deserialize_with = "readable")]
    pub presets: Vec<Layout>,
    pub active_preset_id: Arc<str>,
    pub density: Arc<str>,
    pub show_counts: bool,
    pub peek_on_hover: bool,
    pub floating: bool,
    pub indent_guides: bool,
    pub recents_limit: usize,
    pub collapsed_by_default: Vec<Arc<str>>,
    pub hidden_teamspaces: Vec<Arc<str>>,
    pub teamspace_order: Vec<Arc<str>>,
    /// Which rows of [`FOOT`] are in the "⋯" menu at the bottom rather than rows.
    pub foot_menu: Vec<Arc<str>>,
    #[serde(deserialize_with = "readable")]
    pub custom_sections: Vec<CustomSection>,
    /// What was put where, by section: `chat:<room>` anywhere, `page:<id>` in custom sections.
    pub placements: BTreeMap<Arc<str>, Vec<Arc<str>>>,
    /// Milliseconds. The newer of two copies wins.
    pub updated_at: f64,
    /// Settings this version doesn't know, kept as they were.
    #[serde(flatten)]
    pub other: BTreeMap<String, serde_json::Value>,
}

impl Default for SidebarPrefs {
    fn default() -> Self {
        Self {
            layout: 5,
            presets: vec![Layout::home(), Layout::chat()],
            active_preset_id: HOME_LAYOUT.into(),
            density: "comfortable".into(),
            show_counts: false,
            peek_on_hover: true,
            floating: false,
            indent_guides: false,
            recents_limit: 5,
            collapsed_by_default: Vec::new(),
            hidden_teamspaces: Vec::new(),
            teamspace_order: Vec::new(),
            foot_menu: FOOT.iter().map(|id| (*id).into()).collect(),
            custom_sections: Vec::new(),
            placements: BTreeMap::new(),
            updated_at: 0.,
            other: BTreeMap::new(),
        }
    }
}

fn clean(name: &str, fallback: &str) -> Arc<str> {
    let name: String = name.trim().chars().take(LONGEST_NAME).collect();
    if name.is_empty() { fallback.into() } else { name.into() }
}

impl SidebarPrefs {
    /// The layout by this id, or the first when it's gone.
    pub fn preset(&self, id: &str) -> Option<&Layout> {
        self.presets.iter().find(|preset| &*preset.id == id).or(self.presets.first())
    }

    pub fn preset_mut(&mut self, id: &str) -> Option<&mut Layout> {
        self.presets.iter_mut().find(|preset| &*preset.id == id)
    }

    fn free_id(&self) -> Arc<str> {
        let ids = (1..).map(|n| Arc::from(format!("preset-{n}")));
        ids.into_iter()
            .find(|id| self.presets.iter().all(|preset| preset.id != *id))
            .unwrap_or_default()
    }

    /// An empty layout, which becomes the one in use. `None` when there are enough.
    pub fn new_layout(&mut self) -> Option<Arc<str>> {
        if self.presets.len() >= MOST_LAYOUTS {
            return None;
        }
        let id = self.free_id();
        let items = default_items().into_iter().map(|item| Item { visible: false, ..item });
        self.presets.push(Layout {
            id: id.clone(),
            name: format!("Layout {}", self.presets.len() + 1).into(),
            icon: Some("star".into()),
            items: items.collect(),
        });
        self.active_preset_id = id.clone();
        Some(id)
    }

    pub fn duplicate_layout(&mut self, id: &str) {
        let copy = self.presets.iter().find(|preset| &*preset.id == id).cloned();
        if let Some(copy) = copy.filter(|_| self.presets.len() < MOST_LAYOUTS) {
            let id = self.free_id();
            let name = clean(&format!("{} copy", copy.name), "Untitled");
            self.presets.push(Layout { id: id.clone(), name, ..copy });
            self.active_preset_id = id;
        }
    }

    pub fn delete_layout(&mut self, id: &str) {
        self.presets.retain(|preset| &*preset.id != id);
        if &*self.active_preset_id == id {
            self.active_preset_id = HOME_LAYOUT.into();
        }
    }

    /// `id` is new and made by the caller, shaped like every other id.
    pub fn add_section(&mut self, id: &str, name: &str, layout: &str) {
        let name = clean(name, "Untitled section");
        self.custom_sections.push(CustomSection { id: id.into(), name });
        if let Some(layout) = self.preset_mut(layout) {
            layout.add(&format!("section:{id}"));
        }
    }

    pub fn rename_section(&mut self, id: &str, name: &str) {
        if let Some(section) = self.custom_sections.iter_mut().find(|have| &*have.id == id) {
            section.name = clean(name, "Untitled section");
        }
    }

    pub fn rename_layout(&mut self, id: &str, name: &str) {
        if let Some(layout) = self.preset_mut(id) {
            layout.name = clean(name, &layout.name.clone());
        }
    }

    /// Its conversations go back to where they'd usually be.
    pub fn remove_section(&mut self, id: &str) {
        let key = format!("section:{id}");
        self.custom_sections.retain(|section| &*section.id != id);
        self.placements.remove(key.as_str());
        for preset in &mut self.presets {
            preset.items.retain(|item| *item.id != *key);
        }
    }

    /// Puts an entry in a section, before another there or last. A conversation leaves wherever
    /// it was; a page only leaves `from`. `to` as none puts a conversation back where it belongs.
    pub fn place(
        &mut self,
        entry: &str,
        to: Option<&str>,
        before: Option<&str>,
        from: Option<&str>,
    ) {
        let chat = entry.starts_with("chat:");
        for (key, list) in &mut self.placements {
            if chat || Some(&**key) == from || Some(&**key) == to {
                list.retain(|have| &**have != entry);
            }
        }
        if let Some(to) = to {
            let list = self.placements.entry(to.into()).or_default();
            let at = before.and_then(|before| list.iter().position(|have| &**have == before));
            list.insert(at.unwrap_or(list.len()), entry.into());
        }
        self.placements.retain(|_, list| !list.is_empty());
    }

    /// The section something was put in.
    pub fn placed(&self, entry: &str) -> Option<&Arc<str>> {
        let mut places = self.placements.iter();
        places.find(|(_, list)| list.iter().any(|have| &**have == entry)).map(|(key, _)| key)
    }

    /// The person's own order first; ones they never placed keep the order everyone sees.
    pub fn in_order<'a, T>(&self, spaces: &'a [T], id: impl Fn(&T) -> &Arc<str>) -> Vec<&'a T> {
        let rank = |space: &&T| {
            let at = self.teamspace_order.iter().position(|have| have == id(space));
            at.unwrap_or(usize::MAX)
        };
        let mut spaces: Vec<_> = spaces.iter().collect();
        spaces.sort_by_key(rank);
        spaces
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(layout: &Layout) -> Vec<&str> {
        layout.items.iter().filter(|item| item.visible).map(|item| &*item.id).collect()
    }

    #[test]
    fn new_items_go_where_people_expect() {
        let mut layout = Layout::home();
        layout.add("page:one");
        layout.add("section:two");
        let shown = shown(&layout);
        let at = |id| shown.iter().position(|have| *have == id).unwrap();
        assert_eq!(at("page:one"), at("inbox") + 1);
        assert_eq!(at("section:two"), at("private") + 1);
        layout.remove("page:one");
        layout.remove("inbox");
        assert!(layout.items.iter().all(|item| &*item.id != "page:one"));
        assert!(layout.items.iter().any(|item| &*item.id == "inbox" && !item.visible));
    }

    #[test]
    fn a_conversation_is_in_one_place() {
        let mut prefs = SidebarPrefs::default();
        prefs.add_section("a", " Launch ", HOME_LAYOUT);
        prefs.add_section("b", "", HOME_LAYOUT);
        assert_eq!(&*prefs.custom_sections[0].name, "Launch");
        assert_eq!(&*prefs.custom_sections[1].name, "Untitled section");
        prefs.place("chat:x", Some("section:a"), None, None);
        prefs.place("chat:y", Some("section:a"), Some("chat:x"), None);
        assert_eq!(prefs.placements["section:a"], ["chat:y".into(), "chat:x".into()]);
        prefs.place("chat:x", Some("section:b"), None, None);
        assert_eq!(prefs.placed("chat:x").map(|key| &**key), Some("section:b"));
        prefs.place("page:p", Some("section:a"), None, None);
        prefs.place("page:p", Some("section:b"), None, None);
        assert_eq!(prefs.placements["section:a"].len(), 2);
        prefs.remove_section("b");
        assert_eq!(prefs.placed("chat:x"), None);
        assert!(!prefs.presets[0].shows("section:b"));
    }

    #[test]
    fn layouts_come_and_go() {
        let mut prefs = SidebarPrefs::default();
        let id = prefs.new_layout().unwrap();
        assert_eq!(prefs.active_preset_id, id);
        prefs.duplicate_layout(&id);
        assert_eq!(&*prefs.presets[3].name, "Layout 3 copy");
        while prefs.new_layout().is_some() {}
        assert_eq!(prefs.presets.len(), MOST_LAYOUTS);
        let last = prefs.active_preset_id.clone();
        prefs.delete_layout(&last);
        assert_eq!(&*prefs.active_preset_id, HOME_LAYOUT);
    }

    #[test]
    fn keeps_what_it_does_not_know() {
        let text = r#"{"startPage":"last","density":"compact","somethingNew":[1]}"#;
        let prefs: SidebarPrefs = serde_json::from_str(text).unwrap();
        let back = serde_json::to_value(&prefs).unwrap();
        assert_eq!(back["startPage"], "last");
        assert_eq!(back["somethingNew"][0], 1);
        assert_eq!(back["recentsLimit"], 5);
    }
}
