//! The page editor: draws a [`phoenix_doc::PageDoc`] and edits it.
//!
//! It knows nothing of the network. Hand it frames with [`Editor::receive`]; when it says
//! [`EditorEvent::Edited`], send what [`Editor::take_outgoing`] gives back.
//!
//! - `editor.rs`: what it holds, and keeping what's drawn in step with the document
//! - `edit.rs`: typing, splitting, joining, styling
//! - `keys.rs`: the keyboard
//! - `input.rs`: text from the system, input methods included
//! - `rows.rs`, `line.rs`, `view.rs`: drawing

mod edit;
mod editor;
mod input;
mod keys;
mod line;
mod rows;
mod view;

pub use editor::{Editor, EditorEvent, Host, NoHost, PageRef, Setup};
pub use keys::bind_keys;
