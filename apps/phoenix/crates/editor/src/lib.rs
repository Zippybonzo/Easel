//! The page editor: draws a [`phoenix_doc::PageDoc`] and edits it.
//!
//! It knows nothing of the network. Hand it frames with [`Editor::receive`]; when it says
//! [`EditorEvent::Edited`], send what [`Editor::take_outgoing`] gives back.
//!
//! - `editor.rs`: what it holds, and keeping what's drawn in step with the document
//! - `host.rs`: what it asks of the app around it
//! - `edit.rs`, `act.rs`: typing, splitting, joining, styling; making and turning blocks into others
//! - `blocks.rs`, `clipboard.rs`: picking and moving whole blocks; copying and pasting
//! - `keys.rs`, `input.rs`, `gesture.rs`: the keyboard, text from the system (input methods
//!   included), and what the pointer is doing
//! - `rows.rs`, `line.rs`, `view.rs`: drawing
//! - `code.rs`, `media.rs`, `tables.rs`: blocks with more to them than text
//! - `suggest.rs`, `popup.rs`, `catalog.rs`: the menus that follow typing, and what the slash menu has
//! - `handle.rs`, `forms.rs`, `float.rs`: what floats over the page: a block's handle and menu, the
//!   formatting bar, and the panels that ask for something
//! - `labels.rs`, `dates.rs`, `embed.rs`, `math.rs`: how mentions, links and equations read
//! - `peers.rs`: everyone else here

mod act;
mod blocks;
mod catalog;
mod clipboard;
mod code;
mod compact;
mod dates;
mod edit;
mod editor;
mod embed;
mod float;
mod forms;
mod gesture;
mod handle;
mod host;
mod input;
mod keys;
mod labels;
mod line;
mod math;
mod media;
mod pdf;
mod peers;
mod popup;
mod rows;
mod suggest;
mod tables;
mod view;

pub use compact::Compact;
pub use editor::{Editor, EditorEvent, Setup};
pub use host::{
    Create, Created, Host, LinkDetails, NoHost, PageHit, PageRef, People, Person, Standing, Synced,
    Upload,
};
pub use keys::bind_keys;
