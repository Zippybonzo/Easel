//! Dialogs for starting, finding and running conversations.

use gpui_kit::{App, Window};
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChatDialog {
    /// Pick people for a DM or a group.
    NewMessage,
    NewChannel,
    /// Every channel there is to join.
    Browse,
}

pub fn open_dialog(_: ChatDialog, _: &mut Window, _: &mut App) {}

/// What can be opened about the conversation on screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomDialog {
    Settings,
    People,
    Background,
    Automations,
    Agents,
}

pub(crate) fn open_room_dialog(_: RoomDialog, _: &Arc<str>, _: &mut Window, _: &mut App) {}
