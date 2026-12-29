//! The sidebar, laid out as the web app's (src/ui/app/sidebar.tsx).

use gpui_kit::{
    Anchor, AnyElement, App, ClickEvent, Context, DismissEvent, Div, Entity, EventEmitter,
    FontWeight, Hsla, InteractiveElement, IntoElement, ListAlignment, ListState, MouseButton,
    ParentElement, Pixels, Point, Render, Role, SharedString, Stateful, StatefulInteractiveElement,
    Styled, Subscription, Window, WindowControlArea, div, list, prelude::FluentBuilder, px,
    relative,
};
use phoenix_core::{Children, Route, Saved, Store, StoreEvent, go, open_in_browser};
use phoenix_model::{PageIcon, SidebarNode, Teamspace};
use phoenix_ui::{
    ActiveTheme, Avatar, IconButton, IconName, Menu, Mode, Skeleton, icon, page_icon, scrollbar,
};
use std::collections::BTreeSet;
use std::sync::Arc;

pub enum SideEvent {
    Hide,
    NewPage,
    SignOut,
    Theme(Mode),
    Folded { folded: BTreeSet<Arc<str>>, unfolded: BTreeSet<Arc<str>> },
}

const STEP: f32 = 12.;

#[derive(Clone, PartialEq)]
enum Row {
    Nav(Route),
    /// A section's title. Clicking it folds the section.
    Header(Arc<str>, &'static str),
    Space(Teamspace),
    Page {
        node: SidebarNode,
        depth: usize,
        section: &'static str,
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
    menu: Option<(Entity<Menu>, Subscription)>,
    _subscription: Subscription,
}

impl EventEmitter<SideEvent> for Sidebar {}

impl Sidebar {
    pub fn new(store: Entity<Store>, saved: &Saved, cx: &mut Context<Self>) -> Self {
        let subscription = cx.subscribe(&store, |this, _, event, cx| {
            if matches!(event, StoreEvent::SidebarChanged) {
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
            menu: None,
            _subscription: subscription,
        };
        this.lay_out(cx);
        this
    }

    pub fn set_route(&mut self, route: Route, cx: &mut Context<Self>) {
        if self.route != route {
            self.route = route;
            cx.notify();
        }
    }

    /// Works out the rows, keeping the place in the list where they didn't change.
    fn lay_out(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let sidebar = &store.sidebar;
        let mut rows = Vec::new();
        let mut missing = Vec::new();
        for item in sidebar.items().iter().filter(|item| item.visible) {
            let nav = match item.id.as_ref() {
                "home" => Some(Route::Home),
                "calendar" => Some(Route::Calendar),
                "mail" => Some(Route::Mail),
                "messages" => Some(Route::Chat(None)),
                "inbox" => Some(Route::Inbox),
                _ => None,
            };
            if let Some(route) = nav {
                rows.push(Row::Nav(route));
                continue;
            }
            let (label, section): (&str, &'static str) = match item.id.as_ref() {
                "recents" => ("Recents", "recents"),
                "favorites" => ("Favourites", "favorites"),
                "teamspaces" => ("Teamspaces", "teamspaces"),
                "shared" => ("Shared", "shared"),
                "private" => ("Private", "private"),
                _ => continue,
            };
            let nodes = match section {
                "recents" => &sidebar.recents,
                "favorites" => &sidebar.favorites,
                "shared" => &sidebar.shared,
                "private" => &sidebar.private,
                _ => &Vec::new(),
            };
            let empty = if section == "teamspaces" {
                sidebar.teamspaces.is_empty()
            } else {
                nodes.is_empty()
            };
            if empty && section != "private" {
                continue;
            }
            rows.push(Row::Header(item.id.clone(), label));
            if self.folded.contains(&item.id) {
                continue;
            }
            if section == "teamspaces" {
                for space in &sidebar.teamspaces {
                    rows.push(Row::Space(Teamspace { pages: Vec::new(), ..space.clone() }));
                    if !self.folded.contains(&space.id) {
                        if space.pages.is_empty() {
                            rows.push(Row::Note("No pages yet", 1));
                        }
                        self.branch(&space.pages, 1, section, store, &mut rows, &mut missing);
                    }
                }
            } else {
                if empty && !store.loading {
                    rows.push(Row::Note("No pages yet", 0));
                }
                self.branch(nodes, 0, section, store, &mut rows, &mut missing);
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

    fn branch(
        &self,
        nodes: &[SidebarNode],
        depth: usize,
        section: &'static str,
        store: &Store,
        rows: &mut Vec<Row>,
        missing: &mut Vec<Arc<str>>,
    ) {
        for node in nodes {
            rows.push(Row::Page { node: node.clone(), depth, section });
            // Lists of single pages don't unfold.
            if section == "recents" || !self.unfolded.contains(&node.id) || depth > 12 {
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
        cx.emit(SideEvent::Folded { folded: self.folded.clone(), unfolded: self.unfolded.clone() });
        self.lay_out(cx);
    }

    fn row(&mut self, ix: usize, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(row) = self.rows.get(ix).cloned() else {
            return div().into_any_element();
        };
        match row {
            Row::Nav(route) => self.nav(ix, route, cx).into_any_element(),
            Row::Header(id, label) => self.header(ix, id, label, cx).into_any_element(),
            Row::Space(space) => self.space(ix, space, cx).into_any_element(),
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

    fn nav(&self, ix: usize, route: Route, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let active = match (&route, &self.route) {
            (Route::Chat(_), Route::Chat(_)) => true,
            (a, b) => a == b,
        };
        let badge = if route == Route::Inbox { self.store.read(cx).unread } else { 0 };
        let color = if active { theme.text_primary } else { theme.sidebar_text };
        slot().child(
            line(("nav", ix), route.name(), active, cx)
                .pl(px(6.))
                .pr(px(4.))
                .gap(px(8.))
                .text_color(color)
                .when(active, |this| this.font_weight(FontWeight::MEDIUM))
                .child(icon(route.icon()).size(px(16.)).color(color))
                .child(div().flex_1().min_w_0().truncate().child(route.name()))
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
                .on_click(move |_, _, cx| go(route.clone(), cx)),
        )
    }

    fn header(&self, ix: usize, id: Arc<str>, label: &'static str, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let folded = self.folded.contains(&id);
        let chevron = if folded { "ChevronRight" } else { "ChevronDown" };
        slot().pt(px(12.)).child(
            div()
                .id(("header", ix))
                .role(Role::Button)
                .aria_label(label)
                .group("header")
                .h(px(26.))
                .pl(px(8.))
                .flex()
                .items_center()
                .gap(px(4.))
                .cursor_pointer()
                .text_size(px(12.))
                .line_height(px(18.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(theme.text_secondary)
                .child(label)
                .child(
                    div()
                        .when(!folded, |this| {
                            this.invisible().group_hover("header", |style| style.visible())
                        })
                        .child(icon(chevron).size(px(12.)).color(theme.text_tertiary)),
                )
                .on_click(
                    cx.listener(move |this, _: &ClickEvent, _, cx| this.fold(&id, false, cx)),
                ),
        )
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
        slot().child(
            line(("space", ix), space.name.clone(), false, cx)
                .pl(px(4.))
                .gap(px(6.))
                .text_color(theme.sidebar_text)
                .font_weight(FontWeight::MEDIUM)
                .child(self.twisty(&space.id, open, false, mark, cx))
                .child(div().flex_1().min_w_0().truncate().child(SharedString::from(space.name)))
                .on_click(
                    cx.listener(move |this, _: &ClickEvent, _, cx| this.fold(&id, false, cx)),
                ),
        )
    }

    fn page(
        &self,
        ix: usize,
        node: SidebarNode,
        depth: usize,
        section: &'static str,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let current = matches!(&self.route, Route::Page(id) if *id == node.id);
        // Recents says where you've been; the page's own row says where you are.
        let active = current && section != "recents";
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
        let mark = if node.has_children && section != "recents" {
            let open = self.unfolded.contains(&node.id);
            self.twisty(&node.id, open, true, mark, cx).into_any_element()
        } else {
            div()
                .size(px(20.))
                .flex_none()
                .relative()
                .child(centered().child(mark))
                .into_any_element()
        };
        let (store, warm, id) = (self.store.clone(), node.id.clone(), node.id.clone());
        slot().child(
            line(("page", ix), name.clone(), active, cx)
                .pl(px(4. + STEP * depth as f32))
                .pr(px(4.))
                .gap(px(6.))
                .text_color(color)
                .when(active, |this| this.font_weight(FontWeight::MEDIUM))
                .child(mark)
                .child(div().flex_1().min_w_0().truncate().child(name))
                .on_hover(move |over, _, cx| {
                    if *over {
                        store.update(cx, |store, cx| store.warm_page(&warm, cx));
                    }
                })
                .on_click(move |_, _, cx| go(Route::Page(id.clone()), cx)),
        )
    }

    fn top(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let hover = theme.sidebar_hover;
        let modifier = if cfg!(target_os = "macos") { "⌘K" } else { "Ctrl+K" };
        let home = !matches!(self.route, Route::Chat(_));
        div()
            .flex_none()
            .px(px(8.))
            .child(
                div()
                    .h(px(45.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .window_control_area(WindowControlArea::Drag)
                    .when(cfg!(target_os = "macos"), |this| this.pl(px(72.)))
                    .child(
                        IconButton::new("hide-sidebar", "PanelLeft", "Close sidebar")
                            .size(px(28.), px(16.))
                            .color(faint)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(SideEvent::Hide))),
                    )
                    .child(
                        IconButton::new("new-page", "SquarePen", "New page")
                            .size(px(28.), px(16.))
                            .color(faint)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(SideEvent::NewPage))),
                    ),
            )
            .child(
                div()
                    .id("search")
                    .h(px(30.))
                    .pl(px(8.))
                    .pr(px(8.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(theme.border_strong)
                    .cursor_pointer()
                    .hover(move |style| style.bg(hover))
                    .text_color(faint)
                    .child(icon("Search").size(px(15.)).color(faint))
                    .child(div().flex_1().child("Search"))
                    .child(
                        div()
                            .h(px(20.))
                            .px(px(5.))
                            .rounded(px(4.))
                            .bg(theme.bg_hover)
                            .text_size(px(12.))
                            .line_height(px(20.))
                            .child(modifier),
                    )
                    .on_click(|_, _, cx| go(Route::Search, cx)),
            )
            .child(
                div()
                    .mt(px(6.))
                    .mb(px(8.))
                    .flex()
                    .gap(px(2.))
                    .child(tab("home-tab", "Home", "Home", home, Route::Home, cx))
                    .child(tab("chat-tab", "MessageSquare", "Chat", !home, Route::Chat(None), cx)),
            )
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
                    .on_click(cx.listener(|this, event: &ClickEvent, window, cx| {
                        this.open_menu(event.position(), window, cx);
                    })),
            )
            .child(
                div().mt(px(4.)).child(
                    IconButton::new("more", "MoreHorizontal", "More")
                        .size(px(28.), px(16.))
                        .color(theme.text_tertiary)
                        .open(self.menu.is_some())
                        .on_click(cx.listener(|this, event: &ClickEvent, window, cx| {
                            this.open_menu(event.position(), window, cx);
                        })),
                ),
            )
    }

    fn open_menu(&mut self, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let (name, username) = (store.user.name.clone(), store.user.username.clone());
        let (mode, route, this) = (cx.theme().mode, self.route.clone(), cx.weak_entity());
        let tell = |event: fn() -> SideEvent| {
            let this = this.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |_, cx| cx.emit(event()));
            }
        };
        let to = |route: Route| move |_: &mut Window, cx: &mut App| go(route.clone(), cx);
        let menu = Menu::open(at, Anchor::BottomLeft, window, cx, |menu| {
            menu.heading(name.to_string(), Some(format!("@{username}").into()))
                .rule()
                .item("Clock", "Updates", to(Route::Updates))
                .item("LayoutTemplate", "Templates", to(Route::Templates))
                .item("Trash2", "Trash", to(Route::Trash))
                .item("Settings", "Settings", to(Route::Settings))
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
        let closed = cx.subscribe(&menu, |this, _, _: &DismissEvent, cx| {
            this.menu = None;
            cx.notify();
        });
        self.menu = Some((menu, closed));
        cx.notify();
    }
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

fn tab(
    id: &'static str,
    mark: IconName,
    label: &'static str,
    active: bool,
    route: Route,
    cx: &App,
) -> impl IntoElement {
    let theme = cx.theme();
    let (hover, lit) = (theme.sidebar_hover, theme.sidebar_active);
    let color = if active { theme.text_primary } else { theme.sidebar_text };
    div()
        .id(id)
        .role(Role::Link)
        .aria_label(label)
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
        .map(|this| if active { this.bg(lit) } else { this.hover(move |style| style.bg(hover)) })
        .child(icon(mark).size(px(15.)).color(color))
        .when(active, |this| this.child(div().pr(px(3.)).child(label)))
        .on_click(move |_, _, cx| go(route.clone(), cx))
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
            .children(self.menu.as_ref().map(|(menu, _)| Menu::layer(menu, cx)))
    }
}
