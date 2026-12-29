//! Easel Chat: channels, direct messages and threads. Not drawn yet: this is where it goes.

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};
use std::sync::Arc;

/// `room` is the conversation to open, or none for whichever was last open.
pub fn open(room: Option<Arc<str>>, _: &mut Window, cx: &mut App) -> Screen {
    elsewhere(Route::Chat(room), cx)
}
