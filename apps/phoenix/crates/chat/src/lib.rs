//! Easel Chat: channels, direct messages and threads. Not drawn yet: this is where it goes.

mod bits;
mod body;
mod composer;
mod dialogs;
mod flow;
mod history;
mod rooms;
mod words;

pub use bits::{RoomIcon, count_pill, person_avatar};
pub use dialogs::{ChatDialog, open_dialog};
pub use rooms::{Rooms, RoomsEvent, rooms};

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};
use std::sync::Arc;

/// `room` is the conversation to open, or none for whichever was last open.
pub fn open(room: Option<Arc<str>>, _: &mut Window, cx: &mut App) -> Screen {
    elsewhere(Route::Chat(room), cx)
}
