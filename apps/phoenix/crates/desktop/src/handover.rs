use serde::{Deserialize, Serialize};
use std::io::Read;
use url::Url;

/// More than any handover needs, so a mistake can't fill the memory.
const LIMIT: u64 = 64 * 1024;

/// What Easel Desktop passes on so that Phoenix can carry on where it was. It comes through a
/// pipe, since the session would be readable by others on a command line or in a file.
///
/// `apps/desktop/src/main/phoenix.ts` writes it.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Handover {
    pub server: Url,
    pub session: String,
    /// Whose session it is.
    #[serde(default)]
    pub user: Option<String>,
    /// What was on screen: a path on the server.
    #[serde(default)]
    pub path: Option<String>,
    /// How to start Easel Desktop again: the program, then its arguments.
    #[serde(default)]
    pub command: Vec<String>,
    #[serde(default)]
    pub open_at_login: bool,
    #[serde(default)]
    pub notifications: Option<bool>,
    #[serde(default)]
    pub unread_badge: Option<bool>,
    #[serde(default)]
    pub run_in_background: Option<bool>,
}

impl Handover {
    pub(crate) fn read(input: impl Read) -> anyhow::Result<Self> {
        let mut text = String::new();
        input.take(LIMIT).read_to_string(&mut text)?;
        let handover: Self = serde_json::from_str(&text)?;
        let local = matches!(handover.server.host_str(), Some("localhost" | "127.0.0.1"));
        let safe = handover.server.scheme() == "https" || local;
        anyhow::ensure!(safe, "that server isn't on https");
        anyhow::ensure!(!handover.session.is_empty(), "there's no session in it");
        Ok(handover)
    }
}

impl std::fmt::Debug for Handover {
    /// Without the session, which would sign in anyone who read it in a log.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Handover")
            .field("server", &self.server.as_str())
            .field("path", &self.path)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wants_a_session_and_a_safe_server() {
        let read = |json: &str| Handover::read(json.as_bytes());
        assert!(read(r#"{"server":"https://easel.example","session":"s"}"#).is_ok());
        assert!(read(r#"{"server":"http://localhost:8787","session":"s"}"#).is_ok());
        assert!(read(r#"{"server":"http://easel.example","session":"s"}"#).is_err());
        assert!(read(r#"{"server":"https://easel.example","session":""}"#).is_err());
        let handover = read(r#"{"server":"https://easel.example","session":"sesame"}"#).unwrap();
        assert!(!format!("{handover:?}").contains("sesame"));
    }
}
