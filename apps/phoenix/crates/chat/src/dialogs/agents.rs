//! Which agents answer in a conversation.

use super::answer;
use super::people::{note, pick_row};
use crate::bits::{agent_avatar, badge};
use crate::rooms::rooms;
use gpui_kit::{
    App, AsyncApp, Context, DismissEvent, EventEmitter, FocusHandle, Focusable, FontWeight,
    IntoElement, ParentElement, Render, SharedString, Styled, Window, div, px,
};
use phoenix_core::store;
use phoenix_model::{ChatAgent, Directory, Room, RoomKind};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, DialogFrame};
use std::sync::Arc;

pub(super) struct Agents {
    room: Room,
    all: Option<Vec<ChatAgent>>,
    here: Vec<ChatAgent>,
    failed: bool,
    busy: Option<Arc<str>>,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Agents {}

impl Focusable for Agents {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Agents {
    pub fn new(room: Room, cx: &mut Context<Self>) -> Self {
        let known = rooms(cx);
        let known = known.read(cx);
        let here = room.agents.iter().filter_map(|id| known.agent(id)).cloned().collect();
        let mut this =
            Self { room, all: None, here, failed: false, busy: None, focus: cx.focus_handle() };
        this.load(cx);
        this
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let (all, here) = (client.chat_agents(), client.room_agents(&self.room.id));
        self.failed = false;
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = futures::future::try_join(all, here).await;
            let _ = this.update(cx, |this, cx| {
                match found {
                    Ok((all, here)) => {
                        let agents = all.iter().chain(&here);
                        let agents = agents.map(|one| (one.id.clone(), one.clone())).collect();
                        rooms(cx).update(cx, |rooms, cx| {
                            rooms.learn(Directory { agents, ..Default::default() }, cx);
                        });
                        (this.all, this.here) = (Some(all), here);
                    }
                    Err(_) => this.failed = true,
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn set(&mut self, agent: Arc<str>, here: bool, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.set_room_agent(&self.room.id, &agent, here);
        self.busy = Some(agent);
        answer(reply, cx, |this, agents, cx| {
            this.busy = None;
            let Some(agents) = agents else { return };
            let ids = agents.iter().map(|agent| agent.id.clone()).collect();
            rooms(cx).update(cx, |rooms, cx| {
                rooms.patch(&this.room.id, |room| room.agents = ids, cx);
            });
            this.here = agents;
        });
        cx.notify();
    }

    fn row(&self, agent: &ChatAgent, here: bool, can: bool, cx: &Context<Self>) -> gpui_kit::Div {
        let id = agent.id.clone();
        let button = Button::new(SharedString::from(format!("set-{id}")), match here {
            true => "Remove",
            false => "Bring in",
        });
        let button = match here {
            true => button.kind(ButtonKind::Subtle),
            false => button.icon("Sparkles"),
        };
        let button = button
            .small()
            .busy(self.busy.as_ref() == Some(&id))
            .on_click(cx.listener(move |this, _, _, cx| this.set(id.clone(), !here, cx)));
        let says = match here {
            true => format!("Here · ask with @{}", agent.name),
            false => "Not in this conversation".into(),
        };
        pick_row()
            .child(agent_avatar(agent, px(28.)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .line_height(px(21.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(div().min_w_0().truncate().child(agent.name.to_string()))
                            .child(badge("Agent", cx)),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(cx.theme().text_secondary)
                            .child(says),
                    ),
            )
            .children(can.then_some(button))
    }
}

impl Render for Agents {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let channel = self.room.kind == RoomKind::Channel;
        let can = if channel { self.room.can_manage } else { self.room.joined };
        let mut body = div().mx(px(-8.)).flex().flex_col().gap(px(4.));
        for agent in &self.here {
            body = body.child(self.row(agent, true, can, cx));
        }
        match &self.all {
            None if self.failed => {
                body = body.child(
                    note("Couldn’t load agents.", cx)
                        .flex()
                        .items_center()
                        .gap(px(12.))
                        .child(Button::new("again", "Try again").small().on_click(cx.listener(
                            |this, _, _, cx| {
                                this.load(cx);
                                cx.notify();
                            },
                        ))),
                );
            }
            None => body = body.child(note("Loading agents…", cx)),
            Some(all) => {
                let rest: Vec<_> =
                    all.iter().filter(|a| !self.here.iter().any(|h| h.id == a.id)).collect();
                if self.here.is_empty() && rest.is_empty() {
                    let words = "No agents are available to you here. Easel Agent and custom \
                                 agents appear once AI is on for this workspace.";
                    body = body.child(
                        note(words, cx).p(px(16.)).text_center().text_color(theme.text_secondary),
                    );
                }
                if can && !rest.is_empty() {
                    if !self.here.is_empty() {
                        body = body.child(div().my(px(4.)).h(px(1.)).bg(theme.border));
                    }
                    for agent in rest {
                        body = body.child(self.row(agent, false, true, cx));
                    }
                }
            }
        }
        if !can && channel {
            let words = "The channel’s owners and workspace admins choose which agents are here.";
            body = body.child(super::small(words, cx).px(px(8.)).pt(px(8.)));
        }
        super::holds(&self.focus).child(
            DialogFrame::new("Agents in this conversation")
                .description(
                    "Mention an agent, or reply to one, to ask it something. It answers in the \
                     conversation, using only what the asker can see.",
                )
                .child(body),
        )
    }
}
