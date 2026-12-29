//! Searching every conversation this person can read, narrowed by kind, place, person and time.

use crate::bits::{RoomIcon, person_avatar, plural};
use crate::home::bar;
use crate::panels::{cards_skeleton, message_card, nothing, room_name, snippet};
use crate::rooms::{Rooms, rooms};
use gpui_kit::base::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, Entity, FontWeight, InteractiveElement,
    IntoElement, ParentElement, Render, Role, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Task, Window, div, prelude::FluentBuilder, px,
};
use phoenix_client::ChatQuery;
use phoenix_core::{Screen, now, store};
use phoenix_model::{ChatSearchHit, Room, RoomKind};
use phoenix_ui::{
    ActiveTheme, Button, Choice, IconButton, MarksSpot, Menu, PickList, PickRow, Place, Select,
    Segments, Spinner, Spot, icon, open_popover, scrollbar,
};
use std::sync::Arc;
use std::time::Duration;

const PAGE: usize = 25;
const PAUSE: Duration = Duration::from_millis(140);
/// How far back the time filter can start, in days.
const WHEN: [(&str, Option<i64>); 5] = [
    ("Any time", None),
    ("Past 24 hours", Some(1)),
    ("Past week", Some(7)),
    ("Past month", Some(30)),
    ("Past year", Some(365)),
];
const KINDS: [(&str, Option<&str>); 3] =
    [("Everything", None), ("Channels", Some("channels")), ("Direct messages", Some("people"))];

#[derive(Clone, Default, PartialEq)]
struct Filters {
    joined: bool,
    kind: usize,
    room: Option<Arc<str>>,
    from: Option<Arc<str>>,
    when: usize,
    best: bool,
}

impl Filters {
    fn narrowed(&self) -> bool {
        self.kind > 0 || self.room.is_some() || self.from.is_some() || self.when > 0
    }
}

struct Find {
    rooms: Entity<Rooms>,
    input: Entity<InputState>,
    filters: Filters,
    hits: Option<Vec<ChatSearchHit>>,
    more: bool,
    busy: bool,
    adding: bool,
    failed: bool,
    spots: [Spot; 4],
    scroll: ScrollHandle,
    asking: Task<()>,
}

pub(crate) fn open(window: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|cx| Find::new(window, cx));
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, window, cx| {
        if on {
            let _ = shown.update(cx, |this, cx| this.arrived(window, cx));
        }
    })
}

/// `YYYY-MM-DD`, so many days ago.
fn days_ago(days: i64, now: i64) -> String {
    let at = jiff::Timestamp::from_second(now - days * 86_400).unwrap_or_default();
    at.strftime("%Y-%m-%d").to_string()
}

impl Find {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx));
        cx.subscribe(&input, |this, _, event, cx| {
            if matches!(event, InputEvent::Change) {
                this.look(true, cx);
            }
        })
        .detach();
        let rooms = rooms(cx);
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        rooms.update(cx, |rooms, cx| rooms.load_everyone(cx));
        let mut this = Self {
            rooms,
            input,
            filters: Filters::default(),
            hits: None,
            more: false,
            busy: false,
            adding: false,
            failed: false,
            spots: Default::default(),
            scroll: ScrollHandle::new(),
            asking: Task::ready(()),
        };
        this.hint(window, cx);
        this
    }

    fn hint(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let hint = match self.filters.joined {
            true => "Search your conversations",
            false => "Search every channel and conversation you can see",
        };
        self.input.update(cx, |input, cx| input.set_placeholder(hint, window, cx));
    }

    /// On screen again, maybe with something to look for.
    fn arrived(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let words = self.rooms.update(cx, |rooms, _| std::mem::take(&mut rooms.searching));
        self.input.update(cx, |input, cx| {
            if !words.is_empty() {
                input.set_value(words.clone(), window, cx);
            }
            input.focus(window, cx);
        });
        if !words.is_empty() {
            self.filters = Filters::default();
            self.look(false, cx);
        }
        // Channels this person hasn't joined can be looked in too.
        let reply = store(cx).read(cx).client.browse_channels();
        let rooms = self.rooms.clone();
        cx.spawn(async move |_, cx: &mut AsyncApp| {
            if let Ok(channels) = reply.await {
                rooms.update(cx, |rooms, cx| {
                    rooms.browsed = Some(channels);
                    cx.notify();
                });
            }
        })
        .detach();
    }

    fn query(&self, offset: usize, cx: &App) -> ChatQuery {
        let filters = &self.filters;
        ChatQuery {
            words: self.input.read(cx).value().trim().to_string(),
            room: filters.room.clone(),
            joined: filters.joined,
            kind: KINDS[filters.kind].1,
            from: filters.from.clone(),
            after: WHEN[filters.when].1.map(|days| days_ago(days, now())),
            best: filters.best,
            limit: PAGE,
            offset,
        }
    }

    /// Searches again. Only typing is worth waiting out.
    fn look(&mut self, typing: bool, cx: &mut Context<Self>) {
        cx.notify();
        let query = self.query(0, cx);
        if query.words.is_empty() && query.from.is_none() {
            (self.hits, self.more, self.busy) = (None, false, false);
            self.asking = Task::ready(());
            return;
        }
        (self.busy, self.adding) = (true, false);
        let client = store(cx).read(cx).client.clone();
        self.asking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            if typing {
                cx.background_executor().timer(PAUSE).await;
            }
            let found = client.search_chat(&query).await;
            let _ = this.update(cx, |this, cx| {
                (this.busy, this.failed) = (false, found.is_err());
                let found = found.unwrap_or_default();
                this.rooms.update(cx, |rooms, cx| rooms.learn(found.directory, cx));
                (this.hits, this.more) = (Some(found.hits), found.more);
                this.scroll.set_offset(Default::default());
                cx.notify();
            });
        });
    }

    fn add(&mut self, cx: &mut Context<Self>) {
        let Some(hits) = &self.hits else { return };
        self.adding = true;
        let reply = store(cx).read(cx).client.search_chat(&self.query(hits.len(), cx));
        self.asking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = reply.await.unwrap_or_default();
            let _ = this.update(cx, |this, cx| {
                this.rooms.update(cx, |rooms, cx| rooms.learn(found.directory, cx));
                let hits = this.hits.get_or_insert_default();
                for hit in found.hits {
                    if !hits.iter().any(|one| one.message.id == hit.message.id) {
                        hits.push(hit);
                    }
                }
                (this.adding, this.more) = (false, found.more);
                cx.notify();
            });
        });
        cx.notify();
    }

    fn set(&mut self, change: impl FnOnce(&mut Filters), cx: &mut Context<Self>) {
        change(&mut self.filters);
        // A place that no longer fits stops narrowing.
        if let Some(room) = self.filters.room.clone()
            && !self.places(cx).iter().any(|one| one.id == room)
        {
            self.filters.room = None;
        }
        self.look(false, cx);
    }

    /// Where there is to look, with the scope and kind picked.
    fn places(&self, cx: &App) -> Vec<Room> {
        let rooms = self.rooms.read(cx);
        let mut places = rooms.list().to_vec();
        if !self.filters.joined {
            for channel in rooms.browsed.iter().flatten() {
                if !places.iter().any(|room| room.id == channel.id) {
                    places.push(channel.clone());
                }
            }
        }
        places.retain(|room| match KINDS[self.filters.kind].1 {
            None => true,
            Some("channels") => room.kind == RoomKind::Channel,
            Some(_) => room.kind != RoomKind::Channel,
        });
        places.sort_by_cached_key(|room| {
            (room.kind != RoomKind::Channel, room.label().to_lowercase())
        });
        places
    }

    fn pick_place(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let any = PickRow::new("", "Any conversation").checked(self.filters.room.is_none());
        let rows = self.places(cx).into_iter().map(|room| {
            let on = self.filters.room.as_ref() == Some(&room.id);
            PickRow::new(room.id.to_string(), room.label())
                .checked(on)
                .mark(move |_, _| RoomIcon::new(&room, px(14.)))
        });
        let rows: Vec<_> = std::iter::once(any).chain(rows).collect();
        self.pick(1, rows, |filters, id| filters.room = id, window, cx);
    }

    fn pick_person(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let rooms = self.rooms.read(cx);
        let me = rooms.me().clone();
        let mut people: Vec<_> = rooms.everyone().into_iter().flatten().cloned().collect();
        people.sort_by_cached_key(|person| (person.id != me, person.name.to_lowercase()));
        let any = PickRow::new("", "Anyone").checked(self.filters.from.is_none());
        let rows = people.into_iter().map(|person| {
            let name = if person.id == me { "You".into() } else { person.name.to_string() };
            PickRow::new(person.id.to_string(), name)
                .also(person.name.to_string())
                .checked(self.filters.from.as_ref() == Some(&person.id))
                .mark(move |_, _| person_avatar(Some(&person), px(18.)))
        });
        let rows: Vec<_> = std::iter::once(any).chain(rows).collect();
        self.pick(2, rows, |filters, id| filters.from = id, window, cx);
    }

    fn pick(
        &mut self,
        at: usize,
        rows: Vec<PickRow>,
        set: fn(&mut Filters, Option<Arc<str>>),
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let this = cx.weak_entity();
        let list = cx.new(|cx| {
            PickList::new(rows, window, cx).on_pick(move |id, _, cx| {
                let id = (!id.is_empty()).then(|| id.as_ref().into());
                let _ = this.update(cx, |this, cx| this.set(|filters| set(filters, id), cx));
            })
        });
        open_popover(&self.spots[at], list, window, cx);
    }

    fn menu(
        &mut self,
        at: usize,
        names: Vec<&'static str>,
        on: usize,
        set: fn(&mut Filters, usize),
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let this = cx.weak_entity();
        Menu::show(Place::below(&self.spots[at]), window, cx, |mut menu| {
            for (ix, name) in names.into_iter().enumerate() {
                let this = this.clone();
                menu = menu
                    .plain(name, move |_, cx| {
                        let _ =
                            this.update(cx, |this, cx| this.set(|filters| set(filters, ix), cx));
                    })
                    .checked(ix == on);
            }
            menu
        });
    }

    fn filter(
        &self,
        at: usize,
        label: String,
        on: bool,
        cx: &App,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let theme = cx.theme();
        let (wash, lit) = (theme.bg_hover, theme.accent_bg_hover);
        div()
            .id(("filter", at))
            .role(Role::Button)
            .aria_label(label.clone())
            .h(px(28.))
            .max_w(px(220.))
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(4.))
            .rounded_full()
            .border_1()
            .cursor_pointer()
            .text_size(px(13.))
            .map(|chip| match on {
                true => chip
                    .bg(theme.accent_bg)
                    .border_color(theme.accent_bg.opacity(0.))
                    .text_color(theme.accent_text)
                    .hover(move |s| s.bg(lit)),
                false => chip
                    .border_color(theme.border)
                    .text_color(theme.text_secondary)
                    .hover(move |s| s.bg(wash)),
            })
            .spot(&self.spots[at])
            .child(div().min_w_0().truncate().child(label))
            .child(icon("ChevronDown").size(px(12.)))
    }

    fn filters_row(&self, cx: &mut Context<Self>) -> AnyElement {
        let filters = &self.filters;
        let rooms = self.rooms.read(cx);
        let place = filters.room.as_ref().map(|id| {
            let known = rooms.browsed.iter().flatten().find(|room| room.id == *id);
            rooms.room(id).or(known).map_or("Conversation".into(), Room::title)
        });
        let person = filters.from.as_ref().map(|id| match rooms.person(id) {
            _ if id == rooms.me() => "You".into(),
            Some(person) => person.name.to_string(),
            None => "Someone".into(),
        });
        let (kind, when) = (filters.kind, filters.when);
        let narrowed = filters.narrowed();
        let this = cx.weak_entity();
        let scope = Segments::new(
            "scope",
            if filters.joined { "joined" } else { "all" },
            [Choice::new("all", "All channels"), Choice::new("joined", "Your conversations")],
        )
        .on_change(move |scope, window, cx| {
            let _ = this.update(cx, |this, cx| {
                this.set(|filters| filters.joined = scope.as_ref() == "joined", cx);
                this.hint(window, cx);
            });
        });
        let theme = cx.theme().clone();
        let wash = theme.bg_hover;
        let chips = [
            self.filter(0, KINDS[kind].0.into(), kind > 0, cx).on_click(cx.listener(
                move |this, _, window, cx| {
                    let names = KINDS.map(|(name, _)| name).to_vec();
                    this.menu(0, names, kind, |filters, to| filters.kind = to, window, cx);
                },
            )),
            self.filter(1, place.clone().unwrap_or("Any conversation".into()), place.is_some(), cx)
                .on_click(cx.listener(|this, _, window, cx| this.pick_place(window, cx))),
            self.filter(2, person.clone().unwrap_or("Anyone".into()), person.is_some(), cx)
                .on_click(cx.listener(|this, _, window, cx| this.pick_person(window, cx))),
            self.filter(3, WHEN[when].0.into(), when > 0, cx).on_click(cx.listener(
                move |this, _, window, cx| {
                    let names = WHEN.map(|(name, _)| name).to_vec();
                    this.menu(3, names, when, |filters, to| filters.when = to, window, cx);
                },
            )),
        ];
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(8.))
            .child(div().w(px(260.)).child(scope))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(4.))
                    .children(chips)
                    .when(narrowed, |row| {
                        row.child(
                            div()
                                .id("clear-filters")
                                .role(Role::Button)
                                .aria_label("Clear filters")
                                .h(px(28.))
                                .px(px(8.))
                                .flex()
                                .items_center()
                                .rounded(px(6.))
                                .cursor_pointer()
                                .text_size(px(13.))
                                .text_color(theme.text_secondary)
                                .hover(move |s| s.bg(wash))
                                .child("Clear filters")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set(
                                        |filters| {
                                            let (joined, best) = (filters.joined, filters.best);
                                            *filters =
                                                Filters { joined, best, ..Default::default() };
                                        },
                                        cx,
                                    );
                                })),
                        )
                    }),
            )
            .into_any_element()
    }

    fn results(&self, cx: &mut Context<Self>) -> AnyElement {
        let joined = self.filters.joined;
        let Some(hits) = &self.hits else {
            if self.busy {
                return cards_skeleton().into_any_element();
            }
            let what = match joined {
                true => "Searches only the channels, groups and direct messages you’re in.",
                false => {
                    "Searches every channel you can open, including public channels you haven’t \
                     joined, plus your direct messages and groups."
                }
            };
            let detail = format!(
                "{what} Words match from their start, so “deplo” finds “deploy”. Pick someone \
                 under From to see everything they wrote."
            );
            return nothing("Search", "Find any message", detail, cx).into_any_element();
        };
        if hits.is_empty() {
            if self.busy {
                return cards_skeleton().into_any_element();
            }
            let (title, detail) = match self.failed {
                true => ("Search didn’t work", "Search failed. Try again."),
                false if joined => {
                    ("No messages found", "Try fewer words, or search all channels.")
                }
                false if self.filters.narrowed() => {
                    ("No messages found", "Try fewer words or clear the filters.")
                }
                false => ("No messages found", "Try fewer or different words."),
            };
            return nothing("Search", title, detail, cx)
                .when(joined && !self.failed, |empty| {
                    empty.child(
                        div().mt(px(8.)).child(
                            Button::new("everywhere", "Search all channels").small().on_click(
                                cx.listener(|this, _, window, cx| {
                                    this.set(|filters| filters.joined = false, cx);
                                    this.hint(window, cx);
                                }),
                            ),
                        ),
                    )
                })
                .into_any_element();
        }
        let count = match self.more {
            true => format!("{}+ messages", hits.len()),
            false => plural(hits.len() as u64, "message", "messages"),
        };
        let this = cx.weak_entity();
        let sort = Select::new(
            "sort",
            "Sort",
            if self.filters.best { "best" } else { "new" },
            [Choice::new("new", "Newest first"), Choice::new("best", "Best match")],
        )
        .on_change(move |sort, _, cx| {
            let _ = this.update(cx, |this, cx| {
                this.set(|filters| filters.best = sort.as_ref() == "best", cx);
            });
        });
        let rooms = self.rooms.read(cx);
        let cards: Vec<_> = hits
            .iter()
            .map(|hit| {
                let words = snippet(&hit.snippet, rooms, cx).into_any_element();
                let place = Some(room_name(hit, rooms, cx));
                let (room, message) = (hit.room.id.clone(), hit.message.id.clone());
                message_card(&hit.message, place, words, rooms, cx).on_click(cx.listener(
                    move |this, _, _, cx| {
                        this.rooms.update(cx, |rooms, cx| rooms.open_at(&room, &message, cx));
                    },
                ))
            })
            .collect();
        div()
            .child(
                div()
                    .mb(px(8.))
                    .px(px(4.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(cx.theme().text_tertiary)
                            .child(count),
                    )
                    .child(sort),
            )
            .child(div().flex().flex_col().gap(px(4.)).children(cards))
            .when(self.more, |list| {
                list.child(div().mt(px(12.)).flex().justify_center().child(
                    Button::new("more", "Show more").busy(self.adding).on_click(
                        cx.listener(|this, _, _, cx| this.add(cx)),
                    ),
                ))
            })
            .into_any_element()
    }
}

impl Render for Find {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let focused = gpui_kit::Focusable::focus_handle(self.input.read(cx), cx).is_focused(window);
        let typed = !self.input.read(cx).value().is_empty();
        let clear = |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
            this.input.update(cx, |input, cx| {
                input.set_value("", window, cx);
                input.focus(window, cx);
            });
            this.look(false, cx);
        };
        let search = phoenix_ui::field(focused, cx)
            .h(px(44.))
            .pl(px(14.))
            .pr(px(12.))
            .gap(px(10.))
            .rounded(px(10.))
            .text_size(px(16.))
            .line_height(px(24.))
            .capture_action(cx.listener(move |this, _: &Escape, window, cx| {
                if !this.input.read(cx).value().is_empty() {
                    cx.stop_propagation();
                    clear(this, window, cx);
                }
            }))
            .child(icon("Search").size(px(17.)).color(theme.text_tertiary))
            .child(div().flex_1().min_w_0().child(Input::new(&self.input)))
            .when(self.busy, |row| {
                row.child(Spinner::new(px(14.)).color(theme.text_tertiary))
            })
            .when(typed, |row| {
                row.child(
                    IconButton::new("clear", "X", "Clear search")
                        .size(px(24.), px(14.))
                        .on_click(cx.listener(move |this, _, window, cx| clear(this, window, cx))),
                )
            });
        let (filters, results) = (self.filters_row(cx), self.results(cx));
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .text_size(px(14.))
            .child(bar(Some("Search"), cx))
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .child(
                        div()
                            .id("find")
                            .size_full()
                            .track_scroll(&self.scroll)
                            .overflow_y_scroll()
                            .child(
                                div()
                                    .mx_auto()
                                    .w_full()
                                    .max_w(px(860.))
                                    .px(px(40.))
                                    .pt(px(40.))
                                    .pb(px(64.))
                                    .child(
                                        div()
                                            .flex()
                                            .flex_col()
                                            .gap(px(12.))
                                            .child(
                                                div()
                                                    .text_size(px(24.))
                                                    .line_height(px(29.))
                                                    .font_weight(FontWeight::SEMIBOLD)
                                                    .child("Search Easel Chat"),
                                            )
                                            .child(search)
                                            .child(filters),
                                    )
                                    .child(div().mt(px(24.)).child(results)),
                            ),
                    )
                    .child(scrollbar("find-bar", &self.scroll)),
            )
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_days_back() {
        // 2026-12-29T13:15:03Z
        assert_eq!(super::days_ago(1, 1_798_550_103), "2026-12-28");
        assert_eq!(super::days_ago(365, 1_798_550_103), "2025-12-29");
    }
}
