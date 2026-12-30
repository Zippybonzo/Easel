//! How Phoenix sits on the computer: one copy at a time, taking over from Easel Desktop and
//! handing back, the links it opens, starting at login, and updating itself.
//!
//! Nothing here draws, or knows about GPUI, so all of it can be checked for every system from any
//! of them: `cargo check -p phoenix-desktop --target x86_64-pc-windows-msvc`.

mod handover;
mod instance;
mod link;
mod preferences;
mod system;
mod tray;
pub mod update;
mod window;

pub use handover::Handover;
pub use instance::{Claim, claim};
pub use link::Link;
pub use preferences::Preferences;
pub use system::{open_at_login, opens_at_login, register_links};
pub use tray::{Tray, TrayPick};
pub use window::{hide_window, show_unread, unhide_window, use_window};

use serde::{Deserialize, Serialize};

/// What the systems know Phoenix by.
pub const APP_ID: &str = "me.zippee.easel.phoenix";
pub const NAME: &str = "Easel Phoenix";
/// Easel Desktop starts Phoenix with this, and writes a [`Handover`] to its standard input.
pub const HANDOVER: &str = "--handover";
/// Phoenix starts Easel Desktop with this when handing back.
pub const HANDED_BACK: &str = "--from-phoenix";

/// What a copy of Phoenix was started for. A second copy passes it to the first.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Launch {
    pub link: Option<String>,
    pub handover: Option<Handover>,
}

impl Launch {
    /// From the command line, and standard input when the command line says to look there.
    pub fn from_args(args: impl IntoIterator<Item = String>) -> Self {
        Self::read(args, std::io::stdin())
    }

    fn read(args: impl IntoIterator<Item = String>, input: impl std::io::Read) -> Self {
        let mut launch = Self::default();
        let mut handed = false;
        for arg in args {
            if arg == HANDOVER {
                handed = true;
            } else if launch.link.is_none() && Link::looks_like(&arg) {
                launch.link = Some(arg);
            }
        }
        if handed {
            match Handover::read(input) {
                Ok(handover) => launch.handover = Some(handover),
                Err(error) => tracing::warn!(%error, "couldn't take over from Easel Desktop"),
            }
        }
        launch
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_it_was_started_for() {
        let args = |args: &[&str]| args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        let nothing = std::io::empty;
        assert_eq!(Launch::read(args(&["-psn_0_1"]), nothing()), Launch::default());
        let launch = Launch::read(args(&["easel://search", "easel://new-page"]), nothing());
        assert_eq!(launch.link.as_deref(), Some("easel://search"));

        let json =
            br#"{"server":"https://easel.example/","session":"abc","command":["/opt/easel"]}"#;
        let launch = Launch::read(args(&[HANDOVER]), &json[..]);
        assert_eq!(launch.handover.unwrap().session, "abc");
        // Without the argument standard input is left alone: it may be a terminal.
        assert_eq!(Launch::read(args(&[]), &json[..]), Launch::default());
        assert_eq!(Launch::read(args(&[HANDOVER]), nothing()), Launch::default());
    }
}
