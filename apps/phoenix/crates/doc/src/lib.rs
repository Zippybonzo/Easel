//! An Easel page's document, natively.
//!
//! The server and the web app keep a page as a Yjs document shaped the way BlockNote (ProseMirror)
//! writes it: `document` > `blockGroup` > `blockContainer{id}` > a content element (`paragraph`,
//! `heading`, …) and, for nested blocks, another `blockGroup`. This crate reads that tree into
//! [`Block`]s a view can draw, and turns edits into Yjs transactions other clients understand.
//! It has no UI and no network: feed it frames with [`PageDoc::receive`], send what
//! [`PageDoc::take_outgoing`] hands back.

mod block;
mod json;
mod page;
mod read;
mod sync;
mod text;
mod write;

pub use block::{Block, BlockId, Kind, Props, Table, TableCell};
pub use json::blocks_from_json;
pub use page::{Anchor, PageDoc};
pub use sync::Incoming;
pub use text::{Atom, Mark, Marks, RichText, Segment, SegmentKind, Span};
pub use write::NewBlock;
