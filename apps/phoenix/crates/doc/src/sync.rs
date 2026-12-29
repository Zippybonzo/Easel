//! The frames of `/ws/:pageId`: y-protocols sync and awareness, plus Easel's own auth and custom
//! messages (apps/web/src/editor/collab/provider.ts is the other end of this).

use yrs::encoding::read::Cursor;
use yrs::encoding::read::Read;
use yrs::encoding::write::Write;

pub(crate) const SYNC: u32 = 0;
pub(crate) const AWARENESS: u32 = 1;
const AUTH: u32 = 2;
const CUSTOM: u32 = 5;

pub(crate) const STEP_1: u32 = 0;
pub(crate) const STEP_2: u32 = 1;
pub(crate) const UPDATE: u32 = 2;

/// What a frame from the server meant.
#[derive(Clone, Debug, PartialEq)]
pub enum Incoming {
    /// The document may have changed; `synced` once the server's whole state has arrived.
    Document {
        changed: bool,
        synced: bool,
    },
    /// Other people's cursors: a y-protocols awareness update.
    Awareness(Vec<u8>),
    /// Edits will be dropped, and why ("This page is locked").
    ReadOnly(String),
    /// Something the server announced about the page, with its JSON payload.
    Custom(String, serde_json::Value),
    Ignored,
}

pub(crate) enum Frame {
    Sync(u32, Vec<u8>),
    Other(Incoming),
}

pub(crate) fn decode(frame: &[u8]) -> Option<Frame> {
    let mut cursor = Cursor::new(frame);
    let kind: u32 = cursor.read_var().ok()?;
    Some(match kind {
        SYNC => {
            let step: u32 = cursor.read_var().ok()?;
            Frame::Sync(step, cursor.read_buf().ok()?.to_vec())
        }
        AWARENESS => Frame::Other(Incoming::Awareness(cursor.read_buf().ok()?.to_vec())),
        AUTH => {
            let _: u32 = cursor.read_var().ok()?;
            Frame::Other(Incoming::ReadOnly(cursor.read_string().ok()?.to_string()))
        }
        CUSTOM => {
            let name = cursor.read_string().ok()?.to_string();
            let payload = cursor
                .read_string()
                .ok()
                .and_then(|text| serde_json::from_str(text).ok())
                .unwrap_or_default();
            Frame::Other(Incoming::Custom(name, payload))
        }
        _ => Frame::Other(Incoming::Ignored),
    })
}

pub(crate) fn encode_sync(step: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 8);
    out.write_var(SYNC);
    out.write_var(step);
    out.write_buf(payload);
    out
}

pub(crate) fn encode_awareness(update: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(update.len() + 8);
    out.write_var(AWARENESS);
    out.write_buf(update);
    out
}
