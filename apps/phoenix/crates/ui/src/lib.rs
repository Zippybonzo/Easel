//! How Easel looks: design tokens, fonts, icons and the small pieces every screen is built from.
//!
//! Screens take colours from [`Theme`], never literals. The tokens come from the web app's own
//! stylesheet (see build.rs), so the two can't drift apart.

mod assets;
mod faces;
mod icon;
mod images;
mod menu;
mod page_icon;
mod parts;
mod theme;

pub use assets::Assets;
pub use faces::{AgentAvatar, person_color};
pub use icon::{Icon, IconName, icon};
pub use images::{Fetch, Images};
pub use menu::Menu;
pub use page_icon::{PageIconView, page_icon};
pub use parts::{
    Avatar, Button, ButtonKind, IconButton, Skeleton, Spinner, field, scrollbar, tooltip,
};
pub use phoenix_model::PageIcon;
pub use theme::{ActiveTheme, Colors, Mode, Theme};

use gpui_kit::App;

/// Fonts and theme. Call once, before any window opens.
pub fn init(mode: Mode, cx: &mut App) {
    if let Err(error) = cx.text_system().add_fonts(assets::fonts()) {
        eprintln!("couldn't load Easel's fonts: {error}");
    }
    Theme::install(mode, cx);
}

pub const SANS: &str = "Inter";
/// Inter set 1% tighter, for titles and headings (scripts/build-fonts.py says why it's a face).
pub const HEADING: &str = "Inter Tight Heading";
pub const MONO: &str = "JetBrains Mono";
/// The same at 85%, for code within a line of text.
pub const INLINE_MONO: &str = "Inline Mono";
pub const SERIF: &str = if cfg!(target_os = "linux") { "serif" } else { "Georgia" };

/// Key names for `KeyBinding::new`, with `mod-` as ⌘ on a Mac and Ctrl elsewhere, and `word-` as
/// the key that moves by words. They live as long as the app does, as key bindings do.
pub fn keys(name: &str) -> &'static str {
    let mac = cfg!(target_os = "macos");
    let (command, word) = if mac { ("cmd-", "alt-") } else { ("ctrl-", "ctrl-") };
    String::leak(name.replace("mod-", command).replace("word-", word))
}
