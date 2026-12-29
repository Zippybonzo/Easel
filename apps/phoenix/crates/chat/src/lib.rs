//! Easel Chat: channels, direct messages, and the conversation itself.

mod activities;
mod backdrop;
mod bits;
mod body;
mod chess;
mod composer;
mod dialogs;
mod edit;
mod find;
mod flow;
mod history;
mod home;
mod live;
mod panels;
mod person;
mod pickers;
mod room;
mod rooms;
mod rows;
mod typing;
mod words;

pub use bits::{RoomIcon, count_pill, person_avatar};
pub use dialogs::{ChatDialog, RoomDialog, open_dialog, open_room_dialog};
pub use rooms::{Rooms, RoomsEvent, rooms};

use gpui_kit::{App, Window};
use phoenix_core::Screen;
use std::sync::Arc;

/// Where a room's id would be, for the screen that searches all of them. It's the web app's
/// address too.
pub(crate) const SEARCH: &str = "search";

/// `room` is the conversation to open, or none for the way in to all of them.
pub fn open(room: Option<Arc<str>>, window: &mut Window, cx: &mut App) -> Screen {
    match room {
        None => home::open(window, cx),
        Some(room) if room.as_ref() == SEARCH => find::open(window, cx),
        Some(room) => room::open(room, window, cx),
    }
}
