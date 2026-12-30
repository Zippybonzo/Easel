//! How Easel looks: design tokens, fonts, icons and the small pieces every screen is built from.
//!
//! Screens take colours from [`Theme`], never literals. The tokens come from the web app's own
//! stylesheet (see build.rs), so the two can't drift apart.

mod assets;
mod calendar;
mod chip;
pub mod dates;
mod dialog;
mod emoji;
mod faces;
mod gradients;
mod icon;
mod icon_picker;
mod images;
mod inputs;
mod menu;
pub mod motion;
mod overlay;
mod page_icon;
mod parts;
mod pick_list;
mod theme;
mod toast;

pub use assets::Assets;
pub use calendar::{Calendar, DatePicker, Dates};
pub use chip::{COLORS, Chip, ColorGrid, EmptyState, color_swatch};
pub use dialog::{Confirm, DIALOG_MEDIUM, DIALOG_SMALL, DialogFrame};
pub use emoji::{EmojiPicked, EmojiPicker, WorkspaceEmoji, custom_emoji, emoji_glyph, every_emoji};
pub use faces::{AgentAvatar, person_color};
pub use gradients::cover_gradient;
pub use icon::{Icon, IconName, icon};
pub use icon_picker::{IconPicked, IconPicker, IconTab, PickerMemory, Uploads};
pub use images::{Fetch, Images};
pub use inputs::{
    Checkbox, Choice, RadioGroup, Segments, Select, Slider, Switch, TextArea, TextInput, labelled,
    setting,
};
pub use menu::Menu;
pub use overlay::{
    LayerId, MarksSpot, OnScreen, OverlayOpen, Place, Spot, close_all, close_top, move_popover,
    open_bare_popover, open_cover, open_dialog, open_dialog_at, open_popover,
    open_popover_unfocused, overlays_on_screen,
};
pub use page_icon::{PageIconView, page_icon};
pub use parts::{
    Avatar, Button, ButtonKind, Hint, IconButton, Skeleton, Spinner, TOP_BAR, field, scrollbar,
    tooltip, top_bar,
};
pub use phoenix_model::PageIcon;
pub use pick_list::{PickList, PickRow};
pub use theme::{ActiveTheme, Colors, Mode, Theme};
pub use toast::Toast;

use gpui_kit::{App, SharedString};

/// Fonts and theme. Call once, before any window opens.
pub fn init(mode: Mode, cx: &mut App) {
    if let Err(error) = cx.text_system().add_fonts(assets::fonts()) {
        eprintln!("couldn't load Easel's fonts: {error}");
    }
    Theme::install(mode, cx);
    overlay::init(cx);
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

/// A shortcut as this system writes it: `mod+shift+k` is ⌘⇧K on a Mac and Ctrl+Shift+K elsewhere.
pub fn shortcut(combo: &str) -> SharedString {
    let mac = cfg!(target_os = "macos");
    let named = |key: &str| match key {
        "mod" => (if mac { "⌘" } else { "Ctrl" }).to_string(),
        "shift" => (if mac { "⇧" } else { "Shift" }).to_string(),
        "alt" => (if mac { "⌥" } else { "Alt" }).to_string(),
        "enter" => "↵".to_string(),
        "escape" => "Esc".to_string(),
        "up" => "↑".to_string(),
        "down" => "↓".to_string(),
        "left" => "←".to_string(),
        "right" => "→".to_string(),
        key => {
            let mut letters = key.chars();
            letters
                .next()
                .map(|c| c.to_uppercase().collect::<String>() + letters.as_str())
                .unwrap_or_default()
        }
    };
    let keys: Vec<_> = combo.split('+').map(|key| named(&key.trim().to_lowercase())).collect();
    keys.join(if mac { "" } else { "+" }).into()
}
