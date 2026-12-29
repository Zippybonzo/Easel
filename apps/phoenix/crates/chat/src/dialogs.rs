//! Dialogs for starting, finding and running conversations.

use gpui_kit::{App, Window};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChatDialog {
    /// Pick people for a DM or a group.
    NewMessage,
    NewChannel,
    /// Every channel there is to join.
    Browse,
}

pub fn open_dialog(_: ChatDialog, _: &mut Window, _: &mut App) {}
