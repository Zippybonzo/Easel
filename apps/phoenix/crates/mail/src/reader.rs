//! The open email: its conversation, each body in the system's webview, and what can be done.

use crate::desk::{Desk, DeskEvent};
use crate::html::{self, Look};
use crate::line::{Line, long_when, time};
use crate::mailbox::MailEvent;
use crate::parts::{chip_of, face};
use crate::types::{Attachment, Conversation, Detail, Draft, Message};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, Entity, EventEmitter, FontWeight,
    InteractiveElement, IntoElement, ParentElement, Pixels, Render, Role, ScrollHandle,
    SharedString, StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_core::Config;
use phoenix_databases::Strip;
use phoenix_model::database::Id;
use phoenix_ui::{ActiveTheme, Button, ButtonKind, IconButton, Spinner, Toast, icon, scrollbar};
use phoenix_webview::{Content, WebBox};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// Pictures attached to an email and shown in it, up to this size.
const INLINE_MOST: u64 = 4 * 1024 * 1024;

pub enum ReaderEvent {
    Reply { message: Box<Message>, thread: Id, account: Id, all: bool },
    /// What's open is a draft, to carry on writing.
    Draft(Box<Draft>),
}

struct Body {
    look: Look,
    pictures: usize,
    content: Rc<Content>,
    blocked: bool,
    has_quote: bool,
}

pub struct Reader {
    desk: Entity<Desk>,
    id: Option<Id>,
    detail: Option<Rc<Detail>>,
    failed: Option<SharedString>,
    /// Asked to load this email's pictures.
    images: bool,
    quotes: HashSet<Id>,
    opened: HashSet<Id>,
    heights: HashMap<Id, Pixels>,
    bodies: HashMap<Id, Body>,
    /// Attached pictures as `data:` addresses, by Content-ID.
    pictures: HashMap<String, String>,
    asked: HashSet<(Id, u32)>,
    /// No webview here: bodies are shown as their words.
    plain: bool,
    scroll: ScrollHandle,
    /// The properties someone added to Mail, for the open email.
    extras: Option<(Id, Entity<Strip>)>,
}

impl EventEmitter<ReaderEvent> for Reader {}

impl Reader {
    pub fn new(desk: Entity<Desk>, cx: &mut Context<Self>) -> Self {
        cx.subscribe(&desk, |this: &mut Self, _, event, cx| {
            if let DeskEvent::Opened = event {
                this.follow(cx);
            }
        })
        .detach();
        cx.observe(&desk, |_, _, cx| cx.notify()).detach();
        let mailbox = desk.read(cx).mailbox.clone();
        cx.subscribe(&mailbox, |this: &mut Self, _, event, cx| {
            // Something arrived. Looking again mustn't count as reading it.
            if let MailEvent::Changed = event {
                this.fetch(true, cx);
            }
        })
        .detach();
        Self {
            desk,
            id: None,
            detail: None,
            failed: None,
            images: false,
            quotes: HashSet::new(),
            opened: HashSet::new(),
            heights: HashMap::new(),
            bodies: HashMap::new(),
            pictures: HashMap::new(),
            asked: HashSet::new(),
            plain: !phoenix_webview::available(cx),
            scroll: ScrollHandle::new(),
            extras: None,
        }
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let open = self.desk.read(cx).open.clone();
        if open == self.id {
            return;
        }
        self.id = open.clone();
        self.failed = None;
        self.images = false;
        self.quotes.clear();
        self.opened.clear();
        self.heights.clear();
        self.bodies.clear();
        self.pictures.clear();
        self.asked.clear();
        self.scroll = ScrollHandle::new();
        let mailbox = self.desk.read(cx).mailbox.clone();
        self.detail = open.and_then(|id| mailbox.update(cx, |mailbox, _| mailbox.email(&id)));
        self.fetch_pictures(cx);
        self.fetch(false, cx);
        cx.notify();
    }

    fn fetch(&mut self, peek: bool, cx: &mut Context<Self>) {
        let Some(id) = self.id.clone() else {
            return;
        };
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        let peek = if peek { "?peek=1" } else { "" };
        let reply = client.get::<Detail>(&format!("/api/mail/rows/{id}{peek}"));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let detail = reply.await;
            let _ = this.update(cx, |this, cx| {
                match detail {
                    Ok(detail) => {
                        let detail = Rc::new(detail);
                        // A draft changes as it's written, so it's asked for every time.
                        if let Detail::Draft { draft } = &*detail {
                            if this.id.as_ref() == Some(&id) {
                                cx.emit(ReaderEvent::Draft(draft.clone()));
                            }
                            return;
                        }
                        mailbox.update(cx, |mailbox, _| mailbox.keep_email(&id, detail.clone()));
                        if this.id.as_ref() != Some(&id) {
                            return;
                        }
                        this.detail = Some(detail);
                        this.failed = None;
                        this.bodies.clear();
                        this.fetch_pictures(cx);
                        if peek.is_empty() {
                            this.desk.update(cx, |desk, cx| desk.was_read(&id, cx));
                        }
                    }
                    Err(error) => {
                        if this.id.as_ref() == Some(&id) && this.detail.is_none() {
                            this.failed = Some(error.to_string().into());
                        }
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn conversation(&self) -> Option<&Conversation> {
        match self.detail.as_deref() {
            Some(Detail::Message(conversation)) => Some(conversation),
            _ => None,
        }
    }

    /// Pictures that are part of the letter. The webview can't sign in to get them itself.
    fn fetch_pictures(&mut self, cx: &mut Context<Self>) {
        let Some(conversation) = self.conversation() else {
            return;
        };
        let wanted: Vec<(Id, Attachment)> = conversation
            .messages()
            .iter()
            .flat_map(|message| {
                let shown = |a: &&Attachment| {
                    a.content_id.is_some() && a.kind.starts_with("image/") && a.size <= INLINE_MOST
                };
                message.attachments.iter().filter(shown).map(|a| (message.id.clone(), a.clone()))
            })
            .filter(|(message, a)| !self.asked.contains(&(message.clone(), a.index)))
            .collect();
        let client = self.desk.read(cx).mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        for (message, attachment) in wanted {
            self.asked.insert((message.clone(), attachment.index));
            let path = format!("/api/mail/attachments/{message}/{}", attachment.index);
            let reply = client.get_bytes(&path);
            let email = self.id.clone();
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                let Ok(bytes) = reply.await else {
                    return;
                };
                let _ = this.update(cx, |this, cx| {
                    if this.id != email {
                        return;
                    }
                    use base64::Engine;
                    let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
                    let id = attachment.content_id.as_deref().unwrap_or_default();
                    this.pictures.insert(
                        id.trim_matches(['<', '>']).to_string(),
                        format!("data:{};base64,{data}", attachment.kind),
                    );
                    cx.notify();
                });
            })
            .detach();
        }
    }

    fn extras(&mut self, cx: &mut Context<Self>) -> Option<Entity<Strip>> {
        let row = self.line(cx)?.id;
        if self.extras.as_ref().is_none_or(|(of, _)| *of != row) {
            let desk = self.desk.read(cx);
            let (data, boot) = (desk.data.clone()?, desk.boot(cx)?);
            let own = boot.database.as_ref()?.props.all();
            let strip = cx.new(|cx| Strip::new(data, row.clone(), cx).without(own));
            self.extras = Some((row, strip));
        }
        self.extras.as_ref().map(|(_, strip)| strip.clone())
    }

    fn line(&self, cx: &App) -> Option<Line> {
        let desk = self.desk.read(cx);
        let id = desk.open.as_ref()?;
        let mut lines = desk.sections.iter().flat_map(|section| &section.lines);
        lines.find(|line| line.is_open(Some(id))).cloned()
    }

    fn reply(&mut self, all: bool, cx: &mut Context<Self>) {
        let Some(conversation) = self.conversation() else {
            return;
        };
        if conversation.shared {
            return;
        }
        let Some(message) = conversation.messages().last() else {
            return;
        };
        cx.emit(ReaderEvent::Reply {
            message: Box::new(message.clone()),
            thread: conversation.thread.id.clone(),
            account: conversation.thread.account_id.clone(),
            all,
        });
    }

    /// The reader's own keys. `false` if it has no use for this one.
    pub fn key(&mut self, key: &str, cx: &mut Context<Self>) -> bool {
        match key {
            "r" => self.reply(false, cx),
            "a" => self.reply(true, cx),
            _ => return false,
        }
        true
    }

    fn toolbar(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let line = self.line(cx);
        let shared = self.conversation().is_some_and(|c| c.shared);
        let desk = self.desk.clone();
        let close = IconButton::new("close", "X", "Close").size(px(28.), px(16.)).on_click({
            let desk = desk.clone();
            move |_, _, cx| desk.update(cx, |desk, cx| desk.close(cx))
        });
        let step = |name: &'static str, symbol: &'static str, label: &'static str, by: isize| {
            let desk = desk.clone();
            IconButton::new(name, symbol, label)
                .size(px(28.), px(16.))
                .on_click(move |_, _, cx| desk.update(cx, |desk, cx| desk.step(by, cx)))
        };
        let mut bar = div()
            .h(px(44.))
            .flex_none()
            .px(px(12.))
            .flex()
            .items_center()
            .gap(px(2.))
            .border_b_1()
            .border_color(cx.theme().border)
            .child(close)
            .child(step("previous", "ChevronUp", "Previous", -1))
            .child(step("next", "ChevronDown", "Next", 1))
            .child(div().flex_1());
        let Some(line) = line.filter(|_| !shared) else {
            return bar;
        };
        let act = |name: &'static str, symbol: &'static str, label: &'static str| {
            let (desk, line) = (self.desk.clone(), line.clone());
            IconButton::new(name, symbol, label).size(px(28.), px(16.)).on_click(move |_, _, cx| {
                let lines = std::slice::from_ref(&line);
                desk.update(cx, |desk, cx| match name {
                    "archive" if line.inbox => desk.archive(lines, cx),
                    "archive" => desk.back_to_inbox(lines, cx),
                    "trash" => desk.trash(lines, !line.trashed, cx),
                    "spam" => desk.not_spam(lines, cx),
                    // Left open, it would only be read again.
                    "unread" => {
                        desk.mark_read(lines, false, cx);
                        desk.close(cx);
                    }
                    _ => desk.star(lines, !line.starred, cx),
                });
            })
        };
        bar = bar
            .child(act("star", "Star", if line.starred { "Unstar" } else { "Star" }))
            .child(act("archive", if line.inbox { "Archive" } else { "Inbox" }, "Archive"))
            .child(act("unread", "Mail", "Mark unread"))
            .child(act("trash", "Trash2", if line.trashed { "Restore" } else { "Delete" }));
        if line.spam {
            bar = bar.child(act("spam", "ShieldCheck", "Not spam"));
        }
        bar
    }

    fn message(
        &mut self,
        message: &Message,
        open: bool,
        load_images: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (faint, soft, border, hover) =
            (theme.text_tertiary, theme.text_secondary, theme.border, theme.bg_hover);
        let dark = theme.dark;
        let id = message.id.clone();
        let name = message.from.known_as().clone();
        let to: Vec<&str> = message.to.iter().chain(&message.cc).map(|p| &**p.known_as()).collect();
        let when = time(&message.sent_at).map(|at| long_when(&at)).unwrap_or_default();
        let toggle = id.clone();
        let head = div()
            .id(SharedString::from(format!("head-{id}")))
            .role(Role::Button)
            .aria_label(SharedString::from(&name))
            .aria_expanded(open)
            .py(px(10.))
            .flex()
            .items_center()
            .gap(px(10.))
            .rounded(px(6.))
            .cursor_pointer()
            .hover(move |style| style.bg(hover))
            .child(face(&name, &message.from.address, None, px(28.)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .flex()
                            .gap(px(6.))
                            .text_size(px(14.))
                            .child(
                                div()
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child(SharedString::from(&name)),
                            )
                            .child(
                                div()
                                    .min_w_0()
                                    .truncate()
                                    .text_color(faint)
                                    .child(SharedString::from(&message.from.address)),
                            ),
                    )
                    .child(div().truncate().text_size(px(12.)).text_color(faint).child(
                        SharedString::from(if open {
                            format!("To {}", to.join(", "))
                        } else {
                            message.snippet.to_string()
                        }),
                    )),
            )
            .child(div().flex_none().text_size(px(12.)).text_color(faint).child(when))
            .on_click(cx.listener(move |this, _, _, cx| {
                if !this.opened.remove(&toggle) {
                    this.opened.insert(toggle.clone());
                }
                cx.notify();
            }));
        let wrap = div().border_b_1().border_color(border).child(head);
        if !open {
            return wrap.into_any_element();
        }

        let body: AnyElement = if self.plain {
            let words = message.text.as_deref().unwrap_or(&message.snippet);
            div()
                .pb(px(12.))
                .text_size(px(14.))
                .child(SharedString::from(words.to_string()))
                .into_any_element()
        } else {
            let look = Look {
                images: self.images || load_images,
                quotes: self.quotes.contains(&id),
                dark,
            };
            let pictures = self.pictures.len();
            let stale = self
                .bodies
                .get(&id)
                .is_none_or(|body| body.look != look || body.pictures != pictures);
            if stale {
                let prepared = html::prepare(message, &self.pictures, look);
                self.bodies.insert(
                    id.clone(),
                    Body {
                        look,
                        pictures,
                        content: Rc::new(Content::Html(prepared.document)),
                        blocked: prepared.blocked,
                        has_quote: prepared.has_quote,
                    },
                );
            }
            let body = &self.bodies[&id];
            let height = self.heights.get(&id).copied().unwrap_or(px(60.));
            let (blocked, has_quote) = (body.blocked, body.has_quote);
            let (tall, this, quote) = (id.clone(), cx.entity(), id.clone());
            let web = WebBox::html(format!("mail-{id}"), body.content.clone())
                .on_height(move |height, _, cx| {
                    this.update(cx, |this, cx| {
                        if this.heights.insert(tall.clone(), height.max(px(40.))) != Some(height) {
                            cx.notify();
                        }
                    });
                })
                .on_failed({
                    let this = cx.entity();
                    move |_, cx| {
                        this.update(cx, |this, cx| {
                            this.plain = true;
                            cx.notify();
                        });
                    }
                });
            div()
                .flex()
                .flex_col()
                .pb(px(12.))
                .when(blocked, |el| {
                    el.child(
                        div()
                            .mb(px(8.))
                            .px(px(12.))
                            .py(px(6.))
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .rounded(px(6.))
                            .bg(cx.theme().bg_secondary)
                            .text_size(px(13.))
                            .text_color(soft)
                            .child(icon("Eye").size(px(14.)).color(soft))
                            .child(div().flex_1().min_w_0().truncate().child(
                                "Images are hidden so the sender can’t tell you’ve read this.",
                            ))
                            .child(Button::new("load-images", "Load images").small().on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.images = true;
                                    cx.notify();
                                }),
                            ))
                            .child(
                                Button::new("always-load", "Always load")
                                    .kind(ButtonKind::Subtle)
                                    .small()
                                    .on_click(cx.listener(|this, _, _, cx| this.always_load(cx))),
                            ),
                    )
                })
                .child(div().w_full().h(height).child(web))
                .when(has_quote, |el| {
                    el.child(
                        div().flex().child(
                            Button::new(SharedString::from(format!("quote-{quote}")), "•••")
                                .kind(ButtonKind::Subtle)
                                .small()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    if !this.quotes.remove(&quote) {
                                        this.quotes.insert(quote.clone());
                                    }
                                    cx.notify();
                                })),
                        ),
                    )
                })
                .into_any_element()
        };
        let files = message.attachments.iter().filter(|a| !a.inline).map(|a| {
            let path = format!("/api/mail/attachments/{id}/{}", a.index);
            Button::new(
                SharedString::from(format!("file-{id}-{}", a.index)),
                a.filename.to_string(),
            )
            .small()
            .icon("Paperclip")
            .on_click(move |_, _, cx| match cx.global::<Config>().server.join(&path) {
                Ok(url) => cx.open_url(url.as_str()),
                Err(_) => Toast::new("Couldn’t open the file").error().show(cx),
            })
        });
        wrap.child(body)
            .child(div().flex().flex_wrap().gap(px(6.)).pb(px(8.)).children(files))
            .into_any_element()
    }

    fn always_load(&mut self, cx: &mut Context<Self>) {
        self.images = true;
        let mailbox = self.desk.read(cx).mailbox.clone();
        mailbox.update(cx, |mailbox, cx| {
            mailbox.save(
                reqwest::Method::PATCH,
                "/api/mail/prefs",
                serde_json::json!({ "loadImages": true }),
                "Couldn’t save that",
                cx,
            );
        });
        cx.notify();
    }
}

fn middle(child: impl IntoElement) -> gpui_kit::Div {
    div()
        .flex_1()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(px(12.))
        .p(px(24.))
        .child(child)
}

impl Render for Reader {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let toolbar = self.toolbar(cx);
        let frame = div().size_full().flex().flex_col().child(toolbar);
        let conversation = match self.detail.clone().as_deref() {
            None => {
                let waiting = match &self.failed {
                    Some(why) => middle(div().text_size(px(14.)).child(why.clone())),
                    None => middle(Spinner::new(px(20.))),
                };
                return frame.child(waiting);
            }
            Some(Detail::Draft { .. }) => return frame.child(middle(Spinner::new(px(20.)))),
            Some(Detail::Message(conversation)) => (**conversation).clone(),
        };
        let extras = self.extras(cx).filter(|_| !conversation.shared);
        let boot = self.desk.read(cx).boot(cx);
        let load_images = boot.as_ref().and_then(|b| b.prefs).is_some_and(|p| p.load_images);
        let labels: Vec<_> = conversation
            .thread
            .label_ids
            .iter()
            .filter_map(|id| boot.as_ref()?.label(id))
            .map(|label| chip_of(label, cx))
            .collect();
        let theme = cx.theme();
        let (soft, secondary) = (theme.text_secondary, theme.bg_secondary);
        let messages = conversation.messages();
        let last = messages.len().saturating_sub(1);
        let drawn: Vec<AnyElement> = messages
            .iter()
            .enumerate()
            .map(|(at, message)| {
                // The newest is open and the rest are folded; a press turns either round.
                let open = (at == last || message.unread) != self.opened.contains(&message.id);
                self.message(message, open, load_images, cx)
            })
            .collect();
        let subject = match conversation.thread.subject.trim() {
            "" => "(no subject)".to_string(),
            subject => subject.to_string(),
        };
        let mut column = div()
            .max_w(px(760.))
            .w_full()
            .mx_auto()
            .px(px(24.))
            .py(px(16.))
            .flex()
            .flex_col()
            .child(
                div()
                    .text_size(px(20.))
                    .line_height(px(28.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(SharedString::from(subject)),
            )
            .child(div().mt(px(6.)).flex().flex_wrap().gap(px(4.)).children(labels))
            .children(extras.map(|strip| div().mt(px(8.)).child(strip)))
            .when_some(conversation.thread.summary.clone(), |this, summary| {
                this.child(
                    div()
                        .mt(px(8.))
                        .p(px(10.))
                        .flex()
                        .gap(px(8.))
                        .rounded(px(6.))
                        .bg(secondary)
                        .text_size(px(13.))
                        .text_color(soft)
                        .child(icon("Sparkles").size(px(14.)).color(soft))
                        .child(div().flex_1().min_w_0().child(SharedString::from(&summary))),
                )
            })
            .children(drawn);
        if conversation.shared {
            let owner = conversation.owner.as_ref().map(|owner| owner.name.to_string());
            column = column.child(div().mt(px(12.)).text_size(px(13.)).text_color(soft).child(
                format!("Shared by {}. Only they can act on it.", owner.unwrap_or_default()),
            ));
        } else {
            column = column.child(
                div()
                    .mt(px(12.))
                    .flex()
                    .gap(px(8.))
                    .child(
                        Button::new("reply", "Reply")
                            .icon("Reply")
                            .on_click(cx.listener(|this, _, _, cx| this.reply(false, cx))),
                    )
                    .child(
                        Button::new("reply-all", "Reply all")
                            .kind(ButtonKind::Subtle)
                            .on_click(cx.listener(|this, _, _, cx| this.reply(true, cx))),
                    ),
            );
        }
        frame.child(
            div()
                .relative()
                .flex_1()
                .min_h_0()
                .child(
                    div()
                        .id("reader-scroll")
                        .size_full()
                        .overflow_y_scroll()
                        .track_scroll(&self.scroll)
                        .child(column),
                )
                .child(scrollbar("reader-scrollbar", &self.scroll)),
        )
    }
}
