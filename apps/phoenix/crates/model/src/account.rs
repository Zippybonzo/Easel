use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// `GET /api/me`. Everything is null to someone signed out.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Me {
    pub user: Option<User>,
    pub workspace: Option<Workspace>,
    pub workspaces: Vec<Workspace>,
    pub unread: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: Arc<str>,
    pub name: Arc<str>,
    pub username: Arc<str>,
    pub avatar_url: Option<Arc<str>>,
    pub color: Option<Arc<str>>,
    #[serde(default)]
    pub role: Arc<str>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: Arc<str>,
    pub slug: Arc<str>,
    pub name: Arc<str>,
    pub icon_file_id: Option<Arc<str>>,
    pub guild_icon: Option<Arc<str>>,
}
