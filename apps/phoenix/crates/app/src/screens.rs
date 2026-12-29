//! Which crate draws which part of Easel.

use gpui_kit::{App, Window};
use phoenix_core::{Route, Screen, elsewhere};

pub fn open(route: &Route, window: &mut Window, cx: &mut App) -> Screen {
    match route {
        Route::Page(id) => phoenix_pages::open(id.clone(), window, cx),
        Route::Chat(room) => phoenix_chat::open(room.clone(), window, cx),
        Route::Calendar => phoenix_calendar::open(window, cx),
        Route::Mail => phoenix_mail::open(window, cx),
        Route::Inbox | Route::Updates => phoenix_inbox::open(route, window, cx),
        Route::Search => phoenix_search::open(window, cx),
        Route::Settings | Route::Templates | Route::Trash => {
            phoenix_settings::open(route, window, cx)
        }
        Route::Home => elsewhere(Route::Home, cx),
    }
}
