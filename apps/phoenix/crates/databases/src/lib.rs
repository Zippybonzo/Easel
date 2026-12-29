//! Databases: tables, boards and the rest. Not drawn yet: this is where they go.

mod data;
mod date;
mod kind;
mod number;
mod room;
mod value;

use gpui_kit::{AnyView, App, Window};
use phoenix_core::{Route, elsewhere};
use std::sync::Arc;

/// What goes under the top bar on a page that is a database.
pub fn body(id: Arc<str>, _: &mut Window, cx: &mut App) -> AnyView {
    elsewhere(Route::Page(id), cx).view
}
