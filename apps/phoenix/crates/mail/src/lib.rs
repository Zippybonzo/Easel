//! Mail.
mod changes;
mod desk;
mod line;
mod mailbox;
mod parts;
mod search;
mod types;
use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};
pub fn open(_: &mut Window, cx: &mut App) -> Screen { elsewhere(Route::Mail, cx) }
