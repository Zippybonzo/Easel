//! Settings, and the workspace rows that sit beside it: templates and trash. Not drawn yet: this is where it goes.
//! Also the welcome for people who switch over from Easel Desktop ([`rise`]).

mod welcome;

pub use welcome::{rise, rise_at};

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};

pub fn open(route: &Route, _: &mut Window, cx: &mut App) -> Screen {
    elsewhere(route.clone(), cx)
}
