//! The messages of one conversation, in order, and how they read together.

use phoenix_core::{day_number, now, parse_time};
use phoenix_model::{Message, MessageKind, Reaction, Whisper};
use std::sync::Arc;
use std::time::Instant;

/// Messages from one author within this long read as one block.
const GROUP_SECONDS: i64 = 7 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Sending {
    Done,
    Going(Instant),
    Failed,
}

#[derive(Clone, Debug)]
pub(crate) struct Entry {
    pub message: Message,
    /// When it was written, in seconds, and which day that was here.
    pub at: i64,
    pub day: i32,
    pub sending: Sending,
    /// When it arrived, if that was while the room was open: it rises in.
    pub arrived: Option<Instant>,
}

impl Entry {
    fn new(message: Message, sending: Sending) -> Self {
        let at = parse_time(&message.created_at).unwrap_or_else(now);
        Self { day: day_number(at), message, at, sending, arrived: None }
    }

    pub fn settled(&self) -> bool {
        self.sending == Sending::Done
    }
}

/// How a message sits under the one before it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub(crate) struct Sits {
    /// Under the same name as the one above, so without its own.
    pub grouped: bool,
    pub new_day: bool,
    /// The first one that hasn't been read.
    pub first_new: bool,
}

#[derive(Default)]
pub(crate) struct History {
    pub entries: Vec<Entry>,
    pub has_older: bool,
    pub has_newer: bool,
    pub whispers: Vec<Whisper>,
}

impl History {
    pub fn find(&self, id: &str) -> Option<usize> {
        // Nearly always one of the newest.
        self.entries.iter().rposition(|entry| entry.message.id.as_ref() == id)
    }

    pub fn change(&mut self, id: &str, change: impl FnOnce(&mut Message)) -> bool {
        let Some(at) = self.find(id) else {
            return false;
        };
        change(&mut self.entries[at].message);
        true
    }

    pub fn first_seq(&self) -> Option<u64> {
        self.entries.iter().find(|entry| entry.settled()).map(|entry| entry.message.seq)
    }

    pub fn last_seq(&self) -> u64 {
        let last = self.entries.iter().rfind(|entry| entry.settled());
        last.map_or(0, |entry| entry.message.seq)
    }

    /// Adds messages or brings them up to date. `live` for ones that just happened.
    pub fn merge(&mut self, messages: Vec<Message>, live: bool) {
        for message in messages {
            if let Some(at) = self.find(&message.id) {
                let known = &mut self.entries[at];
                let moved = !known.settled();
                let arrived = known.arrived;
                if known.message != message || moved {
                    *known = Entry { arrived, ..Entry::new(message, Sending::Done) };
                }
                if moved {
                    let entry = self.entries.remove(at);
                    self.insert(entry);
                }
            } else {
                let mut entry = Entry::new(message, Sending::Done);
                entry.arrived = live.then(Instant::now);
                self.insert(entry);
            }
        }
    }

    fn insert(&mut self, entry: Entry) {
        let seq = entry.message.seq;
        // What's still being sent stays at the end.
        let before = |known: &Entry| known.settled() && known.message.seq < seq;
        let at = self.entries.iter().rposition(before).map_or(0, |at| at + 1);
        self.entries.insert(at, entry);
    }

    /// Starts again from a page that may not touch what's here. Unsent messages stay.
    pub fn replace(&mut self, messages: Vec<Message>) {
        let unsent: Vec<_> =
            std::mem::take(&mut self.entries).into_iter().filter(|e| !e.settled()).collect();
        self.entries = messages.into_iter().map(|m| Entry::new(m, Sending::Done)).collect();
        self.entries.sort_by_key(|entry| entry.message.seq);
        for entry in unsent {
            if self.find(&entry.message.id).is_none() {
                self.entries.push(entry);
            }
        }
    }

    /// A message on its way out, or going again.
    pub fn send(&mut self, message: Message) {
        self.entries.retain(|entry| entry.message.id != message.id);
        self.entries.push(Entry::new(message, Sending::Going(Instant::now())));
    }

    /// Whether the message at `at` carries on from the one above. `read` is the last message
    /// read when the room was opened.
    pub fn sits(&self, at: usize, read: Option<u64>, me: &str) -> Sits {
        let entry = &self.entries[at];
        let before = at.checked_sub(1).map(|at| &self.entries[at]);
        let new_day = before.is_none_or(|before| before.day != entry.day);
        let unread =
            |entry: &Entry| entry.settled() && read.is_some_and(|read| entry.message.seq > read);
        let first_new = unread(entry)
            && entry.message.author_id.as_ref() != me
            && before.is_none_or(|before| !unread(before));
        let whispered = before
            .is_some_and(|before| self.whispers_after(at - 1).any(|_| true) && before.settled());
        let grouped =
            !new_day && !first_new && !whispered && before.is_some_and(|b| continues(b, entry));
        Sits { grouped, new_day, first_new }
    }

    /// Answers only this person sees that belong under the message at `at`.
    pub fn whispers_after(&self, at: usize) -> impl Iterator<Item = &Whisper> {
        let next = self.entries.get(at + 1).filter(|next| next.settled());
        let seq = self.entries[at].message.seq;
        let settled = self.entries[at].settled();
        let first = at == 0 && !self.has_older;
        let next = next.map(|next| next.message.seq);
        let open = !self.has_newer;
        self.whispers.iter().filter(move |whisper| {
            let after = whisper.after_seq;
            settled
                && (after >= seq || first)
                && match next {
                    Some(next) => after < next,
                    None => open || after == seq,
                }
        })
    }
}

fn continues(before: &Entry, entry: &Entry) -> bool {
    let (a, b) = (&before.message, &entry.message);
    a.kind == MessageKind::Text
        && b.kind == MessageKind::Text
        && b.reply_to.is_none()
        && !a.deleted
        && a.author_id == b.author_id
        && a.agent_id == b.agent_id
        && entry.at - before.at <= GROUP_SECONDS
}

/// The reactions once `me` has added or taken back `emoji`.
pub(crate) fn with_reaction(
    reactions: &[Reaction],
    emoji: &str,
    me: &Arc<str>,
    on: bool,
) -> Vec<Reaction> {
    let mut out = reactions.to_vec();
    match out.iter().position(|reaction| reaction.emoji.as_ref() == emoji) {
        Some(at) => {
            let reaction = &mut out[at];
            let had = reaction.users.contains(me);
            if on && !had {
                reaction.users.push(me.clone());
                reaction.count += 1;
            } else if !on && had {
                reaction.users.retain(|user| user != me);
                reaction.count = reaction.count.saturating_sub(1);
                if reaction.count == 0 {
                    out.remove(at);
                }
            }
        }
        None if on => {
            out.push(Reaction { emoji: emoji.into(), count: 1, users: vec![me.clone()] });
        }
        None => {}
    }
    out
}

/// An id for a message that doesn't exist yet: a ULID, as the server makes them.
pub(crate) fn new_id() -> Arc<str> {
    const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis());
    let value = (millis << 80) | (rand::random::<u128>() >> 48);
    let id: String =
        (0..26).rev().map(|i| char::from(LETTERS[(value >> (i * 5)) as usize & 31])).collect();
    id.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(seq: u64, author: &str, minute: u32) -> Message {
        Message {
            id: format!("m{seq}").into(),
            seq,
            author_id: author.into(),
            created_at: format!("2026-12-29T12:{minute:02}:00Z").into(),
            ..Default::default()
        }
    }

    fn ids(history: &History) -> Vec<&str> {
        history.entries.iter().map(|entry| entry.message.id.as_ref()).collect()
    }

    #[test]
    fn keeps_messages_in_order() {
        let mut history = History::default();
        history.merge(vec![message(3, "a", 3), message(4, "a", 4)], false);
        let mut mine = message(u64::MAX, "me", 5);
        mine.id = "m6".into();
        history.send(mine);
        history.merge(vec![message(1, "a", 1), message(5, "b", 5)], true);
        assert_eq!(ids(&history), ["m1", "m3", "m4", "m5", "m6"]);
        assert_eq!((history.first_seq(), history.last_seq()), (Some(1), 5));
        // Sent, and something else got in first.
        history.merge(vec![message(6, "me", 5), message(7, "b", 6)], false);
        assert_eq!(ids(&history), ["m1", "m3", "m4", "m5", "m6", "m7"]);
        assert!(history.entries[4].settled());
        history.replace(vec![message(20, "a", 9)]);
        assert_eq!(ids(&history), ["m20"]);
    }

    #[test]
    fn groups_and_marks_new() {
        let mut history = History::default();
        let mut reply = message(4, "a", 3);
        reply.reply_to = serde_json::from_str(r#"{"id":"m1","authorId":"b"}"#).unwrap();
        history.merge(
            vec![
                message(1, "a", 1),
                message(2, "a", 2),
                message(3, "b", 2),
                reply,
                message(5, "a", 20),
            ],
            false,
        );
        let sits = |at| history.sits(at, Some(2), "me");
        assert_eq!(sits(0), Sits { new_day: true, ..Default::default() });
        assert!(sits(1).grouped);
        assert_eq!(sits(2), Sits { first_new: true, ..Default::default() });
        assert_eq!(sits(3), Sits::default());
        // Too long after.
        assert!(!sits(4).grouped);
    }

    #[test]
    fn whispers_sit_under_what_they_answer() {
        let mut history = History::default();
        history.merge(vec![message(3, "a", 1), message(5, "a", 2)], false);
        let whisper = |after_seq| Whisper {
            id: "w".into(),
            body: "hi".into(),
            created_at: "".into(),
            after_seq,
        };
        for (after, under) in [(1, Some(0)), (3, Some(0)), (4, Some(0)), (5, Some(1)), (9, Some(1))]
        {
            history.whispers = vec![whisper(after)];
            let found = (0..2).find(|at| history.whispers_after(*at).next().is_some());
            assert_eq!(found, under, "after {after}");
        }
        history.has_older = true;
        history.whispers = vec![whisper(1)];
        assert_eq!((0..2).find(|at| history.whispers_after(*at).next().is_some()), None);
    }

    #[test]
    fn reacts() {
        let me: Arc<str> = "me".into();
        let once = with_reaction(&[], "👍", &me, true);
        assert_eq!((once[0].count, once[0].users.len()), (1, 1));
        assert_eq!(with_reaction(&once, "👍", &me, true), once);
        assert!(with_reaction(&once, "👍", &me, false).is_empty());
    }

    #[test]
    fn makes_ids_in_order() {
        let id = new_id();
        assert_eq!(id.len(), 26);
        assert!(id.starts_with("01"), "{id}");
    }
}
