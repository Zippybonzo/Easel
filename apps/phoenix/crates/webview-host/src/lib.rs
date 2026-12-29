//! The system's webview, for the two things Phoenix doesn't draw itself: HTML emails and web embeds.
//! `crates/webview` is what screens use; this is the part that touches the platform.
//!
//! The messages are the same whether the webview lives in the app (macOS, Windows) or in the
//! program beside it (Linux), where they're lines of JSON.

#[cfg(feature = "wry")]
mod frame;
#[cfg(feature = "wry")]
mod host;
#[cfg(feature = "wry")]
pub use host::Host;

use serde::{Deserialize, Serialize};

/// Logical pixels, from the window's top left.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Area {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl Area {
    pub fn is_empty(&self) -> bool {
        self.width < 1. || self.height < 1.
    }
}

/// Where a box is and how much of it shows.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub at: Area,
    /// The part of the window it may draw in: the scroll area's edges. Empty hides it.
    pub clip: Area,
    /// What's drawn over it. A webview is always on top of what Phoenix draws, so it's cut out.
    pub holes: Vec<Area>,
    pub scale: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Content {
    /// A whole document of ours. Its own scripts must be off; the host's still runs, to measure it.
    Html(String),
    Url {
        address: String,
        /// Some players only play for a page they can name.
        referrer: Option<String>,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Command {
    Open {
        id: u64,
        /// The window it goes in: an `NSView`, an `HWND` or an X11 window.
        window: u64,
        content: Content,
        background: [u8; 3],
        place: Place,
    },
    /// Other content in a box that's already open.
    Load {
        id: u64,
        content: Content,
        background: [u8; 3],
    },
    Place {
        id: u64,
        place: Place,
    },
    Close {
        id: u64,
    },
    /// Has an empty one waiting, so the first email doesn't wait for a webview to start.
    Warm {
        window: u64,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Event {
    /// The Linux program is up. It says nothing if it couldn't start.
    Ready,
    /// There's something to see.
    Shown {
        id: u64,
    },
    /// How tall an `Html` document is.
    Height {
        id: u64,
        height: f32,
    },
    /// A turn of the wheel the document has no use for, with where the pointer is in the box.
    Wheel {
        id: u64,
        x: f32,
        y: f32,
        dx: f32,
        dy: f32,
    },
    /// A press in the box: what's open closes.
    Press {
        id: u64,
        x: f32,
        y: f32,
    },
    Key {
        id: u64,
        key: String,
        shift: bool,
        alt: bool,
        control: bool,
        meta: bool,
    },
    /// A link to open in the browser.
    Link {
        id: u64,
        url: String,
    },
    /// No webview for this box.
    Failed {
        id: u64,
        why: String,
    },
}
