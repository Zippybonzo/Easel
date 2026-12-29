//! A box with the system's webview in it, for the two things Phoenix doesn't draw itself: HTML
//! emails and web embeds. Everything else on screen is ours.
//!
//! [`WebBox`] goes in a layout like any other element. The webview behind it starts once the box
//! is on screen, follows it, and goes a few seconds after it has left. It's a window of the
//! system's, always on top of what GPUI draws, so it's cut off at the edges of the scroll area,
//! and has a hole wherever something of ours is over it: toasts, menus, and whatever puts a
//! [`cover`] on itself.

mod element;
mod manager;
#[cfg(target_os = "linux")]
mod process;

pub use element::{WebBox, cover};
pub use manager::{available, warm};
pub use phoenix_webview_host::Content;
