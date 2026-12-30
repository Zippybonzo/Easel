//! One conversation's settings: how much it says, its name and rules, and leaving it.

use super::gates::{Gates, slug};
use super::{answer, field, holds, label, named, small, text};
use crate::bits::plural;
use crate::rooms::rooms;
use gpui_kit::base::input::{InputEvent, InputState, TextareaState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    IntoElement, ParentElement, Render, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_core::{Route, go, store};
use phoenix_model::{Notify, Room, RoomKind};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Confirm, DialogFrame, Segments, TextArea, TextInput,
    Toast,
};
use serde_json::{Value, json};
use std::rc::Rc;

const TOPIC_MAX: usize = 250;

pub(super) struct Settings {
    /// As it was when this opened, so what's being typed isn't lost to a new message.
    room: Room,
    name: Entity<InputState>,
    topic: Entity<TextareaState>,
    gates: Gates,
    busy: bool,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Settings {}

impl Focusable for Settings {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Settings {
    pub fn new(room: Room, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let hint = match room.kind {
            RoomKind::Group => "Name this group",
            _ => "channel-name",
        };
        let name = field(hint, room.name.as_deref().unwrap_or_default(), 80, window, cx);
        let was = room.topic.as_deref().unwrap_or_default().to_string();
        let topic = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(2, 5)
                .placeholder("What’s it for?")
                .default_value(was)
        });
        cx.subscribe_in(&topic, window, |_, topic, event, window, cx| {
            if matches!(event, InputEvent::Change) {
                let text = topic.read(cx).value();
                if text.chars().count() > TOPIC_MAX {
                    let text: String = text.chars().take(TOPIC_MAX).collect();
                    topic.update(cx, |topic, cx| topic.set_value(text, window, cx));
                }
                cx.notify();
            }
        })
        .detach();
        let rooms = rooms(cx);
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        let gates = Gates::of(&room);
        Self { room, name, topic, gates, busy: false, focus: cx.focus_handle() }
    }

    fn editable(&self) -> bool {
        match self.room.kind {
            RoomKind::Channel => self.room.can_manage,
            RoomKind::Group => true,
            RoomKind::Dm => false,
        }
    }

    /// What the form says now, or none where it's empty.
    fn typed(&self, cx: &App) -> (Option<String>, Option<String>) {
        let name = text(&self.name, cx);
        let topic = self.topic.read(cx).value().trim().to_string();
        let some = |text: String| (!text.is_empty()).then_some(text);
        (some(name), some(topic))
    }

    fn changed(&self, cx: &App) -> bool {
        let (name, topic) = self.typed(cx);
        name.as_deref() != self.room.name.as_deref().filter(|name| !name.is_empty())
            || topic.as_deref() != self.room.topic.as_deref().filter(|topic| !topic.is_empty())
            || self.gates != Gates::of(&self.room)
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let (name, topic) = self.typed(cx);
        let mut patch = json!({ "topic": topic });
        if self.room.kind == RoomKind::Channel {
            patch["name"] = slug(name.as_deref().unwrap_or_default()).into();
            self.gates.write(&mut patch);
        } else {
            patch["name"] = json!(name);
        }
        self.busy = true;
        let reply = store(cx).read(cx).client.change_room(&self.room.id, &patch);
        answer(reply, cx, |this, room, cx| {
            this.busy = false;
            if let Some(room) = room {
                rooms(cx).update(cx, |rooms, cx| rooms.put(room, cx));
                Toast::new("Saved").success().show(cx);
                cx.emit(DismissEvent);
            }
        });
    }

    fn set_notify(&mut self, notify: Notify, cx: &mut Context<Self>) {
        let was = self.notify(cx);
        let id = self.room.id.clone();
        rooms(cx).update(cx, |rooms, cx| rooms.patch(&id, |room| room.notify = notify, cx));
        let reply = store(cx).read(cx).client.set_room_notify(&id, notify);
        answer(reply, cx, move |_, done, cx| {
            if done.is_none() {
                rooms(cx).update(cx, |rooms, cx| rooms.patch(&id, |room| room.notify = was, cx));
            }
        });
    }

    fn notify(&self, cx: &mut Context<Self>) -> Notify {
        let rooms = rooms(cx);
        rooms.read(cx).room(&self.room.id).map_or(self.room.notify, |room| room.notify)
    }

    /// Gone, once the server agrees: off the list, and off the screen if it's there.
    fn part(&mut self, archive: bool, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let id = self.room.id.clone();
        let reply: phoenix_client::Reply<Value> = match archive {
            true => client.archive_room(&id),
            false => client.leave_room(&id),
        };
        answer(reply, cx, move |this, done, cx| {
            if done.is_none() {
                return;
            }
            if archive {
                Toast::new(format!("Archived {}", this.room.title())).show(cx);
            }
            rooms(cx).update(cx, |rooms, cx| {
                rooms.drop_room(&id, cx);
                rooms.refresh(cx);
            });
            go(Route::Chat(None), cx);
            cx.emit(DismissEvent);
        });
    }

    fn leave(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let again = match (self.room.kind, self.room.is_private()) {
            // It comes back with the next message, so there's nothing to ask.
            (RoomKind::Dm, _) => return self.part(false, cx),
            (RoomKind::Channel, false) => "You can join again whenever you like.",
            _ => "You’ll need someone to add you back.",
        };
        let what = match self.room.kind {
            RoomKind::Channel => self.room.title(),
            _ => "this group".into(),
        };
        let this = cx.weak_entity();
        Confirm::new(format!("Leave {what}?")).detail(again).action("Leave").ask(
            window,
            cx,
            move |_, cx| drop(this.update(cx, |this, cx| this.part(false, cx))),
        );
    }

    fn archive(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let this = cx.weak_entity();
        Confirm::new(format!("Archive {}?", self.room.title()))
            .detail(
                "Nobody can post in it any more, and it leaves everyone’s sidebar. Its messages \
                 are kept.",
            )
            .action("Archive")
            .ask(window, cx, move |_, cx| drop(this.update(cx, |this, cx| this.part(true, cx))));
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let (editable, channel) = (self.editable(), self.room.kind == RoomKind::Channel);
        let notify = self.notify(cx);
        let room = &self.room;
        let count = room.member_count as u64;
        let about = match room.kind {
            RoomKind::Channel => format!(
                "{} channel · {}",
                if room.is_private() { "Private" } else { "Public" },
                plural(count, "member", "members")
            ),
            RoomKind::Group => format!("Group · {}", plural(count, "person", "people")),
            RoomKind::Dm => "Direct message".into(),
        };
        let mut body = div().flex().flex_col().gap(px(16.));
        if room.joined {
            let (value, says) = match notify {
                Notify::All => ("all", "Unread counts and a ping when you’re mentioned."),
                Notify::Mentions => ("mentions", "Only mentions and replies to you stand out."),
                Notify::None => ("none", "No badges or pings from here at all."),
            };
            let this = cx.weak_entity();
            let pick = Segments::new(
                "notify",
                value,
                [("all", "Everything"), ("mentions", "Mentions"), ("none", "Muted")]
                    .map(|(value, label)| Choice::new(value, label)),
            )
            .on_change(move |value, _, cx| {
                let notify = match value.as_ref() {
                    "all" => Notify::All,
                    "mentions" => Notify::Mentions,
                    _ => Notify::None,
                };
                let _ = this.update(cx, |this, cx| this.set_notify(notify, cx));
            });
            body = body.child(
                named(label("Notifications", false, cx), pick)
                    .child(small(says, cx).text_color(theme.text_secondary)),
            );
        }
        if editable {
            body = body
                .child(named(label("Name", false, cx), TextInput::new(&self.name)))
                .child(named(label("Topic", false, cx), TextArea::new(&self.topic)));
            if channel {
                let this = cx.weak_entity();
                let change = Rc::new(move |gates, _: &mut Window, cx: &mut App| {
                    let _ = this.update(cx, |this, cx| {
                        this.gates = gates;
                        cx.notify();
                    });
                });
                body = body.children(self.gates.clone().draw(change, cx));
            }
        } else if let Some(topic) = &room.topic {
            body = body.child(div().text_color(theme.text_secondary).child(topic.to_string()));
        }
        let (joined, runs_it) = (self.room.joined, channel && self.room.can_manage);
        let leave = match self.room.kind {
            RoomKind::Dm => "Close conversation",
            RoomKind::Channel => "Leave channel",
            RoomKind::Group => "Leave group",
        };
        let body = body.when(joined || runs_it, |body| {
            body.child(
                div()
                    .pt(px(12.))
                    .border_t_1()
                    .border_color(theme.border)
                    .flex()
                    .flex_col()
                    .items_start()
                    .gap(px(4.))
                    .when(joined, |foot| {
                        foot.child(
                            Button::new("leave", leave)
                                .kind(ButtonKind::Danger)
                                .small()
                                .icon("LogOut")
                                .on_click(
                                    cx.listener(|this, _, window, cx| this.leave(window, cx)),
                                ),
                        )
                    })
                    .when(runs_it, |foot| {
                        foot.child(
                            Button::new("archive", "Archive channel")
                                .kind(ButtonKind::Danger)
                                .small()
                                .icon("Archive")
                                .on_click(
                                    cx.listener(|this, _, window, cx| this.archive(window, cx)),
                                ),
                        )
                    }),
            )
        });
        let changed = self.changed(cx);
        let frame = DialogFrame::new(self.room.title()).description(about).child(body).when(
            editable,
            |frame| {
                frame
                    .footer(
                        Button::new("cancel", "Cancel")
                            .kind(ButtonKind::Subtle)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
                    )
                    .footer(
                        Button::new("save", "Save")
                            .kind(ButtonKind::Primary)
                            .disabled(!changed)
                            .busy(self.busy)
                            .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
                    )
            },
        );
        holds(&self.focus).child(frame)
    }
}
