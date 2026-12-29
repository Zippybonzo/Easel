use gpui_kit::{App, Global};
use phoenix_model::PageIcon;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::Arc;
use url::Url;

const SERVER: &str = "https://easel.zippee.me";
const STATE: &str = "state.json";

/// Which server, and where things are kept on disk.
#[derive(Clone)]
pub struct Config {
    pub server: Url,
    pub data: PathBuf,
}

impl Global for Config {}

impl Config {
    /// `EASEL_PHOENIX_SERVER` and `EASEL_PHOENIX_DATA` override the defaults, for development.
    pub fn from_env() -> anyhow::Result<Self> {
        let server = std::env::var("EASEL_PHOENIX_SERVER").unwrap_or_else(|_| SERVER.into());
        let data = match std::env::var_os("EASEL_PHOENIX_DATA") {
            Some(path) => path.into(),
            None => default_data()
                .ok_or_else(|| anyhow::anyhow!("couldn't tell where to keep Easel's data"))?,
        };
        Ok(Self { server: Url::parse(&server)?, data })
    }

    pub fn load(&self) -> Saved {
        std::fs::read(self.data.join(STATE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, saved: &Saved) {
        if let Ok(bytes) = serde_json::to_vec_pretty(saved)
            && let Err(error) = phoenix_client::write_atomic(&self.data.join(STATE), &bytes)
        {
            tracing::warn!(%error, "couldn't save the window's state");
        }
    }
}

fn default_data() -> Option<PathBuf> {
    let var = |name| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(target_os = "macos") {
        Some(var("HOME")?.join("Library/Application Support/Easel Phoenix"))
    } else if cfg!(target_os = "windows") {
        // Local, not roaming: it's mostly cache.
        Some(var("LOCALAPPDATA")?.join("Easel Phoenix"))
    } else {
        let base = var("XDG_DATA_HOME").or_else(|| Some(var("HOME")?.join(".local/share")))?;
        Some(base.join("easel-phoenix"))
    }
}

/// How things were left. Nothing secret: the session is in the keychain.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    /// Who was signed in, so what's cached for them can be drawn straight away.
    pub user: Option<Arc<str>>,
    pub workspace: Option<Arc<str>>,
    /// What was open in each workspace, under [`Saved::place`].
    pub places: BTreeMap<String, SavedTabs>,
    pub theme: String,
    pub window: Option<WindowPlace>,
    pub sidebar_width: Option<f32>,
    pub sidebar_hidden: bool,
    /// Sections folded away in the sidebar.
    pub folded: BTreeSet<Arc<str>>,
    /// Pages unfolded in it.
    pub unfolded: BTreeSet<Arc<str>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SavedTabs {
    pub tabs: Vec<SavedTab>,
    pub active: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedTab {
    pub path: String,
    pub title: String,
    #[serde(default)]
    pub icon: Option<PageIcon>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct WindowPlace {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub maximized: bool,
}

impl Saved {
    /// Which of `places` is this person's in this workspace.
    pub fn place(user: &str, workspace: &str) -> String {
        format!("{user}/{workspace}")
    }

    pub fn save(&self, cx: &App) {
        cx.global::<Config>().save(self);
    }
}
