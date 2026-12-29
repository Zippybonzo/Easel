//! Quick find and the search page.

mod bar;
mod commands;
mod data;
mod filters;
mod matching;
mod memory;
mod preview;
mod quick;
mod range;
mod results;
mod sections;
mod syntax;

pub use quick::{Hooks, bind_keys, open_quick_find};
pub use results::open;
