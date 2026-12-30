use crate::prefs::SidebarPrefs;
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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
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
    #[serde(default)]
    pub parent_type: Arc<str>,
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
    /// `open`, `closed` or `private`.
    #[serde(default)]
    pub access: Arc<str>,
    #[serde(default)]
    pub member_count: u32,
    /// None when they're not in it.
    #[serde(default)]
    pub role: Option<Arc<str>>,
    #[serde(default)]
    pub can_manage: bool,
    #[serde(default, deserialize_with = "readable")]
    pub pages: Vec<SidebarNode>,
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
        assert_eq!(tree.prefs, None);
    }
}
