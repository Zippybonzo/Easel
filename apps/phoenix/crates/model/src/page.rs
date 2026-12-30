use crate::{flag, lenient, readable};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// What someone picked for a page. Anything else reads as no icon.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum PageIcon {
    Emoji {
        emoji: Arc<str>,
    },
    Lucide {
        name: Arc<str>,
        #[serde(default)]
        color: Option<Arc<str>>,
    },
    File {
        #[serde(rename = "fileId")]
        file_id: Arc<str>,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Cover {
    Gradient {
        id: Arc<str>,
    },
    File {
        #[serde(rename = "fileId")]
        file_id: Arc<str>,
        #[serde(default)]
        position: Option<f32>,
    },
    External {
        url: Arc<str>,
        #[serde(default)]
        position: Option<f32>,
    },
}

/// The parts of a page's own look this app draws so far (lib/page-style-core.ts has them all).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PageStyle {
    pub cover_height: Option<Arc<str>>,
    pub cover_hidden: bool,
    pub title_align: Option<Arc<str>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub id: Arc<str>,
    #[serde(default)]
    pub kind: Arc<str>,
    #[serde(default)]
    pub title: Arc<str>,
    #[serde(default)]
    pub description: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub icon_json: Option<PageIcon>,
    #[serde(default, deserialize_with = "lenient")]
    pub cover_json: Option<Cover>,
    #[serde(default, deserialize_with = "lenient")]
    pub style_json: Option<PageStyle>,
    #[serde(default, deserialize_with = "flag")]
    pub full_width: bool,
    #[serde(default, deserialize_with = "flag")]
    pub small_text: bool,
    #[serde(default)]
    pub font: Option<Arc<str>>,
    #[serde(default, deserialize_with = "flag")]
    pub locked: bool,
    #[serde(default, deserialize_with = "flag")]
    pub archived: bool,
    #[serde(default)]
    pub last_edited_at: Option<Arc<str>>,
    /// The database this page is a row of.
    #[serde(default)]
    pub database_id: Option<Arc<str>>,
}

/// `GET /api/pages/:id`
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OpenPage {
    pub page: Page,
    #[serde(default)]
    pub permission: Arc<str>,
}

impl OpenPage {
    pub fn can_edit(&self) -> bool {
        matches!(self.permission.as_ref(), "full" | "edit") && !self.page.locked
    }
}

/// `GET /api/pages/:id/document`: the body as of its last save, for drawing before the live
/// document arrives.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DocumentSnapshot {
    pub blocks: serde_json::Value,
    pub can_edit: bool,
}

/// `GET /api/pages/:id/breadcrumbs`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Trail {
    #[serde(deserialize_with = "readable")]
    pub ancestors: Vec<TrailStep>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrailStep {
    pub id: Arc<str>,
    #[serde(default)]
    pub title: Arc<str>,
    #[serde(default)]
    pub first_line: Option<Arc<str>>,
    #[serde(default, deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    #[serde(default)]
    pub kind: Arc<str>,
}

impl TrailStep {
    pub fn name(&self) -> Arc<str> {
        match (self.title.trim(), &self.first_line) {
            ("", Some(line)) if !line.trim().is_empty() => line.clone(),
            ("", _) => "Untitled".into(),
            _ => self.title.clone(),
        }
    }
}
