//! The window: who's signed in, the tabs, the sidebar, and the screen beside it.

use crate::launch;
use crate::screens;
use crate::sidebar::{SideEvent, Sidebar};
use crate::sign_in::{SignIn, SignedIn};
use crate::tabs::{TabId, Tabs};
use crate::title_bar::{self, BarEvent, BarState, BarTab, TitleBar};
use gpui_kit::base::{Transition, transition};
use gpui_kit::{
    Action, AnyView, App, AppContext, AsyncApp, Context, CursorStyle, Entity, FocusHandle,
    InteractiveElement, IntoElement, KeyBinding, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, NavigationDirection, ParentElement, Pixels, Point, Render, SharedString,
    StatefulInteractiveElement, StyleRefinement, Styled, Subscription, Task, Window, WindowBounds,
    actions, canvas, div, prelude::FluentBuilder, px,
};
use phoenix_client::{Cache, Client};
use phoenix_core::{
    Command, Config, Route, Saved, SavedTabs, Screen, Store, StoreEvent, WindowPlace, save_session,
};
use phoenix_ui::{ActiveTheme, Images, Menu, Mode, OverlayOpen, Place, Spot, Theme, keys, motion};
use std::rc::Rc;
use std::time::{Duration, Instant};

/// Screens kept alive after they're left.
const KEEP: usize = 16;
const NARROWEST: Pixels = px(180.);
const WIDEST: Pixels = px(480.);
/// How long the sidebar waits after the pointer has left it before it goes back into hiding.
const PEEK: Duration = Duration::from_millis(220);
/// The gap around the sidebar while it floats over the screen.
const FLOAT: f32 = 8.;

actions!(
    easel,
    [
        Back,
        Forward,
        NewPage,
        Quit,
        CloseWindow,
        NewTab,
        CloseTab,
        ReopenTab,
        NextTab,
        PreviousTab,
        ToggleSidebar,
        Find,
        Shortcuts,
        OpenInbox,
        OpenSettings
    ]
);

/// ⌘1 to ⌘8 go by place; ⌘9 is always the last, as in a browser.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = easel, no_json)]
struct ShowTab(usize);

pub fn bind_keys(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new(keys("mod-["), Back, None),
        KeyBinding::new(keys("mod-]"), Forward, None),
        KeyBinding::new(keys("mod-\\"), ToggleSidebar, None),
        KeyBinding::new(keys("mod-shift-n"), NewPage, None),
        KeyBinding::new(keys("mod-q"), Quit, None),
        KeyBinding::new(keys("mod-t"), NewTab, None),
        KeyBinding::new(keys("mod-w"), CloseTab, None),
        KeyBinding::new(keys("mod-shift-w"), CloseWindow, None),
        KeyBinding::new(keys("mod-shift-t"), ReopenTab, None),
        KeyBinding::new("ctrl-tab", NextTab, None),
        KeyBinding::new("ctrl-shift-tab", PreviousTab, None),
        KeyBinding::new(keys("mod-k"), Find, None),
        KeyBinding::new(keys("mod-,"), OpenSettings, None),
        KeyBinding::new(keys("mod-/"), Shortcuts, None),
    ]);
    cx.bind_keys((1..=9).map(|nth| {
        let to = if nth == 9 { usize::MAX } else { nth - 1 };
        KeyBinding::new(keys(&format!("mod-{nth}")), ShowTab(to), None)
    }));
    if !cfg!(target_os = "macos") {
        cx.bind_keys([
            KeyBinding::new("alt-left", Back, None),
            KeyBinding::new("alt-right", Forward, None),
        ]);
    }
    cx.on_action(|_: &Quit, cx| cx.quit());
}

enum Stage {
    /// Nothing kept from last time, and the keychain or the server hasn't answered.
    Starting,
    SignedOut(Entity<SignIn>),
    Ready(Box<Workspace>),
}

struct Workspace {
    store: Entity<Store>,
    bar: Entity<TitleBar>,
    sidebar: Entity<Sidebar>,
    tabs: Tabs,
    /// Those opened lately, the one on screen last.
    screens: Vec<((TabId, Route), Screen)>,
    _subscriptions: [Subscription; 4],
}

pub struct Shell {
    client: Client,
    saved: Saved,
    stage: Stage,
    resizing: bool,
    /// The sidebar's out over the screen because the pointer went to the window's edge.
    peeking: bool,
    unpeek: Task<()>,
    focus: FocusHandle,
    started: Option<Instant>,
    save: Task<()>,
    _subscriptions: Vec<Subscription>,
}

impl Shell {
    pub fn new(
        client: Client,
        saved: Saved,
        started: Instant,
        window: &mut Window,
        cx: &mut App,
    ) -> Entity<Self> {
        cx.new(|cx| {
            let subscriptions = vec![
                cx.observe_window_activation(window, |this: &mut Self, window, cx| {
                    if let Stage::Ready(workspace) = &this.stage
                        && window.is_window_active()
                    {
                        workspace.store.update(cx, |store, cx| store.woke(cx));
                    }
                }),
                cx.observe_window_bounds(window, |this: &mut Self, window, cx| {
                    let (bounds, maximized) = match window.window_bounds() {
                        WindowBounds::Windowed(bounds) => (bounds, false),
                        WindowBounds::Maximized(bounds) | WindowBounds::Fullscreen(bounds) => {
                            (bounds, true)
                        }
                    };
                    this.saved.window = Some(WindowPlace {
                        x: bounds.origin.x.into(),
                        y: bounds.origin.y.into(),
                        width: bounds.size.width.into(),
                        height: bounds.size.height.into(),
                        maximized,
                    });
                    this.save_soon(cx);
                }),
                cx.observe_global_in::<OverlayOpen>(window, |_: &mut Self, window, cx| {
                    let this = cx.weak_entity();
                    window.on_next_frame(move |window, cx| {
                        let _ = this.update(cx, |this, cx| this.hold_keyboard(window, cx));
                    });
                }),
                // A screen that took the keyboard for something it then didn't draw.
                cx.on_focus_lost(window, |this: &mut Self, window, cx| {
                    this.hold_keyboard(window, cx);
                }),
                // Settings changes the theme without going through here.
                cx.observe_global::<Theme>(|this: &mut Self, cx| {
                    let mode = cx.theme().mode.name();
                    if this.saved.theme != mode {
                        this.saved.theme = mode.into();
                        this.save_soon(cx);
                    }
                }),
                cx.on_app_quit(|this: &mut Self, cx| {
                    // Each screen saves what it has to itself, so they have to outlive this.
                    this.saved.save(cx);
                    async {}
                }),
            ];
            let mut this = Self {
                client,
                saved,
                stage: Stage::Starting,
                resizing: false,
                peeking: false,
                unpeek: Task::ready(()),
                focus: cx.focus_handle(),
                started: Some(started),
                save: Task::ready(()),
                _subscriptions: subscriptions,
            };
            launch::window_opened(window, cx);
            this.start(window, cx);
            this
        })
    }

    /// Draws how things were left at once, then finds out if they're still signed in.
    fn start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let data = cx.global::<Config>().data.clone();
        if let Some(store) = Store::from_cache(&self.client, &data, &self.saved, cx) {
            self.enter(store, window, cx);
        }
        let session = launch::session(cx);
        cx.spawn_in(window, async move |this, cx| {
            let session = session.await;
            let _ = this.update_in(cx, |this, window, cx| match session {
                Some(session) => {
                    this.client.set_session(Some(&session));
                    this.session_ready(window, cx);
                }
                None => this.show_sign_in(None, window, cx),
            });
        })
        .detach();
    }

    fn session_ready(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Stage::Ready(workspace) = &self.stage {
            workspace.store.update(cx, |store, cx| store.connect(cx));
            if let Some(screen) = workspace.current() {
                (screen.shown.clone())(true, window, cx);
            }
            return;
        }
        // Both at once: the sidebar says where to start.
        let (me, sidebar) = (self.client.me(), self.client.sidebar());
        cx.spawn_in(window, async move |this, cx| {
            let (me, sidebar) = futures::join!(me, sidebar);
            let _ = this.update_in(cx, |this, window, cx| {
                let me = match me {
                    Ok(me) if me.user.is_some() => me,
                    Ok(_) | Err(phoenix_client::Error::SignedOut) => {
                        return this.sign_out(None, window, cx);
                    }
                    Err(error) => {
                        // Keep the session: it's the network that's missing.
                        return this.show_sign_in(Some(error.to_string().into()), window, cx);
                    }
                };
                this.saved.user = me.user.as_ref().map(|user| user.id.clone());
                this.saved.workspace = me.workspace.as_ref().map(|workspace| workspace.id.clone());
                let data = cx.global::<Config>().data.clone();
                match Store::open(this.client.clone(), &data, me, sidebar.ok(), cx) {
                    Some(store) => {
                        store.update(cx, |store, cx| store.connect(cx));
                        this.enter(store, window, cx);
                        this.save_soon(cx);
                    }
                    None => this.show_sign_in(
                        Some("You’re not in a workspace yet. Open your invite link in a browser first.".into()),
                        window,
                        cx,
                    ),
                }
            });
        })
        .detach();
    }

    fn enter(&mut self, store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) {
        let sidebar = cx.new(|cx| Sidebar::new(store.clone(), &self.saved, cx));
        let bar = cx.new(|cx| TitleBar::new(window, cx));
        let subscriptions = [
            cx.observe_in(&store, window, |this, _, window, cx| this.label_tabs(window, cx)),
            cx.subscribe_in(&bar, window, Self::bar_event),
            cx.subscribe_in(&store, window, |this, _, event, window, cx| match event {
                StoreEvent::Go(route) => {
                    this.change_tabs(|tabs| tabs.go(route.clone()), window, cx);
                }
                StoreEvent::Open { route, show } => {
                    let open = |tabs: &mut Tabs| tabs.open(route.clone(), true, *show);
                    this.change_tabs(open, window, cx);
                }
                StoreEvent::SignedOut => {
                    this.sign_out(Some("You’ve been signed out.".into()), window, cx)
                }
                StoreEvent::PageChanged(_) | StoreEvent::SidebarChanged | StoreEvent::Jump(_) => {
                    this.label_tabs(window, cx)
                }
                StoreEvent::PresenceChanged => {}
            }),
            cx.subscribe_in(&sidebar, window, |this, _, event, window, cx| match event {
                SideEvent::SignOut => this.sign_out(None, window, cx),
                SideEvent::Theme(mode) => this.set_theme(*mode, cx),
                SideEvent::Folded { folded, unfolded } => {
                    this.saved.folded = folded.clone();
                    this.saved.unfolded = unfolded.clone();
                    this.save_soon(cx);
                }
            }),
        ];
        let kept = self.saved.places.get(&place(&store, cx));
        let tabs = kept.and_then(|kept| Tabs::restore(&kept.tabs, kept.active));
        let tabs = tabs.unwrap_or_else(|| Tabs::new(Route::Home));
        self.stage = Stage::Ready(Box::new(Workspace {
            store,
            bar,
            sidebar,
            tabs,
            screens: Vec::new(),
            _subscriptions: subscriptions,
        }));
        self.show(window, cx);
        launch::entered(window, cx);
    }

    fn show_sign_in(
        &mut self,
        problem: Option<SharedString>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.stage = Stage::Starting;
        Store::close(cx);
        let view = cx.new(|cx| SignIn::new(self.client.clone(), problem, window, cx));
        self._subscriptions.push(cx.subscribe_in(
            &view,
            window,
            |this, _, _: &SignedIn, window, cx| {
                let session = this.client.session();
                save_session(session.as_deref(), cx).detach();
                this.session_ready(window, cx);
            },
        ));
        self.stage = Stage::SignedOut(view);
        window.set_window_title("Easel Phoenix");
        cx.notify();
    }

    fn sign_out(&mut self, why: Option<SharedString>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(user) = self.saved.user.take() {
            self.saved.places.retain(|place, _| !place.starts_with(user.as_ref()));
            Cache::forget(&cx.global::<Config>().data, &user);
        }
        self.saved.workspace = None;
        self.saved.save(cx);
        save_session(None, cx).detach();
        Images::clear(cx);
        if self.client.session().is_some() {
            let done = self.client.sign_out();
            cx.background_spawn(done).detach();
        }
        self.show_sign_in(why, window, cx);
    }

    /// Every change to the tabs goes through here: what's on screen, the bar and what's kept for
    /// next time all follow from it.
    fn change_tabs<R>(
        &mut self,
        change: impl FnOnce(&mut Tabs) -> R,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        change(&mut workspace.tabs);
        let tabs = &workspace.tabs;
        workspace.screens.retain(|((tab, _), _)| tabs.index(*tab).is_some());
        self.show(window, cx);
    }

    /// Puts the tab that's on in front.
    fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        let tab = workspace.tabs.active();
        let (key, route) = ((tab.id, tab.route().clone()), tab.route().clone());
        if workspace.screens.last().is_none_or(|(have, _)| *have != key) {
            let asked = Instant::now();
            // The next frame draws it, and the one after knows that it's been shown.
            let this = cx.weak_entity();
            window.on_next_frame(move |window, _| {
                window.on_next_frame(move |window, cx| {
                    tracing::debug!(us = asked.elapsed().as_micros() as u64, "switched");
                    let _ = this.update(cx, |this, cx| this.hold_keyboard(window, cx));
                });
            });
            if let Some(screen) = workspace.current() {
                (screen.shown.clone())(false, window, cx);
            }
            let place = workspace.screens.iter().position(|(have, _)| *have == key);
            // The one on screen is last, so the first is the one longest unseen.
            let entry = match place {
                Some(place) => workspace.screens.remove(place),
                None => (key, screens::open(&route, window, cx)),
            };
            let shown = entry.1.shown.clone();
            workspace.screens.push(entry);
            if workspace.screens.len() > KEEP {
                workspace.screens.remove(0);
            }
            workspace.sidebar.update(cx, |sidebar, cx| sidebar.set_route(route, cx));
            // What had the keyboard may have just gone. A screen that wants it takes it.
            window.focus(&self.focus, cx);
            shown(true, window, cx);
            cx.notify();
        }
        self.label_tabs(window, cx);
        self.save_soon(cx);
    }

    /// Shortcuts go to whatever has the keyboard, so something on screen always has to have it.
    fn hold_keyboard(&self, window: &mut Window, cx: &mut Context<Self>) {
        let open = cx.try_global::<OverlayOpen>().is_some_and(|open| open.0);
        if !open && !self.focus.contains_focused(window, cx) {
            window.focus(&self.focus, cx);
        }
    }

    /// Names the tabs and the window after what's in them, as far as that's known.
    fn label_tabs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        let store = workspace.store.read(cx);
        for tab in workspace.tabs.iter_mut() {
            match tab.route() {
                Route::Page(id) => match store.known(id) {
                    Some((title, icon)) => {
                        tab.title = if title.is_empty() { "Untitled".into() } else { title };
                        tab.icon = icon;
                    }
                    // Whatever it was called last time is the best guess until it arrives.
                    None if tab.title == Route::Page(id.clone()).name() => {
                        tab.title = "Untitled".into();
                    }
                    None => {}
                },
                route => (tab.title, tab.icon) = (route.name().into(), None),
            }
        }
        let active = workspace.tabs.active();
        let state = BarState {
            tabs: workspace
                .tabs
                .iter()
                .map(|tab| BarTab {
                    id: tab.id,
                    title: tab.title.clone(),
                    icon: tab.icon.clone(),
                    plain: tab.route().icon(),
                })
                .collect(),
            active: active.id,
            back: active.can_step(true),
            forward: active.can_step(false),
            unread: store.unread,
            sidebar: self.saved.sidebar_width.map_or(px(240.), px),
            hidden: self.saved.sidebar_hidden,
        };
        window.set_window_title(&format!("{} – Easel", active.title));
        workspace.bar.update(cx, |bar, cx| bar.set(state, cx));
    }

    fn bar_event(
        &mut self,
        _: &Entity<TitleBar>,
        event: &BarEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            BarEvent::Menu(spot) => self.app_menu(spot, window, cx),
            BarEvent::ToggleSidebar => self.toggle_sidebar(window, cx),
            BarEvent::Search => self.command(Command::Find, window, cx),
            BarEvent::Inbox => phoenix_core::go(Route::Inbox, cx),
            BarEvent::NewPage => self.command(Command::New, window, cx),
            BarEvent::Step { back } => self.change_tabs(|tabs| tabs.step(*back), window, cx),
            BarEvent::NewTab => {
                self.change_tabs(|tabs| tabs.open(Route::Home, false, true), window, cx)
            }
            BarEvent::Select(id) => self.change_tabs(|tabs| tabs.select(*id), window, cx),
            BarEvent::Close(id) => self.change_tabs(|tabs| tabs.close(*id), window, cx),
            BarEvent::Move(id, to) => self.change_tabs(|tabs| tabs.move_to(*id, *to), window, cx),
            BarEvent::TabMenu(id, at) => self.tab_menu(*id, *at, window, cx),
        }
    }

    fn tab_menu(
        &mut self,
        id: TabId,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Stage::Ready(workspace) = &self.stage else {
            return;
        };
        let tabs = &workspace.tabs;
        let (Some(ix), count, closed) = (tabs.index(id), tabs.len(), tabs.has_closed()) else {
            return;
        };
        let this = cx.weak_entity();
        let change = |change: fn(&mut Tabs, TabId)| {
            let this = this.clone();
            move |window: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| {
                    this.change_tabs(|tabs| change(tabs, id), window, cx);
                });
            }
        };
        let reload = {
            let this = this.clone();
            move |window: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| this.reload(id, window, cx));
            }
        };
        Menu::show(Place::at(at), window, cx, |menu| {
            menu.item(
                "Plus",
                "New tab",
                change(|tabs, id| {
                    tabs.select(id);
                    tabs.open(Route::Home, true, true);
                }),
            )
            .keys("mod+t")
            .item("CopyPlus", "Duplicate", change(|tabs, id| tabs.duplicate(id)))
            .item("RotateCw", "Reload", reload)
            .rule()
            .item("X", "Close tab", change(|tabs, id| tabs.close(id)))
            .keys("mod+w")
            .plain(
                "Close tabs to the left",
                change(|tabs, id| tabs.close_where(id, |ix, at| ix < at)),
            )
            .disabled(ix == 0)
            .plain(
                "Close tabs to the right",
                change(|tabs, id| tabs.close_where(id, |ix, at| ix > at)),
            )
            .disabled(ix + 1 == count)
            .plain("Close other tabs", change(|tabs, id| tabs.close_where(id, |_, _| true)))
            .disabled(count == 1)
            .rule()
            .plain(
                "Reopen closed tab",
                change(|tabs, _| {
                    tabs.reopen();
                }),
            )
            .keys("mod+shift+t")
            .disabled(!closed)
        });
    }

    /// Opens what's in a tab again from scratch.
    fn reload(&mut self, id: TabId, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        if workspace.tabs.active().id == id
            && let Some(screen) = workspace.current()
        {
            (screen.shown.clone())(false, window, cx);
        }
        workspace.screens.retain(|((tab, _), _)| *tab != id);
        workspace.store.update(cx, |store, cx| store.connect(cx));
        self.show(window, cx);
        cx.notify();
    }

    /// Stands in for the menu bar where there isn't one.
    fn app_menu(&mut self, from: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let host = cx.global::<Config>().server.host_str().unwrap_or_default().to_string();
        let this = cx.weak_entity();
        let route = match &self.stage {
            Stage::Ready(workspace) => workspace.tabs.active().route().clone(),
            _ => Route::Home,
        };
        Menu::show(from, window, cx, |menu| {
            menu.label(format!("Signed in to {host}"))
                .item("Settings", "Settings", |_, cx| phoenix_core::go(Route::Settings, cx))
                .keys("mod+,")
                .item("ExternalLink", "Open in browser", move |_, cx| {
                    phoenix_core::open_in_browser(&route, cx)
                })
                .rule()
                .item("LogOut", "Sign out", move |window, cx| {
                    let _ = this.update(cx, |this, cx| this.sign_out(None, window, cx));
                })
        });
    }

    /// The screen has first say. Outside a workspace there's nothing to find or make.
    fn command(&mut self, command: Command, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &self.stage else {
            return;
        };
        let commands = workspace.current().map(|screen| screen.commands.clone());
        let this = cx.weak_entity();
        window.defer(cx, move |window, cx| {
            if commands.is_some_and(|commands| commands(command, window, cx)) {
                return;
            }
            let _ = this.update(cx, |this, cx| match command {
                Command::Find => this.quick_find(window, cx),
                Command::New => this.new_page(cx),
                Command::Shortcuts => {}
            });
        });
    }

    fn quick_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &self.stage else {
            return;
        };
        let on = workspace.tabs.active().route().clone();
        let (theme, shortcuts) = (cx.weak_entity(), cx.weak_entity());
        let hooks = phoenix_search::Hooks {
            theme: Rc::new(move |_, cx| {
                let mode = if cx.theme().dark { Mode::Light } else { Mode::Dark };
                let _ = theme.update(cx, |this, cx| this.set_theme(mode, cx));
            }),
            shortcuts: Rc::new(move |window, cx| {
                let command = Command::Shortcuts;
                let _ = shortcuts.update(cx, |this, cx| this.command(command, window, cx));
            }),
        };
        phoenix_search::open_quick_find(on, hooks, window, cx);
    }

    fn toggle_sidebar(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.saved.sidebar_hidden = !self.saved.sidebar_hidden;
        self.peeking = false;
        self.label_tabs(window, cx);
        self.save_soon(cx);
        cx.notify();
    }

    fn peek(&mut self, on: bool, window: &Window, cx: &mut Context<Self>) {
        if on {
            self.unpeek = Task::ready(());
            if !self.peeking {
                self.peeking = true;
                cx.notify();
            }
        } else if self.peeking {
            self.unpeek = cx.spawn_in(window, async move |this, cx| {
                loop {
                    cx.background_executor().timer(PEEK).await;
                    // A menu opened from it keeps it out. So does a press, which counts as the
                    // pointer having left until it next moves.
                    let gone = this.update_in(cx, |this, window, cx| {
                        let open = cx.try_global::<OverlayOpen>().is_some_and(|open| open.0);
                        let at = window.mouse_position();
                        let reach = this.sidebar_width(window) + px(FLOAT * 2.);
                        let over = at.x < reach && at.y > title_bar::HEIGHT;
                        if !open && !over {
                            this.peeking = false;
                            cx.notify();
                        }
                        !open && !over
                    });
                    if gone.unwrap_or(true) {
                        return;
                    }
                }
            });
        }
    }

    fn step(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.change_tabs(|tabs| tabs.step(back), window, cx);
    }

    fn set_theme(&mut self, mode: Mode, cx: &mut Context<Self>) {
        self.saved.theme = mode.name().into();
        Theme::set(mode, cx);
        self.save_soon(cx);
    }

    fn new_page(&mut self, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &self.stage else {
            return;
        };
        let created = self.client.create_page();
        let store = workspace.store.clone();
        cx.spawn(async move |_, cx: &mut AsyncApp| match created.await {
            Ok(page) => cx.update(|cx| {
                store.update(cx, |store, cx| store.refresh_sidebar(cx));
                phoenix_core::go(Route::Page(page.id), cx);
            }),
            Err(error) => tracing::warn!(%error, "couldn't make a page"),
        })
        .detach();
    }

    fn save_soon(&mut self, cx: &mut Context<Self>) {
        if let Stage::Ready(workspace) = &self.stage {
            let slug = workspace.store.read(cx).workspace.slug.clone();
            let tabs = SavedTabs {
                tabs: workspace.tabs.save(&slug),
                active: workspace.tabs.active_index(),
            };
            self.saved.places.insert(place(&workspace.store, cx), tabs);
        }
        self.save = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(400)).await;
            let _ = this.update(cx, |this, cx| this.saved.save(cx));
        });
    }

    fn sidebar_width(&self, window: &Window) -> Pixels {
        px(self.saved.sidebar_width.unwrap_or(240.)).clamp(narrowest(window), WIDEST)
    }

    fn workspace(
        &self,
        workspace: &Workspace,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let hidden = self.saved.sidebar_hidden;
        let least = narrowest(window);
        let width = self.sidebar_width(window);
        let shown = title_bar::sidebar_shown(hidden, window, cx);
        let peek = Transition::new(motion::SIDEBAR).ease(motion::ease_out);
        let out = if self.peeking && hidden { 1. } else { 0. };
        let peek = transition("sidebar-peek", out, peek, window, cx);
        let whole = || StyleRefinement::default().size_full();
        let own = workspace.current().and_then(|screen| screen.sidebar.clone());
        let sidebar = || {
            let sidebar = own.clone().unwrap_or_else(|| workspace.sidebar.clone().into());
            let sidebar = sidebar.cached(whole());
            div().w(width).h_full().child(sidebar)
        };
        let screen = workspace.current().map(|screen| screen.view.clone().cached(whole()));
        let theme = cx.theme();
        let handle = div()
            .id("sidebar-edge")
            .absolute()
            .top_0()
            .bottom_0()
            .left(width - px(3.))
            .w(px(6.))
            .cursor(CursorStyle::ResizeLeftRight)
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, window, cx| {
                    // A double click puts it back to how it came.
                    if event.click_count == 2 {
                        this.saved.sidebar_width = None;
                        this.label_tabs(window, cx);
                        this.save_soon(cx);
                    }
                    this.resizing = event.click_count == 1;
                    cx.stop_propagation();
                    cx.notify();
                }),
            );
        let below = div()
            .flex_1()
            .min_h_0()
            .w_full()
            .relative()
            .flex()
            .when(shown > 0., |this| {
                // Slides out whole, rather than its rows being squeezed.
                this.child(
                    div()
                        .w(width * shown)
                        .h_full()
                        .flex_none()
                        .relative()
                        .overflow_hidden()
                        .child(sidebar().absolute().top_0().right_0()),
                )
            })
            .child(div().flex_1().min_w_0().h_full().relative().children(screen))
            .when(shown == 1., |this| this.child(handle))
            .when(shown == 0., |this| {
                // One thing to be over, so nothing changes hands as the sidebar slides past.
                let reach = if peek > 0. { width + px(FLOAT * 2.) } else { px(6.) };
                let edge = div()
                    .id("sidebar-hot-edge")
                    .absolute()
                    .left_0()
                    .top_0()
                    .bottom_0()
                    .w(reach)
                    .on_hover(cx.listener(|this, over: &bool, window, cx| {
                        this.peek(*over, window, cx);
                    }));
                this.child(edge.when(peek > 0., |this| {
                    this.child(
                        div()
                            .absolute()
                            .left((width + px(FLOAT)) * peek - width)
                            .top(px(FLOAT))
                            .bottom(px(FLOAT))
                            .opacity(peek)
                            .occlude()
                            .overflow_hidden()
                            .rounded(px(12.))
                            .shadow(theme.shadow_popover.clone())
                            .bg(theme.bg_sidebar)
                            .py(px(4.))
                            .child(sidebar()),
                    )
                }))
            });
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(
                div()
                    .h(title_bar::HEIGHT)
                    .w_full()
                    .flex_none()
                    .child(AnyView::from(workspace.bar.clone()).cached(whole())),
            )
            .child(below)
            .when(self.resizing, |this| {
                // Covers everything, so the drag isn't lost to whatever it passes over.
                this.child(
                    div()
                        .absolute()
                        .inset_0()
                        .occlude()
                        .cursor(CursorStyle::ResizeLeftRight)
                        .on_mouse_move(cx.listener(
                            move |this, event: &MouseMoveEvent, window, cx| {
                                let width = event.position.x.clamp(least, WIDEST);
                                this.saved.sidebar_width = Some(width.into());
                                this.label_tabs(window, cx);
                                cx.notify();
                            },
                        ))
                        .on_mouse_up(
                            MouseButton::Left,
                            cx.listener(|this, _: &MouseUpEvent, _, cx| {
                                this.resizing = false;
                                this.save_soon(cx);
                                cx.notify();
                            }),
                        ),
                )
            })
    }
}

impl Workspace {
    fn current(&self) -> Option<&Screen> {
        self.screens.last().map(|(_, screen)| screen)
    }
}

/// The bar's buttons have to fit over it.
fn narrowest(window: &Window) -> Pixels {
    px(title_bar::over_sidebar(window)).max(NARROWEST)
}

fn place(store: &Entity<Store>, cx: &App) -> String {
    let store = store.read(cx);
    Saved::place(&store.user.id, &store.workspace.id)
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if !matches!(self.stage, Stage::Starting)
            && let Some(started) = self.started.take()
        {
            window.on_next_frame(move |_, _| {
                tracing::info!(ms = started.elapsed().as_millis() as u64, "first frame on screen");
            });
        }
        let theme = cx.theme();
        let root = div()
            .id("easel")
            .track_focus(&self.focus)
            .size_full()
            .bg(theme.bg_primary)
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(21.))
            .text_color(theme.text_primary)
            .on_action(cx.listener(|this, _: &Back, window, cx| this.step(true, window, cx)))
            .on_action(cx.listener(|this, _: &Forward, window, cx| this.step(false, window, cx)))
            .on_action(cx.listener(|this, _: &ToggleSidebar, window, cx| {
                this.toggle_sidebar(window, cx);
            }))
            .on_action(cx.listener(|this, _: &NewTab, window, cx| {
                this.change_tabs(|tabs| tabs.open(Route::Home, false, true), window, cx);
            }))
            .on_action(cx.listener(|this, _: &CloseTab, window, cx| {
                this.change_tabs(|tabs| tabs.close(tabs.active().id), window, cx);
            }))
            .on_action(cx.listener(|this, _: &ReopenTab, window, cx| {
                this.change_tabs(Tabs::reopen, window, cx);
            }))
            .on_action(cx.listener(|this, _: &NextTab, window, cx| {
                this.change_tabs(|tabs| tabs.cycle(false), window, cx);
            }))
            .on_action(cx.listener(|this, _: &PreviousTab, window, cx| {
                this.change_tabs(|tabs| tabs.cycle(true), window, cx);
            }))
            .on_action(cx.listener(|this, ShowTab(nth): &ShowTab, window, cx| {
                this.change_tabs(|tabs| tabs.select_nth(*nth), window, cx);
            }))
            .on_action(cx.listener(|this, _: &Find, window, cx| {
                this.command(Command::Find, window, cx);
            }))
            .on_action(cx.listener(|this, _: &Shortcuts, window, cx| {
                this.command(Command::Shortcuts, window, cx);
            }))
            .on_action(|_: &OpenInbox, _: &mut Window, cx: &mut App| {
                phoenix_core::go(Route::Inbox, cx);
            })
            .on_action(|_: &OpenSettings, _: &mut Window, cx: &mut App| {
                phoenix_core::go(Route::Settings, cx);
            })
            .on_action(cx.listener(|this, _: &NewPage, window, cx| {
                this.command(Command::New, window, cx);
            }))
            .on_action(|_: &CloseWindow, window: &mut Window, cx: &mut App| {
                launch::close(window, cx)
            })
            .on_mouse_down(
                MouseButton::Navigate(NavigationDirection::Back),
                cx.listener(|this, _: &MouseDownEvent, window, cx| this.step(true, window, cx)),
            )
            .on_mouse_down(
                MouseButton::Navigate(NavigationDirection::Forward),
                cx.listener(|this, _: &MouseDownEvent, window, cx| this.step(false, window, cx)),
            );
        match &self.stage {
            Stage::Starting => root,
            Stage::SignedOut(view) => root.child(view.clone()),
            Stage::Ready(workspace) => root.child(self.workspace(workspace, window, cx)).when(
                tracing::enabled!(tracing::Level::TRACE),
                |this| {
                    let began = Instant::now();
                    // Painted last, so this is how long the frame took to lay out and paint.
                    this.child(canvas(
                        |_, _, _| {},
                        move |_, (), _, _| {
                            tracing::trace!(us = began.elapsed().as_micros() as u64, "frame built");
                        },
                    ))
                },
            ),
        }
    }
}
