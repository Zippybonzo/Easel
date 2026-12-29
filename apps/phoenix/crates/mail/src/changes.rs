//! Changes that show before they're saved. Archiving takes an email off the list the moment it's
//! asked for; the server catches up behind. What's been changed is laid over the rows as the
//! server last sent them, so a reload that was already on its way can't put the old state back,
//! and undoing or failing is only taking the layer off.

// Some of this is for what Mail doesn't draw yet: filter chips, moving a whole conversation.
#![allow(dead_code)]

use crate::mailbox::{MailEvent, Mailbox};
use crate::types::Patch;
use gpui_kit::{App, AsyncApp, Context, SharedString};
use phoenix_client::Error;
use phoenix_core::StoreEvent;
use phoenix_databases::Edit;
use phoenix_model::database::{Id, Row};
use reqwest::Method;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;
use std::time::Duration;

/// How long a saved change goes on winning over what's read. Any reload under way when it was
/// saved has landed by then.
const SETTLED: Duration = Duration::from_secs(8);
/// How many cells the server changes in one go.
const BULK: usize = 500;

pub type Token = u64;

/// Told how a change went: `None` when it's saved.
type Done = Box<dyn FnOnce(Option<SharedString>, &mut App)>;

enum What {
    Cells { database: Id, edits: Vec<Edit> },
    Conversation { id: Id, patch: Patch },
}

struct Waiting {
    token: Token,
    what: What,
    done: Done,
}

#[derive(Default)]
pub struct Changes {
    /// The cells changed in each row, and by which change.
    over: HashMap<Id, Vec<(Id, Value, Token)>>,
    /// Changes that leave their rows where they are, whatever the view's filter says of them.
    still: HashSet<Token>,
    waiting: VecDeque<Waiting>,
    sending: bool,
    last: Token,
}

impl Changes {
    pub fn is_empty(&self) -> bool {
        self.over.is_empty()
    }

    /// Whether a change here may take the row out of a view.
    pub fn may_leave(&self, row: &Id) -> bool {
        let changed = self.over.get(row).into_iter().flatten();
        changed.into_iter().any(|(.., by)| !self.still.contains(by))
    }

    /// The row with what's been changed here, or `None` when nothing has.
    pub fn over(&self, row: &Row) -> Option<Rc<Row>> {
        let changed = self.over.get(&row.id)?;
        let mut row = row.clone();
        for (property, value, _) in changed {
            row.values.insert(property.clone(), value.clone());
        }
        Some(Rc::new(row))
    }

    fn put(&mut self, edits: &[Edit], token: Token) {
        for edit in edits {
            let cells = self.over.entry(edit.row.clone()).or_default();
            cells.retain(|(property, ..)| *property != edit.property);
            cells.push((edit.property.clone(), edit.value.clone(), token));
        }
    }

    fn lift(&mut self, token: Token) {
        self.still.remove(&token);
        self.over.retain(|_, cells| {
            cells.retain(|(.., by)| *by != token);
            !cells.is_empty()
        });
    }
}

impl Mailbox {
    /// Shows a change that something else saves, such as opening an email reading it. The row
    /// stays in sight, so an email doesn't leave a list of unread ones while it's being read.
    pub fn lay_over(&mut self, edits: &[Edit], cx: &mut Context<Self>) {
        let token = self.next_token();
        self.changes.put(edits, token);
        self.changes.still.insert(token);
        self.settle(token, cx);
        cx.emit(MailEvent::Shown);
    }

    /// Changes cells of the Mail database: here at once, then on the server, which passes it on
    /// to the conversation and the provider.
    pub fn change_cells(
        &mut self,
        database: &Id,
        edits: Vec<Edit>,
        cx: &mut Context<Self>,
        done: impl FnOnce(Option<SharedString>, &mut App) + 'static,
    ) -> Token {
        let token = self.next_token();
        self.changes.put(&edits, token);
        self.queue(token, What::Cells { database: database.clone(), edits }, Box::new(done), cx)
    }

    /// Changes a conversation. `edits` is how that looks on its rows meanwhile.
    pub fn change_conversation(
        &mut self,
        id: &Id,
        patch: Patch,
        edits: &[Edit],
        cx: &mut Context<Self>,
        done: impl FnOnce(Option<SharedString>, &mut App) + 'static,
    ) -> Token {
        let token = self.next_token();
        self.changes.put(edits, token);
        self.queue(token, What::Conversation { id: id.clone(), patch }, Box::new(done), cx)
    }

    fn next_token(&mut self) -> Token {
        self.changes.last += 1;
        self.changes.last
    }

    fn queue(&mut self, token: Token, what: What, done: Done, cx: &mut Context<Self>) -> Token {
        self.changes.waiting.push_back(Waiting { token, what, done });
        cx.emit(MailEvent::Shown);
        self.send_next(cx);
        token
    }

    /// One request at a time, so an undo can't overtake what it undoes. Cells that piled up
    /// meanwhile go together.
    fn send_next(&mut self, cx: &mut Context<Self>) {
        if self.changes.sending {
            return;
        }
        let Some(first) = self.changes.waiting.pop_front() else {
            return;
        };
        self.changes.sending = true;
        let mut finished = vec![(first.token, first.done)];
        let requests: Vec<_> = match first.what {
            What::Conversation { id, patch } => {
                let path = format!("/api/mail/threads/{id}");
                vec![(Method::PATCH, path, json!(patch))]
            }
            What::Cells { database, mut edits } => {
                while let Some(next) = self.changes.waiting.pop_front_if(|next| {
                    matches!(&next.what, What::Cells { database: other, .. } if *other == database)
                }) {
                    let What::Cells { edits: more, .. } = next.what else {
                        continue;
                    };
                    edits.retain(|edit| {
                        !more.iter().any(|m| m.row == edit.row && m.property == edit.property)
                    });
                    edits.extend(more);
                    finished.push((next.token, next.done));
                }
                let path = format!("/api/databases/{database}/rows/bulk");
                let body = |edits: &[Edit]| {
                    let cells: Vec<Value> = edits
                        .iter()
                        .map(|e| json!({ "pageId": e.row, "propertyId": e.property, "value": e.value }))
                        .collect();
                    (Method::POST, path.clone(), json!({ "cells": cells }))
                };
                edits.chunks(BULK).map(body).collect()
            }
        };
        let client = self.client.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let mut wrong = None;
            for (method, path, body) in requests {
                if let Err(error) = client.send::<Value>(method, &path, &body).await {
                    wrong = Some(error);
                    break;
                }
            }
            let _ = this.update(cx, |this, cx| {
                this.changes.sending = false;
                if wrong == Some(Error::SignedOut) {
                    this.signed_out(cx);
                }
                let why = wrong.as_ref().map(|error| match error {
                    Error::Refused { message, .. } => SharedString::from(message),
                    _ => "That didn’t go through. Try again.".into(),
                });
                for (token, done) in finished {
                    if why.is_some() {
                        this.changes.lift(token);
                    } else {
                        this.settle(token, cx);
                    }
                    let why = why.clone();
                    cx.defer(move |cx| done(why, cx));
                }
                if why.is_some() {
                    cx.emit(MailEvent::Shown);
                }
                this.refresh_soon(cx);
                this.send_next(cx);
            });
        })
        .detach();
    }

    fn signed_out(&mut self, cx: &mut Context<Self>) {
        self.store.update(cx, |_, cx| cx.emit(StoreEvent::SignedOut));
    }

    fn settle(&mut self, token: Token, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SETTLED).await;
            let _ = this.update(cx, |this, cx| {
                this.changes.lift(token);
                cx.emit(MailEvent::Shown);
            });
        })
        .detach();
    }
}
