//! Writing an email, with the page editor's small form. Drafts aren't saved yet, so leaving
//! asks first.

use crate::desk::Desk;
use crate::types::{Account, Message, Person};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AppContext, AsyncApp, Context, Entity, EventEmitter, FontWeight, InteractiveElement,
    IntoElement, KeyDownEvent, ParentElement, Render, SharedString, StatefulInteractiveElement,
    Styled, Subscription, Window, div, px,
};
use phoenix_editor::{Compact, Editor, NoHost};
use phoenix_model::database::Id;
use phoenix_ui::{ActiveTheme, Button, ButtonKind, Choice, Confirm, Select, TextInput, Toast};
use reqwest::Method;
use serde_json::{Value, json};
use std::rc::Rc;

/// What the slash menu offers: what an email can carry.
const BLOCKS: &[&str] = &[
    "text", "heading1", "heading2", "heading3", "bullet", "numbered", "todo", "quote", "code",
    "divider", "table",
];

pub enum ComposeEvent {
    Closed,
}

/// What a reply answers.
pub struct Answering<'a> {
    pub message: &'a Message,
    pub thread: &'a Id,
    pub account: &'a Id,
    pub all: bool,
}

pub struct Compose {
    desk: Entity<Desk>,
    from: Option<Id>,
    reply: Option<(Id, Id)>,
    to: Entity<InputState>,
    cc: Entity<InputState>,
    subject: Entity<InputState>,
    body: Entity<Editor>,
    /// The body as it started, to know whether anything would be lost.
    blank: Value,
    sending: bool,
    _entered: Subscription,
}

impl EventEmitter<ComposeEvent> for Compose {}

impl Compose {
    pub fn new(
        desk: Entity<Desk>,
        answering: Option<Answering>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let boot = desk.read(cx).boot(cx);
        let senders: Vec<&Account> = boot.iter().flat_map(|boot| boot.senders()).collect();
        let wanted =
            answering.as_ref().map(|a| a.account.clone()).or_else(|| desk.read(cx).source.clone());
        let from = wanted
            .filter(|id| senders.iter().any(|account| account.id == *id))
            .or_else(|| senders.first().map(|account| account.id.clone()));
        let (mut to, mut cc, mut subject, mut reply) =
            (Vec::new(), Vec::new(), String::new(), None);
        if let Some(answering) = &answering {
            let message = answering.message;
            let mine = |p: &Person| boot.as_ref().is_some_and(|b| b.is_mine(&p.address));
            to = if message.outgoing { message.to.clone() } else { vec![message.from.clone()] };
            if answering.all {
                let others = message.to.iter().chain(&message.cc);
                let fresh = |p: &&Person| !mine(p) && !to.iter().any(|t| t.address == p.address);
                cc = others.filter(fresh).cloned().collect();
            }
            subject = if message.subject.to_lowercase().starts_with("re:") {
                message.subject.to_string()
            } else {
                format!("Re: {}", message.subject)
            };
            reply = Some((answering.thread.clone(), message.id.clone()));
        }
        let mut field = |value: String, hint: &'static str, cx: &mut Context<Self>| {
            cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(value))
        };
        let to = field(written(&to), "To", cx);
        let cc = field(written(&cc), "Cc", cx);
        let subject = field(subject, "Subject", cx);
        let body = cx.new(|cx| {
            let compact = Compact { placeholder: "Write your email…", blocks: BLOCKS };
            Editor::from_blocks(Rc::new(NoHost), &Value::Null, compact, window, cx)
        });
        let blank = body.read(cx).blocks_json();
        let first = if reply.is_some() { None } else { Some(to.clone()) };
        match first {
            Some(to) => to.update(cx, |state, cx| state.focus(window, cx)),
            None => body.update(cx, |editor, cx| editor.focus_start(window, cx)),
        }
        // Enter in the subject goes on into the letter.
        let entered = cx.subscribe_in(&subject, window, |this, _, event, window, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.body.update(cx, |body, cx| body.focus_start(window, cx));
            }
        });
        Self { _entered: entered, desk, from, reply, to, cc, subject, body, blank, sending: false }
    }

    /// Closes it, asking first if something would be lost.
    pub fn close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.body.read(cx).blocks_json() == self.blank {
            return cx.emit(ComposeEvent::Closed);
        }
        let this = cx.entity();
        Confirm::new("Discard this email?")
            .detail("Drafts aren’t saved in Phoenix yet.")
            .action("Discard")
            .ask(window, cx, move |_, cx| {
                this.update(cx, |_, cx| cx.emit(ComposeEvent::Closed));
            });
    }

    fn send(&mut self, cx: &mut Context<Self>) {
        if self.sending {
            return;
        }
        let parsed = people(&self.to.read(cx).value())
            .and_then(|to| Ok((to, people(&self.cc.read(cx).value())?)));
        let (to, cc) = match parsed {
            Ok((to, cc)) if !to.is_empty() => (to, cc),
            Ok(_) => return Toast::new("Say who it’s to.").error().show(cx),
            Err(bad) => {
                let words = format!("“{bad}” isn’t an email address.");
                return Toast::new(words).error().show(cx);
            }
        };
        let Some(from) = self.from.clone() else {
            return Toast::new("Connect an inbox to send from.").error().show(cx);
        };
        let body = json!({
            "accountId": from,
            "to": to,
            "cc": cc,
            "subject": self.subject.read(cx).value().trim(),
            "blocks": self.body.read(cx).blocks_json(),
            "threadId": self.reply.as_ref().map(|(thread, _)| thread),
            "replyToMessageId": self.reply.as_ref().map(|(_, message)| message),
        });
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        self.sending = true;
        cx.notify();
        let reply = client.send::<Value>(Method::POST, "/api/mail/send", &body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let sent = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.sending = false;
                match sent {
                    Ok(_) => {
                        Toast::new("Sent").success().show(cx);
                        mailbox.update(cx, |mailbox, cx| mailbox.refresh_soon(cx));
                        cx.emit(ComposeEvent::Closed);
                    }
                    Err(error) => {
                        let why = crate::mailbox::why(&error, "Couldn’t send it. Try again.");
                        Toast::new(why).error().show(cx);
                        cx.notify();
                    }
                }
            });
        })
        .detach();
    }
}

fn written(people: &[Person]) -> String {
    people.iter().map(|p| p.address.to_string()).collect::<Vec<_>>().join(", ")
}

/// Addresses as typed, with or without a name. The first that isn't one is the error.
fn people(text: &str) -> Result<Vec<Person>, String> {
    let parts = text.split([',', ';']).map(str::trim).filter(|part| !part.is_empty());
    parts
        .map(|part| {
            let (name, address) = match part.split_once('<') {
                Some((name, rest)) => (name.trim().trim_matches('"'), rest.trim_end_matches('>')),
                None => ("", part),
            };
            let address = address.trim();
            let fine = address
                .split_once('@')
                .is_some_and(|(who, domain)| !who.is_empty() && domain.contains('.'))
                && !address.contains(char::is_whitespace);
            if !fine {
                return Err(part.to_string());
            }
            let name = Some(name).filter(|name| !name.is_empty()).map(Into::into);
            Ok(Person { address: address.into(), name })
        })
        .collect()
}

impl Render for Compose {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let border = theme.border;
        let boot = self.desk.read(cx).boot(cx);
        let choices: Vec<Choice> = boot
            .iter()
            .flat_map(|boot| boot.senders())
            .map(|account| Choice::new(account.id.to_string(), account.address.to_string()))
            .collect();
        let from: SharedString = self.from.as_deref().unwrap_or_default().to_string().into();
        let this = cx.entity();
        let select = Select::new("from", "From", from, choices).on_change(move |value, _, cx| {
            this.update(cx, |this, cx| {
                this.from = Some(value.to_string().into());
                cx.notify();
            });
        });
        div()
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                let keys = &event.keystroke;
                if keys.key == "enter" && (keys.modifiers.platform || keys.modifiers.control) {
                    cx.stop_propagation();
                    this.send(cx);
                }
            }))
            .size_full()
            .flex()
            .flex_col()
            .gap(px(8.))
            .px(px(24.))
            .py(px(16.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .pb(px(8.))
                    .border_b_1()
                    .border_color(border)
                    .child(div().font_weight(FontWeight::SEMIBOLD).child(if self.reply.is_some() {
                        "Reply"
                    } else {
                        "New email"
                    }))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .text_size(px(13.))
                            .text_color(faint)
                            .child(select),
                    ),
            )
            .child(TextInput::new(&self.to))
            .child(TextInput::new(&self.cc))
            .child(TextInput::new(&self.subject))
            .child(
                div()
                    .id("compose-body")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .py(px(4.))
                    .child(self.body.clone()),
            )
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .child(
                        Button::new("send", "Send")
                            .kind(ButtonKind::Primary)
                            .busy(self.sending)
                            .on_click(cx.listener(|this, _, _, cx| this.send(cx))),
                    )
                    .child(
                        Button::new("discard", "Discard")
                            .kind(ButtonKind::Subtle)
                            .on_click(cx.listener(|this, _, window, cx| this.close(window, cx))),
                    ),
            )
    }
}
