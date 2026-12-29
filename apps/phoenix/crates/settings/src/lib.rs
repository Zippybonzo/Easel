//! Settings, and the workspace rows that sit beside it: templates and trash. Not drawn yet: this is where it goes.

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};

pub fn open(route: &Route, _: &mut Window, cx: &mut App) -> Screen {
    elsewhere(route.clone(), cx)
}
