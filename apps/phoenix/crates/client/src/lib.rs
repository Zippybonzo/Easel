//! Talks to an Easel server: sign-in, REST, sockets and what is kept on disk between launches.
//!
//! No UI here. Everything network-bound runs on a small Tokio runtime of its own; the futures
//! handed back can be awaited from any executor, GPUI's included.

mod api;
mod auth;
mod cache;
mod chat;
mod content;
mod http;
mod socket;

pub use api::Created;
pub use auth::{BrowserSignIn, SignInError};
pub use cache::{Cache, write_atomic};
pub use chat::{ChatQuery, Messages};
pub use content::{
    Around, FoundPage, LinkPreview, Member, NewBase, NewDatabase, SyncedOriginal, Uploaded, mime_of,
};
pub use http::{Client, Error, Reply, Result};
pub use reqwest::Method;
pub use socket::{Close, Socket, SocketEvent};
