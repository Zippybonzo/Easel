use crate::{PageIcon, lenient, readable};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// `GET /api/sidebar`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Sidebar {
    #[serde(deserialize_with = "readable")]
    pub favorites: Vec<SidebarNode>,
    #[serde(deserialize_with = "readable")]
    pub teamspaces: Vec<Teamspace>,
    #[serde(deserialize_with = "readable")]
    pub private: Vec<SidebarNode>,
    #[serde(deserialize_with = "readable")]
    pub shared: Vec<SidebarNode>,
    #[serde(deserialize_with = "readable")]
    pub recents: Vec<SidebarNode>,
    #[serde(deserialize_with = "lenient")]
    pub prefs: Option<SidebarPrefs>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarNode {
    pub id: Arc<str>,
    /// As typed: empty for an untitled page. Show [`SidebarNode::name`] instead.
    #[serde(default)]
    pub title: Arc<str>,
    #[serde(default)]
    pub first_line: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    #[serde(default)]
    pub kind: Arc<str>,
    #[serde(default)]
    pub has_children: bool,
    #[serde(default)]
    pub parent_id: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub view: Option<ViewRef>,
}

impl SidebarNode {
    /// What to call it, and whether that is a stand-in (drawn muted).
    pub fn name(&self) -> (Arc<str>, bool) {
        if !self.title.trim().is_empty() {
            return (self.title.clone(), false);
        }
        match &self.first_line {
            Some(line) if !line.trim().is_empty() => (line.clone(), true),
            _ => ("Untitled".into(), true),
        }
    }
}

/// A database view pinned under its database.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ViewRef {
    pub layout: Arc<str>,
    #[serde(default)]
    pub icon: Option<Arc<str>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Teamspace {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub icon: Option<Arc<str>>,
    #[serde(default)]
    pub color: Option<Arc<str>>,
    #[serde(default, deserialize_with = "readable")]
    pub pages: Vec<SidebarNode>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarPrefs {
    #[serde(default, deserialize_with = "readable")]
    pub presets: Vec<Preset>,
    #[serde(default)]
    pub active_preset_id: Arc<str>,
    #[serde(default)]
    pub density: Arc<str>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Preset {
    pub id: Arc<str>,
    #[serde(default)]
    pub name: Arc<str>,
    #[serde(default, deserialize_with = "readable")]
    pub items: Vec<Item>,
}

/// A row or a section, in the person's own order. Ids are listed in lib/sidebar-prefs.ts.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: Arc<str>,
    pub visible: bool,
}

impl Sidebar {
    /// What to show, top to bottom, in the layout that's on.
    pub fn items(&self) -> Vec<Item> {
        let preset = self.prefs.as_ref().and_then(|prefs| {
            prefs
                .presets
                .iter()
                .find(|preset| preset.id == prefs.active_preset_id)
                .or(prefs.presets.first())
        });
        match preset {
            Some(preset) if !preset.items.is_empty() => preset.items.clone(),
            _ => default_items(),
        }
    }
}

pub fn default_items() -> Vec<Item> {
    [
        "search",
        "chat",
        "calendar",
        "mail",
        "messages",
        "inbox",
        "recents",
        "favorites",
        "agents",
        "teamspaces",
        "shared",
        "private",
        "updates",
        "templates",
        "trash",
    ]
    .iter()
    .map(|id| Item { id: (*id).into(), visible: true })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_odd_entry_does_not_empty_the_sidebar() {
        let tree: Sidebar = serde_json::from_str(
            r#"{
                "private": [
                    {"id": "a", "title": "", "firstLine": "Dear diary", "icon": {"type": "hologram"}, "kind": "page"},
                    {"title": "no id"},
                    {"id": "b", "title": "B", "icon": {"type": "emoji", "emoji": "👋"}}
                ],
                "prefs": {"presets": 5},
                "somethingNew": true
            }"#,
        )
        .unwrap();
        assert_eq!(tree.private.len(), 2);
        assert_eq!(tree.private[0].icon, None);
        assert_eq!(tree.private[0].name(), ("Dear diary".into(), true));
        assert_eq!(tree.private[1].icon, Some(PageIcon::Emoji { emoji: "👋".into() }));
        assert_eq!(tree.items(), default_items());
    }
}
