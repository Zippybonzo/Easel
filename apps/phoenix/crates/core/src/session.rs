//! Keeping someone signed in. The session goes in the system's keychain. A Linux desktop without
//! one gets a file only its owner can read, as the web browsers do there.

use crate::Config;
use gpui_kit::{App, AppContext, AsyncApp, Task};
use std::path::PathBuf;

const ACCOUNT: &str = "easel-session";
const FILE: &str = "session";

fn file(config: &Config) -> Option<PathBuf> {
    cfg!(target_os = "linux").then(|| config.data.join(FILE))
}

pub fn load_session(cx: &App) -> Task<Option<String>> {
    let config = cx.global::<Config>().clone();
    // The file first: where there is one there's no keychain to wait for.
    if let Some(session) = file(&config).and_then(|path| std::fs::read_to_string(path).ok()) {
        return Task::ready(Some(session.trim().to_string()));
    }
    let stored = cx.read_credentials(config.server.as_str());
    cx.background_spawn(async move {
        match stored.await {
            Ok(Some((_, secret))) => String::from_utf8(secret).ok(),
            Ok(None) => None,
            Err(error) => {
                tracing::warn!(%error, "couldn't read the keychain");
                None
            }
        }
    })
}

/// `None` forgets it.
pub fn save_session(session: Option<&str>, cx: &mut App) -> Task<()> {
    let config = cx.global::<Config>().clone();
    let server = config.server.to_string();
    if let Some(path) = file(&config) {
        let _ = std::fs::remove_file(path);
    }
    let Some(session) = session.map(str::to_owned) else {
        let deleted = cx.delete_credentials(&server);
        return cx.background_spawn(async move {
            let _ = deleted.await;
        });
    };
    let written = cx.write_credentials(&server, ACCOUNT, session.as_bytes());
    cx.spawn(async move |_: &mut AsyncApp| {
        let Err(error) = written.await else {
            return;
        };
        match file(&config) {
            Some(path) => {
                if let Err(error) = write_private(&path, &session) {
                    tracing::warn!(%error, "couldn't keep the session");
                }
            }
            None => tracing::warn!(%error, "couldn't keep the session in the keychain"),
        }
    })
}

fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    options.open(path)?.write_all(text.as_bytes())
}
