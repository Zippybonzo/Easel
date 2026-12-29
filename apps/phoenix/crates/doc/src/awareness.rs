//! Who else is on the page, and where their caret is: the y-protocols awareness the web app uses.
//!
//! Every message wakes the page's Durable Object, which is then billed for a while, so this
//! follows the web provider's rules (apps/web/src/editor/collab/provider.ts): nothing is sent
//! while alone, an unchanged state is renewed once a minute, and someone idle or away withdraws.

use crate::sync;
use serde_json::Value;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use yrs::block::ClientID;
use yrs::sync::awareness::{AwarenessUpdate, AwarenessUpdateEntry};
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;

const RENEW: Duration = Duration::from_secs(60);
const PEER_TIMEOUT: Duration = Duration::from_secs(150);
const GONE: &str = "null";

/// One other client: usually a person, sometimes an agent writing on the server.
#[derive(Clone, Debug, PartialEq)]
pub struct Peer {
    pub client: u64,
    pub state: Value,
}

struct Known {
    clock: u32,
    state: Option<Value>,
    seen: Instant,
}

pub struct Awareness {
    me: u64,
    clock: u32,
    state: Option<Value>,
    /// Whether what `state` holds has yet to be sent.
    due: bool,
    sent: Instant,
    others: HashMap<u64, Known>,
}

impl Awareness {
    pub fn new(me: u64) -> Self {
        Self {
            me,
            clock: 0,
            state: None,
            due: false,
            sent: Instant::now(),
            others: HashMap::new(),
        }
    }

    /// Everyone else here, in a steady order.
    pub fn peers(&self) -> Vec<Peer> {
        let mut peers: Vec<_> = (self.others.iter())
            .filter_map(|(client, known)| {
                Some(Peer { client: *client, state: known.state.clone()? })
            })
            .collect();
        peers.sort_unstable_by_key(|peer| peer.client);
        peers
    }

    fn alone(&self) -> bool {
        self.others.values().all(|known| known.state.is_none())
    }

    /// What others should know of us; `None` withdraws.
    pub fn set(&mut self, state: Option<Value>) {
        if self.state != state {
            self.state = state;
            self.due = true;
        }
    }

    /// Takes in what [`crate::Incoming::Awareness`] carried. True if anyone came, went or moved.
    pub fn receive(&mut self, update: &[u8]) -> bool {
        let Ok(update) = AwarenessUpdate::decode_v1(update) else {
            return false;
        };
        let mut changed = false;
        for (client, entry) in update.clients {
            let client = client.get();
            if client == self.me {
                // The server withdrew us, or kept an older copy: say again how it is.
                if entry.clock >= self.clock && (entry.json.as_ref() == GONE) == self.state.is_some()
                {
                    self.clock = entry.clock;
                    self.due = true;
                }
                continue;
            }
            let state =
                serde_json::from_str::<Value>(&entry.json).ok().filter(|state| !state.is_null());
            let before = self.others.get(&client);
            let newer = before.is_none_or(|known| {
                entry.clock > known.clock
                    || (entry.clock == known.clock && state.is_none() && known.state.is_some())
            });
            if !newer {
                continue;
            }
            let was = before.and_then(|known| known.state.as_ref());
            // Whoever just arrived hasn't heard of us: we've kept quiet while alone.
            self.due |= was.is_none() && state.is_some();
            changed |= was != state.as_ref();
            self.others.insert(client, Known { clock: entry.clock, state, seen: Instant::now() });
        }
        changed
    }

    /// Forgets anyone not heard from in a while. True if that was anyone.
    pub fn expire(&mut self) -> bool {
        let mut gone = false;
        for known in self.others.values_mut().filter(|k| k.seen.elapsed() >= PEER_TIMEOUT) {
            gone |= known.state.take().is_some();
        }
        gone
    }

    /// Everyone goes when the connection does.
    pub fn disconnected(&mut self) {
        self.others.clear();
        self.due = self.state.is_some();
    }

    /// The frame to send now, if there is anything anyone needs to hear.
    pub fn take_outgoing(&mut self) -> Option<Vec<u8>> {
        let renew = self.state.is_some() && self.sent.elapsed() >= RENEW;
        if self.alone() || !(self.due || renew) {
            return None;
        }
        self.due = false;
        self.sent = Instant::now();
        self.clock += 1;
        let json = self.state.as_ref().map_or_else(|| GONE.into(), Value::to_string);
        let entry = AwarenessUpdateEntry { clock: self.clock, json: json.into() };
        let update =
            AwarenessUpdate { clients: HashMap::from([(ClientID::new(self.me), entry)]) };
        Some(sync::encode_awareness(&update.encode_v1()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Incoming;
    use serde_json::json;

    fn deliver(from: &mut Awareness, to: &mut Awareness) -> bool {
        let Some(frame) = from.take_outgoing() else {
            return false;
        };
        match sync::decode(&frame) {
            Some(sync::Frame::Other(Incoming::Awareness(update))) => to.receive(&update),
            _ => panic!("not an awareness frame"),
        }
    }

    #[test]
    fn says_nothing_until_someone_is_there() {
        let (mut a, mut b) = (Awareness::new(1), Awareness::new(2));
        a.set(Some(json!({ "user": { "name": "Ada" } })));
        assert_eq!(a.take_outgoing(), None);
        // Someone arriving is what makes it speak, once.
        b.set(Some(json!({ "user": { "name": "Bo" } })));
        b.others.insert(1, Known { clock: 0, state: Some(json!({})), seen: Instant::now() });
        assert!(deliver(&mut b, &mut a));
        assert_eq!(a.peers()[0].state["user"]["name"], "Bo");
        assert!(deliver(&mut a, &mut b));
        assert_eq!(b.peers()[0].state["user"]["name"], "Ada");
        assert!(!deliver(&mut a, &mut b));
        // And leaving is heard.
        a.set(None);
        assert!(deliver(&mut a, &mut b));
        assert!(b.peers().is_empty());
    }
}
