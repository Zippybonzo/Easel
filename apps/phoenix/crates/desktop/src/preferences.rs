use crate::Handover;
use serde::{Deserialize, Serialize};
use std::path::Path;
use url::Url;

const FILE: &str = "desktop.json";

/// What belongs to this computer rather than to anyone's account.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    /// The server to sign in to, when it isn't Easel's own.
    pub server: Option<Url>,
    /// How to start Easel Desktop, if Phoenix took over from it.
    pub easel_desktop: Vec<String>,
    /// The welcome hasn't been seen since taking over.
    pub welcome: bool,
    pub notifications: bool,
    pub unread_badge: bool,
    /// Closing the window leaves Phoenix running.
    pub run_in_background: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            server: None,
            easel_desktop: Vec::new(),
            welcome: false,
            notifications: true,
            unread_badge: true,
            run_in_background: true,
        }
    }
}

impl Preferences {
    pub fn load(data: &Path) -> Self {
        std::fs::read(data.join(FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, data: &Path) {
        let write = || {
            std::fs::create_dir_all(data)?;
            // Beside it and then over it, so that a crash can't leave half a file.
            let part = data.join(format!("{FILE}.part"));
            std::fs::write(&part, serde_json::to_vec_pretty(self)?)?;
            std::fs::rename(part, data.join(FILE))
        };
        if let Err(error) = write() {
            tracing::warn!(%error, "couldn't save this computer's settings");
        }
    }

    /// Takes on how Easel Desktop was set up.
    pub fn take_over(&mut self, handover: &Handover) {
        self.server = Some(handover.server.clone());
        if !handover.command.is_empty() {
            self.easel_desktop = handover.command.clone();
        }
        self.welcome = true;
        self.notifications = handover.notifications.unwrap_or(self.notifications);
        self.unread_badge = handover.unread_badge.unwrap_or(self.unread_badge);
        self.run_in_background = handover.run_in_background.unwrap_or(self.run_in_background);
    }

    /// Whether there's an Easel Desktop on this computer to go back to.
    pub fn can_switch_back(&self) -> bool {
        self.easel_desktop.first().is_some_and(|program| Path::new(program).exists())
    }

    /// Starts Easel Desktop. Phoenix should quit once this has worked.
    pub fn switch_back(&self) -> anyhow::Result<()> {
        let (program, args) = self
            .easel_desktop
            .split_first()
            .ok_or_else(|| anyhow::anyhow!("Easel Desktop isn’t on this computer"))?;
        let mut command = std::process::Command::new(program);
        command.args(args).arg(crate::HANDED_BACK);
        if crate::system::opens_at_login() {
            command.arg("--open-at-login");
        }
        crate::system::detach(&mut command);
        command.spawn()?;
        // One of them starting at login is enough.
        if let Err(error) = crate::open_at_login(false) {
            tracing::warn!(%error, "still starts at login");
        }
        Ok(())
    }
}
