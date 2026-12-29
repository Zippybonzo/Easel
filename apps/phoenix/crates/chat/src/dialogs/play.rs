//! Challenging someone to a game of chess.

use super::{answer, label, named, small};
use crate::chess::CLOCKS;
use crate::rooms::{RoomsEvent, rooms};
use gpui_kit::{
    App, Context, DismissEvent, EventEmitter, FocusHandle, Focusable, IntoElement, ParentElement,
    Render, SharedString, Styled, Window, div, px,
};
use phoenix_core::store;
use phoenix_model::{ChatPerson, Room, RoomKind};
use phoenix_ui::{Button, ButtonKind, Choice, DialogFrame, Segments, Select, Switch};
use serde_json::json;

const ANYONE: &str = "";

pub(super) struct Play {
    room: Room,
    /// Everyone else in the channel. A direct message only has one.
    people: Vec<ChatPerson>,
    opponent: SharedString,
    side: SharedString,
    clock: SharedString,
    rated: bool,
    busy: bool,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Play {}

impl Focusable for Play {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Play {
    pub fn new(room: Room, cx: &mut Context<Self>) -> Self {
        let rooms = rooms(cx);
        let me = rooms.read(cx).me().clone();
        let known = rooms.read(cx).members.get(&room.id);
        let others = move |people: Vec<ChatPerson>| -> Vec<ChatPerson> {
            people.into_iter().filter(|person| person.id != me).collect()
        };
        let people = others(known.cloned().unwrap_or_else(|| room.members.clone()));
        if room.kind != RoomKind::Dm {
            let reply = store(cx).read(cx).client.room_members(&room.id);
            answer(reply, cx, move |this: &mut Self, people, _| {
                if let Some(people) = people {
                    this.people = others(people);
                }
            });
        }
        let dm = room.kind == RoomKind::Dm;
        let opponent = people.first().filter(|_| dm).map(|one| one.id.to_string().into());
        Self {
            room,
            people,
            opponent: opponent.unwrap_or(ANYONE.into()),
            side: "random".into(),
            clock: "3d".into(),
            rated: true,
            busy: false,
            focus: cx.focus_handle(),
        }
    }

    fn start(&mut self, cx: &mut Context<Self>) {
        self.busy = true;
        let opponent = Some(self.opponent.as_ref()).filter(|id| *id != ANYONE);
        let challenge = json!({
            "opponentId": opponent,
            "color": self.side.as_ref(),
            "rated": self.rated,
            "clock": self.clock.as_ref(),
        });
        let reply = store(cx).read(cx).client.start_chess(&self.room.id, &challenge);
        answer(reply, cx, |this, sent, cx| {
            this.busy = false;
            if let Some(sent) = sent {
                rooms(cx).update(cx, |rooms, cx| {
                    if let Some(game) = &sent.game {
                        rooms.games.insert(game.id.clone(), (**game).clone());
                    }
                    cx.emit(RoomsEvent::Started(Box::new(sent)));
                });
                cx.emit(DismissEvent);
            }
        });
        cx.notify();
    }
}

impl Render for Play {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let dm = self.room.kind == RoomKind::Dm;
        let this = cx.weak_entity();
        let set = move |change: fn(&mut Self, SharedString)| {
            let this = this.clone();
            move |value: SharedString, _: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| {
                    change(this, value);
                    cx.notify();
                });
            }
        };
        let opponent = (!dm).then(|| {
            let people = self.people.iter();
            let people =
                people.map(|one| Choice::new(one.id.to_string(), one.name.to_string()));
            let choices = [Choice::new(ANYONE, "Anyone in this channel")].into_iter().chain(people);
            let select = Select::new("opponent", "Opponent", self.opponent.clone(), choices)
                .boxed()
                .on_change(set(|this, to| this.opponent = to));
            named(label("Opponent", false, cx), select)
        });
        let sides =
            [("random", "Random"), ("white", "White"), ("black", "Black")];
        let sides = sides.map(|(id, name)| Choice::new(id, name));
        let sides = Segments::new("side", self.side.clone(), sides)
            .on_change(set(|this, to| this.side = to));
        let clocks = CLOCKS.map(|(id, words, _)| Choice::new(id, words));
        let clock = Select::new("clock", "Time control", self.clock.clone(), clocks)
            .boxed()
            .on_change(set(|this, to| this.clock = to));
        let clock_says = match self.clock.as_ref() {
            "none" => "No clock. A game nobody moves in for two weeks is called off.",
            daily if daily.ends_with('d') => {
                "Everyone gets this long for each move, so you can play whenever you like. You’ll \
                 get a nudge on your turn."
            }
            _ => "Each side has this much time in total, and the clock only runs on their turn.",
        };
        let weak = cx.weak_entity();
        let rated = Switch::new("rated", "Rated", self.rated).on_change(move |on, _, cx| {
            let _ = weak.update(cx, |this, cx| {
                this.rated = on;
                cx.notify();
            });
        });
        let rated = div()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(16.))
            .child(div().child(label("Rated", false, cx)).child(small(
                match self.rated {
                    true => "The result moves both ratings.",
                    false => "Just for fun. Ratings stay put.",
                },
                cx,
            )))
            .child(rated);
        let who = self.people.first().filter(|_| dm).map(|one| one.name.clone());
        let description = match dm {
            true => format!(
                "Challenge {} to a game right here.",
                who.as_deref().unwrap_or("them")
            ),
            false => "Challenge someone, or leave it open for anyone. Everyone in the channel can \
                      watch."
                .into(),
        };
        let body = div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .children(opponent)
            .child(named(label("You play", false, cx), sides))
            .child(named(label("Time", false, cx), clock).child(small(clock_says, cx)))
            .child(rated);
        let open = !dm && self.opponent == ANYONE;
        super::holds(&self.focus).child(
            DialogFrame::new("Play chess")
                .description(description)
                .child(body)
                .footer(
                    Button::new("cancel", "Cancel")
                        .kind(ButtonKind::Subtle)
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
                )
                .footer(
                    Button::new("start", if open { "Open challenge" } else { "Send challenge" })
                        .kind(ButtonKind::Primary)
                        .busy(self.busy)
                        .on_click(cx.listener(|this, _, _, cx| this.start(cx))),
                ),
        )
    }
}
