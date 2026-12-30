//! What every screen shares: who is signed in, the workspace's data, where things are kept, and
//! how screens open each other.
//!
//! A feature is a crate with a function that makes its [`Screen`]. It reads and changes data
//! through the [`Store`], and moves around with [`go`]. It never needs the window's own code.

mod clock;
mod computer;
mod config;
mod presence;
mod route;
mod screen;
mod session;
mod store;
mod time;
mod tree;
mod updates;

pub use clock::{date_label, day_label, day_number, full_time_label, time_label};
pub use computer::{
    Notice, change_preferences, notify, open_notice, preferences, set_unread, use_preferences,
    withdraw_notice,
};
pub use config::{Config, Saved, SavedTab, SavedTabs, WindowPlace};
pub use presence::Present;
pub use route::Route;
pub use screen::{Command, Screen, elsewhere, open_in_browser};
pub use session::{load_session, save_session};
pub use store::{
    Children, Store, StoreEvent, WarmPage, follow, go, go_in_new_tab, go_to_block, store, try_store,
};
pub use time::{now, parse_time, relative_time};
pub use tree::{Parent, Tree, new_id};
pub use updates::{Update, Updates, start_updates, updates};
