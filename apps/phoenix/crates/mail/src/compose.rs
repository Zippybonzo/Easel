//! Writing an email, with the page editor's small form. What's written is saved as a draft as it
//! goes, and leaving it keeps it.

use crate::desk::Desk;
use crate::types::{Account, Draft, DraftInput, Message, Person, SentFile};
use futures::FutureExt;
use futures::future::{LocalBoxFuture, Shared};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, AsyncApp, Context, Entity, EventEmitter, FontWeight, InteractiveElement,
    IntoElement, KeyDownEvent, ParentElement, Render, SharedString, StatefulInteractiveElement,
    Styled, Subscription, Task, Window, div, prelude::FluentBuilder, px,
};
use phoenix_editor::{Compact, Editor, NoHost};
use phoenix_model::database::Id;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Confirm, Menu, Place, Select, Spot, TextInput, Toast,
};
use reqwest::Method;
use serde_json::{Value, json};
use std::rc::Rc;
use std::time::Duration;

/// What the slash menu offers: what an email can carry.
const BLOCKS: &[&str] = &[
    "text", "heading1", "heading2", "heading3", "bullet", "numbered", "todo", "quote", "code",
    "divider", "table",
];
/// How long after the last change a draft is saved.
const AUTOSAVE: Duration = Duration::from_millis(1500);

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

pub enum Start<'a> {
    New,
    Reply(Answering<'a>),
    Draft(Box<Draft>),
}

/// A save on its way, which the next thing done to the draft waits for.
type Saving = Shared<LocalBoxFuture<'static, ()>>;

pub struct Compose {
    desk: Entity<Desk>,
    pub draft: Id,
    /// Whether the server has it, or is about to.
    saved: bool,
    /// What the server has, or what this started as: anything else is worth saving.
    kept: DraftInput,
    saving: Option<Saving>,
    later: Task<()>,
    /// Sent or thrown away: nothing more to save.
    done: bool,
    from: Option<Id>,
    thread: Option<Id>,
    answers: Option<Id>,
    to: Entity<InputState>,
    cc: Entity<InputState>,
    bcc: Entity<InputState>,
    with_bcc: bool,
    subject: Entity<InputState>,
    body: Entity<Editor>,
    files: Vec<SentFile>,
    /// When it's set to go by itself, and what went wrong if it tried and couldn't.
    send_at: Option<SharedString>,
    send_state: Option<SharedString>,
    send_error: Option<SharedString>,
    sending: bool,
    snippets: Spot,
    _watch: Vec<Subscription>,
}

impl EventEmitter<ComposeEvent> for Compose {}

impl Compose {
    pub fn new(
        desk: Entity<Desk>,
        start: Start,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let boot = desk.read(cx).boot(cx);
        let senders: Vec<&Account> = boot.iter().flat_map(|boot| boot.senders()).collect();
        let wanted = match &start {
            Start::Reply(answering) => Some(answering.account.clone()),
            Start::Draft(draft) => draft.account_id.clone(),
            Start::New => desk.read(cx).source.clone(),
        };
        let account = wanted
            .and_then(|id| senders.iter().find(|account| account.id == id))
            .or_else(|| senders.first())
            .copied();
        let from = account.map(|account| account.id.clone());
        // A signature is part of the letter, so it can be changed like the rest of it.
        let signed = || match account.and_then(|account| account.signature.as_deref()) {
            Some(signature) if !signature.is_empty() => {
                let mut blocks = vec![json!({ "type": "paragraph" }); 2];
                blocks.extend_from_slice(signature);
                Value::Array(blocks)
            }
            _ => Value::Null,
        };

        let resumed = matches!(start, Start::Draft(_));
        let (mut to, mut cc, mut bcc) = (Vec::new(), Vec::new(), Vec::new());
        let (mut subject, mut thread, mut answers) = (String::new(), None, None);
        let (mut files, mut send_at, mut send_state, mut send_error) =
            (Vec::new(), None, None, None);
        let (draft, blocks) = match start {
            Start::New => (phoenix_core::new_id().into(), signed()),
            Start::Reply(answering) => {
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
                thread = Some(answering.thread.clone());
                answers = Some(message.id.clone());
                (phoenix_core::new_id().into(), signed())
            }
            Start::Draft(held) => {
                (to, cc, bcc) = (held.to, held.cc, held.bcc);
                subject = held.subject.to_string();
                (thread, answers, files) =
                    (held.thread_id, held.reply_to_message_id, held.attachments);
                send_at = held.send_at.map(|at| at.to_string().into());
                send_state = held.send_state.map(|state| state.to_string().into());
                send_error = held.send_error.map(|why| why.to_string().into());
                (held.id, Value::Array(held.blocks))
            }
        };

        let with_bcc = !bcc.is_empty();
        let mut field = |value: String, hint: &'static str, cx: &mut Context<Self>| {
            cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(value))
        };
        let to = field(written(&to), "To", cx);
        let cc = field(written(&cc), "Cc", cx);
        let bcc = field(written(&bcc), "Bcc", cx);
        let subject = field(subject, "Subject", cx);
        let body = cx.new(|cx| {
            let compact = Compact { placeholder: "Write your email…", blocks: BLOCKS };
            Editor::from_blocks(Rc::new(NoHost), &blocks, compact, window, cx)
        });
        if answers.is_some() || resumed {
            body.update(cx, |editor, cx| editor.focus_start(window, cx));
        } else {
            to.update(cx, |state, cx| state.focus(window, cx));
        }

        let mut watch = vec![
            // Enter in the subject goes on into the letter.
            cx.subscribe_in(&subject, window, |this, _, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.body.update(cx, |body, cx| body.focus_start(window, cx));
                }
            }),
            cx.observe(&body, |this, _, cx| this.touch(cx)),
            cx.on_release(|this, cx| this.save(cx)),
        ];
        for input in [&to, &cc, &bcc, &subject] {
            watch.push(cx.subscribe(input, |this, _, event, cx| {
                if let InputEvent::Change = event {
                    this.touch(cx);
                }
            }));
        }

        let mut this = Self {
            desk,
            draft,
            saved: resumed,
            kept: DraftInput::default(),
            saving: None,
            later: Task::ready(()),
            done: false,
            from,
            thread,
            answers,
            to,
            cc,
            bcc,
            with_bcc,
            subject,
            body,
            files,
            send_at,
            send_state,
            send_error,
            sending: false,
            snippets: Spot::default(),
            _watch: watch,
        };
        this.kept = this.input(cx);
        this
    }

    fn input(&self, cx: &App) -> DraftInput {
        // As typed, finished or not: a draft keeps a half-written address too.
        let people = |field: &Entity<InputState>| {
            let text = field.read(cx).value();
            parts(&text).map(|part| person(part).unwrap_or_else(|bad| bad)).collect()
        };
        DraftInput {
            account_id: self.from.clone(),
            thread_id: self.thread.clone(),
            reply_to_message_id: self.answers.clone(),
            to: people(&self.to),
            cc: people(&self.cc),
            bcc: people(&self.bcc),
            subject: self.subject.read(cx).value().to_string(),
            blocks: self.body.read(cx).blocks_json().as_array().cloned().unwrap_or_default(),
            attachments: self.files.clone(),
        }
    }

    fn touch(&mut self, cx: &mut Context<Self>) {
        if self.done {
            return;
        }
        self.later = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(AUTOSAVE).await;
            let _ = this.update(cx, |this, cx| this.save(cx));
        });
    }

    fn save(&mut self, cx: &mut App) {
        if self.done {
            return;
        }
        let input = self.input(cx);
        if input == self.kept {
            return;
        }
        let before = std::mem::replace(&mut self.kept, input.clone());
        self.saved = true;
        let held = Draft {
            id: self.draft.clone(),
            account_id: input.account_id.clone(),
            thread_id: input.thread_id.clone(),
            reply_to_message_id: input.reply_to_message_id.clone(),
            to: input.to.clone(),
            cc: input.cc.clone(),
            bcc: input.bcc.clone(),
            subject: input.subject.as_str().into(),
            blocks: input.blocks.clone(),
            attachments: input.attachments.clone(),
            ..Draft::default()
        };
        let mailbox = self.desk.read(cx).mailbox.clone();
        mailbox.update(cx, |mailbox, _| {
            mailbox.written.insert(held.id.clone(), held);
        });
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            self.kept = before;
            return;
        }
        let path = format!("/api/mail/drafts/{}", self.draft);
        let body = json!(input);
        self.after(cx, move || {
            async move {
                let done = client.send::<Value>(Method::PUT, &path, &body).await;
                done.err().map(|error| crate::mailbox::why(&error, "Couldn’t save the draft."))
            }
            .boxed_local()
        });
    }

    /// Does something to the draft once what's already on its way is done.
    fn after(
        &mut self,
        cx: &mut App,
        then: impl FnOnce() -> LocalBoxFuture<'static, Option<SharedString>> + 'static,
    ) {
        let before = self.saving.take();
        let mailbox = self.desk.read(cx).mailbox.clone();
        let (told, heard) = futures::channel::oneshot::channel::<()>();
        self.saving = Some(heard.map(|_| ()).boxed_local().shared());
        cx.spawn(async move |cx: &mut AsyncApp| {
            if let Some(before) = before {
                before.await;
            }
            let wrong = then().await;
            let _ = told.send(());
            cx.update(|cx| {
                if let Some(why) = wrong {
                    Toast::new(why).error().show(cx);
                }
                mailbox.update(cx, |mailbox, cx| mailbox.refresh_soon(cx));
            });
        })
        .detach();
    }

    /// Leaves it, keeping what was written.
    pub fn close(&mut self, cx: &mut Context<Self>) {
        if !self.done && self.input(cx) != self.kept {
            self.save(cx);
            Toast::new("Draft saved").show(cx);
        }
        self.done = true;
        cx.emit(ComposeEvent::Closed);
    }

    fn discard(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.saved && self.input(cx) == self.kept {
            self.done = true;
            return cx.emit(ComposeEvent::Closed);
        }
        let this = cx.entity();
        Confirm::new("Discard this email?").action("Discard").ask(window, cx, move |_, cx| {
            this.update(cx, |this, cx| this.throw_away(cx));
        });
    }

    fn throw_away(&mut self, cx: &mut Context<Self>) {
        self.done = true;
        self.later = Task::ready(());
        if self.saved {
            let mailbox = self.desk.read(cx).mailbox.clone();
            mailbox.update(cx, |mailbox, _| {
                mailbox.written.remove(&self.draft);
            });
            let client = mailbox.read(cx).client.clone();
            let path = format!("/api/mail/drafts/{}", self.draft);
            self.after(cx, move || {
                async move {
                    let done = client.send::<Value>(Method::DELETE, &path, &json!({})).await;
                    done.err()
                        .map(|error| crate::mailbox::why(&error, "Couldn’t discard the draft."))
                }
                .boxed_local()
            });
        }
        cx.emit(ComposeEvent::Closed);
    }

    /// Takes a scheduled email off its timer, so it's an ordinary draft again.
    fn unschedule(&mut self, cx: &mut Context<Self>) {
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        let path = format!("/api/mail/drafts/{}/schedule", self.draft);
        let reply = client.send::<Value>(Method::DELETE, &path, &json!({}));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| {
                match done {
                    Ok(_) => {
                        (this.send_at, this.send_state, this.send_error) = (None, None, None);
                        Toast::new("It won’t be sent. It’s a draft again.").show(cx);
                        mailbox.update(cx, |mailbox, cx| mailbox.refresh_soon(cx));
                    }
                    Err(error) => {
                        let why = crate::mailbox::why(&error, "Couldn’t cancel it.");
                        Toast::new(why).error().show(cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn send(&mut self, cx: &mut Context<Self>) {
        if self.sending {
            return;
        }
        let read = |field: &Entity<InputState>| people(&field.read(cx).value());
        let parsed = read(&self.to)
            .and_then(|to| Ok((to, read(&self.cc)?, read(&self.bcc)?)));
        let (to, cc, bcc) = match parsed {
            Ok((to, cc, bcc)) if !to.is_empty() => (to, cc, bcc),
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
            "draftId": self.saved.then(|| self.draft.clone()),
            "accountId": from,
            "to": to,
            "cc": cc,
            "bcc": bcc,
            "subject": self.subject.read(cx).value().trim(),
            "blocks": self.body.read(cx).blocks_json(),
            "attachments": self.files,
            "threadId": self.thread,
            "replyToMessageId": self.answers,
        });
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        self.sending = true;
        // Saving now could bring the draft back after it has gone.
        self.done = true;
        self.later = Task::ready(());
        cx.notify();
        let before = self.saving.clone();
        // One set to go later would otherwise go twice.
        let timed = self.send_state.as_deref() == Some("scheduled");
        let timer = format!("/api/mail/drafts/{}/schedule", self.draft);
        let draft = self.draft.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            if let Some(before) = before {
                before.await;
            }
            let mut sent = Ok(Value::Null);
            if timed {
                sent = client.send::<Value>(Method::DELETE, &timer, &json!({})).await;
            }
            if sent.is_ok() {
                sent = client.send::<Value>(Method::POST, "/api/mail/send", &body).await;
            }
            let _ = this.update(cx, |this, cx| {
                this.sending = false;
                match sent {
                    Ok(_) => {
                        Toast::new("Sent").success().show(cx);
                        mailbox.update(cx, |mailbox, cx| {
                            mailbox.written.remove(&draft);
                            mailbox.refresh_soon(cx);
                        });
                        cx.emit(ComposeEvent::Closed);
                    }
                    Err(error) => {
                        this.done = false;
                        this.touch(cx);
                        let why = crate::mailbox::why(&error, "Couldn’t send it. Try again.");
                        Toast::new(why).error().show(cx);
                        cx.notify();
                    }
                }
            });
        })
        .detach();
    }

    fn pick_snippet(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(boot) = self.desk.read(cx).boot(cx) else {
            return;
        };
        let this = cx.entity();
        Menu::show(Place::above(&self.snippets), window, cx, move |menu| {
            boot.snippets.iter().fold(menu.label("Snippets"), |menu, snippet| {
                let (this, snippet) = (this.clone(), snippet.clone());
                menu.item("Scissors", SharedString::from(&snippet.name), move |window, cx| {
                    this.update(cx, |this, cx| {
                        let blocks = Value::Array(snippet.blocks.clone());
                        this.body.update(cx, |body, cx| body.insert_blocks(&blocks, cx));
                        let empty = this.subject.read(cx).value().trim().is_empty();
                        if let Some(subject) = snippet.subject.as_ref().filter(|_| empty) {
                            let subject = subject.to_string();
                            this.subject.update(cx, |field, cx| {
                                field.set_value(subject, window, cx);
                            });
                        }
                        this.touch(cx);
                    });
                })
            })
        });
    }

    /// The line over a draft that's set to go by itself, or tried to and couldn't.
    fn timer(&self, cx: &mut Context<Self>) -> Option<gpui_kit::Div> {
        let words: SharedString = match self.send_state.as_deref()? {
            "scheduled" => {
                let at = self.send_at.as_deref().and_then(crate::line::time);
                match at {
                    Some(at) => format!("Set to send {}", crate::line::long_when(&at)).into(),
                    None => "Set to send later".into(),
                }
            }
            "failed" => match &self.send_error {
                Some(why) => format!("Couldn’t send it: {why}").into(),
                None => "Couldn’t send it".into(),
            },
            _ => return None,
        };
        let scheduled = self.send_state.as_deref() == Some("scheduled");
        let theme = cx.theme();
        Some(
            div()
                .px(px(12.))
                .py(px(6.))
                .flex()
                .items_center()
                .gap(px(8.))
                .rounded(px(6.))
                .bg(theme.bg_secondary)
                .text_size(px(13.))
                .text_color(theme.text_secondary)
                .child(div().flex_1().min_w_0().child(words))
                .when(scheduled, |this| {
                    this.child(
                        Button::new("unschedule", "Don’t send later")
                            .small()
                            .on_click(cx.listener(|this, _, _, cx| this.unschedule(cx))),
                    )
                }),
        )
    }
}

fn written(people: &[Person]) -> String {
    people.iter().map(|p| p.address.to_string()).collect::<Vec<_>>().join(", ")
}

fn parts(text: &str) -> impl Iterator<Item = &str> {
    text.split([',', ';']).map(str::trim).filter(|part| !part.is_empty())
}

/// One address as typed, with or without a name. The error is the text as it stands.
fn person(part: &str) -> Result<Person, Person> {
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
        return Err(Person { address: part.into(), name: None });
    }
    let name = Some(name).filter(|name| !name.is_empty()).map(Into::into);
    Ok(Person { address: address.into(), name })
}

/// Addresses as typed. The first that isn't one is the error.
fn people(text: &str) -> Result<Vec<Person>, String> {
    parts(text).map(|part| person(part).map_err(|bad| bad.address.to_string())).collect()
}

impl Render for Compose {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let timer = self.timer(cx);
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let border = theme.border;
        let boot = self.desk.read(cx).boot(cx);
        let choices: Vec<Choice> = boot
            .iter()
            .flat_map(|boot| boot.senders())
            .map(|account| Choice::new(account.id.to_string(), account.address.to_string()))
            .collect();
        let has_snippets = boot.as_ref().is_some_and(|boot| !boot.snippets.is_empty());
        let from: SharedString = self.from.as_deref().unwrap_or_default().to_string().into();
        let this = cx.entity();
        let select = Select::new("from", "From", from, choices).on_change(move |value, _, cx| {
            this.update(cx, |this, cx| {
                this.from = Some(value.to_string().into());
                this.touch(cx);
                cx.notify();
            });
        });
        let title = if self.answers.is_some() {
            "Reply"
        } else if self.saved {
            "Draft"
        } else {
            "New email"
        };
        let files = self.files.iter().enumerate().map(|(ix, file)| {
            Button::new(("file", ix), format!("{}  ✕", file.name))
                .small()
                .icon("Paperclip")
                .on_click(cx.listener(move |this, _, _, cx| {
                    if ix < this.files.len() {
                        this.files.remove(ix);
                        this.touch(cx);
                        cx.notify();
                    }
                }))
        });
        let files: Vec<_> = files.collect();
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
                    .child(div().font_weight(FontWeight::SEMIBOLD).child(title))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .text_size(px(13.))
                            .text_color(faint)
                            .when(!self.with_bcc, |this| {
                                this.child(
                                    Button::new("bcc", "Bcc")
                                        .kind(ButtonKind::Subtle)
                                        .small()
                                        .on_click(cx.listener(|this, _, window, cx| {
                                            this.with_bcc = true;
                                            this.bcc.update(cx, |bcc, cx| bcc.focus(window, cx));
                                            cx.notify();
                                        })),
                                )
                            })
                            .child(select),
                    ),
            )
            .children(timer)
            .child(TextInput::new(&self.to))
            .child(TextInput::new(&self.cc))
            .when(self.with_bcc, |this| this.child(TextInput::new(&self.bcc)))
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
            .when(!files.is_empty(), |this| {
                this.child(div().flex().flex_wrap().gap(px(6.)).children(files))
            })
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        Button::new("send", if timed(&self.send_state) { "Send now" } else { "Send" })
                            .kind(ButtonKind::Primary)
                            .busy(self.sending)
                            .on_click(cx.listener(|this, _, _, cx| this.send(cx))),
                    )
                    .when(has_snippets, |this| {
                        this.child(
                            div().relative().child(self.snippets.mark()).child(
                                Button::new("snippets", "Snippets")
                                    .kind(ButtonKind::Subtle)
                                    .icon("Scissors")
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.pick_snippet(window, cx)
                                    })),
                            ),
                        )
                    })
                    .child(div().flex_1())
                    .child(
                        Button::new("close", "Close")
                            .kind(ButtonKind::Subtle)
                            .on_click(cx.listener(|this, _, _, cx| this.close(cx))),
                    )
                    .child(
                        Button::new("discard", "Discard")
                            .kind(ButtonKind::Subtle)
                            .on_click(cx.listener(|this, _, window, cx| this.discard(window, cx))),
                    ),
            )
    }
}

fn timed(state: &Option<SharedString>) -> bool {
    state.as_deref() == Some("scheduled")
}
