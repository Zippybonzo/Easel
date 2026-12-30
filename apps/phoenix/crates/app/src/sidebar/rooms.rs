//! Easel Chat in the sidebar: channels under their categories, conversations, and whichever of
//! them someone put in a section of their own (as src/ui/app/sidebar-chat.tsx does).

use super::{Row, STEP, Sidebar, hover_button, line, slot};
use gpui_kit::{
    ClickEvent, Context, Div, FontWeight, InteractiveElement, MouseButton, MouseDownEvent,
    ParentElement, Pixels, Point, SharedString, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_actions::link_menu;
use phoenix_chat::{
    ChatDialog, RoomDialog, RoomIcon, Rooms, count_pill, open_dialog, open_room_dialog,
};
use phoenix_core::{Route, follow};
use phoenix_model::{Notify, Room, RoomKind, SidebarPrefs};
use phoenix_ui::{ActiveTheme, Menu, Place, icon};
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;

fn usual(room: &Room) -> &'static str {
    if room.kind == RoomKind::Channel { "channels" } else { "direct-messages" }
}

fn entry(room: &str) -> String {
    format!("chat:{room}")
}

fn is_unread(room: &Room) -> bool {
    room.unread > 0 && room.notify != Notify::None
}

/// Where every room goes in the layout on screen.
pub(super) struct Listed {
    /// Rooms put in a section this layout shows, in the person's order.
    placed: HashMap<Arc<str>, Vec<Room>>,
    pub(super) conversations: Vec<Room>,
}

impl Listed {
    pub(super) fn new(
        chat: &Rooms,
        sidebar: &phoenix_model::Sidebar,
        prefs: &SidebarPrefs,
        items: &[phoenix_model::Item],
    ) -> Self {
        let shown = |key: &str| items.iter().any(|item| item.visible && *item.id == *key);
        let rendered = |key: &str| {
            shown(key)
                || key.strip_prefix("teamspace:").is_some_and(|id| {
                    shown("teamspaces")
                        && !prefs.hidden_teamspaces.iter().any(|hidden| **hidden == *id)
                        && sidebar.teamspaces.iter().any(|space| *space.id == *id)
                })
        };
        let listed = |room: &Room| match room.kind {
            RoomKind::Channel => room.joined && !room.hidden,
            _ => !room.hidden || room.unread > 0,
        };
        let mut taken = BTreeSet::new();
        let mut placed: HashMap<Arc<str>, Vec<Room>> = HashMap::new();
        for (key, entries) in &prefs.placements {
            if !rendered(key) {
                continue;
            }
            for id in entries.iter().filter_map(|entry| entry.strip_prefix("chat:")) {
                let Some(room) = chat.room(id).filter(|room| listed(room)) else { continue };
                if taken.insert(room.id.clone()) {
                    placed.entry(key.clone()).or_default().push(room.clone());
                }
            }
        }
        let conversations = chat.conversations().into_iter();
        let conversations =
            conversations.filter(|room| !taken.contains(&room.id)).cloned().collect();
        Self { placed, conversations }
    }

    pub(super) fn placed(&self, section: &str) -> &[Room] {
        self.placed.get(section).map(Vec::as_slice).unwrap_or_default()
    }

    pub(super) fn push(
        &self,
        rooms: &[Room],
        depth: usize,
        section: &Arc<str>,
        rows: &mut Vec<Row>,
    ) {
        let rows_for =
            rooms.iter().map(|room| Row::Room(Box::new(room.clone()), depth, section.clone()));
        rows.extend(rows_for);
    }

    /// The channels left in Channels: loose ones, then each category under its heading. A
    /// folded category still shows what's unread and the room on screen.
    pub(super) fn channels(
        &self,
        chat: &Rooms,
        folded: &BTreeSet<Arc<str>>,
        section: &Arc<str>,
        route: &Route,
        rows: &mut Vec<Row>,
    ) {
        let elsewhere =
            |room: &Room| self.placed.values().flatten().any(|placed| placed.id == room.id);
        for (category, rooms) in chat.channels() {
            let mut rooms: Vec<Room> = rooms
                .into_iter()
                .filter(|room| room.joined && !room.hidden && !elsewhere(room))
                .cloned()
                .collect();
            if let Some(category) = category {
                if rooms.is_empty() && !chat.can_manage_categories() {
                    continue;
                }
                let key: Arc<str> = format!("chat-category:{}", category.id).into();
                rows.push(Row::Category(category.id.clone(), category.name.to_string().into()));
                if folded.contains(&key) {
                    rooms.retain(|room| {
                        is_unread(room)
                            || matches!(route, Route::Chat(Some(open)) if *open == room.id)
                    });
                }
            }
            self.push(&rooms, 0, section, rows);
        }
    }
}

/// What a chat section's "+" offers.
pub(super) fn add_items(menu: Menu, section: &str) -> Menu {
    if section == "channels" {
        menu.item("Plus", "New channel", |window, cx| {
            open_dialog(ChatDialog::NewChannel, window, cx)
        })
        .item("Search", "Browse channels", |window, cx| open_dialog(ChatDialog::Browse, window, cx))
    } else {
        menu.item("SquarePen", "New message", |window, cx| {
            open_dialog(ChatDialog::NewMessage, window, cx)
        })
    }
}

impl Sidebar {
    /// Gives each chat tab its room's name.
    pub(super) fn name_rooms(&mut self, cx: &mut Context<Self>) {
        let chat = phoenix_chat::rooms(cx);
        let names: Vec<(Arc<str>, SharedString)> = chat
            .read(cx)
            .list()
            .iter()
            .map(|room| (room.id.clone(), room.label().to_string().into()))
            .collect();
        self.store.update(cx, |store, cx| {
            for (id, name) in names {
                store.name_screen(Route::Chat(Some(id)), name, cx);
            }
        });
    }

    pub(super) fn chat_add_menu(
        &mut self,
        section: &str,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        Menu::show(Place::at(at), window, cx, |menu| add_items(menu, section));
    }

    pub(super) fn room(
        &self,
        ix: usize,
        room: Room,
        depth: usize,
        section: Arc<str>,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let active = matches!(&self.route, Route::Chat(Some(open)) if *open == room.id);
        let unread = is_unread(&room) && !active;
        let color = if active || unread {
            theme.text_primary
        } else if room.notify == Notify::None {
            theme.text_tertiary
        } else {
            theme.sidebar_text
        };
        let name = SharedString::from(room.label().to_string());
        let size = px(if room.kind == RoomKind::Channel { 15. } else { 14. });
        let pill = (room.mentions > 0).then(|| count_pill(room.mentions, cx).mr(px(4.)));
        let (id, warm) = (room.id.clone(), room.id.clone());
        let (menu, context) = (room.clone(), room.clone());
        let (menu_section, context_section) = (section.clone(), section);
        slot().child(
            line(("room", ix), name.clone(), active, cx)
                .pl(px(4. + STEP * depth as f32))
                .pr(px(4.))
                .gap(px(6.))
                .text_color(color)
                .when(active, |this| this.font_weight(FontWeight::MEDIUM))
                .when(unread, |this| this.font_weight(FontWeight::SEMIBOLD))
                .child(
                    div()
                        .size(px(20.))
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(RoomIcon::new(&room, size)),
                )
                .child(div().flex_1().min_w_0().truncate().child(name))
                .children(pill)
                .child(hover_button("room-menu", "MoreHorizontal", "Options", cx).on_click(
                    cx.listener(move |this, event: &ClickEvent, window, cx| {
                        cx.stop_propagation();
                        this.room_menu(&menu, &menu_section, event.position(), window, cx);
                    }),
                ))
                .on_hover(move |over, _, cx| {
                    if *over {
                        phoenix_chat::rooms(cx).update(cx, |chat, cx| chat.prefetch(&warm, cx));
                    }
                })
                .on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                        let at = event.position;
                        this.room_menu(&context, &context_section, at, window, cx);
                    }),
                )
                .on_click(move |event: &ClickEvent, _, cx| {
                    follow(Route::Chat(Some(id.clone())), event.modifiers(), cx)
                }),
        )
    }

    pub(super) fn category(
        &self,
        ix: usize,
        id: Arc<str>,
        name: SharedString,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let key: Arc<str> = format!("chat-category:{id}").into();
        let chevron = if self.folded.contains(&key) { "ChevronRight" } else { "ChevronDown" };
        let make = id.clone();
        slot().pt(px(6.)).child(
            div()
                .id(("category", ix))
                .group("row")
                .h(px(24.))
                .pl(px(8.))
                .flex()
                .items_center()
                .gap(px(4.))
                .cursor_pointer()
                .text_size(px(11.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme.text_tertiary)
                .child(icon(chevron).size(px(11.)).color(theme.text_tertiary))
                .child(div().flex_1().min_w_0().truncate().child(name))
                .child(hover_button("category-add", "Plus", "New channel here", cx).on_click(
                    move |_, window, cx| {
                        cx.stop_propagation();
                        open_dialog(ChatDialog::NewChannelIn(make.clone()), window, cx);
                    },
                ))
                .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                    this.fold(&key, false, cx);
                })),
        )
    }

    fn room_menu(
        &mut self,
        room: &Room,
        section: &Arc<str>,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let known = store.read(cx);
        let prefs = known.prefs();
        let entry = entry(&room.id);
        let usual = usual(room);
        let now = prefs
            .placements
            .iter()
            .find(|(_, list)| list.iter().any(|have| **have == *entry))
            .map_or(usual.to_string(), |(key, _)| key.to_string());
        // Somewhere to move it: their own sections, the built-in ones, then teamspaces.
        let mine = prefs.custom_sections.iter();
        let mine =
            mine.map(|section| (format!("section:{}", section.id), section.name.to_string()));
        let built_in = [("favorites", "Favourites"), ("channels", "Channels")];
        let built_in = built_in
            .into_iter()
            .chain([("direct-messages", "Direct messages")])
            .map(|(key, label)| (key.to_string(), label.to_string()));
        let spaces = known.sidebar.teamspaces.iter();
        let spaces =
            spaces.map(|space| (format!("teamspace:{}", space.id), space.name.to_string()));
        let targets: Vec<(String, String)> = mine.chain(built_in).chain(spaces).collect();
        let (id, seq, unread, notify) = (room.id.clone(), room.last_seq, room.unread, room.notify);
        let kind = room.kind;
        let section = section.clone();
        // Tells the server, then asks chat for the list again.
        let server = store.clone();
        let tell = move |what: Tell, id: Arc<str>| {
            let store = server.clone();
            move |_: &mut Window, cx: &mut gpui_kit::App| {
                let client = &store.read(cx).client;
                let reply = match what {
                    Tell::Read(seq) => client.mark_read(&id, seq, false),
                    Tell::Notify(notify) => client.set_room_notify(&id, notify),
                    Tell::Close => client.hide_room(&id),
                };
                cx.spawn(async move |cx| {
                    let _ = reply.await;
                    cx.update(|cx| phoenix_chat::rooms(cx).update(cx, |chat, cx| chat.refresh(cx)));
                })
                .detach();
            }
        };
        Menu::show(Place::at(at), window, cx, |menu| {
            let menu = link_menu(Route::Chat(Some(id.clone())), menu).rule();
            let menu = menu.when(unread > 0, |menu| {
                menu.item("CheckCheck", "Mark as read", tell(Tell::Read(seq), id.clone()))
            });
            let (move_store, move_entry, move_now) = (store.clone(), entry.clone(), now.clone());
            let menu = menu.submenu("Layers", "Move to", move |menu| {
                targets.iter().fold(menu, |menu, (key, label)| {
                    let (to, entry) = (key.clone(), move_entry.clone());
                    menu.plain(
                        label.clone(),
                        super::menus::change(&move_store, move |prefs| {
                            // Its usual section means back where it belongs.
                            let to = (to != usual).then_some(to.as_str());
                            prefs.place(&entry, to, None, None)
                        }),
                    )
                    .checked(*key == move_now)
                })
            });
            let choices = [
                (Notify::All, "All messages"),
                (Notify::Mentions, "Mentions only"),
                (Notify::None, "Nothing (mute)"),
            ];
            let (bell, room_id) = (tell.clone(), id.clone());
            let menu = menu.submenu("Bell", "Notifications", move |menu| {
                choices.iter().fold(menu, |menu, (value, label)| {
                    menu.plain(*label, bell(Tell::Notify(*value), room_id.clone()))
                        .checked(*value == notify)
                })
            });
            let settings = id.clone();
            let menu = menu.when(kind != RoomKind::Dm, |menu| {
                menu.item("Settings2", "Settings or leave", move |window, cx| {
                    open_room_dialog(RoomDialog::Settings, &settings, window, cx)
                })
            });
            menu.when(kind == RoomKind::Dm, |menu| {
                menu.rule().item("X", "Close conversation", tell(Tell::Close, id.clone()))
            })
            .when(&*section != usual && now != usual, |menu| {
                let label = if usual == "channels" {
                    "Back to Channels"
                } else {
                    "Back to Direct messages"
                };
                let entry = entry.clone();
                menu.rule().item(
                    "X",
                    label,
                    super::menus::change(&store, move |prefs| {
                        prefs.place(&entry, None, None, None)
                    }),
                )
            })
        });
    }
}

#[derive(Clone, Copy)]
enum Tell {
    Read(u64),
    Notify(Notify),
    Close,
}
