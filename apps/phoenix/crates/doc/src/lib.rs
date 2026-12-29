//! An Easel page's document, natively.
//!
//! The server and the web app keep a page as a Yjs document shaped the way BlockNote (ProseMirror)
//! writes it: `document` > `blockGroup` > `blockContainer{id}` > a content element (`paragraph`,
//! `heading`, …) and, for nested blocks, another `blockGroup`. This crate reads that tree into
//! [`Block`]s a view can draw, and turns edits into Yjs transactions other clients understand.
//! It has no UI and no network: feed it frames with [`PageDoc::receive`], send what
//! [`PageDoc::take_outgoing`] hands back.

mod awareness;
mod block;
mod json;
mod page;
mod read;
mod sync;
mod table;
mod text;
mod write;

pub use awareness::{Awareness, Peer};
pub use block::{Block, BlockId, Kind, Props};
pub use json::{blocks_from_json, blocks_to_json};
pub use page::{Anchor, PageDoc};
pub use sync::Incoming;
pub use table::{Grid, Rect, Table};
pub use text::{
    Atom, Builder, FILL, Label, Mark, Marks, RichText, Segment, SegmentKind, Span, plain_label,
    set_labeller,
};
pub use write::{Drop, NewBlock};
