//! Starting a conversation: a DM, a group or a channel, and bringing people into one.

use super::gates::{Gates, slug};
use super::people::{PeoplePicker, Picked};
use super::{answer, field, label, named, small, text};
use crate::rooms::rooms;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    IntoElement, ParentElement, Render, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_client::Reply;
use phoenix_core::{Route, go, store};
use phoenix_model::{Room, RoomKind};
use phoenix_ui::{Button, ButtonKind, DialogFrame, TextInput, Toast, motion};
use serde_json::json;
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;

/// Most people in a group, counting whoever starts it.
const GROUP_MAX: usize = 10;

fn cancel<V: EventEmitter<DismissEvent>>(cx: &Context<V>) -> Button {
    Button::new("cancel", "Cancel")
        .kind(ButtonKind::Subtle)
        .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent)))
}

/// Shows a room the server just made.
fn enter(room: Room, cx: &mut App) {
    let id = room.id.clone();
    rooms(cx).update(cx, |rooms, cx| rooms.put(room, cx));
    go(Route::Chat(Some(id)), cx);
}

pub(super) struct NewMessage {
    people: Entity<PeoplePicker>,
    name: Entity<InputState>,
    busy: bool,
}

impl EventEmitter<DismissEvent> for NewMessage {}

impl Focusable for NewMessage {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.people.focus_handle(cx)
    }
}

impl NewMessage {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let me = HashSet::from([store(cx).read(cx).user.id.clone()]);
        let people = cx.new(|cx| PeoplePicker::new(me, GROUP_MAX - 1, window, cx));
        cx.subscribe(&people, |_, _, _: &Picked, cx| cx.notify()).detach();
        Self { people, name: field("e.g. Launch crew", "", 80, window, cx), busy: false }
    }

    fn start(&mut self, cx: &mut Context<Self>) {
        let picked: Vec<_> =
            self.people.read(cx).picked.iter().map(|person| person.id.clone()).collect();
        let reply = match picked.as_slice() {
            [] => return,
            [one] => {
                let opened = rooms(cx).update(cx, |rooms, cx| rooms.message_person(one, cx));
                Box::pin(opened) as Reply<()>
            }
            _ => {
                let name = Some(text(&self.name, cx)).filter(|name| !name.is_empty());
                let body = json!({ "kind": "group", "members": picked, "name": name });
                let reply = store(cx).read(cx).client.create_room(&body);
                self.busy = true;
                return answer(reply, cx, |this, room, cx| {
                    this.busy = false;
                    if let Some(room) = room {
                        enter(room, cx);
                        cx.emit(DismissEvent);
                    }
                });
            }
        };
        self.busy = true;
        answer(reply, cx, |this, opened, cx| {
            this.busy = false;
            if opened.is_some() {
                cx.emit(DismissEvent);
            }
        });
    }
}

impl Render for NewMessage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let count = self.people.read(cx).picked.len();
        let name = (count > 1).then(|| {
            let name = named(label("Group name", true, cx), TextInput::new(&self.name));
            motion::fade_in(name, "group-name", cx)
        });
        DialogFrame::new("New message")
            .description(format!(
                "Pick one person for a direct message, or up to {} for a group.",
                GROUP_MAX - 1
            ))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .child(self.people.clone())
                    .children(name),
            )
            .footer(cancel(cx))
            .footer(
                Button::new("start", if count > 1 { "Start group" } else { "Message" })
                    .kind(ButtonKind::Primary)
                    .disabled(count == 0)
                    .busy(self.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.start(cx))),
            )
    }
}

pub(super) struct AddPeople {
    room: Room,
    people: Entity<PeoplePicker>,
    name: Entity<InputState>,
    busy: bool,
}

impl EventEmitter<DismissEvent> for AddPeople {}

impl Focusable for AddPeople {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.people.focus_handle(cx)
    }
}

impl AddPeople {
    pub fn new(room: Room, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let ids = |people: &[phoenix_model::ChatPerson]| {
            people.iter().map(|person| person.id.clone()).collect::<HashSet<Arc<str>>>()
        };
        let known = rooms(cx).read(cx).members.get(&room.id).map(|members| ids(members));
        let mut here = known.unwrap_or_else(|| ids(&room.members));
        here.insert(store(cx).read(cx).user.id.clone());
        let most = match room.kind {
            RoomKind::Channel => 100,
            RoomKind::Dm => GROUP_MAX - 2,
            RoomKind::Group => GROUP_MAX.saturating_sub(room.member_count as usize),
        };
        let people = cx.new(|cx| PeoplePicker::new(here, most, window, cx));
        cx.subscribe(&people, |_, _, _: &Picked, cx| cx.notify()).detach();
        let members = store(cx).read(cx).client.room_members(&room.id);
        cx.spawn(async move |this, cx: &mut gpui_kit::AsyncApp| {
            let Ok(members) = members.await else {
                return;
            };
            let _ = this.update(cx, |this: &mut Self, cx| {
                this.people.update(cx, |people, cx| people.exclude(ids(&members), cx));
            });
        })
        .detach();
        let name = field("Name the group (optional)", "", 80, window, cx);
        Self { room, people, name, busy: false }
    }

    fn add(&mut self, cx: &mut Context<Self>) {
        let picked = self.people.read(cx).picked.clone();
        let ids: Vec<_> = picked.iter().map(|person| person.id.clone()).collect();
        let client = store(cx).read(cx).client.clone();
        self.busy = true;
        if self.room.kind == RoomKind::Dm {
            // The DM stays as it is, and everyone gets a new group.
            let there = self.room.members.iter().map(|person| person.id.clone());
            let members: Vec<_> = there.chain(ids).collect();
            let name = Some(text(&self.name, cx)).filter(|name| !name.is_empty());
            let body = json!({ "kind": "group", "members": members, "name": name });
            return answer(client.create_room(&body), cx, |this, room, cx| {
                this.busy = false;
                if let Some(room) = room {
                    enter(room, cx);
                    cx.emit(DismissEvent);
                }
            });
        }
        let id = self.room.id.clone();
        answer(client.add_room_members(&id, &ids), cx, move |this, added, cx| {
            this.busy = false;
            if added.is_none() {
                return;
            }
            let said = match picked.as_slice() {
                [one] => format!("Added {}", one.name),
                many => format!("Added {} people", many.len()),
            };
            Toast::new(said).success().show(cx);
            rooms(cx).update(cx, |rooms, cx| {
                if let Some(members) = rooms.members.get_mut(&id) {
                    members.extend(picked);
                }
                rooms.refresh(cx);
                cx.notify();
            });
            cx.emit(DismissEvent);
        });
    }
}

impl Render for AddPeople {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (room, count) = (&self.room, self.people.read(cx).picked.len());
        let dm = room.kind == RoomKind::Dm;
        let gated = room.teamspace_id.is_some() || room.min_role.as_ref() == "admin";
        let title = match dm {
            true => format!("Start a group with {}", room.label()),
            false => format!("Add people to {}", room.title()),
        };
        let about = match room.kind {
            RoomKind::Dm => {
                Some("Your direct message stays just the two of you; this starts a new group.")
            }
            RoomKind::Channel if gated => {
                Some("Only people who pass the channel’s rules can be added.")
            }
            RoomKind::Group => Some("They’ll see the whole conversation so far."),
            RoomKind::Channel => None,
        };
        let name = (dm && count > 0)
            .then(|| motion::fade_in(div().child(TextInput::new(&self.name)), "group-name", cx));
        DialogFrame::new(title)
            .when_some(about, |frame, about| frame.description(about))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .child(self.people.clone())
                    .children(name),
            )
            .footer(cancel(cx))
            .footer(
                Button::new("add", if dm { "Start group" } else { "Add" })
                    .kind(ButtonKind::Primary)
                    .disabled(count == 0)
                    .busy(self.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.add(cx))),
            )
    }
}

pub(super) struct NewChannel {
    name: Entity<InputState>,
    topic: Entity<InputState>,
    gates: Gates,
    busy: bool,
}

impl EventEmitter<DismissEvent> for NewChannel {}

impl Focusable for NewChannel {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.focus_handle(cx)
    }
}

impl NewChannel {
    pub fn new(category: Option<Arc<str>>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let name = field("e.g. launch-plans", "", 80, window, cx);
        cx.subscribe(&name, |this, name, event, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) && !name.read(cx).is_composing() {
                this.create(cx);
            }
        })
        .detach();
        let rooms = rooms(cx);
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        Self {
            name,
            topic: field("What’s it for?", "", 250, window, cx),
            gates: Gates { category, ..Default::default() },
            busy: false,
        }
    }

    fn create(&mut self, cx: &mut Context<Self>) {
        let name = slug(&text(&self.name, cx));
        if name.is_empty() || self.busy {
            return;
        }
        let topic = Some(text(&self.topic, cx)).filter(|topic| !topic.is_empty());
        let mut body = json!({ "kind": "channel", "name": name, "topic": topic });
        self.gates.write(&mut body);
        self.busy = true;
        let reply = store(cx).read(cx).client.create_room(&body);
        answer(reply, cx, |this, room, cx| {
            this.busy = false;
            if let Some(room) = room {
                enter(room, cx);
                cx.emit(DismissEvent);
            }
        });
        cx.notify();
    }
}

impl Render for NewChannel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let typed = text(&self.name, cx);
        let becomes = slug(&typed);
        let hint = (!typed.is_empty() && becomes != typed).then(|| {
            let name = if becomes.is_empty() { "…" } else { &becomes };
            small(format!("Will be #{name}"), cx)
        });
        let this = cx.weak_entity();
        let gates = self.gates.clone().draw(
            Rc::new(move |gates, _, cx| {
                let _ = this.update(cx, |this, cx| {
                    this.gates = gates;
                    cx.notify();
                });
            }),
            cx,
        );
        DialogFrame::new("New channel")
            .description("Channels are where a team talks about one thing, out in the open.")
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .child(
                        named(
                            label("Name", false, cx),
                            TextInput::new(&self.name)
                                .icon(if self.gates.private { "Lock" } else { "Hash" }),
                        )
                        .children(hint),
                    )
                    .child(named(label("Topic", true, cx), TextInput::new(&self.topic)))
                    .children(gates),
            )
            .footer(cancel(cx))
            .footer(
                Button::new("create", "Create channel")
                    .kind(ButtonKind::Primary)
                    .disabled(becomes.is_empty())
                    .busy(self.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.create(cx))),
            )
    }
}
