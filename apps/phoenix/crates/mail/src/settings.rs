//! Mail's settings live in the web app for now: connecting an inbox is a sign-in in the browser
//! anyway.

use crate::desk::Desk;
use gpui_kit::{App, Entity, Window};
use phoenix_core::{Route, open_in_browser};
use phoenix_ui::Toast;

/// Where in settings to go, once they're drawn here.
#[derive(Clone, Copy)]
pub enum Tab {
    General,
    Accounts,
}

pub fn open(_: &Entity<Desk>, _: Tab, _: &mut Window, cx: &mut App) {
    open_in_browser(&Route::Mail, cx);
    Toast::new("Mail settings are in your browser for now.").show(cx);
}
