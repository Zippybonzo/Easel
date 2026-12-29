//! What every screen shares: who is signed in, the workspace's data, where things are kept, and
//! how screens open each other.
//!
//! A feature is a crate with a function that makes its [`Screen`]. It reads and changes data
//! through the [`Store`], and moves around with [`go`]. It never needs the window's own code.

mod clock;
mod config;
mod presence;
mod route;
mod screen;
mod session;
mod store;
mod time;

pub use clock::{date_label, day_label, day_number, full_time_label, time_label};
pub use config::{Config, Saved, WindowPlace};
pub use presence::Present;
pub use route::Route;
pub use screen::{
    Screen, SidebarHidden, ToggleSidebar, bar_inset, elsewhere, open_in_browser, sidebar_button,
};
pub use session::{load_session, save_session};
pub use store::{Children, Store, StoreEvent, WarmPage, go, store, try_store};
pub use time::{now, parse_time, relative_time};
