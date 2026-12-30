//! What opens beside a conversation: who's in it, what's pinned, and searching it.

use crate::bits::{agent_avatar, badge, person_avatar, plural};
use crate::body::excerpt;
use crate::dialogs::{RoomDialog, open_room_dialog};
use crate::person::{Tone, status_line};
use crate::room::{RoomView, is_channel};
use crate::rooms::Rooms;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, Div, Entity, EventEmitter, FontWeight,
    HighlightStyle, InteractiveElement, IntoElement, ParentElement, Render, Role, ScrollHandle,
    SharedString, StatefulInteractiveElement, Styled, StyledText, Task, WeakEntity, Window, div,
    prelude::FluentBuilder, px, relative,
};
use phoenix_client::ChatQuery;
use phoenix_core::{Route, date_label, go, parse_time, store, time_label};
use phoenix_model::{ChatPerson, ChatSearchHit, Directory, Message, RoomKind};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, IconButton, IconName, MarksSpot, Menu, Place, Skeleton,
    Spinner, Spot, TextInput, Toast, icon, motion, scrollbar,
};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// Statuses change while the list is open.
const AGAIN: Duration = Duration::from_secs(60);
/// How long typing pauses before it's searched for.
const PAUSE: Duration = Duration::from_millis(120);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PanelKind {
    Members,
    Pins,
    Search,
}

pub(crate) struct Panel {
    pub kind: PanelKind,
    room: Arc<str>,
    rooms: Entity<Rooms>,
    view: WeakEntity<RoomView>,
    failed: bool,
    search: Option<Entity<SearchBox>>,
    menus: HashMap<Arc<str>, Spot>,
    scroll: ScrollHandle,
    _again: Task<()>,
}

impl Panel {
    pub fn new(
        kind: PanelKind,
        room: Arc<str>,
        rooms: Entity<Rooms>,
        view: WeakEntity<RoomView>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        cx.observe(&store(cx), |_, _, cx| cx.notify()).detach();
        let search = (kind == PanelKind::Search).then(|| {
            let search = cx.new(|cx| SearchBox::new(Some(room.clone()), rooms.clone(), window, cx));
            search.update(cx, |search, cx| search.focus(window, cx));
            search
        });
        let again = cx.spawn(async move |this, cx: &mut AsyncApp| {
            loop {
                if this.update(cx, |this: &mut Self, cx| this.load(cx)).is_err() {
                    return;
                }
                cx.background_executor().timer(AGAIN).await;
            }
        });
        Self {
            kind,
            room,
            rooms,
            view,
            failed: false,
            search,
            menus: HashMap::new(),
            scroll: ScrollHandle::new(),
            _again: again,
        }
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let (kind, room) = (self.kind, self.room.clone());
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let fine = match kind {
                PanelKind::Search => return,
                PanelKind::Members => client.room_members(&room).await.map(|members| {
                    let people = members.iter().map(|one| (one.id.clone(), one.clone())).collect();
                    (Directory { people, ..Default::default() }, Some(members), None)
                }),
                PanelKind::Pins => client
                    .pinned_messages(&room)
                    .await
                    .map(|page| (page.directory, None, Some(page.messages))),
            };
            let _ = this.update(cx, |this, cx| {
                this.failed = fine.is_err();
                if let Ok((directory, members, pins)) = fine {
                    this.rooms.update(cx, |rooms, cx| {
                        rooms.learn(directory, cx);
                        if let Some(members) = members {
                            rooms.members.insert(room.clone(), members);
                        }
                        if let Some(pins) = pins {
                            rooms.pins.insert(room.clone(), pins);
                        }
                    });
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn remove(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        let (room, id) = (self.room.clone(), id.clone());
        let before = self.rooms.update(cx, |rooms, cx| {
            let members = rooms.members.get_mut(&room)?;
            let before = members.clone();
            members.retain(|member| member.id != id);
            cx.notify();
            Some(before)
        });
        let reply = store(cx).read(cx).client.remove_room_member(&room, &id);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Err(error) = reply.await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                this.rooms.update(cx, |rooms, cx| {
                    rooms.members.extend(before.map(|before| (room, before)));
                    cx.notify();
                });
                Toast::new(error.to_string()).error().show(cx);
            });
        })
        .detach();
    }

    fn again(&self, what: &'static str, cx: &mut Context<Self>) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .items_center()
            .gap(px(8.))
            .px(px(16.))
            .py(px(24.))
            .text_size(px(13.))
            .text_color(cx.theme().text_secondary)
            .child(format!("Couldn’t load {what}."))
            .child(Button::new("again", "Try again").small().on_click(cx.listener(
                |this, _, _, cx| {
                    this.failed = false;
                    this.load(cx);
                    cx.notify();
                },
            )))
            .into_any_element()
    }

    fn members(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let rooms = self.rooms.read(cx);
        let Some(room) = rooms.room(&self.room).cloned() else {
            return div().into_any_element();
        };
        let agents: Vec<_> = room.agents.iter().filter_map(|id| rooms.agent(id)).cloned().collect();
        let known = rooms.members.get(&self.room);
        let people = known.map(|members| {
            // The directory hears of new names and statuses sooner.
            let fresh = |member: &ChatPerson| {
                let known = rooms.person(&member.id).cloned();
                let known = known.unwrap_or_else(|| member.clone());
                ChatPerson { role: member.role.clone(), ..known }
            };
            let mut people: Vec<_> = members.iter().map(fresh).collect();
            let here = |person: &ChatPerson| {
                let store = store(cx).read(cx);
                person.id == store.user.id
                    || store.others_online().any(|user| user.user_id == person.id)
            };
            people.sort_by_cached_key(|person| (!here(person), person.name.to_lowercase()));
            people
        });
        let count = people.as_ref().map(|people| people.len() as u64);
        let id = self.room.clone();
        let mut body = div().flex().flex_col().p(px(8.)).child(
            div().mb(px(4.)).flex().child(
                Button::new("add", "Add people")
                    .kind(ButtonKind::Subtle)
                    .small()
                    .icon("UserPlus")
                    .on_click(move |_, window, cx| {
                        open_room_dialog(RoomDialog::People, &id, window, cx);
                    }),
            ),
        );
        if !agents.is_empty() {
            body = body.child(heading("AGENTS", cx));
        }
        for agent in &agents {
            body = body.child(
                person_row(false)
                    .child(agent_avatar(agent, px(24.)))
                    .child(div().flex_1().min_w_0().truncate().child(agent.name.to_string()))
                    .child(badge("Agent", cx)),
            );
        }
        let label = count.map_or("PEOPLE".into(), |n| plural(n, "person", "people").to_uppercase());
        body = body.child(heading(label, cx));
        let Some(people) = people else {
            if self.failed {
                return body.child(self.again("the members", cx)).into_any_element();
            }
            let row = |i: usize| {
                let face = Skeleton::new(("face", i), px(24.), px(24.));
                person_row(false)
                    .child(div().rounded_full().overflow_hidden().child(face))
                    .child(Skeleton::new(("name", i), px(96.), px(12.)))
            };
            return body.children((0..3).map(row)).into_any_element();
        };
        let channel = is_channel(&room);
        for person in people {
            let spot = self.menus.entry(person.id.clone()).or_default().clone();
            let status = status_line(person.status.as_ref());
            let me = person.id == *self.rooms.read(cx).me();
            let tone = Tone::of(&person, cx);
            let group = SharedString::from(format!("member-{}", person.id));
            let (id, rooms, at) = (person.id.clone(), self.rooms.clone(), spot.clone());
            let menu_id = person.id.clone();
            let can_manage = room.can_manage;
            let row = person_row(status.is_some())
                .id(group.clone())
                .group(group.clone())
                .hover(|s| s.bg(theme.bg_hover))
                .cursor_pointer()
                .spot(&spot)
                .child(
                    div()
                        .relative()
                        .flex_none()
                        .child(person_avatar(Some(&person), px(24.)))
                        .child(
                            div()
                                .absolute()
                                .right(px(-2.))
                                .bottom(px(-2.))
                                .size(px(10.))
                                .rounded_full()
                                .border_2()
                                .border_color(theme.bg_primary)
                                .bg(tone.color(cx)),
                        ),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .line_height(relative(1.3))
                        .child(
                            div()
                                .flex()
                                .gap(px(4.))
                                .child(div().min_w_0().truncate().child(person.name.to_string()))
                                .when(me, |name| {
                                    name.child(
                                        div()
                                            .flex_none()
                                            .text_color(theme.text_tertiary)
                                            .child("(you)"),
                                    )
                                }),
                        )
                        .children(
                            status.map(|line| {
                                line.text_size(px(12.)).text_color(theme.text_tertiary)
                            }),
                        ),
                )
                .on_click(move |_, window, cx| {
                    crate::person::show_at(&id, Place::left(&at), &rooms, window, cx);
                })
                .when(channel && person.role.as_deref() == Some("owner"), |row| {
                    row.child(
                        div().text_size(px(11.)).text_color(theme.text_tertiary).child("Owner"),
                    )
                })
                .when(!me, |row| {
                    let menu = Spot::default();
                    let menu = self.menus.entry(format!("menu-{menu_id}").into()).or_insert(menu);
                    let menu = menu.clone();
                    let open = menu.is_open();
                    let button = IconButton::new(
                        "options",
                        "MoreHorizontal",
                        format!("Options for {}", person.name),
                    )
                    .size(px(24.), px(14.))
                    .spot(&menu)
                    .on_click(cx.listener(move |_, _, window, cx| {
                        cx.stop_propagation();
                        let this = cx.entity();
                        let (rooms, one, two) = {
                            let rooms = this.read(cx).rooms.clone();
                            (rooms, menu_id.clone(), menu_id.clone())
                        };
                        Menu::show(Place::below(&menu).end(), window, cx, |menu| {
                            menu.width(px(200.))
                                .item("MessageSquare", "Message", move |_, cx| {
                                    write_to(&one, &rooms, cx);
                                })
                                .when(can_manage, |menu| {
                                    let label = match channel {
                                        true => "Remove from channel",
                                        false => "Remove from group",
                                    };
                                    menu.item("UserMinus", label, move |_, cx| {
                                        this.update(cx, |this, cx| this.remove(&two, cx));
                                    })
                                    .danger()
                                })
                        });
                    }));
                    row.child(
                        div()
                            .flex_none()
                            .when(!open, |slot| {
                                slot.invisible().group_hover(group, |s| s.visible())
                            })
                            .child(button),
                    )
                });
            body = body.child(row);
        }
        body.into_any_element()
    }

    fn pins(&self, cx: &mut Context<Self>) -> AnyElement {
        let rooms = self.rooms.read(cx);
        let Some(pins) = rooms.pins.get(&self.room) else {
            return match self.failed {
                true => self.again("pinned messages", cx),
                false => cards_skeleton().into_any_element(),
            };
        };
        if pins.is_empty() {
            let detail = "Pin a message from its ⋯ menu and it’ll be kept here for everyone.";
            return nothing("Pin", "Nothing pinned yet", detail, cx).into_any_element();
        }
        let cards = pins.iter().map(|message| {
            let (view, id) = (self.view.clone(), message.id.clone());
            let words = excerpt(&message.body, 220, rooms);
            message_card(message, None, words.into_any_element(), rooms, cx).on_click(
                move |_, _, cx| {
                    let _ = view.update(cx, |view, cx| view.jump(&id, cx));
                },
            )
        });
        let cards: Vec<_> = cards.collect();
        div().flex().flex_col().gap(px(4.)).p(px(8.)).children(cards).into_any_element()
    }
}

impl Render for Panel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let title = match self.kind {
            PanelKind::Members => "Members",
            PanelKind::Pins => "Pinned messages",
            PanelKind::Search => "Search",
        };
        let body = match self.kind {
            PanelKind::Members => self.members(cx),
            PanelKind::Pins => self.pins(cx),
            PanelKind::Search => div().children(self.search.clone()).into_any_element(),
        };
        let kind = self.kind;
        let panel = div()
            .w(px(320.))
            .h_full()
            .flex_none()
            .flex()
            .flex_col()
            .border_l_1()
            .border_color(theme.border)
            .bg(theme.bg_primary)
            .child(
                div()
                    .h(px(48.))
                    .flex_none()
                    .pl(px(16.))
                    .pr(px(12.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(theme.border)
                    .text_size(px(14.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(title)
                    .child(IconButton::new("close", "X", "Close").size(px(28.), px(15.)).on_click(
                        cx.listener(move |this, _, window, cx| {
                            let view = this.view.clone();
                            window.defer(cx, move |window, cx| {
                                let _ = view.update(cx, |view, cx| {
                                    view.toggle_panel(kind, window, cx);
                                });
                            });
                        }),
                    )),
            )
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .child(
                        div()
                            .id("panel")
                            .size_full()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .child(body),
                    )
                    .child(scrollbar("panel-scrollbar", &self.scroll)),
            );
        motion::fade_in(panel, ("panel", kind as usize), cx)
    }
}

/// Opens the conversation with someone, or says why it couldn't.
pub(crate) fn write_to(id: &str, rooms: &Entity<Rooms>, cx: &mut App) {
    let opened = rooms.update(cx, |rooms, cx| rooms.message_person(id, cx));
    cx.spawn(async move |cx: &mut AsyncApp| {
        if let Err(error) = opened.await {
            cx.update(|cx| Toast::new(error.to_string()).error().show(cx));
        }
    })
    .detach();
}

fn person_row(tall: bool) -> Div {
    div()
        .h(if tall { px(46.) } else { px(38.) })
        .px(px(8.))
        .flex()
        .flex_none()
        .items_center()
        .gap(px(10.))
        .rounded(px(6.))
        .text_size(px(14.))
}

fn heading(label: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .px(px(8.))
        .pt(px(12.))
        .pb(px(4.))
        .text_size(px(11.))
        .line_height(px(16.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(cx.theme().text_tertiary)
        .child(label.into())
}

/// A message in a list of them: who, when, and some of what it says.
pub(crate) fn message_card(
    message: &Message,
    place: Option<AnyElement>,
    words: AnyElement,
    rooms: &Rooms,
    cx: &App,
) -> gpui_kit::Stateful<Div> {
    let theme = cx.theme();
    let agent = message.agent_id.as_ref().and_then(|id| rooms.agent(id));
    let person = rooms.person(&message.author_id);
    let name = match agent {
        Some(agent) => agent.name.to_string(),
        None if message.author_id == *rooms.me() => "You".into(),
        None => person.map_or("Someone".into(), |person| person.name.to_string()),
    };
    let face = match agent {
        Some(agent) => agent_avatar(agent, px(24.)).into_any_element(),
        None => person_avatar(person, px(24.)).into_any_element(),
    };
    let at = parse_time(&message.created_at).unwrap_or_default();
    let wash = theme.bg_hover;
    div()
        .id(SharedString::from(format!("card-{}", message.id)))
        .role(Role::Button)
        .aria_label(format!("Message from {name}"))
        .w_full()
        .flex()
        .gap(px(10.))
        .p(px(8.))
        .rounded(px(8.))
        .cursor_pointer()
        .hover(move |s| s.bg(wash))
        .child(face)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .flex()
                        .items_baseline()
                        .gap(px(6.))
                        .line_height(px(18.))
                        .child(
                            div()
                                .min_w_0()
                                .truncate()
                                .text_size(px(13.))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(name),
                        )
                        .children(place)
                        .child(div().flex_1())
                        .child(
                            div()
                                .flex_none()
                                .text_size(px(11.))
                                .text_color(theme.text_tertiary)
                                .child(format!("{} {}", date_label(at), time_label(at))),
                        ),
                )
                .child(
                    div()
                        .mt(px(2.))
                        .text_size(px(13.))
                        .line_height(px(18.))
                        .text_color(theme.text_secondary)
                        .child(words),
                ),
        )
}

pub(crate) fn cards_skeleton() -> Div {
    let rows = [0.8, 0.55, 0.7].into_iter().enumerate();
    div().flex().flex_col().gap(px(12.)).p(px(12.)).children(rows.map(|(i, wide)| {
        let face = Skeleton::new(("card-face", i), px(24.), px(24.));
        div().flex().gap(px(10.)).child(div().rounded_full().overflow_hidden().child(face)).child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(Skeleton::new(("card-name", i), px(80.), px(10.)))
                .child(Skeleton::new(("card-words", i), px(240. * wide), px(10.))),
        )
    }))
}

pub(crate) fn nothing(
    glyph: IconName,
    title: impl Into<SharedString>,
    detail: impl Into<SharedString>,
    cx: &App,
) -> Div {
    let theme = cx.theme();
    div()
        .flex()
        .flex_col()
        .items_center()
        .gap(px(6.))
        .px(px(24.))
        .py(px(36.))
        .text_center()
        .child(
            div()
                .mb(px(4.))
                .size(px(40.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(12.))
                .bg(theme.bg_hover)
                .child(icon(glyph).size(px(20.)).color(theme.text_tertiary)),
        )
        .child(
            div()
                .text_size(px(14.))
                .line_height(px(20.))
                .font_weight(FontWeight::MEDIUM)
                .child(title.into()),
        )
        .child(
            div()
                .max_w(px(440.))
                .text_size(px(13.))
                .line_height(px(19.))
                .text_color(theme.text_secondary)
                .child(detail.into()),
        )
}

/// A found message's words, with what matched lit up.
pub(crate) fn snippet(text: &str, rooms: &Rooms, cx: &App) -> StyledText {
    let (mut words, mut lit) = (String::new(), Vec::new());
    for (ix, part) in text.split('\u{1}').enumerate() {
        let (hit, rest) = match part.split_once('\u{2}') {
            Some((hit, rest)) if ix > 0 => (hit, rest),
            _ => ("", part),
        };
        let from = words.len();
        words.push_str(&excerpt(hit, 200, rooms));
        if words.len() > from {
            lit.push(from..words.len());
        }
        // `excerpt` trims, and the space beside a hit matters.
        let plain = excerpt(rest, 400, rooms);
        if rest.starts_with(char::is_whitespace) && !words.is_empty() {
            words.push(' ');
        }
        words.push_str(&plain);
        if rest.ends_with(char::is_whitespace) && !plain.is_empty() {
            words.push(' ');
        }
    }
    let style = HighlightStyle {
        background_color: Some(cx.theme().search_highlight),
        ..Default::default()
    };
    StyledText::new(words).with_highlights(lit.into_iter().map(|range| (range, style)))
}

/// Someone picked a message that was found.
pub(crate) struct Searched;

/// Message search: within a room, or across every room there is to read.
pub(crate) struct SearchBox {
    room: Option<Arc<str>>,
    rooms: Entity<Rooms>,
    input: Entity<InputState>,
    hits: Option<Vec<ChatSearchHit>>,
    busy: bool,
    failed: bool,
    asking: Task<()>,
}

impl EventEmitter<Searched> for SearchBox {}

impl SearchBox {
    pub fn new(
        room: Option<Arc<str>>,
        rooms: Entity<Rooms>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let here = room.is_some();
        let hint = if here { "Search this conversation" } else { "Search all messages" };
        let input = cx.new(|cx| InputState::new(window, cx).placeholder(hint));
        cx.subscribe(&input, |this, _, event, cx| {
            if matches!(event, InputEvent::Change) {
                this.typed(cx);
            }
        })
        .detach();
        Self { room, rooms, input, hits: None, busy: false, failed: false, asking: Task::ready(()) }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        let words = self.input.read(cx).value().trim().to_string();
        if words.is_empty() {
            (self.hits, self.busy, self.asking) = (None, false, Task::ready(()));
            return cx.notify();
        }
        self.busy = true;
        let client = store(cx).read(cx).client.clone();
        let query = ChatQuery { words, room: self.room.clone(), ..Default::default() };
        self.asking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(PAUSE).await;
            let found = client.search_chat(&query).await;
            let _ = this.update(cx, |this, cx| {
                (this.busy, this.failed) = (false, found.is_err());
                let found = found.unwrap_or_default();
                this.rooms.update(cx, |rooms, cx| rooms.learn(found.directory, cx));
                this.hits = Some(found.hits);
                cx.notify();
            });
        });
        cx.notify();
    }

    fn everywhere(&mut self, cx: &mut Context<Self>) {
        let words = self.input.read(cx).value().trim().to_string();
        self.rooms.update(cx, |rooms, _| rooms.searching = words);
        go(Route::Chat(Some(crate::SEARCH.into())), cx);
    }

    fn found(&self, hits: &[ChatSearchHit], cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let here = self.room.is_some();
        let rooms = self.rooms.read(cx);
        let cards = hits.iter().map(|hit| {
            let place = (!here).then(|| room_name(hit, rooms, cx));
            let words = snippet(&hit.snippet, rooms, cx).into_any_element();
            let (room, message) = (hit.room.id.clone(), hit.message.id.clone());
            message_card(&hit.message, place, words, rooms, cx).on_click(cx.listener(
                move |this, _, _, cx| {
                    this.rooms.update(cx, |rooms, cx| rooms.open_at(&room, &message, cx));
                    cx.emit(Searched);
                },
            ))
        });
        let cards: Vec<_> = cards.collect();
        let wash = theme.bg_hover;
        div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .px(px(8.))
            .pb(px(8.))
            .children(cards)
            .child(
                div()
                    .id("everywhere")
                    .role(Role::Button)
                    .aria_label("Search all channels")
                    .mt(px(4.))
                    .h(px(32.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .gap(px(6.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(wash))
                    .text_size(px(13.))
                    .text_color(theme.text_secondary)
                    .child(icon("Search").size(px(13.)).color(theme.text_secondary))
                    .child(if here { "Search all channels" } else { "See all results" })
                    .on_click(cx.listener(|this, _, _, cx| this.everywhere(cx))),
            )
            .into_any_element()
    }
}

/// Where a found message is, beside its author's name.
pub(crate) fn room_name(hit: &ChatSearchHit, rooms: &Rooms, cx: &App) -> AnyElement {
    let name = match rooms.room(&hit.room.id) {
        Some(room) => room.label(),
        None => hit.room.name.as_deref().unwrap_or("Direct message").to_string(),
    };
    let color = cx.theme().text_tertiary;
    div()
        .min_w_0()
        .flex()
        .items_center()
        .gap(px(2.))
        .text_size(px(11.))
        .text_color(color)
        .when(hit.room.kind == RoomKind::Channel, |row| {
            row.child(icon("Hash").size(px(10.)).color(color))
        })
        .child(div().min_w_0().truncate().child(name))
        .into_any_element()
}

impl Render for SearchBox {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let here = self.room.is_some();
        let input = TextInput::new(&self.input).icon("Search");
        let input = match self.busy {
            true => input.trailing(Spinner::new(px(14.)).color(theme.text_tertiary)),
            false => input,
        };
        let title = if here { "Search this conversation" } else { "Search Easel Chat" };
        let body = match &self.hits {
            None => {
                let hint = "Words match from their start, so “deplo” finds “deploy”.";
                nothing("Search", title, hint, cx).into_any_element()
            }
            Some(hits) if hits.is_empty() && self.busy => cards_skeleton().into_any_element(),
            Some(_) if self.failed => {
                let hint = "Check your connection and type again.";
                nothing("Search", "Search didn’t work", hint, cx).into_any_element()
            }
            Some(hits) if hits.is_empty() => {
                let hint = "Try fewer or different words.";
                nothing("Search", "No messages found", hint, cx)
                    .when(here, |empty| {
                        let words = self.input.read(cx).value().trim().to_string();
                        empty.child(
                            div()
                                .id("everywhere")
                                .role(Role::Link)
                                .mt(px(4.))
                                .cursor_pointer()
                                .text_size(px(13.))
                                .text_color(theme.accent_text)
                                .hover(|s| s.underline())
                                .child(format!("Search all channels for “{words}”"))
                                .on_click(cx.listener(|this, _, _, cx| this.everywhere(cx))),
                        )
                    })
                    .into_any_element()
            }
            Some(hits) => self.found(hits, cx),
        };
        div().flex().flex_col().child(div().p(px(8.)).child(input)).child(body)
    }
}
