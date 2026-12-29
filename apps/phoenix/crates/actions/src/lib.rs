//! What can be done to a page from anywhere it's shown, and making new ones. Everything here
//! changes the screen first and asks the server after, and puts things back if it says no.

mod create;
mod move_to;
mod moves;
mod name;
mod page;

pub use create::{New, create, create_row};
pub use move_to::open_move_to;
pub use moves::move_page;
pub use name::{ask_name, rename_page};
pub use page::{
    PageMenu, copy_link, duplicate, is_member, link_menu, page_ref, restore, toggle_favorite, trash,
};

use gpui_kit::App;
use phoenix_client::{Error, Reply};

/// Waits for an answer without holding anything up.
fn after<T: 'static>(
    reply: Reply<T>,
    cx: &mut App,
    then: impl FnOnce(Result<T, Error>, &mut App) + 'static,
) {
    cx.spawn(async move |cx| {
        let answer = reply.await;
        cx.update(|cx| then(answer, cx));
    })
    .detach();
}

/// The server's own words when it has some, or `otherwise`.
fn why(error: &Error, otherwise: &'static str) -> String {
    match error {
        Error::Refused { message, .. } if !message.is_empty() => message.clone(),
        Error::Offline(_) => error.to_string(),
        _ => otherwise.into(),
    }
}
