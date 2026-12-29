//! The window: who's signed in, the sidebar, and the screen beside it.

use crate::screens;
use crate::sidebar::{SideEvent, Sidebar};
use crate::sign_in::{SignIn, SignedIn};
use gpui_kit::{
    AnyView, App, AppContext, AsyncApp, Context, CursorStyle, Entity, FocusHandle,
    InteractiveElement, IntoElement, KeyBinding, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, NavigationDirection, ParentElement, Pixels, Render, SharedString,
    StyleRefinement, Styled, Subscription, Task, Window, WindowBounds, actions, canvas, div,
    prelude::FluentBuilder, px,
};
use phoenix_client::{Cache, Client};
use phoenix_core::{
    Config, Route, Saved, Screen, SidebarHidden, Store, StoreEvent, ToggleSidebar, WindowPlace,
    load_session, save_session,
};
use phoenix_ui::{ActiveTheme, Images, Mode, Theme, keys};
use std::time::{Duration, Instant};

/// Screens kept alive after they're left.
const KEEP: usize = 12;
const NARROWEST: Pixels = px(200.);
const WIDEST: Pixels = px(480.);

actions!(easel, [Back, Forward, NewPage, Quit, CloseWindow]);

pub fn bind_keys(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new(keys("mod-["), Back, None),
        KeyBinding::new(keys("mod-]"), Forward, None),
        KeyBinding::new(keys("mod-\\"), ToggleSidebar, None),
        KeyBinding::new(keys("mod-n"), NewPage, None),
        KeyBinding::new(keys("mod-q"), Quit, None),
        KeyBinding::new(keys("mod-w"), CloseWindow, None),
    ]);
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
    Ready(Workspace),
}

struct Workspace {
    store: Entity<Store>,
    sidebar: Entity<Sidebar>,
    screens: Vec<(Route, Screen)>,
    history: Vec<Route>,
    at: usize,
    _subscriptions: [Subscription; 2],
}

pub struct Shell {
    client: Client,
    saved: Saved,
    stage: Stage,
    resizing: bool,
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
                cx.on_app_quit(|this: &mut Self, cx| {
                    // Each screen saves what it has to itself, so they have to outlive this.
                    this.saved.save(cx);
                    async {}
                }),
            ];
            cx.set_global(SidebarHidden(saved.sidebar_hidden));
            let mut this = Self {
                client,
                saved,
                stage: Stage::Starting,
                resizing: false,
                focus: cx.focus_handle(),
                started: Some(started),
                save: Task::ready(()),
                _subscriptions: subscriptions,
            };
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
        let session = load_session(cx);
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
            if let Some((_, screen)) = workspace.current() {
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
        let subscriptions = [
            cx.subscribe_in(&store, window, |this, _, event, window, cx| match event {
                StoreEvent::Go(route) => this.go(route.clone(), window, cx),
                StoreEvent::SignedOut => {
                    this.sign_out(Some("You’ve been signed out.".into()), window, cx)
                }
                StoreEvent::PageChanged(_) => this.name_window(window, cx),
                StoreEvent::SidebarChanged => {}
            }),
            cx.subscribe_in(&sidebar, window, |this, _, event, window, cx| match event {
                SideEvent::Hide => this.toggle_sidebar(cx),
                SideEvent::NewPage => this.new_page(cx),
                SideEvent::SignOut => this.sign_out(None, window, cx),
                SideEvent::Theme(mode) => this.set_theme(*mode, cx),
                SideEvent::Folded { folded, unfolded } => {
                    this.saved.folded = folded.clone();
                    this.saved.unfolded = unfolded.clone();
                    this.save_soon(cx);
                }
            }),
        ];
        let route = self.saved.route.as_deref().and_then(Route::parse);
        let route = route.or_else(|| first_page(&store, cx)).unwrap_or_default();
        self.stage = Stage::Ready(Workspace {
            store,
            sidebar,
            screens: Vec::new(),
            history: Vec::new(),
            at: 0,
            _subscriptions: subscriptions,
        });
        self.go(route, window, cx);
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
            Cache::forget(&cx.global::<Config>().data, &user);
        }
        self.saved.workspace = None;
        self.saved.route = None;
        self.saved.save(cx);
        save_session(None, cx).detach();
        Images::clear(cx);
        if self.client.session().is_some() {
            let done = self.client.sign_out();
            cx.background_spawn(done).detach();
        }
        self.show_sign_in(why, window, cx);
    }

    fn go(&mut self, route: Route, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        if workspace.history.get(workspace.at) == Some(&route) {
            return;
        }
        if !workspace.history.is_empty() {
            workspace.at += 1;
        }
        workspace.history.truncate(workspace.at);
        workspace.history.push(route.clone());
        self.show(route, window, cx);
    }

    fn step(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        let to = if back { workspace.at.checked_sub(1) } else { Some(workspace.at + 1) };
        let Some((to, route)) = to.and_then(|to| Some((to, workspace.history.get(to)?.clone())))
        else {
            return;
        };
        workspace.at = to;
        self.show(route, window, cx);
    }

    fn show(&mut self, route: Route, window: &mut Window, cx: &mut Context<Self>) {
        let Stage::Ready(workspace) = &mut self.stage else {
            return;
        };
        let asked = Instant::now();
        // The next frame draws it, and the one after knows that it's been shown.
        window.on_next_frame(move |window, _| {
            window.on_next_frame(move |_, _| {
                tracing::debug!(us = asked.elapsed().as_micros() as u64, "switched");
            });
        });
        if let Some((_, screen)) = workspace.current() {
            (screen.shown.clone())(false, window, cx);
        }
        let place = workspace.screens.iter().position(|(have, _)| *have == route);
        // The one on screen is last, so the first is the one longest unseen.
        let entry = match place {
            Some(place) => workspace.screens.remove(place),
            None => (route.clone(), screens::open(&route, window, cx)),
        };
        let shown = entry.1.shown.clone();
        workspace.screens.push(entry);
        if workspace.screens.len() > KEEP {
            workspace.screens.remove(0);
        }
        workspace.sidebar.update(cx, |sidebar, cx| sidebar.set_route(route.clone(), cx));
        let slug = workspace.store.read(cx).workspace.slug.clone();
        self.saved.route = Some(route.path(&slug));
        shown(true, window, cx);
        self.name_window(window, cx);
        self.save_soon(cx);
        cx.notify();
    }

    fn name_window(&self, window: &mut Window, cx: &App) {
        let Stage::Ready(workspace) = &self.stage else {
            return;
        };
        let name = match workspace.history.get(workspace.at) {
            Some(Route::Page(id)) => match workspace.store.read(cx).known(id) {
                Some((title, _)) if !title.is_empty() => title,
                _ => "Untitled".into(),
            },
            Some(route) => route.name().into(),
            None => return,
        };
        window.set_window_title(&format!("{name} – Easel"));
    }

    fn toggle_sidebar(&mut self, cx: &mut Context<Self>) {
        self.saved.sidebar_hidden = !self.saved.sidebar_hidden;
        cx.set_global(SidebarHidden(self.saved.sidebar_hidden));
        cx.refresh_windows();
        self.save_soon(cx);
        cx.notify();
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
        self.save = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(400)).await;
            let _ = this.update(cx, |this, cx| this.saved.save(cx));
        });
    }

    fn sidebar_width(&self) -> Pixels {
        px(self.saved.sidebar_width.unwrap_or(240.)).clamp(NARROWEST, WIDEST)
    }

    fn workspace(&self, workspace: &Workspace, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let hidden = self.saved.sidebar_hidden;
        let width = self.sidebar_width();
        let screen = workspace.current().map(|(_, screen)| screen.view.clone());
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
                cx.listener(|this, _: &MouseDownEvent, _, cx| {
                    this.resizing = true;
                    cx.stop_propagation();
                    cx.notify();
                }),
            );
        div()
            .size_full()
            .flex()
            .when(!hidden, |this| {
                this.child(
                    div().w(width).h_full().flex_none().child(
                        AnyView::from(workspace.sidebar.clone())
                            .cached(StyleRefinement::default().size_full()),
                    ),
                )
            })
            .child(div().flex_1().min_w_0().h_full().relative().children(screen))
            .when(!hidden, |this| this.child(handle))
            .when(self.resizing, |this| {
                // Covers everything, so the drag isn't lost to whatever it passes over.
                this.child(
                    div()
                        .absolute()
                        .inset_0()
                        .occlude()
                        .cursor(CursorStyle::ResizeLeftRight)
                        .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                            let width = event.position.x.clamp(NARROWEST, WIDEST);
                            this.saved.sidebar_width = Some(width.into());
                            cx.notify();
                        }))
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
    fn current(&self) -> Option<&(Route, Screen)> {
        self.screens.last()
    }
}

/// Somewhere to start for someone who's never been anywhere.
fn first_page(store: &Entity<Store>, cx: &App) -> Option<Route> {
    let sidebar = &store.read(cx).sidebar;
    let node = sidebar
        .recents
        .first()
        .or(sidebar.teamspaces.iter().find_map(|space| space.pages.first()))
        .or(sidebar.private.first())?;
    Some(Route::Page(node.id.clone()))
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
            .on_action(cx.listener(|this, _: &ToggleSidebar, _, cx| this.toggle_sidebar(cx)))
            .on_action(cx.listener(|this, _: &NewPage, _, cx| this.new_page(cx)))
            .on_action(|_: &CloseWindow, window: &mut Window, _: &mut App| window.remove_window())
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
            Stage::Ready(workspace) => root.child(self.workspace(workspace, cx)).when(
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
