//! The sidebar, laid out as the web app's (src/ui/app/sidebar.tsx).

mod drag;
mod menus;
mod rooms;

use drag::{Drag, Zone};
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, Div, Entity, EventEmitter, FontWeight, Hsla,
    InteractiveElement, IntoElement, ListAlignment, ListState, MouseButton, MouseDownEvent,
    ParentElement, Render, Role, SharedString, Stateful, StatefulInteractiveElement, Styled,
    Subscription, Task, Window, div, list, prelude::FluentBuilder, px, relative,
};
use phoenix_actions::{New, create};
use phoenix_chat::RoomsEvent;
use phoenix_core::{
    Children, Parent, Route, Saved, Store, StoreEvent, follow, go, open_in_browser,
};
use phoenix_model::{
    CHAT_LAYOUT, HOME_LAYOUT, Layout, PageIcon, Room, SidebarNode, SidebarPrefs, Teamspace,
    built_in_name,
};
use phoenix_ui::{
    ActiveTheme, Avatar, IconButton, IconName, MarksSpot, Menu, Mode, Place, Skeleton, Spot, icon,
    page_icon, scrollbar,
};
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use std::time::Duration;

pub enum SideEvent {
    SignOut,
    Theme(Mode),
    Folded { folded: BTreeSet<Arc<str>>, unfolded: BTreeSet<Arc<str>> },
}

const STEP: f32 = 12.;

#[derive(Clone, PartialEq)]
enum Row {
    /// A single built-in row, by its id in the layout.
    Nav(Arc<str>),
    /// A section's title. Clicking it folds the section.
    Header(Arc<str>, SharedString),
    Space(Teamspace),
    /// A channel or conversation, under the section with this id.
    Room(Box<Room>, usize, Arc<str>),
    /// A workspace heading that channels sit under.
    Category(Arc<str>, SharedString),
    Page {
        node: SidebarNode,
        depth: usize,
        /// The id of the section it's listed under.
        section: Arc<str>,
    },
    Note(&'static str, usize),
    /// A page's children on their way.
    Pending(usize),
}

pub struct Sidebar {
    store: Entity<Store>,
    route: Route,
    rows: Vec<Row>,
    list: ListState,
    folded: BTreeSet<Arc<str>>,
    unfolded: BTreeSet<Arc<str>>,
    person: Spot,
    more: Spot,
    /// Where each page's row is on screen, for the rename field.
    spots: HashMap<(Arc<str>, Arc<str>), Spot>,
    /// Someone picked a layout while on a chat screen, so it stops switching to Chat's.
    picked_in_chat: bool,
    drag: Drag,
    /// The row that has just been moved or made.
    landed: Option<Arc<str>>,
    fade: Task<()>,
    /// The page whose ancestors have been opened.
    revealed: Option<Arc<str>>,
    mail_unread: Entity<phoenix_mail::Unread>,
    _subscriptions: [Subscription; 3],
}

impl EventEmitter<SideEvent> for Sidebar {}

impl Sidebar {
    pub fn new(store: Entity<Store>, saved: &Saved, cx: &mut Context<Self>) -> Self {
        let subscription = cx.subscribe(&store, |this, _, event, cx| match event {
            StoreEvent::SidebarChanged => this.lay_out(cx),
            StoreEvent::PageChanged(id) if matches!(&this.route, Route::Page(open) if open == id) =>
            {
                this.reveal(cx);
            }
            StoreEvent::Landed(id) => this.land(id.clone(), cx),
            StoreEvent::Unfold(id) => this.show_inside(id.clone(), cx),
            _ => {}
        });
        let mail_unread = phoenix_mail::unread(cx);
        let mail_counted = cx.observe(&mail_unread, |_, _, cx| cx.notify());
        let chat = phoenix_chat::rooms(cx);
        let rooms_changed = cx.subscribe(&chat, |this, _, event, cx| {
            if matches!(event, RoomsEvent::Changed) {
                this.name_rooms(cx);
                this.lay_out(cx);
            }
        });
        let mut this = Self {
            store,
            route: Route::Home,
            rows: Vec::new(),
            list: ListState::new(0, ListAlignment::Top, px(300.)),
            folded: saved.folded.clone(),
            unfolded: saved.unfolded.clone(),
            person: Spot::default(),
            more: Spot::default(),
            spots: HashMap::new(),
            picked_in_chat: false,
            drag: Drag::default(),
            landed: None,
            fade: Task::ready(()),
            revealed: None,
            mail_unread,
            _subscriptions: [subscription, rooms_changed, mail_counted],
        };
        this.name_rooms(cx);
        this.lay_out(cx);
        this
    }

    pub fn set_route(&mut self, route: Route, cx: &mut Context<Self>) {
        if self.route == route {
            return;
        }
        if !matches!(route, Route::Chat(_)) {
            self.picked_in_chat = false;
        }
        self.route = route;
        self.revealed = None;
        if let Route::Page(id) = self.route.clone() {
            self.store.update(cx, |store, cx| store.visited(&id, cx));
            self.reveal(cx);
        }
        self.lay_out(cx);
    }

    /// Opens the way to the page on screen, once it's known.
    fn reveal(&mut self, cx: &mut Context<Self>) {
        let Route::Page(id) = &self.route else {
            return;
        };
        if self.revealed.as_ref() == Some(id) {
            return;
        }
        let way = self.store.read(cx).way_to(id);
        if way.is_empty() {
            return;
        }
        self.revealed = Some(id.clone());
        let before = self.unfolded.len();
        self.unfolded.extend(way);
        if self.unfolded.len() != before {
            self.keep_folds(cx);
            self.lay_out(cx);
        }
    }

    fn land(&mut self, id: Arc<str>, cx: &mut Context<Self>) {
        self.landed = Some(id);
        self.fade = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(1400)).await;
            let _ = this.update(cx, |this, cx| {
                this.landed = None;
                cx.notify();
            });
        });
        cx.notify();
    }

    /// Something was made inside this page or teamspace.
    fn show_inside(&mut self, id: Arc<str>, cx: &mut Context<Self>) {
        let space = self.store.read(cx).sidebar.teamspaces.iter().any(|space| space.id == id);
        if space {
            self.folded.remove(&id);
        } else {
            self.unfolded.insert(id);
        }
        self.keep_folds(cx);
        self.lay_out(cx);
    }

    fn keep_folds(&self, cx: &mut Context<Self>) {
        cx.emit(SideEvent::Folded { folded: self.folded.clone(), unfolded: self.unfolded.clone() });
    }

    fn on_chat(&self) -> bool {
        matches!(self.route, Route::Chat(_))
    }

    /// The layout on screen. Chat's screens show the Chat one without changing the saved choice.
    fn layout<'a>(&self, prefs: &'a SidebarPrefs) -> Option<&'a Layout> {
        let chat = self.on_chat() && !self.picked_in_chat;
        let chat = chat.then(|| prefs.presets.iter().find(|preset| &*preset.id == CHAT_LAYOUT));
        chat.flatten().or_else(|| prefs.preset(&prefs.active_preset_id))
    }

    /// Works out the rows, keeping the place in the list where they didn't change.
    fn lay_out(&mut self, cx: &mut Context<Self>) {
        let chat = phoenix_chat::rooms(cx);
        let chat = chat.read(cx);
        let store = self.store.read(cx);
        let sidebar = &store.sidebar;
        let prefs = store.prefs();
        let items = self.layout(prefs).map(|layout| layout.items.as_slice()).unwrap_or_default();
        let listed = rooms::Listed::new(chat, sidebar, prefs, items);
        let mut rows = Vec::new();
        let mut missing = Vec::new();
        for item in items.iter().filter(|item| item.visible) {
            let id = &*item.id;
            if is_row(id) {
                // The quiet ones live in the "⋯" menu unless they were taken out of it.
                if !prefs.foot_menu.iter().any(|have| **have == *id) {
                    rows.push(Row::Nav(item.id.clone()));
                }
                continue;
            }
            if let Some(space) = id.strip_prefix("teamspace:") {
                if let Some(space) = sidebar.teamspaces.iter().find(|have| *have.id == *space) {
                    self.teamspace(space, &item.id, &listed, store, &mut rows, &mut missing);
                }
                continue;
            }
            let custom = id
                .strip_prefix("section:")
                .and_then(|section| prefs.custom_sections.iter().find(|have| *have.id == *section));
            let label: SharedString = match (custom, id) {
                (Some(section), _) => section.name.clone().into(),
                (
                    None,
                    "recents" | "favorites" | "teamspaces" | "shared" | "private" | "channels"
                    | "direct-messages",
                ) => built_in_name(id).unwrap_or_default().into(),
                _ => continue,
            };
            let placed;
            let nodes: &[SidebarNode] = match id {
                "recents" => {
                    let most = prefs.recents_limit.min(sidebar.recents.len());
                    &sidebar.recents[..most]
                }
                "favorites" => &sidebar.favorites,
                "shared" => &sidebar.shared,
                "private" => &sidebar.private,
                "teamspaces" | "channels" | "direct-messages" => &[],
                _ => {
                    placed = self.placed(id, store);
                    &placed
                }
            };
            let rooms = listed.placed(id);
            let empty = match id {
                "teamspaces" => sidebar.teamspaces.is_empty(),
                _ => nodes.is_empty() && rooms.is_empty(),
            };
            // Chat's two stay once its list is in, for their "+".
            let chats = matches!(id, "channels" | "direct-messages") && !chat.loading();
            if empty && custom.is_none() && id != "private" && !chats {
                continue;
            }
            rows.push(Row::Header(item.id.clone(), label));
            if self.folded.contains(&item.id) {
                continue;
            }
            listed.push(rooms, 0, &item.id, &mut rows);
            if id == "channels" {
                listed.channels(chat, &self.folded, &item.id, &self.route, &mut rows);
            } else if id == "direct-messages" {
                listed.push(&listed.conversations, 0, &item.id, &mut rows);
            } else if id == "teamspaces" {
                for space in prefs.in_order(&sidebar.teamspaces, |space| &space.id) {
                    if !prefs.hidden_teamspaces.contains(&space.id) {
                        self.teamspace(space, &item.id, &listed, store, &mut rows, &mut missing);
                    }
                }
            } else {
                if empty && !store.loading {
                    let note = if custom.is_some() { "Drag pages here" } else { "No pages yet" };
                    rows.push(Row::Note(note, 0));
                }
                self.branch(nodes, 0, &item.id, store, &mut rows, &mut missing);
            }
        }
        let head = self.rows.iter().zip(&rows).take_while(|(a, b)| a == b).count();
        let most = self.rows.len().min(rows.len()) - head;
        let tail = self.rows.iter().rev().zip(rows.iter().rev()).take(most);
        let tail = tail.take_while(|(a, b)| a == b).count();
        self.list.splice(head..self.rows.len() - tail, rows.len() - tail - head);
        self.rows = rows;
        if !missing.is_empty() {
            self.store.clone().update(cx, |store, cx| {
                for id in &missing {
                    store.load_children(id, cx);
                }
            });
        }
        cx.notify();
    }

    /// The pages put in one of the person's own sections.
    fn placed(&self, section: &str, store: &Store) -> Vec<SidebarNode> {
        let entries = store.prefs().placements.get(section);
        let pages = entries.into_iter().flatten().filter_map(|entry| entry.strip_prefix("page:"));
        pages
            .filter_map(|id| {
                if let Some(node) = store.node(id) {
                    return Some(node.clone());
                }
                let (title, icon) = store.known(id)?;
                Some(SidebarNode {
                    id: id.into(),
                    title: title.to_string().into(),
                    icon,
                    ..SidebarNode::default()
                })
            })
            .collect()
    }

    fn teamspace(
        &self,
        space: &Teamspace,
        section: &Arc<str>,
        listed: &rooms::Listed,
        store: &Store,
        rows: &mut Vec<Row>,
        missing: &mut Vec<Arc<str>>,
    ) {
        rows.push(Row::Space(Teamspace { pages: Vec::new(), ..space.clone() }));
        if !self.folded.contains(&space.id) {
            let key = format!("teamspace:{}", space.id);
            let rooms = listed.placed(&key);
            listed.push(rooms, 1, &key.as_str().into(), rows);
            if space.pages.is_empty() && rooms.is_empty() {
                rows.push(Row::Note("No pages yet", 1));
            }
            self.branch(&space.pages, 1, section, store, rows, missing);
        }
    }

    fn branch(
        &self,
        nodes: &[SidebarNode],
        depth: usize,
        section: &Arc<str>,
        store: &Store,
        rows: &mut Vec<Row>,
        missing: &mut Vec<Arc<str>>,
    ) {
        for node in nodes {
            rows.push(Row::Page { node: node.clone(), depth, section: section.clone() });
            // Lists of single pages don't unfold.
            if &**section == "recents" || !self.unfolded.contains(&node.id) || depth > 12 {
                continue;
            }
            match store.children.get(&node.id) {
                Some(Children::Ready(children)) if children.is_empty() => {
                    rows.push(Row::Note("No pages inside", depth + 1));
                }
                Some(Children::Ready(children)) => {
                    self.branch(children, depth + 1, section, store, rows, missing);
                }
                Some(Children::Loading) => rows.push(Row::Pending(depth + 1)),
                None => {
                    rows.push(Row::Pending(depth + 1));
                    if store.client.session().is_some() {
                        missing.push(node.id.clone());
                    }
                }
            }
        }
    }

    fn fold(&mut self, id: &Arc<str>, page: bool, cx: &mut Context<Self>) {
        let set = if page { &mut self.unfolded } else { &mut self.folded };
        if !set.remove(id) {
            set.insert(id.clone());
        }
        self.keep_folds(cx);
        self.lay_out(cx);
    }

    fn row(&mut self, ix: usize, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(row) = self.rows.get(ix).cloned() else {
            return div().into_any_element();
        };
        match row {
            Row::Nav(id) => self.nav(ix, id, cx).into_any_element(),
            Row::Header(id, label) => self.header(ix, id, label, cx).into_any_element(),
            Row::Space(space) => self.space(ix, space, cx).into_any_element(),
            Row::Room(room, depth, section) => {
                self.room(ix, *room, depth, section, cx).into_any_element()
            }
            Row::Category(id, name) => self.category(ix, id, name, cx).into_any_element(),
            Row::Page { node, depth, section } => {
                self.page(ix, node, depth, section, cx).into_any_element()
            }
            Row::Note(text, depth) => slot()
                .child(
                    div()
                        .h(px(26.))
                        .pl(px(30. + STEP * depth as f32))
                        .flex()
                        .items_center()
                        .text_size(px(13.))
                        .text_color(cx.theme().text_tertiary)
                        .child(text),
                )
                .into_any_element(),
            Row::Pending(depth) => slot()
                .child(
                    div()
                        .h(px(30.))
                        .pl(px(8. + STEP * depth as f32))
                        .flex()
                        .items_center()
                        .child(Skeleton::new(("pending", ix), px(120.), px(12.))),
                )
                .into_any_element(),
        }
    }

    fn nav(&self, ix: usize, id: Arc<str>, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let route = route_of(&id);
        let active = match (&route, &self.route) {
            (Some(a), b) => a == b,
            (None, _) => false,
        };
        let badge = match route {
            Some(Route::Inbox) => self.store.read(cx).unread,
            Some(Route::Mail) => self.mail_unread.read(cx).count(),
            _ => 0,
        };
        let color = if active { theme.text_primary } else { theme.sidebar_text };
        let label = built_in_name(&id).unwrap_or_default();
        let mark = match &*id {
            "new-page" => "SquarePen",
            "new-database" => "Database",
            _ => route.as_ref().map_or("FileText", Route::icon),
        };
        let menu = route.clone();
        slot().child(
            line(("nav", ix), label, active, cx)
                .pl(px(6.))
                .pr(px(4.))
                .gap(px(8.))
                .text_color(color)
                .when(active, |this| this.font_weight(FontWeight::MEDIUM))
                .child(icon(mark).size(px(16.)).color(color))
                .child(div().flex_1().min_w_0().truncate().child(label))
                .when(badge > 0, |this| {
                    this.child(
                        div()
                            .h(px(18.))
                            .min_w(px(18.))
                            .px(px(4.))
                            .flex()
                            .flex_none()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .bg(theme.danger_fill)
                            .text_color(Hsla::white())
                            .text_size(px(11.))
                            .line_height(px(11.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(if badge > 99 { "99+".into() } else { badge.to_string() }),
                    )
                })
                .on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                        this.nav_menu(id.clone(), menu.clone(), event.position, window, cx);
                    }),
                )
                .on_click(move |event: &ClickEvent, window, cx| match &route {
                    Some(Route::Search) => go(Route::Search, cx),
                    Some(route) => follow(route.clone(), event.modifiers(), cx),
                    None => {
                        let what = if label == "New database" { New::Database } else { New::Page };
                        create(what, Parent::Private, window, cx);
                    }
                }),
        )
    }

    fn header(&self, ix: usize, id: Arc<str>, label: SharedString, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let folded = self.folded.contains(&id);
        let chevron = if folded { "ChevronRight" } else { "ChevronDown" };
        let (menu, context, fold) = (id.clone(), id.clone(), id.clone());
        let (name, ghost) = (label.clone(), label.clone());
        let accent = theme.accent_bg;
        let over = self.drag.over(&id);
        let row = div()
            .id(("header", ix))
            .role(Role::Button)
            .aria_label(label.clone())
            .group("row")
            .relative()
            .h(px(26.))
            .pl(px(8.))
            .flex()
            .items_center()
            .gap(px(4.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_size(px(12.))
            .line_height(px(18.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(theme.text_secondary)
            .when(over == Some(Zone::Inside), |this| this.bg(accent))
            .child(div().min_w_0().truncate().child(label))
            .child(
                div()
                    .when(!folded, |this| {
                        this.invisible().group_hover("row", |style| style.visible())
                    })
                    .child(icon(chevron).size(px(12.)).color(theme.text_tertiary)),
            )
            .child(div().flex_1())
            .child(hover_button("section-menu", "MoreHorizontal", "Section options", cx).on_click(
                cx.listener(move |this, event: &ClickEvent, window, cx| {
                    cx.stop_propagation();
                    this.section_menu(menu.clone(), name.clone(), event.position(), window, cx);
                }),
            ))
            .when(matches!(&*id, "channels" | "direct-messages"), |this| {
                let section = id.clone();
                this.child(hover_button("section-chat-add", "Plus", "Add", cx).on_click(
                    cx.listener(move |this, event: &ClickEvent, window, cx| {
                        cx.stop_propagation();
                        this.chat_add_menu(&section, event.position(), window, cx);
                    }),
                ))
            })
            .when(&*id == "private", |this| {
                this.child(hover_button("section-add", "Plus", "New page", cx).on_click(
                    move |_, window, cx| {
                        cx.stop_propagation();
                        create(New::Page, Parent::Private, window, cx);
                    },
                ))
            })
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    this.section_menu(context.clone(), ghost.clone(), event.position, window, cx);
                }),
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| this.fold(&fold, false, cx)));
        slot().pt(px(12.)).child(self.section_drag(row, id, cx))
    }

    /// An icon that turns into an arrow while the row is hovered.
    fn twisty(
        &self,
        id: &Arc<str>,
        open: bool,
        page: bool,
        mark: AnyElement,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let theme = cx.theme();
        let hover = theme.bg_active;
        let id = id.clone();
        let arrow = if open { "ChevronDown" } else { "ChevronRight" };
        div()
            .id("twisty")
            .size(px(20.))
            .flex_none()
            .relative()
            .rounded(px(4.))
            .hover(move |style| style.bg(hover))
            .child(centered().group_hover("row", |style| style.invisible()).child(mark))
            .child(
                centered()
                    .invisible()
                    .group_hover("row", |style| style.visible())
                    .child(icon(arrow).size(px(14.)).color(theme.text_tertiary)),
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                cx.stop_propagation();
                this.fold(&id, page, cx);
            }))
    }

    fn space(&self, ix: usize, space: Teamspace, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let mark = match &space.icon {
            Some(emoji) => {
                page_icon(Some(&PageIcon::Emoji { emoji: emoji.clone() }), "Users", px(19.))
                    .into_any_element()
            }
            None => Avatar::new(space.name.clone(), px(18.)).square().into_any_element(),
        };
        let open = !self.folded.contains(&space.id);
        let id = space.id.clone();
        let over = self.drag.over(&space.id);
        let accent = theme.accent_bg;
        let (menu, context, add, fold) = (id.clone(), id.clone(), id.clone(), id.clone());
        let row = line(("space", ix), space.name.clone(), false, cx)
            .pl(px(4.))
            .pr(px(4.))
            .gap(px(6.))
            .text_color(theme.sidebar_text)
            .font_weight(FontWeight::MEDIUM)
            .when(over == Some(Zone::Inside), |this| this.bg(accent))
            .child(self.twisty(&space.id, open, false, mark, cx))
            .child(div().flex_1().min_w_0().truncate().child(SharedString::from(space.name)))
            .child(hover_button("space-menu", "MoreHorizontal", "Teamspace options", cx).on_click(
                cx.listener(move |this, event: &ClickEvent, window, cx| {
                    cx.stop_propagation();
                    this.space_menu(menu.clone(), event.position(), window, cx);
                }),
            ))
            .child(hover_button("space-add", "Plus", "New page", cx).on_click(
                move |_, window, cx| {
                    cx.stop_propagation();
                    create(New::Page, Parent::Teamspace(add.clone()), window, cx);
                },
            ))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    this.space_menu(context.clone(), event.position, window, cx);
                }),
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| this.fold(&fold, false, cx)));
        slot().child(self.target(row, id, drag::Onto::Space, cx))
    }

    fn page(
        &mut self,
        ix: usize,
        node: SidebarNode,
        depth: usize,
        section: Arc<str>,
        cx: &mut Context<Self>,
    ) -> Div {
        let spot = self.spots.entry((section.clone(), node.id.clone())).or_default().clone();
        let theme = cx.theme();
        let (accent, line_color) = (theme.accent_bg, theme.accent);
        let current = matches!(&self.route, Route::Page(id) if *id == node.id);
        // Recents says where you've been; the page's own row says where you are.
        let active = current && &*section != "recents";
        let (name, stand_in) = node.name();
        let name = SharedString::from(name);
        let color = match (current, stand_in) {
            (true, _) => theme.text_primary,
            (_, true) => theme.text_tertiary,
            _ => theme.sidebar_text,
        };
        let plain: IconName =
            if node.kind.as_ref() == "database" { "Database" } else { "FileText" };
        let mark = page_icon(node.icon.as_ref(), plain, px(16.)).into_any_element();
        let open = self.unfolded.contains(&node.id);
        let expandable = node.has_children && &*section != "recents";
        let mark = if expandable {
            self.twisty(&node.id, open, true, mark, cx).into_any_element()
        } else {
            div()
                .size(px(20.))
                .flex_none()
                .relative()
                .child(centered().child(mark))
                .into_any_element()
        };
        let landed = self.landed.as_ref() == Some(&node.id);
        let over = self.drag.over_in(&node.id, &section);
        let (store, warm, id) = (self.store.clone(), node.id.clone(), node.id.clone());
        let (menu, context) = (node.clone(), node.clone());
        let (menu_section, context_section) = (section.clone(), section.clone());
        let (menu_spot, context_spot, add) = (spot.clone(), spot.clone(), node.clone());
        let indent = px(4. + STEP * depth as f32);
        let row = line(("page", ix), name.clone(), active, cx)
            .relative()
            .pl(indent)
            .pr(px(4.))
            .gap(px(6.))
            .text_color(color)
            .when(active, |this| this.font_weight(FontWeight::MEDIUM))
            .when(landed || over == Some(Zone::Inside), |this| this.bg(accent))
            .child(mark)
            .child(div().flex_1().min_w_0().truncate().child(name.clone()))
            .child(hover_button("page-menu", "MoreHorizontal", "Page options", cx).on_click(
                cx.listener(move |this, event: &ClickEvent, window, cx| {
                    cx.stop_propagation();
                    let at = event.position();
                    this.page_menu(&menu, &menu_section, &menu_spot, at, window, cx);
                }),
            ))
            .child(hover_button("page-add", "Plus", "Add a page inside", cx).on_click(
                move |_, window, cx| {
                    cx.stop_propagation();
                    create(New::Page, Parent::inside(&add), window, cx);
                },
            ))
            .spot(&spot)
            .when_some(over.filter(|zone| *zone != Zone::Inside), |this, zone| {
                this.child(
                    div()
                        .absolute()
                        .left(indent)
                        .right_0()
                        .h(px(2.))
                        .rounded_full()
                        .bg(line_color)
                        .map(|this| match zone {
                            Zone::Before => this.top(px(-1.)),
                            _ => this.bottom(px(-1.)),
                        }),
                )
            })
            .on_hover(move |over, _, cx| {
                if *over {
                    store.update(cx, |store, cx| store.warm_page(&warm, cx));
                }
            })
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    let at = event.position;
                    this.page_menu(&context, &context_section, &context_spot, at, window, cx);
                }),
            )
            .on_click(move |event: &ClickEvent, _, cx| {
                follow(Route::Page(id.clone()), event.modifiers(), cx)
            });
        slot().child(self.page_drag(row, node, section, expandable && !open, cx))
    }

    /// One button for each layout.
    fn top(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let prefs = self.store.read(cx).prefs();
        let active = self.layout(prefs).map(|layout| layout.id.clone());
        let layouts: Vec<_> = prefs
            .presets
            .iter()
            .map(|preset| (preset.id.clone(), preset.name.clone(), preset.icon.clone()))
            .collect();
        div().flex_none().px(px(8.)).child(
            div().mt(px(6.)).mb(px(8.)).flex().flex_wrap().gap(px(2.)).children(
                layouts.into_iter().enumerate().map(|(ix, (id, name, mark))| {
                    let lit = Some(&id) == active.as_ref();
                    self.tab(ix, id, name.into(), layout_icon(mark.as_deref()), lit, cx)
                }),
            ),
        )
    }

    fn tab(
        &self,
        ix: usize,
        id: Arc<str>,
        label: SharedString,
        mark: IconName,
        active: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (hover, lit) = (theme.sidebar_hover, theme.sidebar_active);
        let color = if active { theme.text_primary } else { theme.sidebar_text };
        let menu = id.clone();
        div()
            .id(("layout", ix))
            .role(Role::Link)
            .aria_label(label.clone())
            .h(px(28.))
            .min_w(px(28.))
            .px(px(6.5))
            .flex()
            .items_center()
            .gap(px(6.5))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(color)
            .font_weight(FontWeight::MEDIUM)
            .map(|this| if active { this.bg(lit) } else { this.hover(move |s| s.bg(hover)) })
            .child(icon(mark).size(px(15.)).color(color))
            .when(active, |this| this.child(div().pr(px(3.)).child(label)))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    this.layout_menu(menu.clone(), event.position, window, cx);
                }),
            )
            .on_click(cx.listener(move |this, _, _, cx| this.switch_layout(id.clone(), cx)))
    }

    fn switch_layout(&mut self, id: Arc<str>, cx: &mut Context<Self>) {
        let on_chat = self.on_chat();
        self.picked_in_chat = on_chat;
        self.store.update(cx, |store, cx| {
            store.change_prefs(|prefs| prefs.active_preset_id = id.clone(), cx);
        });
        match &*id {
            CHAT_LAYOUT if !on_chat => go(Route::Chat(None), cx),
            HOME_LAYOUT => go(Route::Home, cx),
            _ => self.lay_out(cx),
        }
    }

    fn foot(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let hover = theme.sidebar_hover;
        let store = self.store.read(cx);
        let workspace = &store.workspace;
        let picture = workspace
            .icon_file_id
            .as_ref()
            .map(|id| SharedString::from(format!("/api/files/{id}?v=thumb")));
        let person = store.user.avatar_url.clone().map(SharedString::from);
        let tint = store.user.color.as_deref().and_then(|name| theme.text_color(name));
        div()
            .flex_none()
            .mx(px(8.))
            .h(px(47.))
            .pt(px(10.))
            .border_t_1()
            .border_color(theme.border)
            .flex()
            .items_start()
            .child(
                div()
                    .id("workspace")
                    .flex_1()
                    .min_w_0()
                    .h(px(36.))
                    .pl(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |style| style.bg(hover))
                    .child(
                        Avatar::new(workspace.name.clone(), px(20.))
                            .square()
                            .picture(picture)
                            .color(theme.accent_fill),
                    )
                    .child(
                        div()
                            .min_w_0()
                            .truncate()
                            .font_weight(FontWeight::MEDIUM)
                            .child(SharedString::from(workspace.name.clone())),
                    )
                    .child(icon("ChevronsUpDown").size(px(14.)).color(theme.text_tertiary))
                    .child(div().flex_1())
                    .child(
                        div().mr(px(4.)).child(
                            Avatar::new(store.user.name.clone(), px(20.))
                                .picture(person)
                                .color(tint.unwrap_or(theme.color_text_blue)),
                        ),
                    )
                    .spot(&self.person)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.open_menu(this.person.clone(), window, cx);
                    })),
            )
            .child(
                div().mt(px(4.)).child(
                    IconButton::new("more", "MoreHorizontal", "More")
                        .size(px(28.), px(16.))
                        .color(theme.text_tertiary)
                        .spot(&self.more)
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.foot_menu(window, cx);
                        })),
                ),
            )
    }

    fn open_menu(&mut self, from: Spot, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let (name, username) = (store.user.name.clone(), store.user.username.clone());
        let (mode, route, this) = (cx.theme().mode, self.route.clone(), cx.weak_entity());
        let tell = |event: fn() -> SideEvent| {
            let this = this.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |_, cx| cx.emit(event()));
            }
        };
        Menu::show(Place::above(&from), window, cx, |menu| {
            menu.heading(name.to_string(), Some(format!("@{username}").into()))
                .rule()
                .item("Settings", "Settings", |_, cx| go(Route::Settings, cx))
                .rule()
                .item("PanelTop", "Match system", tell(|| SideEvent::Theme(Mode::System)))
                .checked(mode == Mode::System)
                .item("Sun", "Light", tell(|| SideEvent::Theme(Mode::Light)))
                .checked(mode == Mode::Light)
                .item("Moon", "Dark", tell(|| SideEvent::Theme(Mode::Dark)))
                .checked(mode == Mode::Dark)
                .item("Moon", "Black", tell(|| SideEvent::Theme(Mode::Amoled)))
                .checked(mode == Mode::Amoled)
                .rule()
                .item("ExternalLink", "Open Easel in browser", move |_, cx| {
                    open_in_browser(&route, cx)
                })
                .item("LogOut", "Sign out", tell(|| SideEvent::SignOut))
        });
    }
}

/// Whether a built-in is a single row and this app can do what it does. The assistant's chat
/// and agents aren't listed here yet.
fn is_row(id: &str) -> bool {
    matches!(id, "new-page" | "new-database") || route_of(id).is_some()
}

fn route_of(id: &str) -> Option<Route> {
    Some(match id {
        "search" => Route::Search,
        "home" => Route::Home,
        "calendar" => Route::Calendar,
        "mail" => Route::Mail,
        "messages" => Route::Chat(None),
        "inbox" => Route::Inbox,
        "updates" => Route::Updates,
        "templates" => Route::Templates,
        "trash" => Route::Trash,
        "settings" => Route::Settings,
        _ => return None,
    })
}

fn layout_icon(name: Option<&str>) -> IconName {
    match name {
        Some("chat") => "MessageSquare",
        Some("home") => "Home",
        Some("work") => "ClipboardList",
        Some("calendar") => "Calendar",
        Some("mail") => "Mail",
        Some("book") => "BookMarked",
        Some("code") => "Code2",
        _ => "Star",
    }
}

/// A small button at the end of a row, there while the row is hovered.
fn hover_button(id: &'static str, mark: IconName, label: &'static str, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    let hover = theme.bg_active;
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(label)
        .size(px(20.))
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .invisible()
        .group_hover("row", |style| style.visible())
        .hover(move |style| style.bg(hover))
        .child(icon(mark).size(px(14.)).color(theme.text_tertiary))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
}

/// A row's place in the list: 30px of row and a pixel between.
fn slot() -> Div {
    div().px(px(8.)).pb(px(1.))
}

fn centered() -> Div {
    div().absolute().inset_0().flex().items_center().justify_center()
}

fn line(
    id: impl Into<gpui_kit::ElementId>,
    label: impl Into<SharedString>,
    active: bool,
    cx: &App,
) -> Stateful<Div> {
    let theme = cx.theme();
    let (hover, lit) = (theme.sidebar_hover, theme.sidebar_active);
    div()
        .id(id)
        .role(Role::Link)
        .aria_label(label)
        .group("row")
        .h(px(30.))
        .flex()
        .items_center()
        .rounded(px(6.))
        .cursor_pointer()
        .map(|this| if active { this.bg(lit) } else { this.hover(move |style| style.bg(hover)) })
}

impl Render for Sidebar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let loading = self.store.read(cx).loading;
        let theme = cx.theme();
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(theme.bg_sidebar)
            .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
            .child(self.top(cx))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .map(|this| {
                        if loading {
                            this.children((0..8usize).map(|i| {
                                div().h(px(31.)).pl(px(14.)).flex().items_center().child(
                                    Skeleton::new(
                                        ("row", i),
                                        px(90. + (i * 37 % 80) as f32),
                                        px(12.),
                                    ),
                                )
                            }))
                        } else {
                            this.child(
                                list(self.list.clone(), cx.processor(Self::row)).h(relative(1.)),
                            )
                        }
                    })
                    .child(scrollbar("sidebar-scroll", &self.list)),
            )
            .child(self.foot(cx))
            .on_mouse_up(MouseButton::Left, cx.listener(|this, _, _, cx| this.end_drag(cx)))
            .on_mouse_up_out(MouseButton::Left, cx.listener(|this, _, _, cx| this.end_drag(cx)))
    }
}
