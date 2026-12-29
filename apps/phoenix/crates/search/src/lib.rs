//! Quick find and search results. Not drawn yet: this is where it goes.

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};

pub fn open(_: &mut Window, cx: &mut App) -> Screen {
    elsewhere(Route::Search, cx)
}
