//! What a conversation looks like: its bar, its messages and what's under them.

use crate::bits::{RoomIcon, TypingDots, agent_avatar, badge, person_avatar, plural};
use crate::dialogs::{RoomDialog, open_room_dialog};
use crate::history::{Entry, Sending, Sits};
use crate::panels::PanelKind;
use crate::room::{FLASH, Look, RoomView, Spotted, Trouble, is_channel, just_now, one_line};
use crate::rooms::Rooms;
use crate::words::Around;
use gpui_kit::base::input::Copy;
use gpui_kit::{
    Animation, AnimationExt, AnyElement, App, AppContext, ClickEvent, Context, Div, ElementId,
    FontWeight, Hsla, InteractiveElement, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent,
    MouseMoveEvent, MouseUpEvent, ParentElement, Pixels, Point, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Window, canvas, div, list, prelude::FluentBuilder, px,
    relative,
};
use phoenix_core::{Route, bar_inset, day_label, full_time_label, go, sidebar_button, time_label};
use phoenix_model::{BOT_AGENT, Message, MessageKind, Reaction, ReplyRef, Room, RoomKind, Whisper};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, EmojiPicked, EmojiPicker, EmptyState, IconButton, IconName,
    MarksSpot, Menu, Place, SANS, Skeleton, custom_emoji, emoji_glyph, icon, motion, open_popover,
    scrollbar, tooltip,
};
use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

const GUTTER: Pixels = px(36.);
/// Slow enough to say so.
const SLOW: Duration = Duration::from_millis(600);
const QUICK: [&str; 3] = ["👍", "❤️", "😂"];

/// Who a message is from, for the top of its row.
struct Author {
    face: AnyElement,
    name: SharedString,
    badge: Option<&'static str>,
    /// Who an agent answers for.
    of: Option<SharedString>,
    person: Option<Arc<str>>,
}

fn author(message: &Message, rooms: &Rooms) -> Author {
    let person = rooms.person(&message.author_id);
    let name = person.map_or("Someone", |person| &person.name);
    let Some(id) = &message.agent_id else {
        return Author {
            face: person_avatar(person, GUTTER).into_any_element(),
            name: name.to_string().into(),
            badge: None,
            of: None,
            person: Some(message.author_id.clone()),
        };
    };
    let bot = id.as_ref() == BOT_AGENT;
    let agent = rooms.agent(id).cloned().unwrap_or_else(|| phoenix_model::ChatAgent {
        id: id.clone(),
        name: "Agent".into(),
        icon: None,
    });
    Author {
        face: agent_avatar(&agent, GUTTER).into_any_element(),
        name: agent.name.to_string().into(),
        badge: Some(if bot { "Bot" } else { "Agent" }),
        of: (!bot).then(|| format!("for {name}").into()),
        person: None,
    }
}

impl RoomView {
    // ----- One row ----------------------------------------------------------------------------------

    fn row(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let count = self.history.entries.len();
        if ix == 0 {
            return self.head(cx);
        }
        if ix > count {
            return self.tail(cx);
        }
        let at = ix - 1;
        let sits = self.history.sits(at, self.read_mark, &self.me);
        let entry = self.history.entries[at].clone();
        let whispers: Vec<_> = self.history.whispers_after(at).cloned().collect();
        let message = match entry.message.kind {
            MessageKind::System => self.system(at, &entry, window, cx),
            MessageKind::Text => self.message_row(at, &entry, sits, window, cx),
        };
        let mut row = div().w_full().flex().flex_col();
        if sits.new_day {
            row = row.child(day_line(entry.at, cx));
        }
        if sits.first_new {
            row = row.child(new_line(cx));
        }
        row = row.child(message);
        for whisper in &whispers {
            row = row.child(self.whisper(whisper, window, cx));
        }
        row.into_any_element()
    }

    /// What marks a row's place, for the pointer and for what's been read.
    fn mark(&self, id: &Arc<str>) -> impl IntoElement + use<> {
        let (marks, id) = (self.marks.clone(), id.clone());
        canvas(move |bounds, _, _| marks.borrow_mut().push((id, bounds)), |_, _, _, _| {})
            .absolute()
            .inset_0()
    }

    fn words(
        &mut self,
        at: usize,
        id: &Arc<str>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let words = self.words_for(at, cx);
        self.draw_words(&words, id, window, cx)
    }

    fn draw_words(
        &self,
        words: &crate::words::Words,
        id: &Arc<str>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let selected = |key: &_, len| -> Option<Range<usize>> { self.selected_in(key, len) };
        let around = Around { flows: &self.flows, selected: &selected, act: &self.act };
        words.draw(id, Some(&around), window, cx)
    }

    fn message_row(
        &mut self,
        at: usize,
        entry: &Entry,
        sits: Sits,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme().clone();
        let message = &entry.message;
        let id = message.id.clone();
        let hovered = self.hovered.as_ref() == Some(&id);
        let editor = match &self.editing {
            Some((of, editor, _)) if *of == id => Some(editor.clone()),
            _ => None,
        };
        let failed = entry.sending == Sending::Failed;
        let mentioned = !message.deleted && self.mentions_me(message);

        let gutter = div().w(GUTTER).flex_none().flex().justify_center().items_start();
        let mut content = div().flex_1().min_w_0().flex().flex_col();
        let gutter = if sits.grouped {
            gutter.when(hovered, |gutter| {
                gutter.child(
                    div()
                        .whitespace_nowrap()
                        .text_size(px(10.5))
                        .line_height(px(21.))
                        .text_color(theme.text_tertiary)
                        .child(short_time(entry.at)),
                )
            })
        } else {
            let from = author(message, self.rooms.read(cx));
            let opens = from.person.clone();
            let name = div()
                .id("name")
                .truncate()
                .text_size(px(14.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme.text_primary)
                .child(from.name);
            let face = div().id("face").rounded_full().child(from.face);
            let (name, face) = match opens {
                Some(person) => {
                    let (rooms, again) = (self.rooms.clone(), person.clone());
                    let open = move |event: &ClickEvent, window: &mut Window, cx: &mut App| {
                        crate::person::show(&person, event.position(), &rooms, window, cx);
                    };
                    let rooms = self.rooms.clone();
                    (
                        name.cursor_pointer().on_click(open).hover(|s| s.underline()),
                        face.cursor_pointer().on_click(move |event, window, cx| {
                            crate::person::show(&again, event.position(), &rooms, window, cx);
                        }),
                    )
                }
                None => (name, face),
            };
            let quiet = |size: f32| {
                div()
                    .flex_none()
                    .text_size(px(size))
                    .text_color(theme.text_tertiary)
                    .whitespace_nowrap()
            };
            content = content.child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .line_height(px(20.))
                    .child(name)
                    .children(from.badge.map(|label| badge(label, cx)))
                    .children(from.of.map(|of| quiet(12.).min_w_0().truncate().child(of)))
                    .child(
                        quiet(12.)
                            .id("time")
                            .child(time_label(entry.at))
                            .tooltip(tooltip(full_time_label(entry.at))),
                    )
                    .when(message.pinned_at.is_some(), |head| {
                        head.child(icon("Pin").size(px(12.)).color(theme.text_tertiary))
                    }),
            );
            gutter.child(face)
        };

        content = if let Some(editor) = &editor {
            content.child(editor.clone())
        } else if message.deleted {
            content.child(
                div()
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .italic()
                    .text_color(theme.text_tertiary)
                    .child("Message deleted"),
            )
        } else {
            let words = self.words_for(at, cx);
            let chess = words.chess.clone();
            let drawn = self.draw_words(&words, &id, window, cx);
            // Dimmed only if sending is slow: a quick send looks sent from the first frame.
            let slow = match entry.sending {
                Sending::Going(since) if since.elapsed() > SLOW => true,
                Sending::Going(since) => {
                    let left = SLOW.saturating_sub(since.elapsed()) + Duration::from_millis(20);
                    self.redraw_in(left, cx);
                    false
                }
                _ => false,
            };
            content
                .child(drawn.when(slow, |drawn| drawn.opacity(0.55)))
                .children(chess.map(|game| self.game(&game, cx)))
        };
        if failed {
            content = content.child(self.failed(&id, cx));
        }
        if !message.reactions.is_empty() {
            content = content.child(self.reactions(message, hovered, window, cx));
        }

        let bg = if mentioned {
            Some(if hovered { theme.mention_bg_hover } else { theme.mention_bg })
        } else if editor.is_some() {
            Some(theme.accent_bg.opacity(0.6))
        } else {
            hovered.then(|| theme.bg_hover.opacity(0.55))
        };
        let reply = message.reply_to.as_ref().filter(|_| !message.deleted);
        let reply = reply.map(|to| self.reply_line(to, cx));
        let tools = (hovered && entry.settled() && !message.deleted && editor.is_none())
            .then(|| self.toolbar(message, window, cx));
        let (menu_id, reply_id) = (id.clone(), id.clone());
        let settled = entry.settled() && !message.deleted && editor.is_none();
        let row = div()
            .id(ElementId::Name(SharedString::from(id.to_string())))
            .relative()
            .w_full()
            .pl(px(16.))
            .pr(px(20.))
            .py(px(2.))
            .when(!sits.grouped || reply.is_some(), |row| row.mt(px(14.)))
            .when(!sits.grouped, |row| row.pt(px(4.)))
            .when_some(bg, |row, bg| row.bg(bg))
            .when(mentioned, |row| row.child(edge_bar(theme.mention_text)))
            .children(self.glow(&id, cx))
            .child(self.mark(&id))
            .children(reply)
            .child(div().flex().gap(px(12.)).child(gutter).child(content))
            .children(tools)
            .when(settled, |row| {
                row.on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                        this.message_menu(&menu_id, Place::at(event.position), true, window, cx);
                    }),
                )
                .on_click(cx.listener(
                    move |this, event: &ClickEvent, window, cx| {
                        // Beside the words. On them, a double click picks out one.
                        if event.click_count() == 2 && this.selection.ends.is_none() {
                            this.reply(&reply_id, window, cx);
                        }
                    },
                ))
            });
        // Sent messages show at once; others' rise in.
        if just_now(entry.arrived) {
            let key = ElementId::Name(format!("rise-{id}").into());
            return motion::arrive(
                row,
                key,
                Duration::from_millis(260),
                motion::ease_spatial,
                |row, t| row.opacity(t).top(px(8. * (1. - t))),
                cx,
            );
        }
        row.into_any_element()
    }

    /// The light over a message that was jumped to.
    fn glow(&self, id: &Arc<str>, cx: &App) -> Option<AnyElement> {
        let (of, since) = self.lit.as_ref()?;
        if of != id || since.elapsed() > FLASH {
            return None;
        }
        let theme = cx.theme();
        let light = div().absolute().inset_0().bg(theme.accent_bg_hover);
        let light = light.child(edge_bar(theme.accent));
        let key = format!("glow-{id}-{:?}", since);
        Some(
            light
                .with_animation(
                    ElementId::Name(key.into()),
                    Animation::new(FLASH),
                    // Holds for a third of it, then goes.
                    |light, t| light.opacity(1. - ((t - 0.35) / 0.65).clamp(0., 1.)),
                )
                .into_any_element(),
        )
    }

    fn redraw_in(&self, wait: Duration, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx: &mut gpui_kit::AsyncApp| {
            cx.background_executor().timer(wait).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        })
        .detach();
    }

    fn mentions_me(&self, message: &Message) -> bool {
        let mine = self.is_mine(message);
        let body = &message.body;
        let named = body.contains(&format!("<@{}>", self.me));
        let wide = ["<!here>", "<!channel>", "<!everyone>"].iter().any(|wide| body.contains(wide));
        let reply = message
            .reply_to
            .as_ref()
            .is_some_and(|to| to.author_id == self.me && to.agent_id.is_none() && to.ping);
        !mine && (named || wide || reply)
    }

    fn game(&mut self, id: &Arc<str>, cx: &mut Context<Self>) -> AnyElement {
        let card = match self.games.get(id) {
            Some(card) => card.clone(),
            None => {
                let (room, rooms) = (self.id.clone(), self.rooms.clone());
                let card = cx.new(|cx| crate::chess::GameCard::new(room, id.clone(), rooms, cx));
                // It grows as a game goes on.
                let game = id.clone();
                cx.subscribe(&card, move |this, _, _: &crate::chess::Resized, cx| {
                    let mut entries = this.history.entries.iter();
                    let holds = |entry: &Entry| entry.message.body.contains(game.as_ref());
                    if let Some(at) = entries.rposition(holds) {
                        this.list.remeasure_items(at + 1..at + 2);
                    }
                    cx.notify();
                })
                .detach();
                self.games.insert(id.clone(), card.clone());
                card
            }
        };
        div().mt(px(4.)).child(card).into_any_element()
    }

    fn failed(&self, id: &Arc<str>, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (again, drop) = (id.clone(), id.clone());
        let link = |key: &'static str, label: &'static str| {
            div()
                .id(key)
                .role(Role::Button)
                .aria_label(label)
                .cursor_pointer()
                .underline()
                .child(label)
        };
        div()
            .mt(px(2.))
            .flex()
            .gap(px(4.))
            .text_size(px(12.))
            .line_height(px(18.))
            .text_color(theme.danger_text)
            .child("Couldn’t send.")
            .child(link("again", "Try again").on_click(cx.listener(move |this, _, _, cx| {
                this.retry(&again, cx);
            })))
            .child("·")
            .child(link("discard", "Delete").on_click(cx.listener(move |this, _, _, cx| {
                this.discard(&drop, cx);
            })))
    }

    fn reply_line(&self, to: &ReplyRef, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let rooms = self.rooms.read(cx);
        // The message itself, if it's here, is newer than what the reply was sent with.
        let known = self.message(&to.id);
        let deleted = to.deleted || known.is_some_and(|message| message.deleted);
        let agent = to.agent_id.as_ref().and_then(|id| rooms.agent(id));
        let person = rooms.person(&to.author_id);
        let mine = to.agent_id.is_none() && to.author_id == self.me;
        let name = match agent {
            Some(agent) => agent.name.to_string(),
            None => person.map_or("someone".to_string(), |person| person.name.to_string()),
        };
        let name = if to.ping { format!("@{name}") } else { name };
        let words = one_line(known.map_or(&to.excerpt, |message| &message.body), rooms);
        let face = match agent {
            Some(agent) => agent_avatar(agent, px(16.)).into_any_element(),
            None => person_avatar(person, px(16.)).into_any_element(),
        };
        let line = div()
            .absolute()
            .left(px(17.))
            .top(relative(0.5))
            .bottom(px(-6.))
            .w(px(26.))
            .border_l_2()
            .border_t_2()
            .border_color(theme.border_strong)
            .rounded_tl(px(6.));
        let (id, lit) = (to.id.clone(), theme.text_primary);
        let row = div()
            .id("reply")
            .relative()
            .flex()
            .items_center()
            .gap(px(6.))
            .pl(px(48.))
            .py(px(2.))
            .text_size(px(12.5))
            .line_height(px(18.))
            .text_color(theme.text_secondary)
            .child(line);
        if deleted {
            return row.child(div().italic().child("Original message was deleted"));
        }
        row.cursor_pointer()
            .hover(move |s| s.text_color(lit))
            .child(face)
            .child(
                div()
                    .flex_none()
                    .max_w(relative(0.4))
                    .truncate()
                    .font_weight(FontWeight::SEMIBOLD)
                    .when(mine, |name| name.text_color(theme.accent_text))
                    .child(name),
            )
            .child(div().min_w_0().truncate().child(words))
            .on_click(cx.listener(move |this, _, _, cx| this.jump(&id, cx)))
    }

    fn reactions(
        &self,
        message: &Message,
        hovered: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let can = self.can_post(cx);
        let mut row = div().mt(px(4.)).flex().flex_wrap().gap(px(4.));
        for (ix, reaction) in message.reactions.iter().enumerate() {
            let on = reaction.users.contains(&self.me);
            let glyph = reaction_glyph(&reaction.emoji, px(16.), window, cx);
            let (edge, bg, ink) = match on {
                true => (theme.accent.opacity(0.55), theme.accent_bg, theme.accent_text),
                false => (theme.border, theme.bg_secondary, theme.text_secondary),
            };
            let (id, emoji) = (message.id.clone(), reaction.emoji.clone());
            let strong = if on { edge } else { theme.border_strong };
            row = row.child(
                div()
                    .id(("reaction", ix))
                    .role(Role::Button)
                    .aria_label(format!("{} {}", reaction_name(&reaction.emoji), reaction.count))
                    .h(px(24.))
                    .px(px(7.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .rounded_full()
                    .border_1()
                    .border_color(edge)
                    .bg(bg)
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(ink)
                    .child(glyph)
                    .child(div().min_w(px(8.)).child(reaction.count.to_string()))
                    .tooltip(tooltip(self.who_reacted(reaction, cx)))
                    .when(can, |pill| {
                        pill.cursor_pointer().hover(move |s| s.border_color(strong)).on_click(
                            cx.listener(move |this, _, _, cx| {
                                this.react(&id, &emoji, None, cx);
                            }),
                        )
                    }),
            );
        }
        if can && (hovered || self.react_row.is_open()) {
            let id = message.id.clone();
            let mine = self.hovered.as_ref() == Some(&message.id);
            if mine {
                row = row.child(
                    div()
                        .id("add")
                        .role(Role::Button)
                        .aria_label("Add reaction")
                        .h(px(24.))
                        .px(px(6.))
                        .flex()
                        .items_center()
                        .rounded_full()
                        .border_1()
                        .border_color(theme.border)
                        .bg(theme.bg_secondary)
                        .cursor_pointer()
                        .hover(|s| s.border_color(theme.border_strong))
                        .child(icon("SmilePlus").size(px(14.)).color(theme.text_tertiary))
                        .spot(&self.react_row)
                        .on_click(cx.listener(move |this, _, window, cx| {
                            let place = Place::above(&this.react_row);
                            this.pick_reaction(&id, place, window, cx);
                        })),
                );
            }
        }
        row
    }

    fn who_reacted(&self, reaction: &Reaction, cx: &App) -> SharedString {
        let rooms = self.rooms.read(cx);
        let mut names: Vec<String> = Vec::new();
        for id in reaction.users.iter().filter(|id| **id != self.me).take(6) {
            names.extend(rooms.person(id).map(|person| person.name.to_string()));
        }
        if reaction.users.contains(&self.me) {
            names.push("You".into());
        }
        let more = (reaction.count as usize).saturating_sub(names.len());
        let more = if more > 0 { format!(" and {more} more") } else { String::new() };
        let emoji = reaction_name(&reaction.emoji);
        format!("{}{more} reacted with {emoji}", names.join(", ")).into()
    }

    fn pick_reaction(
        &mut self,
        id: &Arc<str>,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let picker = cx.new(|cx| EmojiPicker::new(window, cx));
        let id = id.clone();
        cx.subscribe(&picker, move |this, _, picked, cx| {
            let emoji = match picked {
                EmojiPicked::Unicode(emoji) => emoji.to_string(),
                EmojiPicked::Custom { file_id, name } => format!("<:{name}:{file_id}>"),
            };
            this.react(&id, &emoji, Some(true), cx);
        })
        .detach();
        open_popover(place, picker, window, cx);
    }

    // ----- What can be done to a message -------------------------------------------------------------

    fn toolbar(
        &self,
        message: &Message,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let can = self.can_post(cx);
        let id = message.id.clone();
        let wash = theme.bg_hover;
        let mut bar = div()
            .id("tools")
            .absolute()
            .top(px(-16.))
            .right(px(16.))
            .occlude()
            .flex()
            .items_center()
            .gap(px(1.))
            .p(px(2.))
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone());
        if can {
            for (ix, emoji) in QUICK.into_iter().enumerate() {
                let id = id.clone();
                bar = bar.child(
                    div()
                        .id(("quick", ix))
                        .role(Role::Button)
                        .aria_label(format!("React with {emoji}"))
                        .size(px(28.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded(px(6.))
                        .cursor_pointer()
                        .hover(move |s| s.bg(wash))
                        .child(emoji_glyph(emoji, px(18.), window, cx))
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.react(&id, emoji, None, cx);
                        })),
                );
            }
        }
        let tool = |key: &'static str, icon: IconName, label: &'static str| {
            IconButton::new(key, icon, label).size(px(28.), px(16.))
        };
        let (react, reply, edit, more) = (id.clone(), id.clone(), id.clone(), id);
        bar.when(can, |bar| {
            bar.child(tool("react", "SmilePlus", "Add reaction").spot(&self.react_bar).on_click(
                cx.listener(move |this, _, window, cx| {
                    let place = Place::below(&this.react_bar).end();
                    this.pick_reaction(&react, place, window, cx);
                }),
            ))
            .child(
                tool("reply", "Reply", "Reply").on_click(
                    cx.listener(move |this, _, window, cx| this.reply(&reply, window, cx)),
                ),
            )
        })
        .when(self.is_editable(message) && can, |bar| {
            bar.child(
                tool("edit", "Pencil", "Edit")
                    .on_click(cx.listener(move |this, _, window, cx| this.edit(&edit, window, cx))),
            )
        })
        .child(tool("more", "MoreHorizontal", "More").spot(&self.more).on_click(
            cx.listener(move |this, _, window, cx| {
                let place = Place::below(&this.more).end();
                this.message_menu(&more, place, false, window, cx);
            }),
        ))
    }

    /// Everything that can be done to a message, from its "…" or a right-click.
    fn message_menu(
        &mut self,
        id: &Arc<str>,
        place: Place,
        whole: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(message) = self.message(id).cloned() else {
            return;
        };
        self.hovered = Some(id.clone());
        let can = self.can_post(cx);
        let keeps = self.can_moderate(cx);
        let (mine, editable) = (self.is_mine(&message), self.is_editable(&message));
        let has_words = !message.body.starts_with("<activity:");
        let pinned = message.pinned_at.is_some();
        let selected = self.has_selection();
        let this = cx.weak_entity();
        // Each does one thing to this message.
        let run = |does: fn(&mut Self, &Arc<str>, &mut Window, &mut Context<Self>)| {
            let (this, id) = (this.clone(), id.clone());
            move |window: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| does(this, &id, window, cx));
            }
        };
        let picker = place.clone();
        let react = {
            let (this, id) = (this.clone(), id.clone());
            move |window: &mut Window, cx: &mut App| {
                let (this, id, place) = (this.clone(), id.clone(), picker.clone());
                // Once the menu has gone.
                window.defer(cx, move |window, cx| {
                    let _ = this.update(cx, |this, cx| this.pick_reaction(&id, place, window, cx));
                });
            }
        };
        Menu::show(place, window, cx, |menu| {
            menu.when(selected, |menu| {
                menu.item(
                    "Copy",
                    "Copy selection",
                    run(|this, _, _, cx| {
                        this.copy_selection(cx);
                    }),
                )
                .keys("mod+c")
                .rule()
            })
            .when(whole && can, |menu| menu.item("SmilePlus", "Add reaction", react))
            .when(can, |menu| {
                menu.item(
                    "Reply",
                    "Reply",
                    run(|this, id, window, cx| {
                        this.reply(id, window, cx);
                    }),
                )
            })
            .when(editable && can, |menu| {
                menu.item(
                    "Pencil",
                    "Edit message",
                    run(|this, id, window, cx| {
                        this.edit(id, window, cx);
                    }),
                )
            })
            .when(can && has_words, |menu| {
                menu.item(
                    "Quote",
                    "Quote",
                    run(|this, id, window, cx| {
                        this.quote(id, window, cx);
                    }),
                )
            })
            .when(keeps, |menu| {
                let (icon, label) =
                    if pinned { ("PinOff", "Unpin") } else { ("Pin", "Pin message") };
                menu.item(
                    icon,
                    label,
                    run(|this, id, _, cx| {
                        let pinned = this.message(id).is_some_and(|m| m.pinned_at.is_some());
                        this.pin(id, !pinned, cx);
                    }),
                )
            })
            .item(
                "MailOpen",
                "Mark unread",
                run(|this, id, _, cx| {
                    if let Some(message) = this.message(id).cloned() {
                        this.mark_unread(&message, cx);
                    }
                }),
            )
            .rule()
            .when(has_words, |menu| {
                menu.item("Copy", "Copy text", run(|this, id, _, cx| this.copy_text(id, cx)))
            })
            .item("Link", "Copy link", run(|this, id, _, cx| this.copy_link(id, cx)))
            .rule()
            .when(mine || keeps, |menu| {
                menu.item(
                    "Trash2",
                    "Delete message",
                    run(|this, id, window, cx| {
                        this.delete(id, window, cx);
                    }),
                )
                .danger()
            })
        });
    }

    // ----- Rows that aren't someone talking -----------------------------------------------------------

    fn system(
        &mut self,
        at: usize,
        entry: &Entry,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let body = &entry.message.body;
        let id = entry.message.id.clone();
        let words = self.words(at, &id, window, cx);
        let color = cx.theme().text_tertiary;
        div()
            .relative()
            .mt(px(4.))
            .pl(px(16.))
            .pr(px(20.))
            .py(px(3.))
            .flex()
            .gap(px(12.))
            .children(self.glow(&id, cx))
            .child(self.mark(&id))
            .child(
                div()
                    .w(GUTTER)
                    .h(px(20.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(icon(system_icon(body)).size(px(14.)).color(color)),
            )
            .child(div().flex_1().min_w_0().child(words))
            .into_any_element()
    }

    fn whisper(
        &mut self,
        whisper: &Whisper,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let id: Arc<str> = format!("w:{}", whisper.id).into();
        let words = self.words_of(&id, &whisper.body, Look::Plain, BOT_AGENT, cx);
        let words = self.draw_words(&words, &id, window, cx);
        let bot = self.rooms.read(cx).agent(BOT_AGENT).cloned().unwrap_or_default();
        let at = phoenix_core::parse_time(&whisper.created_at).unwrap_or_default();
        let dismiss = whisper.id.clone();
        div()
            .relative()
            .my(px(6.))
            .pl(px(16.))
            .pr(px(20.))
            .py(px(8.))
            .flex()
            .gap(px(12.))
            .bg(theme.accent_bg)
            .child(edge_bar(theme.accent))
            .child(div().w(GUTTER).flex_none().child(agent_avatar(&bot, GUTTER)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .line_height(px(20.))
                            .child(
                                div()
                                    .text_size(px(14.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child(bot.name.to_string()),
                            )
                            .child(badge("Bot", cx))
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .text_color(theme.text_tertiary)
                                    .child(time_label(at)),
                            ),
                    )
                    .child(words)
                    .child(
                        div()
                            .mt(px(4.))
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(theme.text_tertiary)
                            .child(icon("EyeOff").size(px(12.)).color(theme.text_tertiary))
                            .child("Only you can see this")
                            .child("·")
                            .child(
                                div()
                                    .id(ElementId::Name(format!("dismiss-{}", whisper.id).into()))
                                    .role(Role::Button)
                                    .aria_label("Dismiss")
                                    .cursor_pointer()
                                    .underline()
                                    .text_color(theme.text_secondary)
                                    .hover(|s| s.text_color(theme.text_primary))
                                    .child("Dismiss")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.dismiss_whisper(&dismiss, cx);
                                    })),
                            ),
                    ),
            )
    }

    /// Above the first message here: how the conversation began, or word that there's more.
    fn head(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        if self.history.has_older {
            return div()
                .h(px(40.))
                .flex()
                .items_center()
                .justify_center()
                .text_size(px(12.))
                .text_color(theme.text_tertiary)
                .child(if self.loading_older { "Loading earlier messages…" } else { "" })
                .into_any_element();
        }
        let Some(room) = self.room(cx) else {
            return div().h(px(40.)).into_any_element();
        };
        let label = room.label();
        let mark = match room.kind {
            RoomKind::Channel => RoomIcon::new(room, px(30.)).color(theme.text_secondary),
            _ => RoomIcon::new(room, px(40.)),
        };
        let private = room.is_private();
        let title = if is_channel(room) { format!("Welcome to #{label}") } else { label.clone() };
        let about = match room.kind {
            RoomKind::Channel => match room.topic.as_deref().filter(|topic| !topic.is_empty()) {
                Some(topic) => topic.to_string(),
                None => {
                    let who = match private {
                        true => "Only people who are added can see it.",
                        false => "Anyone in the workspace can find and join it.",
                    };
                    format!("This is the very start of #{label}. {who}")
                }
            },
            RoomKind::Dm => format!(
                "This is the start of your conversation with {label}. Only the two of you can see it."
            ),
            RoomKind::Group => "This is the start of this group conversation. Only the people in \
                                it can see it."
                .into(),
        };
        let button = |key: &'static str, label: &'static str, dialog: RoomDialog| {
            let id = self.id.clone();
            Button::new(key, label).small().on_click(move |_, window, cx| {
                open_room_dialog(dialog, &id, window, cx);
            })
        };
        let topicless = room.topic.as_deref().is_none_or(str::is_empty);
        let dm = room.kind == RoomKind::Dm;
        let mut buttons = Vec::new();
        if room.joined {
            let label = if dm { "Start a group" } else { "Add people" };
            buttons.push(button("people", label, RoomDialog::People).icon("UserPlus"));
        }
        if !dm {
            buttons
                .push(button("agents", "Bring in an agent", RoomDialog::Agents).icon("Sparkles"));
        }
        if is_channel(room) && room.can_manage && topicless {
            buttons.push(button("topic", "Set a topic", RoomDialog::Settings));
        }
        div()
            .pt(px(40.))
            .pl(px(16.))
            .pr(px(20.))
            .pb(px(12.))
            .flex()
            .flex_col()
            .items_start()
            .child(
                div()
                    .size(px(64.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(18.))
                    .bg(theme.bg_hover)
                    .child(mark),
            )
            .child(
                div()
                    .mt(px(12.))
                    .text_size(px(24.))
                    .line_height(px(32.))
                    .font_weight(FontWeight::BOLD)
                    .child(title),
            )
            .child(
                div()
                    .mt(px(4.))
                    .max_w(px(520.))
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .text_color(theme.text_secondary)
                    .child(about),
            )
            .child(div().mt(px(16.)).flex().flex_wrap().gap(px(8.)).children(buttons))
            .into_any_element()
    }

    /// Under the last message: agents at work, and room to breathe.
    fn tail(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let rooms = self.rooms.read(cx);
        let rows = self.thinking.iter().filter(|_| !self.history.has_newer).map(|busy| {
            let agent =
                rooms.agent(&busy.agent_id).cloned().unwrap_or_else(|| phoenix_model::ChatAgent {
                    id: busy.agent_id.clone(),
                    name: "Agent".into(),
                    icon: None,
                });
            let doing = busy.activity.as_deref().unwrap_or("is thinking").to_string();
            div()
                .mt(px(10.))
                .pt(px(8.))
                .pl(px(16.))
                .pr(px(20.))
                .pb(px(4.))
                .flex()
                .items_center()
                .gap(px(12.))
                .child(agent_avatar(&agent, GUTTER))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .min_w_0()
                        .text_size(px(14.))
                        .line_height(px(20.))
                        .text_color(theme.text_secondary)
                        .child(
                            div()
                                .flex_none()
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(theme.text_primary)
                                .child(agent.name.to_string()),
                        )
                        .child(div().min_w_0().truncate().child(doing))
                        .child(TypingDots(format!("thinking-{}", agent.id).into())),
                )
        });
        div().pb(px(12.)).children(rows.collect::<Vec<_>>()).into_any_element()
    }

    // ----- The pointer --------------------------------------------------------------------------------

    fn holding(&self) -> bool {
        self.more.is_open() || self.react_bar.is_open() || self.react_row.is_open()
    }

    /// Which message the pointer is on, from where they were drawn. Rows don't track it
    /// themselves: scrolling moves them under a still pointer.
    fn point_at(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        if self.holding() || self.selection.dragging {
            return;
        }
        let inside = self.list.viewport_bounds().contains(&at);
        let marks = self.marks.borrow();
        // The toolbar sticks out over the row above.
        let tools =
            marks.iter().find(|(id, _)| self.hovered.as_ref() == Some(id)).filter(|(_, bounds)| {
                at.x > bounds.right() - px(260.)
                    && at.x < bounds.right() - px(12.)
                    && at.y > bounds.top() - px(18.)
                    && at.y < bounds.top() + px(16.)
            });
        let plain = marks.iter().find(|(_, bounds)| bounds.contains(&at));
        let found = tools.or(plain).filter(|_| inside).map(|(id, _)| id.clone());
        drop(marks);
        if found != self.hovered {
            self.hovered = found;
            cx.notify();
        }
    }

    fn press(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let had = self.has_selection();
        self.selection.ends = None;
        self.selection.dragging = false;
        if let Some((key, offset, inside)) = self.flows.hit(event.position)
            && inside
        {
            let place = |offset| Spotted { key: key.clone(), offset };
            let ends = match event.click_count {
                2 => self.flows.word(&key, offset).map(|word| (place(word.start), place(word.end))),
                3.. => Some((place(0), place(usize::MAX))),
                _ => Some((place(offset), place(offset))),
            };
            self.selection.dragging = event.click_count == 1;
            self.selection.ends = ends;
            window.focus(&self.focus, cx);
        }
        if had || self.has_selection() {
            cx.notify();
        }
    }

    fn drag(&mut self, event: &MouseMoveEvent, cx: &mut Context<Self>) {
        if self.selection.dragging && event.pressed_button == Some(MouseButton::Left) {
            if let Some((key, offset, _)) = self.flows.hit(event.position)
                && let Some((_, to)) = &mut self.selection.ends
            {
                let end = Spotted { key, offset };
                if *to != end {
                    *to = end;
                    cx.notify();
                }
            }
            // Past an edge, the messages come along.
            let view = self.list.viewport_bounds();
            let past = if event.position.y < view.top() {
                event.position.y - view.top()
            } else {
                (event.position.y - view.bottom()).max(px(0.))
            };
            if past != px(0.) {
                self.list.scroll_by(past.clamp(px(-40.), px(40.)));
                cx.notify();
            }
            return;
        }
        self.selection.dragging = false;
        self.point_at(event.position, cx);
    }

    /// Typing with a message in hand goes on in the composer.
    fn typed(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if !self.focus.is_focused(window) || !self.can_post(cx) {
            return;
        }
        let keys = &event.keystroke;
        let plain = !keys.modifiers.control && !keys.modifiers.platform && !keys.modifiers.alt;
        if keys.key == "escape" {
            return self.read(true, cx);
        }
        if let Some(text) = keys
            .key_char
            .as_ref()
            .filter(|text| plain && !text.is_empty() && !text.chars().any(char::is_control))
        {
            let text = text.clone();
            self.selection.ends = None;
            self.composer.update(cx, |composer, cx| composer.insert(&text, window, cx));
            cx.stop_propagation();
        }
    }

    // ----- The whole screen ---------------------------------------------------------------------------

    fn bar(&self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let room = self.room(cx).cloned();
        let ink = theme.text_tertiary;
        let shows = |kind: PanelKind| self.panel.as_ref().is_some_and(|p| p.read(cx).kind == kind);
        let button = |key: &'static str, icon: IconName, label: &'static str| {
            IconButton::new(key, icon, label).size(px(28.), px(16.)).color(ink)
        };
        let dialog = |button: IconButton, dialog: RoomDialog| {
            let id = self.id.clone();
            button.on_click(move |_, window, cx| open_room_dialog(dialog, &id, window, cx))
        };
        let panel = |button: IconButton, kind: PanelKind| {
            button.open(shows(kind)).on_click(cx.listener(move |this, _, window, cx| {
                this.toggle_panel(kind, window, cx);
            }))
        };
        let narrow = window.viewport_size().width < px(900.);
        let mut buttons: Vec<AnyElement> = Vec::new();
        if let Some(room) = &room {
            let dm = room.kind == RoomKind::Dm;
            let channel = is_channel(room);
            if room.joined || channel {
                let bolt = button("automations", "Zap", "Automations");
                buttons.push(dialog(bolt, RoomDialog::Automations).into_any_element());
            }
            if !dm {
                let agents = button("agents", "Sparkles", "Agents");
                buttons.push(dialog(agents, RoomDialog::Agents).into_any_element());
            }
            let pins = button("pins", "Pin", "Pinned messages");
            buttons.push(panel(pins, PanelKind::Pins).into_any_element());
            if !channel && room.joined {
                let label = if dm { "Start a group" } else { "Add people" };
                let add = button("add-people", "UserPlus", label);
                buttons.push(dialog(add, RoomDialog::People).into_any_element());
            }
            if !dm {
                let on = shows(PanelKind::Members);
                let (wash, lit) = (theme.bg_hover, theme.text_secondary);
                let ink = if on { theme.text_primary } else { ink };
                buttons.push(
                    div()
                        .id("members")
                        .role(Role::Button)
                        .aria_label("Members")
                        .h(px(28.))
                        .px(px(6.))
                        .flex()
                        .items_center()
                        .gap(px(4.))
                        .rounded(px(6.))
                        .cursor_pointer()
                        .text_size(px(12.))
                        .text_color(ink)
                        .when(on, |this| this.bg(wash))
                        .hover(move |s| s.bg(wash).text_color(lit))
                        .tooltip(tooltip("Members"))
                        .child(icon("Users").size(px(16.)).color(ink))
                        .child(room.member_count.to_string())
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.toggle_panel(PanelKind::Members, window, cx);
                        }))
                        .into_any_element(),
                );
            }
            let search = button("search", "Search", "Search this conversation");
            buttons.push(panel(search, PanelKind::Search).into_any_element());
            let paint = button("background", "Palette", "Background");
            buttons.push(dialog(paint, RoomDialog::Background).into_any_element());
            let (glyph, label) = match channel {
                true => ("Settings", "Channel settings"),
                false => ("Bell", "Conversation settings"),
            };
            buttons.push(
                dialog(button("settings", glyph, label), RoomDialog::Settings).into_any_element(),
            );
        }
        let title = room.as_ref().map(|room| {
            let (id, wash) = (self.id.clone(), theme.bg_hover);
            let name = room.label();
            div()
                .id("room")
                .role(Role::Button)
                .aria_label(format!("{name} settings"))
                .h(px(28.))
                .px(px(6.))
                .flex()
                .items_center()
                .gap(px(6.))
                .min_w_0()
                .rounded(px(6.))
                .cursor_pointer()
                .hover(move |s| s.bg(wash))
                .child(RoomIcon::new(room, px(18.)).color(theme.text_secondary))
                .child(
                    div()
                        .truncate()
                        .text_size(px(15.))
                        .line_height(px(20.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(name),
                )
                .on_click(move |_, window, cx| {
                    open_room_dialog(RoomDialog::Settings, &id, window, cx);
                })
        });
        let topic = room.as_ref().and_then(|room| room.topic.clone());
        let topic = topic.filter(|topic| !topic.is_empty() && !narrow);
        let readers = self.live.readers.iter().take(4).filter_map(|id| {
            let rooms = self.rooms.read(cx);
            let person = rooms.person(id)?;
            Some(
                div()
                    .id(ElementId::Name(format!("here-{id}").into()))
                    .ml(px(-4.))
                    .p(px(1.5))
                    .rounded_full()
                    .bg(theme.bg_primary)
                    .child(person_avatar(Some(person), px(20.)))
                    .tooltip(tooltip(format!("{} is here", person.name))),
            )
        });
        let readers: Vec<_> = readers.collect();
        div()
            .h(px(48.))
            .flex_none()
            .pl(bar_inset(cx))
            .pr(px(12.))
            .flex()
            .items_center()
            .gap(px(8.))
            .border_b_1()
            .border_color(theme.border)
            .children(sidebar_button(cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .children(title)
                    .children(topic.map(|topic| {
                        div()
                            .min_w_0()
                            .truncate()
                            .pl(px(10.))
                            .border_l_1()
                            .border_color(theme.border)
                            .text_size(px(13.))
                            .line_height(px(19.))
                            .text_color(theme.text_secondary)
                            .child(topic.to_string())
                    })),
            )
            .child(div().flex().flex_none().items_center().pr(px(4.)).children(readers))
            .child(div().flex().flex_none().items_center().gap(px(2.)).children(buttons))
    }

    fn messages(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if !self.loaded {
            return match &self.trouble {
                Some(Trouble::Failed(why)) => div()
                    .size_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(
                        EmptyState::new("Couldn’t load this conversation")
                            .icon("TriangleAlert")
                            .description(why.clone())
                            .action(Button::new("again", "Try again").on_click(cx.listener(
                                |this, _, _, cx| {
                                    this.trouble = None;
                                    this.load_newest(cx);
                                    cx.notify();
                                },
                            ))),
                    )
                    .into_any_element(),
                _ => skeleton().into_any_element(),
            };
        }
        self.marks.borrow_mut().clear();
        self.flows.clear();
        self.look(cx);
        let away = self.history.has_newer || !self.at_bottom() && self.is_far();
        let pill = away.then(|| self.jump_pill(cx));
        // The rows that scrolled under a still pointer.
        let pointer = window.mouse_position();
        let (this, rooms) = (cx.weak_entity(), self.rooms.clone());
        let after = canvas(
            |_, _, _| {},
            move |_, _, window, cx| {
                Rooms::look_up_pages(&rooms, cx);
                window.defer(cx, move |_, cx| {
                    let _ = this.update(cx, |this, cx| this.point_at(pointer, cx));
                });
            },
        );
        div()
            .id("messages")
            .size_full()
            .relative()
            .track_focus(&self.focus)
            .cursor_default()
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press))
            .on_mouse_move(cx.listener(|this, event, _, cx| this.drag(event, cx)))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _: &MouseUpEvent, _, cx| {
                    this.selection.dragging = false;
                    if !this.has_selection() {
                        this.selection.ends = None;
                    }
                    cx.notify();
                }),
            )
            .on_hover(cx.listener(|this, over, _, cx| {
                if !over && !this.holding() && this.hovered.take().is_some() {
                    cx.notify();
                }
            }))
            .child(list(self.list.clone(), cx.processor(Self::row)).size_full())
            .child(after.absolute().size_0())
            .child(scrollbar("messages-scrollbar", &self.list))
            .children(pill)
            .into_any_element()
    }

    fn jump_pill(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let label = match self.new_below {
            0 => "Jump to present".to_string(),
            count => plural(count as u64, "new message", "new messages"),
        };
        let lit = theme.accent_fill_hover;
        let pill = div()
            .id("jump")
            .role(Role::Button)
            .aria_label(label.clone())
            .h(px(30.))
            .px(px(12.))
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded_full()
            .occlude()
            .cursor_pointer()
            .bg(theme.accent_fill)
            .hover(move |s| s.bg(lit))
            .shadow(theme.shadow_popover.clone())
            .text_size(px(12.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(Hsla::white())
            .child(icon("ArrowDown").size(px(14.)).color(Hsla::white()))
            .child(label)
            .on_click(cx.listener(|this, _, _, cx| this.go_to_present(cx)));
        let row = div().absolute().bottom(px(12.)).left_0().right_0().flex().justify_center();
        motion::rise_in(row.child(pill), "jump-pill", cx)
    }

    fn foot(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let note = |child: Div| {
            child
                .flex()
                .items_center()
                .gap(px(8.))
                .px(px(12.))
                .py(px(10.))
                .rounded(px(10.))
                .border_1()
                .border_color(theme.border)
                .bg(theme.bg_secondary)
                .text_size(px(14.))
                .line_height(px(21.))
                .text_color(theme.text_secondary)
        };
        let room = self.room(cx).cloned();
        let field = match &room {
            None => div()
                .h(px(48.))
                .rounded(px(10.))
                .border_1()
                .border_color(theme.border)
                .into_any_element(),
            Some(room) if is_channel(room) && !room.joined => {
                let topic = room.topic.as_deref().filter(|topic| !topic.is_empty());
                let topic = topic.map(|topic| format!(" · {topic}")).unwrap_or_default();
                note(div())
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .child(format!("You’re looking at #{}{topic}", room.label())),
                    )
                    .child(
                        Button::new("join", "Join channel")
                            .kind(ButtonKind::Primary)
                            .small()
                            .busy(self.joining)
                            .on_click(cx.listener(|this, _, window, cx| this.join(window, cx))),
                    )
                    .into_any_element()
            }
            Some(room) if !room.can_post => note(div())
                .justify_center()
                .when(is_channel(room), |note| {
                    note.child(icon("Lock").size(px(14.)).color(theme.text_secondary))
                        .child("Only admins and the channel’s owners can post here")
                })
                .when(!is_channel(room), |note| note.child("This conversation is archived"))
                .into_any_element(),
            Some(room) => div()
                .children(self.outsiders(room, cx))
                .child(self.composer.clone())
                .into_any_element(),
        };
        let rooms = self.rooms.read(cx);
        let typing: Vec<_> = self
            .typing
            .iter()
            .filter_map(|(id, _)| Some(rooms.person(id)?.name.to_string()))
            .take(3)
            .collect();
        let one = typing.len() == 1;
        div().flex_none().px(px(16.)).pb(px(2.)).child(field).child(
            div()
                .h(px(22.))
                .px(px(4.))
                .flex()
                .items_center()
                .gap(px(6.))
                .text_size(px(12.))
                .line_height(px(18.))
                .text_color(theme.text_secondary)
                .when(!typing.is_empty(), |line| {
                    line.child(TypingDots("typing".into()))
                        .child(
                            div()
                                .font_weight(FontWeight::SEMIBOLD)
                                .truncate()
                                .child(typing.join(", ")),
                        )
                        .child(if one { "is typing…" } else { "are typing…" })
                }),
        )
    }

    /// People a message named who can't have seen it.
    fn outsiders(&self, room: &Room, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let theme = cx.theme().clone();
        let rooms = self.rooms.read(cx);
        let names: Vec<_> =
            self.outside.iter().filter_map(|id| Some(rooms.person(id)?.name.to_string())).collect();
        let one = names.len() == 1;
        let who = match names.split_last()? {
            (last, []) => last.clone(),
            (last, rest) => format!("{} and {last}", rest.join(", ")),
        };
        let verb = if one { "isn’t" } else { "aren’t" };
        let can_add = room.kind != RoomKind::Dm && room.joined;
        Some(
            div()
                .mb(px(6.))
                .flex()
                .items_center()
                .gap(px(8.))
                .py(px(6.))
                .pl(px(12.))
                .pr(px(6.))
                .rounded(px(8.))
                .bg(theme.bg_secondary)
                .text_size(px(13.))
                .line_height(px(18.))
                .text_color(theme.text_secondary)
                .child(
                    div().flex_1().min_w_0().child(format!(
                        "{who} {verb} in this conversation, so they weren’t notified."
                    )),
                )
                .when(can_add, |row| {
                    let label = if one { "Add them" } else { "Add them all" };
                    row.child(
                        Button::new("add-them", label)
                            .small()
                            .on_click(cx.listener(|this, _, _, cx| this.add_outside(cx))),
                    )
                })
                .child(
                    Button::new("dismiss-outside", "Dismiss")
                        .kind(ButtonKind::Subtle)
                        .small()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.outside.clear();
                            cx.notify();
                        })),
                ),
        )
    }
}

fn edge_bar(color: Hsla) -> Div {
    div().absolute().left_0().top_0().bottom_0().w(px(2.)).bg(color)
}

fn day_line(at: i64, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let rule = || div().flex_1().h(px(1.)).bg(theme.border);
    div()
        .mt(px(18.))
        .mr(px(20.))
        .mb(px(4.))
        .ml(px(16.))
        .flex()
        .items_center()
        .gap(px(10.))
        .text_size(px(11.))
        .line_height(px(16.))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(theme.text_tertiary)
        .child(rule())
        .child(day_label(at))
        .child(rule())
}

fn new_line(cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    div()
        .mt(px(10.))
        .mr(px(20.))
        .ml(px(16.))
        .flex()
        .items_center()
        .child(div().flex_1().h(px(1.)).bg(theme.danger_fill))
        .child(
            div()
                .px(px(5.))
                .py(px(1.))
                .rounded(px(4.))
                .bg(theme.danger_fill)
                .text_size(px(10.))
                .line_height(px(13.))
                .font_weight(FontWeight::BOLD)
                .text_color(Hsla::white())
                .child("NEW"),
        )
}

fn skeleton() -> Div {
    let rows = [0.7, 0.45, 0.85, 0.35, 0.6].into_iter().enumerate();
    div().px(px(20.)).py(px(16.)).flex().flex_col().gap(px(20.)).children(rows.map(|(i, wide)| {
        div()
            .flex()
            .gap(px(12.))
            .child(
                div()
                    .size(GUTTER)
                    .flex_none()
                    .rounded_full()
                    .overflow_hidden()
                    .child(Skeleton::new(("face", i), GUTTER, GUTTER)),
            )
            .child(
                div()
                    .flex_1()
                    .pt(px(4.))
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(Skeleton::new(("name", i), px(112.), px(12.)))
                    .child(Skeleton::new(("words", i), px(640. * wide), px(12.))),
            )
    }))
}

/// A time short enough for the gutter.
fn short_time(at: i64) -> String {
    time_label(at).replace(" AM", "").replace(" PM", "")
}

fn system_icon(body: &str) -> IconName {
    let has = |words: &[&str]| words.iter().any(|word| body.contains(word));
    if body.starts_with('♟') {
        "Knight"
    } else if has(&["added", "joined", "brought in"]) {
        "UserPlus"
    } else if has(&["left", "removed", "sent"]) {
        "ArrowLeftRight"
    } else {
        "Pencil"
    }
}

/// A reaction is an emoji, or a token for one the workspace added.
fn own_emoji(reaction: &str) -> Option<(&str, &str)> {
    reaction.strip_prefix("<:")?.strip_suffix('>')?.split_once(':')
}

fn reaction_glyph(emoji: &str, size: Pixels, window: &mut Window, cx: &mut App) -> AnyElement {
    match own_emoji(emoji) {
        Some((_, file)) => custom_emoji(file, size, window, cx),
        None => emoji_glyph(emoji.to_string(), size, window, cx),
    }
}

fn reaction_name(emoji: &str) -> String {
    own_emoji(emoji).map_or_else(|| emoji.to_string(), |(name, _)| format!(":{name}:"))
}

impl Render for RoomView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        if matches!(self.trouble, Some(Trouble::Missing)) {
            let home = Button::new("home", "Back to Easel Chat");
            let home = home.on_click(|_, _, cx| go(Route::Chat(None), cx));
            return div()
                .size_full()
                .flex()
                .flex_col()
                .bg(theme.bg_primary)
                .child(
                    div()
                        .h(px(48.))
                        .pl(bar_inset(cx))
                        .flex()
                        .items_center()
                        .children(sidebar_button(cx)),
                )
                .child(
                    div().flex_1().flex().items_center().justify_center().child(
                        EmptyState::new("This conversation isn’t here")
                            .icon("MessageSquare")
                            .description("It may be private, archived, or you may have left it.")
                            .action(home),
                    ),
                )
                .into_any_element();
        }
        let messages = self.messages(window, cx);
        let bar = self.bar(window, cx);
        let foot = self.foot(cx);
        let panel = self.panel.clone();
        let backdrop = self.room(cx).cloned();
        let backdrop = backdrop.and_then(|room| crate::backdrop::behind(&room, window, cx));
        div()
            .size_full()
            .flex()
            .flex_col()
            .font_family(SANS)
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .on_action(cx.listener(|this, _: &Copy, _, cx| {
                if !this.copy_selection(cx) {
                    cx.propagate();
                }
            }))
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, window, cx| {
                let keys = &event.keystroke;
                if keys.modifiers.secondary(cx) && keys.key == "c" && this.copy_selection(cx) {
                    return cx.stop_propagation();
                }
                this.typed(event, window, cx);
            }))
            .child(bar)
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .flex()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .relative()
                            .flex()
                            .flex_col()
                            .children(backdrop)
                            .on_drop(cx.listener(
                                |this, files: &gpui_kit::ExternalPaths, window, cx| {
                                    if !this.can_post(cx) {
                                        return;
                                    }
                                    this.composer.update(cx, |composer, cx| {
                                        composer.attach_files(files.paths(), cx);
                                        composer.focus(window, cx);
                                    });
                                },
                            ))
                            .child(div().flex_1().min_h_0().relative().child(messages))
                            .child(foot),
                    )
                    .children(panel),
            )
            .into_any_element()
    }
}
