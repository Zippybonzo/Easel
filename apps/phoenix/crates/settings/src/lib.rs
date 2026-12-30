//! Settings, and the workspace rows that sit beside it: templates and trash. Also the welcome for
//! people who switch over from Easel Desktop ([`rise`]).

mod account;
mod alerts;
mod list;
mod people;
mod plan;
mod remote;
mod screen;
mod tabs;
mod templates;
mod trash;
mod update;
mod welcome;
mod workspace;

pub use welcome::{rise, rise_at};

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen};

pub fn open(route: &Route, window: &mut Window, cx: &mut App) -> Screen {
    match route {
        Route::Templates => templates::open(window, cx),
        Route::Trash => trash::open(window, cx),
        _ => screen::open(window, cx),
    }
}
