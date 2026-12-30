//! Every channel this person can see: found by name or topic, sorted, joined, opened. The arrow
//! keys move through them.

use super::answer;
use super::people::note;
use super::{ChatDialog, open_dialog};
use crate::bits::{RoomIcon, plural};
use crate::rooms::rooms;
use gpui_kit::base::input::{Input, InputEvent, InputState, MoveDown, MoveUp};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, InteractiveElement, IntoElement, ParentElement, Render,
    Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Toggled, Window, div,
    prelude::FluentBuilder, px, relative,
};
use phoenix_core::{Route, go, now, parse_time, store};
use phoenix_model::Room;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, DialogFrame, Select, Skeleton, Toast, icon, scrollbar,
};
use std::sync::Arc;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Which {
    All,
    Joined,
    Other,
}

#[allow(clippy::large_enum_variant)] // Few, and short-lived.
enum Line {
    Heading(Arc<str>),
    Channel(usize, Room),
}

pub(super) struct Browse {
    input: Entity<InputState>,
    channels: Option<Vec<Room>>,
    failed: bool,
    which: Which,
    sort: &'static str,
    lit: usize,
    joining: Option<Arc<str>>,
    scroll: ScrollHandle,
}

impl EventEmitter<DismissEvent> for Browse {}

impl Focusable for Browse {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.input.focus_handle(cx)
    }
}

/// "Active 3h ago", short enough for a row.
fn active(at: Option<&str>, now: i64) -> String {
    let Some(at) = at.and_then(parse_time) else {
        return "No messages yet".into();
    };
    let minutes = ((now - at).max(0) + 30) / 60;
    let (hours, days) = ((minutes + 30) / 60, (minutes + 720) / 1440);
    match () {
        _ if minutes < 1 => "Active now".into(),
        _ if minutes < 60 => format!("Active {minutes}m ago"),
        _ if hours < 24 => format!("Active {hours}h ago"),
        _ => format!("Active {days}d ago"),
    }
}

impl Browse {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Search by name or topic"));
        cx.subscribe(&input, |this, input, event, cx| match event {
            InputEvent::Change => this.top(cx),
            InputEvent::PressEnter { secondary, .. } if !input.read(cx).is_composing() => {
                let Some(room) = this.lit_room(cx) else { return };
                match *secondary && !room.joined {
                    true => this.join(room, cx),
                    false => this.enter(room, cx),
                }
            }
            _ => {}
        })
        .detach();
        let mut this = Self {
            input,
            channels: rooms(cx).read(cx).browsed.clone(),
            failed: false,
            which: Which::All,
            sort: "active",
            lit: 0,
            joining: None,
            scroll: ScrollHandle::new(),
        };
        this.load(cx);
        this
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.failed = false;
        let reply = store(cx).read(cx).client.browse_channels();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.failed = found.is_err();
                if let Ok(found) = found {
                    this.set(found, cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn set(&mut self, channels: Vec<Room>, cx: &mut Context<Self>) {
        rooms(cx).update(cx, |rooms, _| rooms.browsed = Some(channels.clone()));
        self.channels = Some(channels);
    }

    fn top(&mut self, cx: &mut Context<Self>) {
        self.lit = 0;
        self.scroll.set_offset(Default::default());
        cx.notify();
    }

    fn words(&self, cx: &App) -> String {
        self.input.read(cx).value().trim().trim_start_matches('#').to_lowercase()
    }

    /// What's listed, in order. Searching drops the categories: the best matches matter more than
    /// where they sit.
    fn lines(&self, cx: &mut Context<Self>) -> Vec<Line> {
        let words = self.words(cx);
        let mut found: Vec<_> = self
            .channels
            .iter()
            .flatten()
            .filter(|room| match self.which {
                Which::All => true,
                Which::Joined => room.joined,
                Which::Other => !room.joined,
            })
            .filter(|room| {
                let has = |text: &Option<Arc<str>>| {
                    text.as_ref().is_some_and(|text| text.to_lowercase().contains(&words))
                };
                words.is_empty() || has(&room.name) || has(&room.topic)
            })
            .cloned()
            .collect();
        match self.sort {
            "name" => found.sort_by(|a, b| a.name.cmp(&b.name)),
            "members" => found.sort_by_key(|room| std::cmp::Reverse(room.member_count)),
            "new" => found.sort_by(|a, b| b.created_at.cmp(&a.created_at)),
            _ => found.sort_by(|a, b| b.last_message_at.cmp(&a.last_message_at)),
        }
        let mut categories = match words.is_empty() {
            true => rooms(cx).read(cx).categories().to_vec(),
            false => Vec::new(),
        };
        categories.sort_by_key(|category| category.position);
        let of = |room: &Room| {
            categories.iter().position(|one| Some(&one.id) == room.category_id.as_ref())
        };
        found.sort_by_key(|room| of(room).map_or(0, |at| at + 1));
        let (mut lines, mut under) = (Vec::new(), None);
        for (at, room) in found.into_iter().enumerate() {
            let within = of(&room);
            if within != under {
                under = within;
                lines.extend(within.map(|at| Line::Heading(categories[at].name.clone())));
            }
            lines.push(Line::Channel(at, room));
        }
        lines
    }

    fn lit_room(&self, cx: &mut Context<Self>) -> Option<Room> {
        self.lines(cx).into_iter().find_map(|line| match line {
            Line::Channel(at, room) if at == self.lit => Some(room),
            _ => None,
        })
    }

    fn step(&mut self, down: bool, cx: &mut Context<Self>) {
        let lines = self.lines(cx);
        let count = lines.iter().filter(|line| matches!(line, Line::Channel(..))).count();
        self.lit = match down {
            true => (self.lit + 1).min(count.saturating_sub(1)),
            false => self.lit.saturating_sub(1),
        };
        let at =
            lines.iter().position(|line| matches!(line, Line::Channel(i, _) if *i == self.lit));
        if let Some(at) = at {
            self.scroll.scroll_to_item(if self.lit == 0 { 0 } else { at });
        }
        cx.notify();
    }

    fn enter(&mut self, room: Room, cx: &mut Context<Self>) {
        let id = room.id.clone();
        rooms(cx).update(cx, |rooms, cx| {
            // Its unread count is only right on the list this person's own rooms are on.
            if rooms.room(&id).is_none_or(|known| !known.joined) {
                rooms.put(room, cx);
            }
        });
        go(Route::Chat(Some(id)), cx);
        cx.emit(DismissEvent);
    }

    fn join(&mut self, room: Room, cx: &mut Context<Self>) {
        self.joining = Some(room.id.clone());
        let reply = store(cx).read(cx).client.join_room(&room.id);
        answer(reply, cx, |this, room, cx| {
            this.joining = None;
            let Some(room) = room else { return };
            Toast::new(format!("Joined {}", room.title())).success().show(cx);
            rooms(cx).update(cx, |rooms, cx| rooms.put(room.clone(), cx));
            let mut channels = this.channels.take().unwrap_or_default();
            for one in channels.iter_mut().filter(|one| one.id == room.id) {
                *one = room.clone();
            }
            this.set(channels, cx);
        });
        cx.notify();
    }

    fn create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.emit(DismissEvent);
        window.defer(cx, |window, cx| open_dialog(ChatDialog::NewChannel, window, cx));
    }

    fn row(&self, at: usize, room: Room, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let lit = at == self.lit;
        let tag = |label: &'static str, muted: bool| {
            div()
                .flex_none()
                .px(px(6.))
                .rounded(px(4.))
                .text_size(px(11.))
                .line_height(px(18.))
                .font_weight(FontWeight::MEDIUM)
                .map(|tag| match muted {
                    true => tag.bg(theme.bg_hover).text_color(theme.text_secondary),
                    false => tag.bg(theme.accent_bg).text_color(theme.accent_text),
                })
                .child(label)
        };
        let (one, again, joined) = (room.clone(), room.clone(), room.joined);
        let joining = self.joining.as_ref() == Some(&room.id);
        div()
            .id(SharedString::from(format!("browse-{}", room.id)))
            .role(Role::ListBoxOption)
            .aria_label(room.label())
            .px(px(10.))
            .py(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(8.))
            .cursor_pointer()
            .when(lit, |row| row.bg(theme.bg_hover))
            .on_mouse_move(cx.listener(move |this, _, _, cx| {
                if this.lit != at {
                    this.lit = at;
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |this, _, _, cx| this.enter(one.clone(), cx)))
            .child(
                div()
                    .self_start()
                    .size(px(28.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(7.))
                    .bg(theme.bg_secondary)
                    .child(RoomIcon::new(&room, px(16.)).color(theme.text_secondary)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .text_size(px(14.))
                            .line_height(px(21.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(div().min_w_0().truncate().child(room.label()))
                            .when(joined, |row| row.child(tag("Joined", false)))
                            .when(room.post_policy.as_ref() == "admins", |row| {
                                row.child(tag("Announcements", true))
                            }),
                    )
                    .children(room.topic.as_ref().map(|topic| {
                        div()
                            .truncate()
                            .text_size(px(13.))
                            .line_height(px(19.5))
                            .text_color(theme.text_secondary)
                            .child(topic.to_string())
                    }))
                    .child(
                        div()
                            .mt(px(2.))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(theme.text_tertiary)
                            .child(icon("Users").size(px(12.)))
                            .child(format!(
                                "{} · {}",
                                plural(room.member_count as u64, "member", "members"),
                                active(room.last_message_at.as_deref(), now())
                            )),
                    ),
            )
            .when(lit, |row| {
                let label = if joined { "Open" } else { "Preview" };
                row.child(Button::new("open", label).kind(ButtonKind::Subtle).small().on_click(
                    cx.listener({
                        let room = again.clone();
                        move |this, _, _, cx| {
                            cx.stop_propagation();
                            this.enter(room.clone(), cx);
                        }
                    }),
                ))
            })
            .when(!joined, |row| {
                row.child(
                    Button::new("join", "Join")
                        .kind(ButtonKind::Primary)
                        .small()
                        .busy(joining)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            cx.stop_propagation();
                            this.join(again.clone(), cx);
                        })),
                )
            })
            .into_any_element()
    }

    fn list(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let theme = cx.theme().clone();
        if self.channels.is_none() {
            if self.failed {
                let again = Button::new("again", "Try again").small().on_click(cx.listener(
                    |this, _, _, cx| {
                        this.load(cx);
                        cx.notify();
                    },
                ));
                let words = note("Couldn’t load channels.", cx);
                return vec![
                    words.flex().items_center().gap(px(12.)).child(again).into_any_element(),
                ];
            }
            let row = |(at, width): (usize, f32)| {
                div()
                    .px(px(10.))
                    .py(px(8.))
                    .flex()
                    .gap(px(10.))
                    .child(Skeleton::new(("mark", at), px(28.), px(28.)))
                    .child(
                        div()
                            .pt(px(4.))
                            .flex()
                            .flex_col()
                            .gap(px(6.))
                            .child(Skeleton::new(("name", at), px(width), px(14.)))
                            .child(Skeleton::new(("about", at), px(180.), px(12.))),
                    )
                    .into_any_element()
            };
            return [150., 210., 120., 180., 165.].into_iter().enumerate().map(row).collect();
        }
        let lines = self.lines(cx);
        if lines.is_empty() {
            let typed = self.input.read(cx).value().trim().to_string();
            let words = match self.which {
                _ if !typed.is_empty() => format!("No channels match “{typed}”."),
                Which::Joined => "You haven’t joined any channels yet.".into(),
                Which::Other => "You’re in every channel you can see.".into(),
                Which::All => "No channels yet.".into(),
            };
            let empty = div()
                .p(px(32.))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(8.))
                .text_size(px(13.))
                .text_color(theme.text_secondary)
                .child(icon("Hash").size(px(22.)).color(theme.text_tertiary))
                .child(words)
                .child(
                    Button::new("make", "Create a channel")
                        .small()
                        .icon("Plus")
                        .on_click(cx.listener(|this, _, window, cx| this.create(window, cx))),
                );
            return vec![empty.into_any_element()];
        }
        let line = |line| match line {
            Line::Heading(name) => div()
                .px(px(10.))
                .pt(px(10.))
                .pb(px(4.))
                .text_size(px(11.))
                .line_height(px(16.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme.text_tertiary)
                .child(name.to_uppercase())
                .into_any_element(),
            Line::Channel(at, room) => self.row(at, room, cx),
        };
        lines.into_iter().map(line).collect()
    }
}

impl Render for Browse {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let focused = self.input.focus_handle(cx).is_focused(window);
        let search = phoenix_ui::field(focused, cx)
            .h(px(32.))
            .gap(px(8.))
            .rounded(px(8.))
            .text_size(px(14.))
            .child(icon("Search").size(px(15.)).color(theme.text_tertiary))
            .child(div().flex_1().min_w_0().child(Input::new(&self.input)));
        let count = |which: Which| {
            let all = self.channels.as_ref()?.iter();
            Some(match which {
                Which::All => all.count(),
                Which::Joined => all.filter(|room| room.joined).count(),
                Which::Other => all.filter(|room| !room.joined).count(),
            })
        };
        let chip =
            |which: Which, label: &'static str| {
                let (on, wash) = (self.which == which, theme.bg_hover);
                div()
                    .id(label)
                    .role(Role::RadioButton)
                    .aria_label(label)
                    .aria_toggled(if on { Toggled::True } else { Toggled::False })
                    .h(px(26.))
                    .px(px(10.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .rounded_full()
                    .border_1()
                    .cursor_pointer()
                    .text_size(px(13.))
                    .map(|chip| match on {
                        true => chip
                            .bg(theme.accent_bg)
                            .border_color(theme.accent_bg.opacity(0.))
                            .text_color(theme.accent_text),
                        false => chip
                            .border_color(theme.border)
                            .text_color(theme.text_secondary)
                            .hover(move |s| s.bg(wash)),
                    })
                    .child(label)
                    .children(count(which).map(|count| {
                        div().text_size(px(12.)).opacity(0.7).child(count.to_string())
                    }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.which = which;
                        this.top(cx);
                    }))
            };
        let chips = [
            chip(Which::All, "All"),
            chip(Which::Joined, "Joined"),
            chip(Which::Other, "Not joined"),
        ];
        let sorts = [
            ("active", "Most active"),
            ("name", "A to Z"),
            ("members", "Most members"),
            ("new", "Newest"),
        ];
        let this = cx.weak_entity();
        let sort = Select::new(
            "sort",
            "Sort channels",
            self.sort,
            sorts.map(|(value, label)| Choice::new(value, label)),
        )
        .on_change(move |value, _, cx| {
            let _ = this.update(cx, |this, cx| {
                this.sort = sorts.iter().find(|(id, _)| *id == value.as_ref()).unwrap().0;
                this.top(cx);
            });
        });
        let key = |label: &'static str| {
            div()
                .h(px(18.))
                .min_w(px(18.))
                .px(px(4.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .bg(theme.bg_hover)
                .text_size(px(11.))
                .text_color(theme.text_secondary)
                .child(label)
        };
        let manages = rooms(cx).read(cx).can_manage_categories();
        let list = self.list(cx);
        div()
            .flex()
            .flex_col()
            .min_h_0()
            .max_h_full()
            .capture_action(cx.listener(|this, _: &MoveDown, _, cx| {
                cx.stop_propagation();
                this.step(true, cx);
            }))
            .capture_action(cx.listener(|this, _: &MoveUp, _, cx| {
                cx.stop_propagation();
                this.step(false, cx);
            }))
            .child(
                DialogFrame::new("Browse channels")
                    .description("Every channel you can see in this workspace.")
                    .flush()
                    .child(
                        div()
                            .flex_none()
                            .px(px(20.))
                            .py(px(12.))
                            .flex()
                            .flex_col()
                            .gap(px(8.))
                            .border_b_1()
                            .border_color(theme.border)
                            .child(search)
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .justify_between()
                                    .child(div().flex().gap(px(4.)).children(chips))
                                    .child(sort),
                            ),
                    )
                    .child(
                        div()
                            .relative()
                            .flex()
                            .flex_col()
                            .min_h_0()
                            .child(
                                div()
                                    .id("channels")
                                    .track_scroll(&self.scroll)
                                    .min_h_0()
                                    .max_h(px(520.))
                                    .overflow_y_scroll()
                                    .px(px(8.))
                                    .py(px(6.))
                                    .line_height(relative(1.5))
                                    .children(list),
                            )
                            .child(scrollbar("channels-bar", &self.scroll)),
                    )
                    .child(
                        div()
                            .flex_none()
                            .px(px(20.))
                            .py(px(8.))
                            .flex()
                            .items_center()
                            .justify_between()
                            .border_t_1()
                            .border_color(theme.border)
                            .text_size(px(12.))
                            .text_color(theme.text_tertiary)
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(4.))
                                    .child(key("↑"))
                                    .child(key("↓"))
                                    .child("to move ·")
                                    .child(key("Enter"))
                                    .child("to open"),
                            )
                            .child(
                                div()
                                    .flex()
                                    .gap(px(4.))
                                    .when(manages, |row| {
                                        row.child(
                                            Button::new("categories", "Categories")
                                                .kind(ButtonKind::Subtle)
                                                .small()
                                                .icon("Tag")
                                                .on_click(|_, window, cx| {
                                                    open_dialog(ChatDialog::Categories, window, cx);
                                                }),
                                        )
                                    })
                                    .child(
                                        Button::new("new", "New channel")
                                            .kind(ButtonKind::Subtle)
                                            .small()
                                            .icon("Plus")
                                            .on_click(cx.listener(|this, _, window, cx| {
                                                this.create(window, cx);
                                            })),
                                    ),
                            ),
                    ),
            )
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn says_how_lately() {
        let ago = |seconds: i64| super::active(Some("1970-01-01T00:00:00Z"), seconds);
        assert_eq!(super::active(None, 0), "No messages yet");
        assert_eq!(ago(20), "Active now");
        assert_eq!(ago(600), "Active 10m ago");
        assert_eq!(ago(3 * 3600), "Active 3h ago");
        assert_eq!(ago(50 * 86_400), "Active 50d ago");
    }
}
