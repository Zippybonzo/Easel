//! Keeping Phoenix up to date: looks for a newer build as it starts and every few hours, fetches
//! and installs it without being asked, and says when a restart will bring it in.
//! `phoenix_desktop::update` does the files.

use gpui_kit::{App, AppContext, AsyncApp, Context, Entity, Global};
use phoenix_client::{Client, Error};
use phoenix_desktop::update::{self, Install, Release, VERSION};
use phoenix_ui::Toast;
use std::time::Duration;

const FIRST: Duration = Duration::from_secs(10);
const EVERY: Duration = Duration::from_secs(4 * 60 * 60);

/// Where updating has got to.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Update {
    #[default]
    Unasked,
    Checking,
    Latest,
    /// The last look, or the download, didn't work. It will be tried again.
    Failed,
    Downloading(String),
    /// Installed: the next start is this version.
    Ready(String),
    /// Newer, but this copy can't replace itself, so it's downloaded by hand.
    ByHand(Release),
}

pub struct Updates {
    client: Client,
    pub state: Update,
    install: Option<Install>,
    /// What has been put in place since Phoenix started.
    installed: Option<String>,
}

struct Current(Entity<Updates>);
impl Global for Current {}

/// Called once, as Phoenix starts.
pub fn start_updates(client: Client, cx: &mut App) {
    let install = Install::find();
    if let Some(install) = install.clone() {
        cx.background_executor().spawn(async move { install.tidy() }).detach();
    }
    let updates =
        cx.new(|_| Updates { client, state: Update::Unasked, install, installed: None });
    cx.set_global(Current(updates.clone()));
    if !update::automatic() {
        return;
    }
    cx.spawn(async move |cx: &mut AsyncApp| {
        let mut wait = FIRST;
        loop {
            cx.background_executor().timer(wait).await;
            updates.update(cx, |updates, cx| updates.check(cx));
            wait = EVERY;
        }
    })
    .detach();
}

pub fn updates(cx: &App) -> Entity<Updates> {
    cx.global::<Current>().0.clone()
}

impl Updates {
    pub fn check(&mut self, cx: &mut Context<Self>) {
        if matches!(self.state, Update::Checking | Update::Downloading(_)) {
            return;
        }
        let server = update::release_server();
        let reply = self.client.get::<serde_json::Value>(&update::feed_url(&server));
        self.set(Update::Checking, cx);
        cx.spawn(async move |this, cx| {
            let answer = reply.await;
            let _ = this.update(cx, |this, cx| {
                let have = this.installed.clone().unwrap_or_else(|| VERSION.into());
                match answer {
                    Ok(feed) => match update::newer(&feed, &server, &have) {
                        Some(release) => this.fetch(release, cx),
                        None => this.nothing_new(cx),
                    },
                    // Nothing has been released yet.
                    Err(Error::Refused { status: 404, .. }) => this.nothing_new(cx),
                    Err(error) => {
                        tracing::debug!(?error, "couldn't look for a newer Phoenix");
                        this.failed(cx);
                    }
                }
            });
        })
        .detach();
    }

    fn fetch(&mut self, release: Release, cx: &mut Context<Self>) {
        let Some(install) = self.install.clone() else {
            return self.set(Update::ByHand(release), cx);
        };
        let work = match install.work() {
            Ok(work) => work,
            Err(error) => {
                tracing::warn!(%error, "nowhere to download an update to");
                return self.set(Update::ByHand(release), cx);
            }
        };
        // Its own ending, so that the tool that unpacks it knows what it is.
        let name = release.url.path().rsplit('/').next().unwrap_or_default();
        let archive = work.join(if name.is_empty() { "update" } else { name });
        let download =
            self.client.download(&release.url, archive.clone(), release.size, release.sha256);
        let version = release.version;
        self.set(Update::Downloading(version.clone()), cx);
        cx.spawn(async move |this, cx| {
            let done = match download.await {
                Ok(()) => {
                    let install = install.clone();
                    let work = work.clone();
                    let apply = async move { install.apply(&work, &archive) };
                    cx.background_executor().spawn(apply).await
                }
                Err(error) => {
                    let _ = std::fs::remove_dir_all(&work);
                    Err(error.into())
                }
            };
            let _ = this.update(cx, |this, cx| match done {
                Ok(()) => this.ready(version, &install, cx),
                Err(error) => {
                    tracing::warn!(%error, "couldn't update Phoenix");
                    this.failed(cx);
                }
            });
        })
        .detach();
    }

    fn ready(&mut self, version: String, install: &Install, cx: &mut Context<Self>) {
        // A Mac opens the bundle it was started from, which is where the new one now is.
        // Elsewhere the system's idea of this program is the file that was moved away.
        if !cfg!(target_os = "macos") {
            cx.set_restart_path(install.program().to_path_buf());
        }
        self.installed = Some(version.clone());
        Toast::new(format!("Phoenix {version} is ready"))
            .action("Restart", |_, cx| cx.restart())
            .show(cx);
        self.set(Update::Ready(version), cx);
    }

    /// An update already waiting for a restart is still the thing to say.
    fn nothing_new(&mut self, cx: &mut Context<Self>) {
        let state = self.installed.clone().map_or(Update::Latest, Update::Ready);
        self.set(state, cx);
    }

    fn failed(&mut self, cx: &mut Context<Self>) {
        let state = self.installed.clone().map_or(Update::Failed, Update::Ready);
        self.set(state, cx);
    }

    fn set(&mut self, state: Update, cx: &mut Context<Self>) {
        self.state = state;
        cx.notify();
    }
}
