//! The bar along the top: the sidebar's controls over the sidebar, then the open tabs
//! (apps/desktop/src/renderer/src/TitleBar.tsx).

use crate::tabs::TabId;
use gpui_kit::base::{Transition, transition};
use gpui_kit::{
    App, Context, Decorations, Div, EventEmitter, FocusHandle, Focusable, FontWeight, Hsla,
    InteractiveElement, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, ParentElement, Pixels, Point, Render, Role, ScrollEvent, SharedString, Stateful,
    StatefulInteractiveElement, Styled, Subscription, Window, WindowControlArea, canvas, div,
    linear_color_stop, linear_gradient, prelude::FluentBuilder, px,
};
use phoenix_ui::{
    ActiveTheme, Hint, IconButton, IconName, PageIcon, Spot, icon, motion, page_icon,
};
use std::time::Duration;

pub const HEIGHT: Pixels = px(44.);
const BUTTON: f32 = 28.;
const NAV: f32 = 2. * BUTTON + 1. + 12.;
const NEW: f32 = 4. + BUTTON;
const CONTROL: f32 = 46.;
const MAC: bool = cfg!(target_os = "macos");
/// The menu, sidebar, search, inbox and new page buttons. A Mac has a menu bar for the first.
const BUTTONS: f32 = if MAC { 4. } else { 5. };

/// Room for what sits over the sidebar, which is as narrow as the sidebar gets.
pub fn over_sidebar(window: &Window) -> f32 {
    before_buttons(window) + BUTTONS * BUTTON + (BUTTONS - 1.) + 6.
}

fn before_buttons(window: &Window) -> f32 {
    match (MAC, window.is_fullscreen()) {
        (true, false) => 80.,
        (true, true) => 10.,
        _ => 8.,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BarTab {
    pub id: TabId,
    pub title: SharedString,
    pub icon: Option<PageIcon>,
    pub plain: IconName,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct BarState {
    pub tabs: Vec<BarTab>,
    pub active: TabId,
    pub back: bool,
    pub forward: bool,
    pub unread: u32,
    pub sidebar: Pixels,
    pub hidden: bool,
}

pub enum BarEvent {
    Menu(Spot),
    ToggleSidebar,
    Search,
    Inbox,
    NewPage,
    Step { back: bool },
    NewTab,
    Select(TabId),
    Close(TabId),
    Move(TabId, usize),
    TabMenu(TabId, Point<Pixels>),
}

struct Press {
    id: TabId,
    /// Where the pointer went down, and the tab's left edge then.
    from: Pixels,
    left: f32,
    moved: Option<f32>,
    to: usize,
}

pub struct TitleBar {
    state: BarState,
    menu: Spot,
    press: Option<Press>,
    /// The bar itself is held, ready to move the window.
    held: bool,
    scroll: f32,
    reveal: bool,
    room: f32,
    focus: FocusHandle,
    /// The tab the arrow keys are on.
    cursor: Option<TabId>,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<BarEvent> for TitleBar {}

impl Focusable for TitleBar {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl TitleBar {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let subscriptions = [
            cx.observe_window_activation(window, |_, _, cx| cx.notify()),
            cx.observe_window_bounds(window, |_, _, cx| cx.notify()),
        ];
        Self {
            state: BarState::default(),
            menu: Spot::default(),
            press: None,
            held: false,
            scroll: 0.,
            reveal: true,
            room: 0.,
            focus: cx.focus_handle(),
            cursor: None,
            _subscriptions: subscriptions,
        }
    }

    pub fn set(&mut self, state: BarState, cx: &mut Context<Self>) {
        if self.state == state {
            return;
        }
        if self.state.active != state.active || self.state.tabs.len() != state.tabs.len() {
            self.reveal = true;
            self.cursor = None;
        }
        self.state = state;
        cx.notify();
    }

    fn button(
        &self,
        id: &'static str,
        mark: IconName,
        label: &'static str,
        event: fn() -> BarEvent,
        cx: &mut Context<Self>,
    ) -> IconButton {
        let theme = cx.theme();
        IconButton::new(id, mark, label)
            .size(px(BUTTON), px(17.))
            .color(theme.text_secondary)
            .on_click(cx.listener(move |_, _, _, cx| cx.emit(event())))
    }

    fn cluster(&self, width: f32, docked: bool, window: &Window, cx: &mut Context<Self>) -> Div {
        let (line, muted) = (cx.theme().border, cx.theme().text_secondary);
        let hidden = self.state.hidden;
        let toggle =
            if hidden { ("ChevronsRight", "Open sidebar") } else { ("PanelLeft", "Close sidebar") };
        let unread = self.state.unread;
        div()
            .w(px(width))
            .h_full()
            .flex_none()
            .relative()
            .flex()
            .items_center()
            .justify_end()
            .child(
                div()
                    .absolute()
                    .left(px(before_buttons(window)))
                    .flex()
                    .gap(px(1.))
                    .occlude()
                    .when(!MAC, |this| {
                        this.child(
                            IconButton::new("app-menu", "Menu", "Menu")
                                .size(px(BUTTON), px(17.))
                                .color(muted)
                                .spot(&self.menu)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    cx.emit(BarEvent::Menu(this.menu.clone()))
                                })),
                        )
                    })
                    .child(
                        self.button("sidebar", toggle.0, toggle.1, || BarEvent::ToggleSidebar, cx)
                            .keys("mod+\\"),
                    )
                    .child(
                        self.button("search", "Search", "Search", || BarEvent::Search, cx)
                            .size(px(BUTTON), px(16.))
                            .keys("mod+k"),
                    )
                    .child(
                        div()
                            .relative()
                            .child(self.button("inbox", "Inbox", "Inbox", || BarEvent::Inbox, cx))
                            .when(unread > 0, |this| this.child(badge(unread, cx))),
                    )
                    .child(
                        self.button("new-page", "SquarePen", "New page", || BarEvent::NewPage, cx)
                            .size(px(BUTTON), px(16.))
                            .keys("mod+shift+n"),
                    ),
            )
            .when(docked, |this| this.child(div().w(px(1.)).h_full().bg(line)))
    }

    fn nav(&self, cx: &mut Context<Self>) -> Div {
        let step = |back: bool, there: bool, cx: &mut Context<Self>| {
            let theme = cx.theme();
            let (id, mark, label, keys) = if back {
                ("back", "ChevronLeft", "Back", "mod+[")
            } else {
                ("forward", "ChevronRight", "Forward", "mod+]")
            };
            IconButton::new(id, mark, label)
                .size(px(BUTTON), px(18.))
                .color(theme.text_secondary)
                .disabled(!there)
                .keys(keys)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(BarEvent::Step { back })))
        };
        div()
            .flex_none()
            .w(px(NAV))
            .px(px(6.))
            .flex()
            .gap(px(1.))
            .child(div().occlude().child(step(true, self.state.back, cx)))
            .child(div().occlude().child(step(false, self.state.forward, cx)))
    }

    fn strip(&mut self, room: f32, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let tabs = self.state.tabs.clone();
        let active = tabs.iter().position(|tab| tab.id == self.state.active).unwrap_or(0);
        let fit = Fit::new(tabs.len(), room);
        // When it's the room that changed, everything stays glued to it.
        let glide = self.room == room;
        self.room = room;

        let mut order: Vec<usize> = (0..tabs.len()).collect();
        let dragged = self.press.as_ref().and_then(|press| {
            let ix = tabs.iter().position(|tab| tab.id == press.id)?;
            Some((ix, press.left + press.moved?, press.to))
        });
        if let Some((ix, _, to)) = dragged {
            order.remove(ix);
            order.insert(to.min(order.len()), ix);
        }
        let total = fit.total(tabs.len(), active);
        let shown = total.min(room);
        let most = (total - shown).max(0.);
        if self.reveal {
            self.reveal = false;
            let left = fit.left(active, active);
            let right = left + fit.width(true);
            self.scroll = self.scroll.min(left).max(right - shown);
        }
        self.scroll = self.scroll.clamp(0., most);

        let still = Transition::new(Duration::ZERO);
        let slide = Transition::new(motion::FADE).ease(motion::ease_out);
        let mut left = 0.;
        let mut drawn = Vec::with_capacity(tabs.len());
        let mut lifted = None;
        for ix in order {
            let on = ix == active;
            let width = fit.width(on);
            let held = dragged.filter(|(held, ..)| *held == ix).map(|(_, x, _)| x);
            let policy = if glide && held.is_none() { &slide } else { &still };
            let at = transition(
                SharedString::from(format!("tab-x-{}", tabs[ix].id)),
                held.unwrap_or(left),
                policy.clone(),
                window,
                cx,
            );
            let wide = transition(
                SharedString::from(format!("tab-w-{}", tabs[ix].id)),
                width,
                policy.clone(),
                window,
                cx,
            );
            left += width;
            let tab = self
                .tab(&tabs[ix], on, held.is_some(), &fit, window, cx)
                .absolute()
                .top_0()
                .left(px(at - self.scroll))
                .w(px(wide))
                .h_full();
            // Drawn last, over the ones it passes.
            if held.is_some() { lifted = Some(tab) } else { drawn.push(tab) }
        }
        let shown =
            transition("tabs-w", shown, if glide { slide } else { still }, window, cx).min(room);
        let line = cx.theme().border;
        div()
            .flex_1()
            .min_w_0()
            .h_full()
            .flex()
            .items_center()
            .child(div().w(px(1.)).ml(px(-1.)).h_full().flex_none().bg(line))
            .child(
                div()
                    .id("tabs")
                    .role(Role::TabList)
                    .aria_label("Tabs")
                    .track_focus(&self.focus)
                    .on_key_down(cx.listener(Self::key))
                    .relative()
                    .w(px(shown))
                    .h_full()
                    .flex_none()
                    .overflow_hidden()
                    .occlude()
                    .on_scroll(cx.listener(move |this, event: &ScrollEvent, _, cx| {
                        let delta = event.delta.pixel_delta(px(40.));
                        let by = if delta.x.abs() > delta.y.abs() { delta.x } else { delta.y };
                        let next = (this.scroll - f32::from(by)).clamp(0., most);
                        if next != this.scroll {
                            this.scroll = next;
                            cx.notify();
                        }
                    }))
                    .children(drawn)
                    .children(lifted),
            )
            .child(div().ml(px(4.)).flex_none().occlude().child(
                self.button("new-tab", "Plus", "New tab", || BarEvent::NewTab, cx).keys("mod+t"),
            ))
    }

    fn tab(
        &self,
        tab: &BarTab,
        active: bool,
        lifted: bool,
        fit: &Fit,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let theme = cx.theme();
        let id = tab.id;
        let base = theme.bg_sidebar;
        let over = base.blend(theme.bg_hover);
        let fill = if active || lifted { theme.bg_primary } else { base };
        let color = if active { theme.text_primary } else { theme.text_secondary };
        let (line, lit) = (theme.border, theme.text_primary);
        let iconic = fit.iconic && !active;
        let titled = active || fit.each >= 100.;
        let focused = window.last_input_was_keyboard()
            && self.focus.is_focused(window)
            && self.cursor.unwrap_or(self.state.active) == id;
        let group = SharedString::from(format!("tab-{id}"));
        let hint = tab.title.clone();
        div()
            .id(("tab", id))
            .group(group.clone())
            .role(Role::Tab)
            .aria_label(tab.title.clone())
            .aria_selected(active)
            .flex()
            .items_center()
            .gap(px(7.))
            .bg(fill)
            .text_color(color)
            .map(|this| if iconic { this.justify_center() } else { this.pl(px(12.)).pr(px(6.)) })
            .when(!active && !lifted, |this| {
                this.hover(move |style| style.bg(over).text_color(lit))
            })
            .when(lifted, |this| this.shadow(theme.shadow_popover.clone()))
            .child(
                div()
                    .size(px(18.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(page_icon(tab.icon.as_ref(), tab.plain, px(16.))),
            )
            .when(!iconic, |this| {
                let title = div().relative().flex_1().min_w_0().h(px(20.)).when(titled, |this| {
                    let faded = |fill: Hsla| {
                        linear_gradient(
                            90.,
                            linear_color_stop(fill.alpha(0.), 0.),
                            linear_color_stop(fill, 1.),
                        )
                    };
                    this.overflow_hidden()
                        .whitespace_nowrap()
                        .text_size(px(13.5))
                        .line_height(px(20.))
                        .child(tab.title.clone())
                        .child(
                            div()
                                .absolute()
                                .top_0()
                                .bottom_0()
                                .right_0()
                                .w(px(14.))
                                .bg(faded(fill))
                                .when(!active && !lifted, |this| {
                                    this.group_hover(group.clone(), move |style| {
                                        style.bg(faded(over))
                                    })
                                }),
                        )
                });
                let faint = theme.text_tertiary;
                let hover = theme.bg_hover;
                let close = div()
                    .id("close")
                    .role(Role::Button)
                    .aria_label(format!("Close {}", tab.title))
                    .size(px(20.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(5.))
                    .hover(move |style| style.bg(hover))
                    .when(!active && !focused, |this| {
                        this.invisible().group_hover(group.clone(), |style| style.visible())
                    })
                    .child(icon("X").size(px(13.)).color(faint))
                    .on_mouse_down(MouseButton::Left, |_, window, cx| {
                        window.prevent_default();
                        cx.stop_propagation();
                    })
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.stop_propagation();
                        cx.emit(BarEvent::Close(id));
                    }));
                this.child(title).child(close)
            })
            .child(div().absolute().top_0().right_0().bottom_0().w(px(1.)).bg(line))
            .when(!active && !lifted, |this| {
                this.child(div().absolute().left_0().right_0().bottom_0().h(px(1.)).bg(line))
            })
            .when(focused, |this| this.child(div().absolute().inset_0().shadow(theme.focus_ring())))
            .when(!titled || tab.title.chars().count() > 20, |this| {
                this.tooltip(Hint::new(hint).build())
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    window.prevent_default();
                    cx.stop_propagation();
                    this.hold(id, event.position.x, cx);
                }),
            )
            .on_mouse_up(
                MouseButton::Middle,
                cx.listener(move |_, _: &MouseUpEvent, _, cx| cx.emit(BarEvent::Close(id))),
            )
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |_, event: &MouseDownEvent, _, cx| {
                    cx.stop_propagation();
                    cx.emit(BarEvent::TabMenu(id, event.position));
                }),
            )
    }

    fn hold(&mut self, id: TabId, from: Pixels, cx: &mut Context<Self>) {
        let tabs = &self.state.tabs;
        let Some(ix) = tabs.iter().position(|tab| tab.id == id) else {
            return;
        };
        // As it is once this tab is the one on screen.
        let left = Fit::new(tabs.len(), self.room).left(ix, ix);
        self.press = Some(Press { id, from, left, moved: None, to: ix });
        if self.state.active != id {
            cx.emit(BarEvent::Select(id));
        }
    }

    fn drag(&mut self, x: Pixels, cx: &mut Context<Self>) {
        let count = self.state.tabs.len();
        let Some(press) = &mut self.press else {
            return;
        };
        let by = f32::from(x - press.from);
        if press.moved.is_none() && by.abs() < 5. {
            return;
        }
        let Some(active) = self.state.tabs.iter().position(|tab| tab.id == press.id) else {
            return;
        };
        let fit = Fit::new(count, self.room);
        let most = fit.total(count, active) - fit.width(true);
        let by = by.clamp(-press.left, most - press.left);
        press.moved = Some(by);
        press.to = fit.slot(count, press.left + by);
        cx.notify();
    }

    fn drop(&mut self, cx: &mut Context<Self>) {
        if let Some(press) = self.press.take()
            && press.moved.is_some()
        {
            cx.emit(BarEvent::Move(press.id, press.to));
            cx.notify();
        }
    }

    fn key(&mut self, event: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        let tabs = &self.state.tabs;
        let on = self.cursor.unwrap_or(self.state.active);
        let Some(ix) = tabs.iter().position(|tab| tab.id == on) else {
            return;
        };
        match event.keystroke.key.as_str() {
            "left" => self.cursor = Some(tabs[ix.saturating_sub(1)].id),
            "right" => self.cursor = Some(tabs[(ix + 1).min(tabs.len() - 1)].id),
            "enter" | "space" => cx.emit(BarEvent::Select(on)),
            "delete" | "backspace" => cx.emit(BarEvent::Close(on)),
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }
}

fn badge(count: u32, cx: &App) -> impl IntoElement {
    let theme = cx.theme();
    // Sits in a ring of the bar's own colour.
    div().absolute().top_0().right(px(-1.)).p(px(2.)).rounded_full().bg(theme.bg_sidebar).child(
        div()
            .h(px(15.))
            .min_w(px(15.))
            .px(px(4.))
            .flex()
            .items_center()
            .justify_center()
            .rounded_full()
            .bg(theme.danger_fill)
            .text_color(Hsla::white())
            .text_size(px(10.))
            .line_height(px(15.))
            .font_weight(FontWeight::SEMIBOLD)
            .child(if count > 99 { "99+".into() } else { count.to_string() }),
    )
}

/// How tabs share the room there is, like a browser's: 240px down to 120px while they all fit,
/// then down to 64px, then every one but the open tab down to its icon, and then the strip
/// scrolls.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Fit {
    each: f32,
    open: f32,
    iconic: bool,
}

impl Fit {
    fn new(count: usize, room: f32) -> Self {
        let n = count.max(1) as f32;
        let share = room / n;
        if share >= 64. {
            let each = share.min(240.);
            return Self { each, open: each, iconic: false };
        }
        let rest = if count > 1 { (room - 64.) / (n - 1.) } else { 64. };
        Self { each: rest.max(40.), open: 64., iconic: true }
    }

    fn width(&self, active: bool) -> f32 {
        if active { self.open } else { self.each }
    }

    fn left(&self, ix: usize, active: usize) -> f32 {
        let before = if active < ix { self.open - self.each } else { 0. };
        self.each * ix as f32 + before
    }

    fn total(&self, count: usize, active: usize) -> f32 {
        self.left(count, active)
    }

    /// Which place a tab let go at `x` takes: the one it covers the most of.
    fn slot(&self, count: usize, x: f32) -> usize {
        ((x / self.each).round().max(0.) as usize).min(count.saturating_sub(1))
    }
}

impl Render for TitleBar {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let shown = sidebar_shown(self.state.hidden, window, cx);
        let least = over_sidebar(window);
        let over = (f32::from(self.state.sidebar) * shown).max(least);
        let controls = controls(window, cx);
        let end = if controls.is_empty() { 8. } else { CONTROL * controls.len() as f32 + 8. };
        let width = f32::from(window.viewport_size().width);
        let room = (width - over - NAV - NEW - end).max(64.);
        let theme = cx.theme();
        let (fill, line) = (theme.bg_sidebar, theme.border);
        let dim = !window.is_window_active();
        let bar = cx.entity().downgrade();
        div()
            .size_full()
            .relative()
            .flex()
            .items_center()
            .bg(fill)
            .text_size(px(14.))
            .child(div().absolute().left_0().right_0().bottom_0().h(px(1.)).bg(line))
            .child(self.handle(cx))
            .child(
                div()
                    .size_full()
                    .flex()
                    .items_center()
                    .when(dim, |this| this.opacity(0.72))
                    .child(self.cluster(over, shown > 0., window, cx))
                    .child(self.nav(cx))
                    .child(self.strip(room, window, cx)),
            )
            .child(div().absolute().top_0().right_0().h_full().flex().children(controls))
            .child(
                // Heard over the whole window, so a tab can be dragged past the bar's edges.
                canvas(
                    |_, _, _| {},
                    move |_, (), window, _| {
                        let on_move = bar.clone();
                        window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                            if !phase.bubble() {
                                return;
                            }
                            let _ = on_move.update(cx, |this, cx| {
                                if this.press.is_none() {
                                } else if event.pressed_button == Some(MouseButton::Left) {
                                    this.drag(event.position.x, cx);
                                } else {
                                    this.drop(cx);
                                }
                            });
                        });
                        window.on_mouse_event(move |_: &MouseUpEvent, phase, _, cx| {
                            if phase.bubble() {
                                let _ = bar.update(cx, |this, cx| this.drop(cx));
                            }
                        });
                    },
                )
                .size_0()
                .absolute(),
            )
    }
}

impl TitleBar {
    /// The bare bar, which moves the window. It lies under everything else.
    fn handle(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        div()
            .id("move-window")
            .absolute()
            .inset_0()
            .window_control_area(WindowControlArea::Drag)
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, window, _| {
                    window.prevent_default();
                    this.held = true;
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _: &MouseUpEvent, _, _| this.held = false),
            )
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, window, _| {
                let pressed = event.pressed_button == Some(MouseButton::Left);
                if std::mem::take(&mut this.held) && pressed {
                    window.start_window_move();
                }
            }))
            .on_click(|event, window, _| {
                if event.click_count() == 2 {
                    if MAC { window.titlebar_double_click() } else { window.zoom_window() }
                }
            })
            .when(cfg!(target_os = "linux"), |this| {
                this.on_mouse_down(MouseButton::Right, |event, window, _| {
                    window.show_window_menu(event.position)
                })
            })
    }
}

/// How much of the sidebar is out, from 0 to 1. The bar and the window ask separately and move
/// together.
pub fn sidebar_shown(hidden: bool, window: &mut Window, cx: &mut App) -> f32 {
    let policy = Transition::new(motion::SIDEBAR).ease(motion::ease_out);
    transition("sidebar-shown", if hidden { 0. } else { 1. }, policy, window, cx)
}

/// The window's own buttons, where the system leaves them to the app.
fn controls(window: &Window, cx: &App) -> Vec<Stateful<Div>> {
    let ours = cfg!(target_os = "windows")
        || !MAC && matches!(window.window_decorations(), Decorations::Client { .. });
    if !ours {
        return Vec::new();
    }
    let theme = cx.theme();
    let grow = if window.is_maximized() { "Copy" } else { "Square" };
    let can = window.window_controls();
    [
        ("minimize", "Minus", WindowControlArea::Min, can.minimize),
        ("maximize", grow, WindowControlArea::Max, can.maximize),
        ("close-window", "X", WindowControlArea::Close, true),
    ]
    .into_iter()
    .filter(|(.., there)| *there)
    .map(|(id, mark, area, _)| {
        let close = area == WindowControlArea::Close;
        let hover = if close { theme.danger_fill } else { theme.bg_hover };
        div()
            .id(id)
            .role(Role::Button)
            .aria_label(id)
            .w(px(CONTROL))
            .h_full()
            .flex()
            .items_center()
            .justify_center()
            .occlude()
            .text_color(theme.text_secondary)
            .hover(move |style| style.bg(hover))
            .window_control_area(area)
            .child(icon(mark).size(px(if close { 16. } else { 13. })))
            // Windows does these itself, from the area.
            .when(!cfg!(target_os = "windows"), |this| {
                this.on_click(move |_, window, cx| match area {
                    WindowControlArea::Min => window.minimize_window(),
                    WindowControlArea::Max => window.zoom_window(),
                    _ => crate::launch::close(window, cx),
                })
            })
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tabs_share_the_room() {
        assert_eq!(Fit::new(2, 1000.), Fit { each: 240., open: 240., iconic: false });
        assert_eq!(Fit::new(10, 1000.), Fit { each: 100., open: 100., iconic: false });
        let icons = Fit::new(20, 1000.);
        assert!(icons.iconic && icons.open == 64.);
        assert!((icons.total(20, 3) - 1000.).abs() < 0.01);
        let many = Fit::new(50, 1000.);
        assert_eq!((many.each, many.total(50, 0)), (40., 49. * 40. + 64.));
        assert_eq!(many.left(1, 0), 64.);
        assert_eq!(many.left(1, 1), 40.);
    }

    #[test]
    fn a_dragged_tab_takes_the_place_it_covers() {
        let fit = Fit::new(4, 800.);
        assert_eq!(fit.slot(4, 0.), 0);
        assert_eq!(fit.slot(4, 90.), 0);
        assert_eq!(fit.slot(4, 210.), 1);
        assert_eq!(fit.slot(4, 5000.), 3);
    }
}
