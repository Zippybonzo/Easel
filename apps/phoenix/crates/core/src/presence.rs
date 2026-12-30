//! Who's online in the workspace, and who's in the same place as this window.

use crate::{Store, StoreEvent};
use gpui_kit::{AppContext, Context};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Present {
    pub user_id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub avatar_url: Option<Arc<str>>,
    /// Only for someone in the same place as this window: nobody is told where else they are.
    #[serde(default)]
    pub page_id: Option<Arc<str>>,
}

#[derive(Default)]
pub(crate) struct Presence {
    /// Everyone online, this person included.
    users: Vec<Present>,
    /// What the server calls this window's connection.
    connection: Option<Arc<str>>,
    place: Option<Arc<str>>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Signal {
    Presence {
        users: Vec<Present>,
    },
    Hello {
        #[serde(rename = "connId")]
        connection: Arc<str>,
    },
}

impl Store {
    /// Everyone else who's online.
    pub fn others_online(&self) -> impl Iterator<Item = &Present> {
        self.presence.users.iter().filter(|user| user.user_id != self.user.id)
    }

    /// Everyone else in `place`: a page's id, or `chat:` and a room's.
    pub fn others_in<'a>(&'a self, place: &'a str) -> impl Iterator<Item = &'a Present> {
        self.others_online().filter(move |user| user.page_id.as_deref() == Some(place))
    }

    /// Says where this window is, so others there can see it. `None` for nowhere in particular.
    pub fn set_place(&mut self, place: Option<Arc<str>>, cx: &mut Context<Self>) {
        if self.presence.place != place {
            self.presence.place = place;
            self.announce(cx);
        }
    }

    /// Leaves `place`, unless this window has already gone somewhere else.
    pub fn leave_place(&mut self, place: &str, cx: &mut Context<Self>) {
        if self.presence.place.as_deref() == Some(place) {
            self.set_place(None, cx);
        }
    }

    fn announce(&self, cx: &mut Context<Self>) {
        if let Some(connection) = &self.presence.connection {
            let place = self.presence.place.as_deref();
            let told = self.client.announce(&self.workspace.id, connection, place);
            cx.background_spawn(told).detach();
        }
    }

    /// Reads a message off the presence socket, if it's about people.
    pub(crate) fn hear_presence(&mut self, text: &str, cx: &mut Context<Self>) {
        match serde_json::from_str(text) {
            Ok(Signal::Presence { users }) => {
                if self.presence.users != users {
                    self.presence.users = users;
                    cx.emit(StoreEvent::PresenceChanged);
                }
            }
            Ok(Signal::Hello { connection }) => {
                self.presence.connection = Some(connection);
                if self.presence.place.is_some() {
                    self.announce(cx);
                }
            }
            Err(_) => {}
        }
    }

    /// The socket's gone, so what it said is no longer known.
    pub(crate) fn lose_presence(&mut self, cx: &mut Context<Self>) {
        self.presence.connection = None;
        if !std::mem::take(&mut self.presence.users).is_empty() {
            cx.emit(StoreEvent::PresenceChanged);
        }
    }
}
