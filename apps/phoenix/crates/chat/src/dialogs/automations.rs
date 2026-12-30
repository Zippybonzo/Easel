//! Rules that answer messages that say a keyword: listing them, and writing one.

use super::people::note;
use super::{answer, field, holds, label, named, small, text};
use crate::bits::plural;
use gpui_kit::base::input::{Input, InputEvent, InputState, TextareaState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Div, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, InteractiveElement, IntoElement, KeyDownEvent,
    ParentElement, Render, Role, SharedString, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_core::store;
use phoenix_model::{ChatAutomation, ChatAutomations, Room};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Confirm, DialogFrame, IconButton, IconName, Segments,
    Select, Switch, TextArea, TextInput, icon, setting,
};
use serde_json::{Value, json};
use std::sync::Arc;

const NAME_MAX: usize = 60;
const WORDS: usize = 20;
const WORD_MAX: usize = 80;
const TEXT_MAX: usize = 2000;
const PROMPT_MAX: usize = 1500;

const MATCHES: [(&str, &str, &str); 3] = [
    ("word", "Whole words", "“price” matches “the price?” but not “priceless”."),
    ("contains", "Anywhere in a word", "“price” also matches “priceless”."),
    ("exact", "The whole message", "Only when the message is the keyword."),
];
const WAITS: [(u32, &str); 5] = [
    (10, "10 seconds"),
    (60, "1 minute"),
    (600, "10 minutes"),
    (3600, "1 hour"),
    (86_400, "1 day"),
];

pub(super) struct Automations {
    room: Room,
    list: Option<ChatAutomations>,
    failed: bool,
    editor: Option<Editor>,
    focus: FocusHandle,
}

/// The rule being written.
struct Editor {
    /// Everything but what's in the fields.
    rule: ChatAutomation,
    /// It watches everything, not just this room.
    all: bool,
    name: Entity<InputState>,
    word: Entity<InputState>,
    text: Entity<TextareaState>,
    prompt: Entity<TextareaState>,
    sample: Entity<InputState>,
    busy: bool,
}

impl EventEmitter<DismissEvent> for Automations {}

impl Focusable for Automations {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// Tidied, without repeats, and no more than a rule may have.
fn keywords(words: &[Arc<str>], more: &str) -> Vec<Arc<str>> {
    let mut out: Vec<Arc<str>> = Vec::new();
    for word in words.iter().map(|word| word.as_ref()).chain(more.split([',', '\n'])) {
        let word: String = word.split_whitespace().collect::<Vec<_>>().join(" ");
        let word: String = word.chars().take(WORD_MAX).collect();
        let known = out.iter().any(|one| one.to_lowercase() == word.to_lowercase());
        if !word.is_empty() && !known && out.len() < WORDS {
            out.push(word.into());
        }
    }
    out
}

/// The first keyword a message sets off, as the server would find it.
fn matched(words: &[Arc<str>], how: &str, message: &str) -> Option<Arc<str>> {
    let kept: Vec<_> = message.lines().filter(|line| !line.starts_with('>')).collect();
    // Code isn't something said, so it's left out: every other stretch between backticks.
    let said: String = kept.join("\n").split('`').step_by(2).collect::<Vec<_>>().join(" ");
    let said = said.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    let bare = |text: &str| text.trim_end_matches([' ', '.', '!', '?', '…']).to_string();
    let within = |word: &str| {
        said.match_indices(word).any(|(at, _)| {
            let part = |c: char| c.is_alphanumeric() || c == '_';
            !said[..at].chars().next_back().is_some_and(part)
                && !said[at + word.len()..].chars().next().is_some_and(part)
        })
    };
    let hit = |word: &&Arc<str>| {
        let word = word.to_lowercase();
        !said.is_empty()
            && match how {
                "contains" => said.contains(&word),
                "exact" => bare(&said) == bare(&word),
                _ => within(&word),
            }
    };
    words.iter().find(hit).cloned()
}

fn paper<V: 'static>(
    hint: &'static str,
    value: &str,
    most: usize,
    window: &mut Window,
    cx: &mut Context<V>,
) -> Entity<TextareaState> {
    let value = value.to_string();
    let input = cx.new(|cx| {
        TextareaState::new(window, cx).auto_grow(4, 10).placeholder(hint).default_value(value)
    });
    cx.subscribe_in(&input, window, move |_, input, event, window, cx| {
        if matches!(event, InputEvent::Change) {
            let text = input.read(cx).value();
            if text.chars().count() > most {
                let text: String = text.chars().take(most).collect();
                input.update(cx, |input, cx| input.set_value(text, window, cx));
            }
            cx.notify();
        }
    })
    .detach();
    input
}

impl Automations {
    pub fn new(room: Room, _: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut this =
            Self { room, list: None, failed: false, editor: None, focus: cx.focus_handle() };
        this.load(cx);
        this
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.failed = false;
        let reply = store(cx).read(cx).client.room_automations(&self.room.id);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.failed = found.is_err();
                this.list = found.ok();
                cx.notify();
            });
        })
        .detach();
    }

    fn replace(&mut self, rule: ChatAutomation) {
        if let Some(list) = &mut self.list {
            match list.automations.iter_mut().find(|one| one.id == rule.id) {
                Some(one) => *one = rule,
                None => list.automations.push(rule),
            }
        }
    }

    fn switch(&mut self, was: ChatAutomation, on: bool, cx: &mut Context<Self>) {
        self.replace(ChatAutomation { enabled: on, ..was.clone() });
        let client = store(cx).read(cx).client.clone();
        let reply = client.change_automation(&was.id, &json!({ "enabled": on }));
        answer(reply, cx, |this, now, _| this.replace(now.unwrap_or(was)));
        cx.notify();
    }

    fn remove(&mut self, rule: ChatAutomation, window: &mut Window, cx: &mut Context<Self>) {
        let this = cx.weak_entity();
        Confirm::new(format!("Delete “{}”?", rule.name))
            .detail("It stops answering straight away. This can’t be undone.")
            .ask(window, cx, move |_, cx| {
                let _ = this.update(cx, |_, cx| {
                    let reply = store(cx).read(cx).client.delete_automation(&rule.id);
                    answer(reply, cx, move |this: &mut Self, done, _| {
                        if let (Some(_), Some(list)) = (done, &mut this.list) {
                            list.automations.retain(|one| one.id != rule.id);
                        }
                    });
                });
            });
    }

    fn edit(&mut self, rule: ChatAutomation, window: &mut Window, cx: &mut Context<Self>) {
        let word = field("wifi, password", "", WORD_MAX, window, cx);
        cx.subscribe_in(&word, window, |this, word, event, window, cx| {
            let typed = word.read(cx).value();
            match event {
                InputEvent::Change if typed.contains(',') => this.add_words(window, cx),
                InputEvent::PressEnter { .. } if !word.read(cx).is_composing() => {
                    this.add_words(window, cx);
                }
                InputEvent::Blur => this.add_words(window, cx),
                _ => {}
            }
        })
        .detach();
        let name = field("Wifi password", &rule.name, NAME_MAX, window, cx);
        name.update(cx, |name, cx| name.focus(window, cx));
        self.editor = Some(Editor {
            all: !rule.id.is_empty() && rule.room_id.is_none(),
            name,
            word,
            text: paper(
                "Hi {user}! The wifi password is on the fridge.",
                &rule.text,
                TEXT_MAX,
                window,
                cx,
            ),
            prompt: paper(
                "Answer questions about our holiday policy: 25 days a year, book through People \
                 Ops. If you don’t know, say who to ask.",
                &rule.prompt,
                PROMPT_MAX,
                window,
                cx,
            ),
            sample: field("what’s the wifi password?", "", 500, window, cx),
            rule,
            busy: false,
        });
        cx.notify();
    }

    fn add_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(editor) = &mut self.editor else { return };
        let typed = editor.word.read(cx).value();
        if typed.trim().is_empty() {
            return;
        }
        editor.rule.keywords = keywords(&editor.rule.keywords, &typed);
        editor.word.update(cx, |word, cx| word.set_value("", window, cx));
        cx.notify();
    }

    fn change(&mut self, change: impl FnOnce(&mut Editor), cx: &mut Context<Self>) {
        if let Some(editor) = &mut self.editor {
            change(editor);
            cx.notify();
        }
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let Some(editor) = &mut self.editor else { return };
        let rule = editor.whole(cx);
        editor.busy = true;
        let mut body = json!({
            "name": rule.name, "keywords": rule.keywords, "match": rule.matches,
            "reply": rule.reply, "visibility": rule.visibility, "text": rule.text,
            "prompt": rule.prompt, "cooldownSeconds": rule.cooldown_seconds,
            "enabled": rule.enabled, "includeDms": rule.include_dms,
        });
        let client = store(cx).read(cx).client.clone();
        let reply = if rule.id.is_empty() {
            body["scope"] = Value::from(if editor.all { "all" } else { "room" });
            client.add_automation(&self.room.id, &body)
        } else {
            client.change_automation(&rule.id, &body)
        };
        answer(reply, cx, |this, saved, _| match saved {
            Some(saved) => {
                this.replace(saved);
                this.editor = None;
            }
            None => this.editor.iter_mut().for_each(|editor| editor.busy = false),
        });
        cx.notify();
    }

    fn row(&self, rule: &ChatAutomation, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let list = self.list.as_ref().expect("there's a row");
        let can = if rule.room_id.is_none() { list.can_manage_all } else { list.can_manage };
        let tag = |mark: Option<IconName>, label: &'static str| {
            div()
                .flex()
                .items_center()
                .gap(px(4.))
                .px(px(6.))
                .py(px(1.))
                .rounded(px(4.))
                .bg(theme.bg_hover)
                .text_size(px(11.))
                .line_height(px(16.))
                .text_color(theme.text_secondary)
                .children(mark.map(|mark| icon(mark).size(px(10.))))
                .child(label)
        };
        let place = match (&rule.room_id, rule.include_dms) {
            (Some(_), _) => "Here",
            (None, true) => "Whole workspace",
            (None, false) => "Every channel",
        };
        let ai = rule.reply.as_ref() == "ai";
        let says = if ai { &rule.prompt } else { &rule.text };
        let more = rule.keywords.len().saturating_sub(8);
        let foot = match &rule.last_error {
            Some(error) => Some(
                div()
                    .text_size(px(12.))
                    .text_color(theme.danger_text)
                    .child(format!("Last AI reply failed: {error}")),
            ),
            None => (rule.run_count > 0).then(|| {
                div()
                    .text_size(px(11.))
                    .text_color(theme.text_tertiary)
                    .child(format!("Answered {}", plural(rule.run_count, "time", "times")))
            }),
        };
        let about = div()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(6.))
                    .child(div().font_weight(FontWeight::MEDIUM).child(rule.name.to_string()))
                    .child(tag(None, place))
                    .child(match ai {
                        true => tag(Some("Sparkles"), "AI reply"),
                        false => tag(None, "Text reply"),
                    })
                    .when(rule.visibility.as_ref() == "private", |row| {
                        row.child(tag(Some("EyeOff"), "Only the asker"))
                    }),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(4.))
                    .children(rule.keywords.iter().take(8).map(|word| keyword(word, cx)))
                    .when(more > 0, |row| row.child(small(format!("+{more} more"), cx))),
            )
            .child(
                div()
                    .line_clamp(2)
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .text_color(theme.text_secondary)
                    .child(says.to_string()),
            )
            .children(foot);
        let (was, one, gone) = (rule.clone(), rule.clone(), rule.clone());
        let this = cx.weak_entity();
        let tools = can.then(|| {
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(px(4.))
                .child(Switch::new("on", format!("{} is on", rule.name), rule.enabled).on_change(
                    move |on, _, cx| {
                        let _ = this.update(cx, |this, cx| this.switch(was.clone(), on, cx));
                    },
                ))
                .child(
                    IconButton::new("edit", "Pencil", format!("Edit {}", rule.name))
                        .size(px(28.), px(14.))
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.edit(one.clone(), window, cx);
                        })),
                )
                .child(
                    IconButton::new("delete", "Trash2", format!("Delete {}", rule.name))
                        .size(px(28.), px(14.))
                        .hover_color(theme.danger_text)
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.remove(gone.clone(), window, cx);
                        })),
                )
        });
        let edge = theme.border_strong;
        div()
            .id(SharedString::from(format!("rule-{}", rule.id)))
            .px(px(12.))
            .py(px(10.))
            .flex()
            .items_start()
            .gap(px(12.))
            .rounded(px(10.))
            .border_1()
            .border_color(theme.border)
            .hover(move |s| s.border_color(edge))
            .when(!rule.enabled, |row| row.opacity(0.6))
            .child(about)
            .children(tools)
            .into_any_element()
    }

    fn listing(&mut self, cx: &mut Context<Self>) -> DialogFrame {
        let theme = cx.theme().clone();
        let mut body = div().mx(px(-4.)).flex().flex_col().gap(px(8.));
        match &self.list {
            None if self.failed => {
                body = body.child(
                    note("Couldn’t load automations.", cx)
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
            None => body = body.child(note("Loading…", cx)),
            Some(list) => {
                if !list.entitled {
                    body = body.child(
                        div()
                            .px(px(12.))
                            .py(px(10.))
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .rounded(px(8.))
                            .bg(theme.accent_bg)
                            .text_size(px(13.))
                            .text_color(theme.accent_text)
                            .child(icon("Zap").size(px(16.)))
                            .child("Chat automations come with a plan that includes Automations."),
                    );
                }
                if list.automations.is_empty() {
                    body = body.child(
                        div()
                            .px(px(24.))
                            .py(px(32.))
                            .flex()
                            .flex_col()
                            .items_center()
                            .gap(px(4.))
                            .text_center()
                            .child(
                                div()
                                    .size(px(40.))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .rounded_full()
                                    .bg(theme.accent_bg)
                                    .child(icon("Zap").size(px(20.)).color(theme.accent_text)),
                            )
                            .child(
                                div()
                                    .mt(px(4.))
                                    .line_height(px(21.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child("No automations yet"),
                            )
                            .child(
                                div()
                                    .max_w(px(340.))
                                    .text_size(px(13.))
                                    .line_height(px(19.5))
                                    .text_color(theme.text_secondary)
                                    .child(
                                        "Answer “where’s the wifi password?” once, or quietly \
                                         suggest “folks” whenever someone says “guys”.",
                                    ),
                            ),
                    );
                }
                let rules = list.automations.clone();
                body = body.children(rules.iter().map(|rule| self.row(rule, cx)));
            }
        }
        let can = self.list.as_ref().is_some_and(|list| list.can_manage && list.entitled);
        DialogFrame::new("Automations")
            .description(
                "The bot answers when a message mentions a keyword: with text you write, or a \
                 reply an AI writes from your instructions. It can answer everyone, or only the \
                 person who set it off.",
            )
            .child(body)
            .footer(
                Button::new("close", "Close")
                    .kind(ButtonKind::Subtle)
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
            )
            .when(can, |frame| {
                frame.footer(
                    Button::new("new", "New automation")
                        .kind(ButtonKind::Primary)
                        .icon("Plus")
                        .on_click(cx.listener(|this, _, window, cx| {
                            let blank = ChatAutomation {
                                enabled: true,
                                matches: "word".into(),
                                reply: "text".into(),
                                visibility: "public".into(),
                                cooldown_seconds: 60,
                                ..Default::default()
                            };
                            this.edit(blank, window, cx);
                        })),
                )
            })
    }
}

fn keyword(word: &str, cx: &App) -> Div {
    let theme = cx.theme();
    div()
        .px(px(7.))
        .py(px(1.))
        .flex()
        .items_center()
        .gap(px(4.))
        .rounded_full()
        .bg(theme.accent_bg)
        .text_color(theme.accent_text)
        .text_size(px(12.))
        .line_height(px(18.))
        .child(word.to_string())
}

impl Editor {
    /// The rule as the form has it, ready to save.
    fn whole(&self, cx: &App) -> ChatAutomation {
        let ai = self.rule.reply.as_ref() == "ai";
        let least = if ai { 30 } else { 5 };
        let wait = self.rule.cooldown_seconds.max(least);
        let wait = WAITS.iter().map(|(wait, _)| *wait).find(|one| *one >= wait).unwrap_or(86_400);
        ChatAutomation {
            name: text(&self.name, cx).into(),
            keywords: keywords(&self.rule.keywords, &self.word.read(cx).value()),
            text: self.text.read(cx).value().as_ref().into(),
            prompt: self.prompt.read(cx).value().as_ref().into(),
            include_dms: self.all && !ai && self.rule.include_dms,
            cooldown_seconds: wait,
            ..self.rule.clone()
        }
    }

    fn draw(
        &self,
        list: &ChatAutomations,
        window: &mut Window,
        cx: &mut Context<Automations>,
    ) -> DialogFrame {
        let theme = cx.theme().clone();
        let rule = self.whole(cx);
        let ai = rule.reply.as_ref() == "ai";
        let fresh = rule.id.is_empty();
        let ready = !rule.name.is_empty()
            && !rule.keywords.is_empty()
            && !(if ai { &rule.prompt } else { &rule.text }).trim().is_empty();
        let hint = |text: SharedString| small(text, cx);
        let this = cx.weak_entity();
        // What a select or a set of segments does with what's picked.
        let set = move |change: fn(&mut Editor, &str)| {
            let this = this.clone();
            move |value: SharedString, _: &mut Window, cx: &mut App| {
                let _ =
                    this.update(cx, |this, cx| this.change(|editor| change(editor, &value), cx));
            }
        };

        let focused = self.word.focus_handle(cx).is_focused(window);
        let words = self.rule.keywords.iter().map(|word| {
            let (gone, lit) = (word.clone(), theme.accent_bg_hover);
            keyword(word, cx).child(
                div()
                    .id(SharedString::from(format!("drop-{word}")))
                    .role(Role::Button)
                    .aria_label(format!("Remove {word}"))
                    .p(px(2.))
                    .rounded_full()
                    .cursor_pointer()
                    .hover(move |s| s.bg(lit))
                    .child(icon("X").size(px(10.)))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.change(|editor| editor.rule.keywords.retain(|w| *w != gone), cx);
                    })),
            )
        });
        let words = phoenix_ui::field(focused, cx)
            .h_auto()
            .min_h(px(34.))
            .px(px(8.))
            .py(px(4.))
            .flex_wrap()
            .gap(px(5.))
            .text_size(px(14.))
            .capture_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                let empty = |editor: &Editor| editor.word.read(cx).value().is_empty();
                if event.keystroke.key == "backspace" && this.editor.as_ref().is_some_and(empty) {
                    this.change(|editor| drop(editor.rule.keywords.pop()), cx);
                }
            }))
            .children(words.collect::<Vec<_>>())
            .child(div().flex_1().min_w(px(90.)).child(Input::new(&self.word)));
        let how =
            MATCHES.iter().find(|(id, ..)| *id == rule.matches.as_ref()).unwrap_or(&MATCHES[0]);
        let how_picked = Select::new(
            "match",
            "How keywords match",
            how.0,
            MATCHES.map(|(id, name, _)| Choice::new(id, name)),
        )
        .on_change(set(|editor, how| editor.rule.matches = how.into()));

        let ai_off = !list.ai.available;
        let mut reply = named(
            label("The bot replies with", false, cx),
            div().flex().child(
                div().w(px(280.)).child(
                    Segments::new(
                        "reply",
                        rule.reply.to_string(),
                        [Choice::new("text", "Text I write"), Choice::new("ai", "AI reply")]
                            .into_iter()
                            .filter(|choice| ai || !ai_off || choice.value.as_ref() == "text"),
                    )
                    .on_change(set(|editor, reply| editor.rule.reply = reply.into())),
                ),
            ),
        );
        if ai_off {
            let why = list.ai.reason.as_deref().unwrap_or("AI isn’t available");
            reply = reply.child(hint(format!("AI replies are off: {why}.").into()));
        }
        reply = match ai {
            false => reply.child(TextArea::new(&self.text)).child(hint(
                "{user} is who wrote the message, {channel} the conversation and {keyword} the \
                 word that matched. Markdown works."
                    .into(),
            )),
            true => reply.child(TextArea::new(&self.prompt)).child(hint(
                "The AI reads these instructions and the recent messages here, and writes one \
                 short reply. It can’t open pages or see anything outside this conversation. \
                 Replies count towards the workspace’s AI budget."
                    .into(),
            )),
        };
        let private = rule.visibility.as_ref() == "private";
        let seen = named(
            label("Who sees the reply", false, cx),
            div().flex().child(
                div().w(px(280.)).child(
                    Segments::new(
                        "seen",
                        rule.visibility.to_string(),
                        [
                            Choice::new("public", "Everyone here"),
                            Choice::new("private", "Only the asker"),
                        ],
                    )
                    .on_change(set(|editor, seen| editor.rule.visibility = seen.into())),
                ),
            ),
        );
        let least = if ai { 30 } else { 5 };
        let waits = WAITS.into_iter().filter(|(wait, _)| *wait >= least);
        let wait = Select::new(
            "wait",
            "Wait between replies",
            rule.cooldown_seconds.to_string(),
            waits.map(|(wait, name)| Choice::new(wait.to_string(), name)),
        )
        .on_change(set(|editor, wait| {
            editor.rule.cooldown_seconds = wait.parse().unwrap_or(60);
        }));
        let every = if private { "Once per person every" } else { "At most once every" };
        let mut rest =
            div().flex().flex_wrap().gap(px(16.)).child(named(label(every, false, cx), wait));
        if list.can_manage_all && fresh {
            let places = [
                Choice::new("room", "Just this conversation"),
                Choice::new("all", "Whole workspace"),
            ];
            let place = if self.all { "all" } else { "room" };
            let place = Select::new("place", "Where it watches", place, places)
                .on_change(set(|editor, place| editor.all = place == "all"));
            rest = rest.child(named(label("Watches", false, cx), place));
        }
        let dms = (list.can_manage_all && self.all).then(|| {
            let this = cx.weak_entity();
            let says = match ai {
                true => "AI replies never read DMs.",
                false => {
                    "Text replies only. Nobody reads the messages: the bot just checks them for \
                     your keywords."
                }
            };
            let switch = Switch::new("dms", "Also watch DMs and group chats", rule.include_dms)
                .disabled(ai)
                .on_change(move |on, _, cx| {
                    let _ = this.update(cx, |this, cx| {
                        this.change(|editor| editor.rule.include_dms = on, cx);
                    });
                });
            setting("Also in DMs and groups", Some(says.into()), switch, cx)
        });
        let sample = text(&self.sample, cx);
        let tried = (!sample.is_empty()).then(|| {
            let hit = matched(&rule.keywords, &rule.matches, &sample);
            let row = div().flex().items_center().gap(px(6.)).text_size(px(12.));
            match hit {
                Some(word) => row
                    .text_color(theme.accent_text)
                    .child(icon("Check").size(px(12.)))
                    .child(format!("Matches “{word}”")),
                None => {
                    row.text_color(theme.text_tertiary).child("No match: the bot would stay quiet.")
                }
            }
        });
        let body = div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .child(named(label("Name", false, cx), TextInput::new(&self.name)))
            .child(
                named(label("When a message mentions", false, cx), words)
                    .child(div().flex().child(how_picked))
                    .child(hint(how.2.into()))
                    .child(hint(
                        "Press Enter or comma after each one. Capitals don’t matter.".into(),
                    )),
            )
            .child(reply)
            .child(seen)
            .child(rest)
            .children(dms)
            .child(
                named(label("Try it", false, cx), TextInput::new(&self.sample))
                    .children(tried)
                    .child(hint("Type a message to see whether it would set this off.".into())),
            );
        DialogFrame::new(if fresh { "New automation" } else { "Edit automation" })
            .description(match (self.all, rule.include_dms) {
                (true, true) => "Watches every channel, DM and group chat in the workspace.",
                (true, false) => "Watches every channel in the workspace.",
                (false, _) => "Watches this conversation.",
            })
            .child(body)
            .footer(Button::new("back", "Back").kind(ButtonKind::Subtle).on_click(cx.listener(
                |this, _, _, cx| {
                    this.editor = None;
                    cx.notify();
                },
            )))
            .footer(
                Button::new("save", if fresh { "Create" } else { "Save" })
                    .kind(ButtonKind::Primary)
                    .disabled(!ready)
                    .busy(self.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
            )
    }
}

impl Render for Automations {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let frame = match (self.editor.take(), &self.list) {
            (Some(editor), Some(list)) => {
                let list = list.clone();
                let frame = editor.draw(&list, window, cx);
                self.editor = Some(editor);
                div().id("editor").contents_of(frame)
            }
            _ => {
                let frame = self.listing(cx);
                div().id("list").contents_of(frame)
            }
        };
        holds(&self.focus).child(frame)
    }
}

/// Each side of the dialog scrolls for itself.
trait Holds {
    fn contents_of(self, frame: DialogFrame) -> AnyElement;
}

impl<E: ParentElement + Styled + IntoElement> Holds for E {
    fn contents_of(self, frame: DialogFrame) -> AnyElement {
        self.flex().flex_col().min_h_0().max_h_full().child(frame).into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_keywords_as_the_server_does() {
        let words: Vec<Arc<str>> = vec!["price".into(), "wifi password".into()];
        let hit = |how: &str, message: &str| matched(&words, how, message).map(|w| w.to_string());
        assert_eq!(hit("word", "What's the PRICE?"), Some("price".into()));
        assert_eq!(hit("word", "priceless"), None);
        assert_eq!(hit("contains", "priceless"), Some("price".into()));
        assert_eq!(hit("word", "the wifi  password please"), Some("wifi password".into()));
        assert_eq!(hit("exact", "Price!"), Some("price".into()));
        assert_eq!(hit("exact", "the price"), None);
        assert_eq!(hit("word", "> price\nno"), None);
        assert_eq!(hit("word", "run `price` now"), None);
    }

    #[test]
    fn tidies_keywords() {
        let words = keywords(&["Wifi".into()], " wifi, the   router ,,\nx");
        assert_eq!(words, ["Wifi", "the router", "x"].map(Arc::<str>::from));
    }
}
