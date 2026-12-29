//! The way in to chat: what's unread, every conversation, and searching all of them.

use crate::bits::{RoomIcon, count_pill, plural};
use crate::dialogs::{ChatDialog, open_dialog};
use crate::panels::SearchBox;
use crate::rooms::{Rooms, rooms};
use gpui_kit::{
    AnyElement, App, AppContext, ClickEvent, Context, Div, Entity, FontWeight, Hsla,
    InteractiveElement, IntoElement, ParentElement, Render, Role, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px, relative,
};
use phoenix_core::{Route, Screen, date_label, follow, go, parse_time, store};
use phoenix_model::{Notify, Room, RoomKind};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, Skeleton, icon, motion, scrollbar};
use std::sync::Arc;

/// Below this the search box has nowhere to be beside the lists, so it goes under them.
const WIDE: f32 = 860.;

struct Home {
    rooms: Entity<Rooms>,
    search: Entity<SearchBox>,
    scroll: ScrollHandle,
    aside: ScrollHandle,
}

pub(crate) fn open(window: &mut Window, cx: &mut App) -> Screen {
    let rooms = rooms(cx);
    let view = cx.new(|cx| {
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        Home {
            search: cx.new(|cx| SearchBox::new(None, rooms.clone(), window, cx)),
            rooms: rooms.clone(),
            scroll: ScrollHandle::new(),
            aside: ScrollHandle::new(),
        }
    });
    Screen::new(view).on_shown(move |on, _, cx| {
        if on {
            // Nothing's open, so everything can count as unread again.
            rooms.update(cx, |rooms, cx| rooms.refresh(cx));
        }
    })
}

/// The bar at the top of a chat screen that isn't a conversation.
pub(crate) fn bar(here: Option<&'static str>, cx: &App) -> Div {
    let theme = cx.theme();
    let (wash, faint) = (theme.bg_hover, theme.text_tertiary);
    div()
        .h(px(44.))
        .flex_none()
        .px(px(12.))
        .flex()
        .items_center()
        .gap(px(2.))
        .text_size(px(14.))
        .child(
            div()
                .id("chat")
                .role(Role::Link)
                .aria_label("Easel Chat")
                .px(px(6.))
                .py(px(2.))
                .rounded(px(4.))
                .cursor_pointer()
                .hover(move |s| s.bg(wash))
                .child("Easel Chat")
                .on_click(|event, _, cx| follow(Route::Chat(None), event.modifiers(), cx)),
        )
        .children(here.map(|here| {
            div()
                .flex()
                .items_center()
                .child(div().text_color(faint).child("/"))
                .child(div().px(px(6.)).child(here))
        }))
}

fn enter(room: &Room) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    let route = Route::Chat(Some(room.id.clone()));
    move |event, _, cx| follow(route.clone(), event.modifiers(), cx)
}

/// Gets a room's messages ready as the pointer reaches it.
fn nearing(
    room: &Arc<str>,
    rooms: &Entity<Rooms>,
) -> impl Fn(&bool, &mut Window, &mut App) + 'static {
    let (room, rooms) = (room.clone(), rooms.clone());
    move |over, _, cx| {
        if *over {
            rooms.update(cx, |rooms, cx| rooms.prefetch(&room, cx));
        }
    }
}

fn title(text: &'static str, cx: &App) -> Div {
    div()
        .text_size(px(12.))
        .line_height(px(18.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(cx.theme().text_tertiary)
        .child(text)
}

fn quiet(id: &'static str, label: &'static str, cx: &App) -> gpui_kit::Stateful<Div> {
    let theme = cx.theme();
    let wash = theme.bg_hover;
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(label)
        .px(px(6.))
        .py(px(2.))
        .rounded(px(5.))
        .cursor_pointer()
        .text_size(px(12.))
        .line_height(px(18.))
        .text_color(theme.text_secondary)
        .hover(move |s| s.bg(wash))
        .child(label)
}

fn section(name: &'static str, action: Option<AnyElement>, cx: &App) -> Div {
    div().child(
        div()
            .mb(px(8.))
            .h(px(22.))
            .flex()
            .items_center()
            .justify_between()
            .child(title(name, cx))
            .children(action),
    )
}

impl Home {
    fn card(&self, room: &Room, cx: &App) -> AnyElement {
        let theme = cx.theme();
        let (shadow, edge) = (theme.shadow_card.clone(), theme.border_strong);
        let says = match room.mentions {
            0 => plural(room.unread, "new message", "new messages"),
            many => plural(many, "mention", "mentions"),
        };
        div()
            .id(SharedString::from(format!("card-{}", room.id)))
            .role(Role::Link)
            .aria_label(room.label())
            .min_w(px(220.))
            .flex_1()
            .flex_basis(relative(0.45))
            .p(px(12.))
            .flex()
            .items_center()
            .gap(px(10.))
            .rounded(px(10.))
            .border_1()
            .border_color(theme.border)
            .cursor_pointer()
            .hover(move |s| s.border_color(edge).shadow(shadow))
            .child(RoomIcon::new(room, px(18.)).color(theme.text_secondary))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .truncate()
                            .line_height(px(21.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(room.label()),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(theme.text_secondary)
                            .child(says),
                    ),
            )
            .child(match room.mentions {
                0 => div().size(px(8.)).flex_none().rounded_full().bg(theme.text_primary),
                many => count_pill(many, cx),
            })
            .on_hover(nearing(&room.id, &self.rooms))
            .on_click(enter(room))
            .into_any_element()
    }

    fn row(&self, room: &Room, cx: &App) -> AnyElement {
        let theme = cx.theme();
        let (wash, ink) = (theme.bg_hover, theme.text_primary);
        let unread = room.unread > 0 && room.notify != Notify::None;
        let date = room.last_message_at.as_deref().and_then(parse_time).map(date_label);
        div()
            .id(SharedString::from(format!("row-{}", room.id)))
            .role(Role::Link)
            .aria_label(room.label())
            .h(px(34.))
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(if unread { ink } else { theme.text_secondary })
            .when(unread, |row| row.font_weight(FontWeight::SEMIBOLD))
            .hover(move |s| s.bg(wash).text_color(ink))
            .child(RoomIcon::new(room, px(16.)).color(theme.text_tertiary))
            .child(div().flex_none().max_w(relative(0.6)).truncate().child(room.label()))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(12.))
                    .font_weight(FontWeight::NORMAL)
                    .text_color(theme.text_tertiary)
                    .children(room.topic.as_ref().map(|topic| topic.to_string())),
            )
            .children(date.map(|date| {
                div()
                    .flex_none()
                    .text_size(px(11.))
                    .font_weight(FontWeight::NORMAL)
                    .text_color(theme.text_tertiary)
                    .child(date)
            }))
            .when(room.mentions > 0, |row| row.child(count_pill(room.mentions, cx)))
            .on_hover(nearing(&room.id, &self.rooms))
            .on_click(enter(room))
            .into_any_element()
    }

    fn lists(&self, cx: &App) -> Div {
        let theme = cx.theme();
        let rooms = self.rooms.read(cx);
        let mut unread: Vec<_> = rooms
            .list()
            .iter()
            .filter(|room| !room.hidden && room.unread > 0 && room.notify != Notify::None)
            .collect();
        unread.sort_by_key(|room| std::cmp::Reverse((room.mentions, room.last_message_at.clone())));
        let mut out = div().flex().flex_col().gap(px(32.));
        out = if unread.is_empty() {
            let (green, wash) = (theme.chip_color("green"), theme.dot_color("green"));
            out.child(
                div()
                    .px(px(16.))
                    .py(px(14.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .rounded(px(10.))
                    .border_1()
                    .border_color(theme.border)
                    .child(
                        div()
                            .size(px(32.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .bg(green)
                            .child(icon("Check").size(px(16.)).color(wash)),
                    )
                    .child(
                        div()
                            .child(
                                div()
                                    .line_height(px(21.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child("You’re all caught up"),
                            )
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .line_height(px(19.5))
                                    .text_color(theme.text_secondary)
                                    .child("Nothing new since you last looked."),
                            ),
                    ),
            )
        } else {
            let cards = unread.into_iter().take(8).map(|room| self.card(room, cx));
            out.child(
                section("UNREAD", None, cx)
                    .child(div().flex().flex_wrap().gap(px(8.)).children(cards)),
            )
        };
        let mut channels = rooms.channels();
        channels.retain(|(_, rooms)| !rooms.is_empty());
        if !channels.is_empty() {
            let browse = quiet("browse", "Browse", cx)
                .on_click(|_, window, cx| open_dialog(ChatDialog::Browse, window, cx));
            let several = channels.len() > 1;
            let groups = channels.into_iter().map(|(category, rooms)| {
                let name = category.filter(|_| several).map(|category| {
                    title("", cx)
                        .mb(px(4.))
                        .px(px(8.))
                        .text_color(theme.text_secondary)
                        .child(category.name.to_string())
                });
                div().children(name).children(rooms.into_iter().map(|room| self.row(room, cx)))
            });
            out = out.child(
                section("CHANNELS", Some(browse.into_any_element()), cx)
                    .child(div().flex().flex_col().gap(px(12.)).children(groups)),
            );
        }
        let people = rooms.conversations();
        if !people.is_empty() {
            let new = quiet("new", "New", cx)
                .on_click(|_, window, cx| open_dialog(ChatDialog::NewMessage, window, cx));
            let rows = people.into_iter().map(|room| self.row(room, cx));
            out = out
                .child(section("DIRECT MESSAGES", Some(new.into_any_element()), cx).children(rows));
        }
        out
    }

    fn searching(&self, cx: &App) -> Div {
        let theme = cx.theme();
        div()
            .rounded(px(10.))
            .border_1()
            .border_color(theme.border)
            .child(
                div()
                    .px(px(12.))
                    .py(px(8.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .border_b_1()
                    .border_color(theme.border)
                    .text_size(px(13.))
                    .line_height(px(20.))
                    .font_weight(FontWeight::MEDIUM)
                    .child(icon("Search").size(px(14.)).color(theme.text_tertiary))
                    .child(div().flex_1().child("Search messages"))
                    .child(
                        quiet("full", "Full search", cx)
                            .font_weight(FontWeight::NORMAL)
                            .on_click(|_, _, cx| go(Route::Chat(Some(crate::SEARCH.into())), cx)),
                    ),
            )
            .child(
                div()
                    .relative()
                    .child(
                        div()
                            .id("hits")
                            .track_scroll(&self.aside)
                            .max_h(px(520.))
                            .overflow_y_scroll()
                            .child(self.search.clone()),
                    )
                    .child(scrollbar("hits-bar", &self.aside)),
            )
    }
}

fn welcome(cx: &App) -> AnyElement {
    let theme = cx.theme();
    let mark = |back: Hsla, ink: Hsla, text: &'static str| {
        div()
            .size(px(52.))
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(16.))
            .bg(back)
            .text_color(ink)
            .text_size(px(22.))
            .font_weight(FontWeight::BOLD)
            .child(text)
    };
    let art = div()
        .flex()
        .gap(px(10.))
        .child(mark(theme.accent_bg, theme.accent_text, "#"))
        .child(mark(theme.chip_color("purple"), theme.dot_color("purple"), "@"))
        .child(mark(theme.chip_color("yellow"), theme.dot_color("yellow"), "💬"));
    let body = div()
        .px(px(24.))
        .py(px(56.))
        .flex()
        .flex_col()
        .items_center()
        .rounded(px(14.))
        .border_1()
        .border_dashed()
        .border_color(theme.border_strong)
        .text_center()
        .child(art)
        .child(
            div()
                .mt(px(20.))
                .text_size(px(20.))
                .line_height(px(30.))
                .font_weight(FontWeight::SEMIBOLD)
                .child("No conversations yet"),
        )
        .child(
            div()
                .mt(px(6.))
                .max_w(px(440.))
                .line_height(px(21.))
                .text_color(theme.text_secondary)
                .child(
                    "Make a channel for a project or team, message someone directly, or start a \
                     group.",
                ),
        )
        .child(
            div()
                .mt(px(20.))
                .flex()
                .gap(px(8.))
                .child(
                    Button::new("create", "Create a channel")
                        .kind(ButtonKind::Primary)
                        .icon("Plus")
                        .on_click(|_, window, cx| open_dialog(ChatDialog::NewChannel, window, cx)),
                )
                .child(
                    Button::new("message", "Message someone")
                        .icon("MessageSquarePlus")
                        .on_click(|_, window, cx| open_dialog(ChatDialog::NewMessage, window, cx)),
                )
                .child(
                    Button::new("look", "Browse channels")
                        .kind(ButtonKind::Subtle)
                        .on_click(|_, window, cx| open_dialog(ChatDialog::Browse, window, cx)),
                ),
        );
    motion::rise_in(body, "welcome", cx)
}

fn skeleton() -> Div {
    div().flex().flex_col().gap(px(12.)).children(
        [300., 420., 240., 360.].into_iter().enumerate().map(|(at, width)| {
            div()
                .flex()
                .items_center()
                .gap(px(12.))
                .child(Skeleton::new(("mark", at), px(20.), px(20.)))
                .child(Skeleton::new(("name", at), px(width), px(14.)))
        }),
    )
}

impl Render for Home {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let workspace = store(cx).read(cx).workspace.name.clone();
        let rooms = self.rooms.read(cx);
        let empty = rooms.list().iter().all(|room| room.hidden && room.kind != RoomKind::Channel);
        // As it was laid out last time; it draws again when that changes.
        let wide = self.scroll.bounds().size.width >= px(WIDE);
        let body = if rooms.loading() {
            skeleton().into_any_element()
        } else if empty {
            welcome(cx)
        } else {
            let (lists, search) = (self.lists(cx).min_w_0(), self.searching(cx));
            div()
                .flex()
                .gap(px(32.))
                .map(|both| match wide {
                    true => both
                        .items_start()
                        .child(lists.flex_1())
                        .child(search.w(px(340.)).flex_none()),
                    false => both.flex_col().child(lists).child(search),
                })
                .into_any_element()
        };
        let head =
            div()
                .mb(px(32.))
                .flex()
                .flex_wrap()
                .items_end()
                .justify_between()
                .gap(px(16.))
                .child(
                    div()
                        .child(
                            div()
                                .text_size(px(28.))
                                .line_height(px(34.))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child("Easel Chat"),
                        )
                        .child(
                            div()
                                .mt(px(4.))
                                .line_height(px(21.))
                                .text_color(theme.text_secondary)
                                .child(format!(
                                    "Channels, groups and direct messages for {workspace}."
                                )),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap(px(8.))
                        .child(
                            Button::new("search", "Search").icon("Search").on_click(|_, _, cx| {
                                go(Route::Chat(Some(crate::SEARCH.into())), cx)
                            }),
                        )
                        .child(
                            Button::new("browse-all", "Browse channels").icon("Hash").on_click(
                                |_, window, cx| open_dialog(ChatDialog::Browse, window, cx),
                            ),
                        )
                        .child(Button::new("channel", "New channel").icon("Plus").on_click(
                            |_, window, cx| open_dialog(ChatDialog::NewChannel, window, cx),
                        ))
                        .child(
                            Button::new("message", "New message")
                                .kind(ButtonKind::Primary)
                                .icon("MessageSquarePlus")
                                .on_click(|_, window, cx| {
                                    open_dialog(ChatDialog::NewMessage, window, cx);
                                }),
                        ),
                );
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .text_size(px(14.))
            .child(bar(None, cx))
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .child(
                        div()
                            .id("home")
                            .size_full()
                            .track_scroll(&self.scroll)
                            .overflow_y_scroll()
                            .child(
                                div()
                                    .mx_auto()
                                    .w_full()
                                    .max_w(px(1040.))
                                    .px(px(40.))
                                    .pt(px(48.))
                                    .pb(px(64.))
                                    .child(head)
                                    .child(body),
                            ),
                    )
                    .child(scrollbar("home-bar", &self.scroll)),
            )
    }
}
