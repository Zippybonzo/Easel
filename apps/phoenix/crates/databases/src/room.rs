//! What the server says changed while a database is open (src/collab/room-client.ts).
//!
//! Phoenix listens and says nothing: it isn't shown to others as being here yet, and a silent
//! socket costs the server nothing.

use phoenix_model::database::Id;
use serde::Deserialize;
use serde_json::{Map, Value};

/// A frame that carries a change, as lib0 numbers them.
const DATA: u64 = 6;

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Delta {
    pub kind: String,
    /// The database it happened in.
    pub scope: Id,
    pub records: Vec<Map<String, Value>>,
    pub ids: Vec<Id>,
}

#[derive(Deserialize)]
struct Envelope {
    e: String,
    s: u64,
    d: Delta,
}

/// Keeps count, so a change that went missing is noticed.
#[derive(Default)]
pub struct Reader {
    epoch: String,
    last: u64,
}

impl Reader {
    /// `None` for frames about something else. A gap reads as "look at everything again".
    pub fn read(&mut self, frame: &[u8]) -> Option<Delta> {
        let mut at = 0;
        if number(frame, &mut at)? != DATA {
            return None;
        }
        let length = number(frame, &mut at)? as usize;
        let message: Envelope =
            serde_json::from_slice(frame.get(at..at.checked_add(length)?)?).ok()?;
        // A new epoch is the room waking up: its count starts again and nothing was lost.
        let gap = self.epoch == message.e && message.s != self.last + 1;
        (self.epoch, self.last) = (message.e, message.s);
        Some(if gap {
            Delta { kind: "resync".into(), scope: message.d.scope, ..Delta::default() }
        } else {
            message.d
        })
    }
}

fn number(frame: &[u8], at: &mut usize) -> Option<u64> {
    let mut out = 0u64;
    for shift in (0..63).step_by(7) {
        let byte = *frame.get(*at)?;
        *at += 1;
        out |= u64::from(byte & 0x7f) << shift;
        if byte < 0x80 {
            return Some(out);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(seq: u64, kind: &str) -> Vec<u8> {
        let json = format!(
            r#"{{"e":"a","s":{seq},"d":{{"seq":{seq},"scope":"db","kind":"{kind}","actor":null,"records":[{{"id":"r","values":{{"p":1}}}}]}}}}"#
        );
        let mut out = vec![6];
        let mut length = json.len();
        while length >= 0x80 {
            out.push((length as u8 & 0x7f) | 0x80);
            length >>= 7;
        }
        out.push(length as u8);
        out.extend(json.bytes());
        out
    }

    #[test]
    fn reads_changes_and_notices_gaps() {
        let mut reader = Reader::default();
        let first = reader.read(&frame(4, "upsert")).unwrap();
        assert_eq!((first.kind.as_str(), first.records.len()), ("upsert", 1));
        assert_eq!(reader.read(&frame(5, "delete")).unwrap().kind, "delete");
        assert_eq!(reader.read(&frame(7, "upsert")).unwrap().kind, "resync");
        assert_eq!(reader.read(&frame(8, "upsert")).unwrap().kind, "upsert");
    }

    #[test]
    fn ignores_everything_else() {
        let mut reader = Reader::default();
        assert_eq!(reader.read(&[1, 2, 3]), None);
        assert_eq!(reader.read(&[6, 200]), None);
        assert_eq!(reader.read(&[]), None);
    }
}
