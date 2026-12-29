//! Everyone else on the page: where they are, and telling them where we are.
//!
//! The rules on when to speak are the web provider's; see `phoenix_doc::Awareness`.

use crate::editor::{Editor, EditorEvent, TITLE};
use crate::line::PeerMark;
use gpui_kit::{Context, Hsla, Rgba, SharedString, Task, TextRun, Window, font, px};
use phoenix_doc::{Awareness, BlockId};
use phoenix_ui::{ActiveTheme, SANS};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Moves within this long of each other go together.
const TELL_AFTER: Duration = Duration::from_millis(100);
const CHECK_EVERY: Duration = Duration::from_secs(5);
/// Someone who hasn't touched the page for this long isn't on it.
const IDLE: Duration = Duration::from_secs(5 * 60);
const HIDDEN: Duration = Duration::from_secs(15);
/// How long a name stays up after its caret last moved.
const NAMED: Duration = Duration::from_millis(2000);

/// One other person or agent, as drawn.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Other {
    client: u64,
    pub id: Arc<str>,
    pub name: SharedString,
    color: Hsla,
    head: Option<(BlockId, usize)>,
    anchor: Option<(BlockId, usize)>,
    moved: Instant,
}

#[derive(Default)]
pub(crate) struct Peers {
    awareness: Option<Awareness>,
    pub list: Vec<Other>,
    stirred: Option<Instant>,
    hidden: Option<Instant>,
    away: bool,
    tell: Option<Task<()>>,
    watch: Option<Task<()>>,
    fade: Option<Task<()>>,
}

pub(crate) fn hex(color: &str) -> Option<Hsla> {
    Rgba::try_from(color).ok().map(Hsla::from)
}

/// Black or white, whichever reads better on a colour.
fn ink_on(color: Hsla) -> Hsla {
    let Rgba { r, g, b, .. } = color.into();
    if 0.299 * r + 0.587 * g + 0.114 * b < 0.6 { Hsla::white() } else { Hsla::black() }
}

impl Editor {
    /// Starts telling others about us, once there's a document to have a place in.
    pub(crate) fn join(&mut self, cx: &mut Context<Self>) {
        let Some(client) = self.doc.as_ref().map(|doc| doc.client()) else {
            return;
        };
        if self.peers.awareness.is_some() {
            return;
        }
        self.peers.awareness = Some(Awareness::new(client));
        self.peers.stirred = Some(Instant::now());
        self.peers.watch = Some(cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(CHECK_EVERY).await;
                if this.update(cx, |this, cx| this.check_peers(cx)).is_err() {
                    break;
                }
            }
        }));
        self.tell(cx);
    }

    fn check_peers(&mut self, cx: &mut Context<Self>) {
        let idle = self.peers.stirred.is_none_or(|at| at.elapsed() >= IDLE);
        let hidden = self.peers.hidden.is_some_and(|at| at.elapsed() >= HIDDEN);
        if (idle || hidden) && !self.peers.away {
            self.peers.away = true;
            self.tell(cx);
        }
        if self.peers.awareness.as_mut().is_some_and(Awareness::expire) {
            self.find_peers(cx);
        }
        cx.emit(EditorEvent::Moved);
    }

    /// The person did something here.
    pub(crate) fn stir(&mut self, cx: &mut Context<Self>) {
        self.peers.stirred = Some(Instant::now());
        if self.peers.away && self.peers.hidden.is_none() {
            self.peers.away = false;
            self.tell(cx);
        }
    }

    /// Whether the page is on screen. Someone looking at another tab isn't here for long.
    pub fn set_visible(&mut self, visible: bool, cx: &mut Context<Self>) {
        if visible {
            self.peers.hidden = None;
            self.stir(cx);
        } else if self.peers.hidden.is_none() {
            self.peers.hidden = Some(Instant::now());
        }
    }

    pub(crate) fn say_moved(&mut self, cx: &mut Context<Self>) {
        self.stir(cx);
        if self.peers.awareness.is_none() || self.peers.tell.is_some() {
            return;
        }
        self.peers.tell = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(TELL_AFTER).await;
            let _ = this.update(cx, |this, cx| {
                this.peers.tell = None;
                this.tell(cx);
            });
        }));
    }

    fn tell(&mut self, cx: &mut Context<Self>) {
        let state = (!self.peers.away).then(|| self.own_state(cx)).flatten();
        if let Some(awareness) = &mut self.peers.awareness {
            awareness.set(state);
            cx.emit(EditorEvent::Moved);
        }
    }

    fn own_state(&self, cx: &Context<Self>) -> Option<Value> {
        let me = self.host.me(cx)?;
        let user = json!({
            "id": me.id, "name": me.name.as_ref(), "color": me.color.as_ref(),
            "avatarUrl": me.picture.as_ref().map(|picture| picture.as_ref()),
        });
        let mut state = json!({ "user": user });
        let caret = |caret: &crate::editor::Caret| {
            self.doc.as_ref()?.cursor(&caret.block, caret.offset)
        };
        if self.can_edit()
            && let Some(selection) = &self.selection
            && let (Some(anchor), Some(head)) = (caret(&selection.anchor), caret(&selection.head))
        {
            state["cursor"] = json!({ "anchor": anchor, "head": head });
        }
        Some(state)
    }

    /// What there is to tell everyone else, if anyone's here to be told.
    pub fn take_awareness(&mut self) -> Option<Vec<u8>> {
        self.peers.awareness.as_mut()?.take_outgoing()
    }

    /// The connection went, and with it everyone on the other end.
    pub fn disconnected(&mut self, cx: &mut Context<Self>) {
        if let Some(awareness) = &mut self.peers.awareness {
            awareness.disconnected();
        }
        self.find_peers(cx);
    }

    pub(crate) fn hear(&mut self, update: &[u8], cx: &mut Context<Self>) {
        self.join(cx);
        if self.peers.awareness.as_mut().is_some_and(|awareness| awareness.receive(update)) {
            self.find_peers(cx);
        }
    }

    /// Works out where everybody is on this copy of the page.
    pub(crate) fn find_peers(&mut self, cx: &mut Context<Self>) {
        let (Some(awareness), Some(doc)) = (&self.peers.awareness, &self.doc) else {
            return;
        };
        let before = std::mem::take(&mut self.peers.list);
        let me = self.host.me(cx).map(|me| me.id);
        let ai = cx.theme().ai;
        for peer in awareness.peers() {
            let user = &peer.state["user"];
            let agent = &peer.state["ai"];
            let is_agent = user["ai"].as_bool() == Some(true) || agent.is_object();
            let text = |value: &Value| value.as_str().unwrap_or("").to_string();
            let name = [&user["name"], &agent["name"]].map(text);
            let name = name.into_iter().find(|name| !name.is_empty()).unwrap_or("Someone".into());
            let color = if is_agent { None } else { hex(&text(&user["color"])) };
            let cursor = [&peer.state["cursor"], &agent["cursor"]];
            let cursor = cursor.into_iter().find(|cursor| cursor.is_object());
            let at = |end: &str| {
                let cursor = cursor?;
                doc.cursor_at(cursor.get(end).filter(|at| at.is_object()).unwrap_or(cursor))
            };
            let mut other = Other {
                client: peer.client,
                id: text(&user["id"]).into(),
                name: name.into(),
                color: color.unwrap_or(ai),
                head: at("head"),
                anchor: at("anchor"),
                moved: Instant::now(),
            };
            // The same person in another window: worth a caret, but not worth naming.
            if me.as_ref().is_some_and(|me| *me == other.id) && !is_agent {
                other.name = "You".into();
            }
            let was = before.iter().find(|was| was.client == peer.client);
            if let Some(was) = was.filter(|was| was.head == other.head) {
                other.moved = was.moved;
            }
            self.peers.list.push(other);
        }
        if self.peers.list == before {
            return;
        }
        // Names go once their carets have been still for a while.
        self.peers.fade = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(NAMED + Duration::from_millis(50)).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        }));
        cx.notify();
    }

    /// Everyone here with an account, for mentioning them first.
    pub(crate) fn present_people(&self) -> HashSet<Arc<str>> {
        let ids = self.peers.list.iter().map(|other| other.id.clone());
        ids.filter(|id| !id.is_empty()).collect()
    }

    /// Whoever is in this block's text, to draw over it.
    pub(crate) fn peers_in(&self, id: &BlockId, len: usize, window: &Window) -> Vec<PeerMark> {
        let mut marks = Vec::new();
        for other in &self.peers.list {
            let Some(head) = &other.head else {
                continue;
            };
            let caret = (head.0 == *id).then_some(head.1.min(len));
            let anchor = other.anchor.as_ref().unwrap_or(head);
            let selection = self.range_in(id, len, anchor, head);
            if caret.is_none() && selection.is_none() {
                continue;
            }
            let named = caret.is_some() && other.moved.elapsed() < NAMED;
            let name = named.then(|| {
                let run = TextRun {
                    len: other.name.len(),
                    font: gpui_kit::Font { weight: gpui_kit::FontWeight::MEDIUM, ..font(SANS) },
                    color: ink_on(other.color),
                    background_color: None,
                    underline: None,
                    strikethrough: None,
                };
                window.text_system().shape_line(other.name.clone(), px(11.), &[run], None)
            });
            marks.push(PeerMark { caret, selection, color: other.color, name });
        }
        marks
    }

    /// The part of a block between two places on the page, and whether it carries on after it.
    fn range_in(
        &self,
        id: &BlockId,
        len: usize,
        a: &(BlockId, usize),
        b: &(BlockId, usize),
    ) -> Option<(std::ops::Range<usize>, bool)> {
        let key = |at: &(BlockId, usize)| Some((self.order_of(&at.0)?, at.1));
        let (a, b) = (key(a)?, key(b)?);
        let ((first, from), (last, to)) = if a <= b { (a, b) } else { (b, a) };
        let here = self.order_of(id)?;
        if (first, from) == (last, to) || here < first || here > last {
            return None;
        }
        let from = if here == first { from.min(len) } else { 0 };
        let to = if here == last { to.min(len) } else { len };
        (from < to || here < last).then_some((from..to, here < last))
    }

    /// How tall the title is doesn't matter to anyone else, so it has no carets but our own.
    pub(crate) fn has_peers(&self, id: &str) -> bool {
        id != TITLE && !self.peers.list.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_read_on_their_colour() {
        assert_eq!(ink_on(hex("#1d4ed8").unwrap()), Hsla::white());
        assert_eq!(ink_on(hex("#fde047").unwrap()), Hsla::black());
        assert!(hex("blue").is_none());
    }
}
