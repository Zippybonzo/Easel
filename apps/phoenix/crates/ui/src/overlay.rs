//! What floats over the window: popovers, menus, dialogs, questions and toasts. The window draws
//! them itself, after everything else, so a view that opens one holds nothing and clips nothing.
//!
//! A popover hangs off a [`Place`], usually a button marked with a [`Spot`]. Whatever is in it is
//! a view that can take the keyboard and says it's finished with a `DismissEvent`; when it closes,
//! the view is let go of.

use crate::motion::{self, arrive};
use crate::toast::Toasts;
use crate::{ActiveTheme, motion::ease_exit, motion::ease_out};
use gpui_kit::base::{FocusTrapElement, Root, RootPlugin};
use gpui_kit::{
    Anchor, AnyView, App, AsyncApp, Bounds, Context, DismissEvent, DispatchPhase, Entity,
    FocusHandle, Global, InteractiveElement, IntoElement, KeyDownEvent, ManagedView, MouseButton,
    MouseDownEvent, ParentElement, Pixels, Point, Render, Role, StatefulInteractiveElement, Styled,
    Subscription, Window, anchored, canvas, deferred, div, point, prelude::FluentBuilder, px,
    relative,
};
use std::cell::Cell;
use std::rc::Rc;

/// Over anything a screen defers for itself.
const PRIORITY: usize = 100;
/// The least room left between an overlay and the window's edge.
const MARGIN: Pixels = px(12.);

/// Where something is on screen, so a popover can hang off it. Keep one for each button that opens
/// something, and mark the button with it: `.spot(&self.spot)`. Clones are the same spot.
#[derive(Clone, Default)]
pub struct Spot(Rc<(Cell<Bounds<Pixels>>, Cell<bool>)>);

impl Spot {
    pub fn bounds(&self) -> Bounds<Pixels> {
        self.0.0.get()
    }

    /// Whether what it opens is open, for keeping the button lit.
    pub fn is_open(&self) -> bool {
        self.0.1.get()
    }

    fn is(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }

    /// Notes where its parent is each time it's drawn.
    pub fn mark(&self) -> impl IntoElement + use<> {
        let spot = self.clone();
        canvas(move |bounds, _, _| spot.0.0.set(bounds), |_, (), _, _| {}).absolute().inset_0()
    }
}

pub trait MarksSpot: ParentElement + Sized {
    fn spot(self, spot: &Spot) -> Self {
        self.child(spot.mark())
    }
}

impl<E: ParentElement> MarksSpot for E {}

#[derive(Clone)]
enum Target {
    Spot(Spot),
    Bounds(Bounds<Pixels>),
}

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Below,
    Above,
    Left,
    Right,
    Over,
}

#[derive(Clone, Copy, PartialEq)]
enum Align {
    Start,
    Center,
    End,
}

/// Where a popover goes. It moves to the other side when there's no room on the one asked for, and
/// it follows its spot.
#[derive(Clone)]
pub struct Place {
    target: Target,
    side: Side,
    align: Align,
    gap: Pixels,
    shift: Pixels,
}

impl Place {
    fn new(target: Target, side: Side) -> Self {
        Self { target, side, align: Align::Start, gap: px(4.), shift: px(0.) }
    }

    pub fn below(spot: &Spot) -> Self {
        Self::new(Target::Spot(spot.clone()), Side::Below)
    }

    pub fn above(spot: &Spot) -> Self {
        Self::new(Target::Spot(spot.clone()), Side::Above)
    }

    pub fn left(spot: &Spot) -> Self {
        Self::new(Target::Spot(spot.clone()), Side::Left)
    }

    pub fn right(spot: &Spot) -> Self {
        Self::new(Target::Spot(spot.clone()), Side::Right)
    }

    /// Covering it from its top left corner, as an editor covers the cell it edits.
    pub fn over(spot: &Spot) -> Self {
        Self::new(Target::Spot(spot.clone()), Side::Over).gap(px(0.))
    }

    /// Where the pointer was, for a right-click.
    pub fn at(point: Point<Pixels>) -> Self {
        Self::around(Bounds { origin: point, size: Default::default() }).gap(px(0.))
    }

    /// Below something that has no spot: a caret, a selection.
    pub fn around(bounds: Bounds<Pixels>) -> Self {
        Self::new(Target::Bounds(bounds), Side::Below)
    }

    /// The same, but above it first.
    pub fn over_top(bounds: Bounds<Pixels>) -> Self {
        Self::new(Target::Bounds(bounds), Side::Above)
    }

    /// Beside it, for a submenu.
    pub fn beside(bounds: Bounds<Pixels>) -> Self {
        Self::new(Target::Bounds(bounds), Side::Right)
    }

    /// Lined up with the middle of its target, not its near edge.
    pub fn center(mut self) -> Self {
        self.align = Align::Center;
        self
    }

    /// Lined up with the far edge of its target.
    pub fn end(mut self) -> Self {
        self.align = Align::End;
        self
    }

    pub fn gap(mut self, gap: Pixels) -> Self {
        self.gap = gap;
        self
    }

    /// Moves it along its target's edge.
    pub fn shift(mut self, shift: Pixels) -> Self {
        self.shift = shift;
        self
    }

    fn bounds(&self) -> Bounds<Pixels> {
        match &self.target {
            Target::Spot(spot) => spot.bounds(),
            Target::Bounds(bounds) => *bounds,
        }
    }

    fn spot(&self) -> Option<&Spot> {
        match &self.target {
            Target::Spot(spot) => Some(spot),
            Target::Bounds(_) => None,
        }
    }

    /// The corner of the target, and the corner of the popover that goes there.
    fn corners(&self) -> (Anchor, Anchor) {
        use Anchor::*;
        match (self.side, self.align) {
            (Side::Below, Align::Start) => (BottomLeft, TopLeft),
            (Side::Below, Align::Center) => (BottomCenter, TopCenter),
            (Side::Below, Align::End) => (BottomRight, TopRight),
            (Side::Above, Align::Start) => (TopLeft, BottomLeft),
            (Side::Above, Align::Center) => (TopCenter, BottomCenter),
            (Side::Above, Align::End) => (TopRight, BottomRight),
            (Side::Right, Align::Start) => (TopRight, TopLeft),
            (Side::Right, Align::Center) => (RightCenter, LeftCenter),
            (Side::Right, Align::End) => (BottomRight, BottomLeft),
            (Side::Left, Align::Start) => (TopLeft, TopRight),
            (Side::Left, Align::Center) => (LeftCenter, RightCenter),
            (Side::Left, Align::End) => (BottomLeft, BottomRight),
            (Side::Over, _) => (TopLeft, TopLeft),
        }
    }

    fn offset(&self) -> Point<Pixels> {
        match self.side {
            Side::Below | Side::Over => point(self.shift, self.gap),
            Side::Above => point(self.shift, -self.gap),
            Side::Right => point(self.gap, self.shift),
            Side::Left => point(-self.gap, self.shift),
        }
    }

    /// Where it comes in from: a few pixels nearer its target.
    fn slide(&self) -> (f32, f32) {
        match self.side {
            Side::Below => (0., -4.),
            Side::Above => (0., 4.),
            Side::Left => (4., 0.),
            Side::Right => (-4., 0.),
            Side::Over => (0., 0.),
        }
    }

    /// The tallest it can be on whichever side has more room.
    fn room(&self, window: &Window) -> Pixels {
        let (bounds, height) = (self.bounds(), window.viewport_size().height);
        let below = height - bounds.bottom() - self.gap - MARGIN;
        let above = bounds.top() - self.gap - MARGIN;
        let most = match self.side {
            Side::Below | Side::Above => below.max(above),
            Side::Left | Side::Right | Side::Over => height - MARGIN * 2.,
        };
        most.min(height * 0.7).max(px(80.))
    }
}

impl From<&Spot> for Place {
    fn from(spot: &Spot) -> Self {
        Self::below(spot)
    }
}

impl From<Point<Pixels>> for Place {
    fn from(point: Point<Pixels>) -> Self {
        Self::at(point)
    }
}

enum Kind {
    Popover {
        place: Place,
        /// A press outside only closes it, and doesn't also land on what's there.
        greedy: bool,
        /// The view draws its own edge, or has none.
        bare: bool,
        /// It has the keyboard. Escape is up to whoever does when it hasn't.
        focused: bool,
    },
    Dialog {
        width: Pixels,
        /// How far down the window its top is, or in the middle.
        top: Option<f32>,
    },
    /// The whole window, over everything else.
    Cover,
}

struct Layer {
    id: u64,
    kind: Kind,
    view: AnyView,
    /// Around all of it, so it's clear whether the keyboard is anywhere inside.
    around: FocusHandle,
    /// Who had the keyboard before, and gets it back.
    before: Option<FocusHandle>,
    bounds: Rc<Cell<Bounds<Pixels>>>,
    leaving: bool,
    _finished: Subscription,
}

impl Layer {
    fn spot(&self) -> Option<&Spot> {
        match &self.kind {
            Kind::Popover { place, .. } => place.spot(),
            Kind::Dialog { .. } | Kind::Cover => None,
        }
    }
}

/// Something open over the window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LayerId(u64);

impl LayerId {
    pub fn close(self, window: &mut Window, cx: &mut App) {
        if let Some(overlays) = overlays(window, cx) {
            overlays.update(cx, |this, cx| this.close(self.0, window, cx));
        }
    }

    pub fn is_open(self, window: &Window, cx: &App) -> bool {
        overlays(window, cx)
            .is_some_and(|this| this.read(cx).open().any(|layer| layer.id == self.0))
    }
}

/// Whether anything is open over the window. A system webview always sits on top of what is drawn
/// here, so it has to hide meanwhile: observe this global.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct OverlayOpen(pub bool);

impl Global for OverlayOpen {}

/// What is over the window, as last painted: for a system webview, which can leave gaps in itself
/// where something is in front.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OnScreen {
    /// Every popover and menu, those opened from other menus too, until each has faded out.
    pub popovers: Vec<Bounds<Pixels>>,
    /// A dialog, or something that fills the window, is open, so all of it is covered.
    pub covered: bool,
}

pub fn overlays_on_screen(window: &Window, cx: &App) -> OnScreen {
    let mut out = OnScreen::default();
    let Some(overlays) = overlays(window, cx) else {
        return out;
    };
    for layer in &overlays.read(cx).layers {
        match layer.kind {
            Kind::Popover { .. } => out.popovers.push(layer.bounds.get()),
            Kind::Dialog { .. } | Kind::Cover => out.covered = true,
        }
    }
    // One that has only just opened hasn't been painted, so it has no size yet.
    out.popovers.retain(|bounds| !bounds.is_empty());
    out
}

/// Whether the pointer is on the shade round a dialog, so whatever it was resting on is underneath
/// and has nothing to say.
pub(crate) fn pointer_on_shade(window: &Window, cx: &App) -> bool {
    let Some(overlays) = overlays(window, cx) else {
        return false;
    };
    let overlays = overlays.read(cx);
    let at = window.mouse_position();
    for layer in overlays.open().rev() {
        // One that has only just opened hasn't been painted, and nothing in it is under anything.
        if layer.bounds.get().contains(&at) {
            return false;
        }
        if matches!(layer.kind, Kind::Dialog { .. }) {
            return !overlays.toasts.read(cx).covers(at);
        }
    }
    false
}

/// The window's overlays, kept by its root.
pub(crate) struct Overlays {
    layers: Vec<Layer>,
    next: u64,
    toasts: Entity<Toasts>,
    _subscriptions: [Subscription; 2],
}

pub(crate) fn init(cx: &mut App) {
    cx.set_global(OverlayOpen::default());
    crate::toast::init(cx);
    Root::register_plugin(cx, Overlays::new);
}

fn overlays(window: &Window, cx: &App) -> Option<Entity<Overlays>> {
    window.root::<Root>().flatten()?.read(cx).plugin::<Overlays>()
}

/// Opens `view` at `place` with the keyboard in it. It closes on Escape, on a press outside, and
/// when the view emits `DismissEvent`. Opening from a spot that already has something open closes
/// that instead, so a button can always just call this.
pub fn open_popover<V: ManagedView>(
    place: impl Into<Place>,
    view: Entity<V>,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    popover(place.into(), view, Hold::Focused, window, cx)
}

/// The same without the popover's own background, edge and shadow, for a view that draws them.
pub fn open_bare_popover<V: ManagedView>(
    place: impl Into<Place>,
    view: Entity<V>,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    popover(place.into(), view, Hold::Bare, window, cx)
}

/// The same, but the keyboard stays where it is: for suggestions that follow what's being typed.
/// Whoever has the keyboard passes the arrow keys on, and closes it on Escape.
pub fn open_popover_unfocused<V: ManagedView>(
    place: impl Into<Place>,
    view: Entity<V>,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    popover(place.into(), view, Hold::Unfocused, window, cx)
}

#[derive(PartialEq)]
pub(crate) enum Hold {
    Focused,
    Bare,
    Unfocused,
    /// A menu: the press that closes it does nothing else.
    Menu,
}

pub(crate) fn popover<V: ManagedView>(
    place: Place,
    view: Entity<V>,
    hold: Hold,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    let Some(overlays) = overlays(window, cx) else {
        return LayerId(0);
    };
    if let Some(spot) = place.spot().filter(|spot| spot.is_open()).cloned() {
        overlays.update(cx, |this, cx| {
            let open = this.open().find(|layer| layer.spot().is_some_and(|s| s.is(&spot)));
            if let Some(id) = open.map(|layer| layer.id) {
                this.close(id, window, cx);
            }
        });
        return LayerId(0);
    }
    if let Some(spot) = place.spot() {
        spot.0.1.set(true);
    }
    let focused = hold != Hold::Unfocused;
    let kind =
        Kind::Popover { place, greedy: hold == Hold::Menu, bare: hold == Hold::Bare, focused };
    overlays.update(cx, |this, cx| this.add(kind, view, focused, window, cx))
}

/// Moves an open popover, as the caret it hangs off moves.
pub fn move_popover(layer: LayerId, to: Place, window: &mut Window, cx: &mut App) {
    let Some(overlays) = overlays(window, cx) else {
        return;
    };
    overlays.update(cx, |this, cx| {
        let layer = this.layers.iter_mut().find(|have| have.id == layer.0);
        if let Some(Layer { kind: Kind::Popover { place, .. }, .. }) = layer {
            *place = to;
            cx.notify();
        }
    });
}

/// Opens `view` in the middle of the window, over everything. Draw a
/// [`DialogFrame`](crate::DialogFrame) in it.
pub fn open_dialog<V: ManagedView>(
    view: Entity<V>,
    width: Pixels,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    let Some(overlays) = overlays(window, cx) else {
        return LayerId(0);
    };
    let kind = Kind::Dialog { width, top: None };
    overlays.update(cx, |this, cx| this.add(kind, view, true, window, cx))
}

/// The same with its top held at a share of the window's height, for one that changes height as
/// it's used, like Quick find.
pub fn open_dialog_at<V: ManagedView>(
    view: Entity<V>,
    width: Pixels,
    top: f32,
    window: &mut Window,
    cx: &mut App,
) -> LayerId {
    let Some(overlays) = overlays(window, cx) else {
        return LayerId(0);
    };
    let kind = Kind::Dialog { width, top: Some(top) };
    overlays.update(cx, |this, cx| this.add(kind, view, true, window, cx))
}

/// Fills the window with `view`, over the title bar, dialogs and toasts. Nothing closes it but the
/// view's `DismissEvent` or [`LayerId::close`], and it comes and goes as the view draws it.
pub fn open_cover<V: ManagedView>(view: Entity<V>, window: &mut Window, cx: &mut App) -> LayerId {
    let Some(overlays) = overlays(window, cx) else {
        return LayerId(0);
    };
    overlays.update(cx, |this, cx| this.add(Kind::Cover, view, true, window, cx))
}

/// Closes whatever is on top, as Escape does.
pub fn close_top(window: &mut Window, cx: &mut App) {
    if let Some(overlays) = overlays(window, cx) {
        overlays.update(cx, |this, cx| {
            let last = this.open().last().map(|layer| layer.id);
            if let Some(id) = last {
                this.close(id, window, cx);
            }
        });
    }
}

/// Closes everything, for when what's behind has gone: signing out, changing workspace.
pub fn close_all(window: &mut Window, cx: &mut App) {
    if let Some(overlays) = overlays(window, cx) {
        overlays.update(cx, |this, cx| {
            let first = this.open().next().map(|layer| layer.id);
            if let Some(id) = first {
                this.close(id, window, cx);
            }
        });
    }
}

impl RootPlugin for Overlays {
    fn has_open_layers(&self, _: &App) -> bool {
        !self.layers.is_empty()
    }
}

impl Overlays {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let toasts = Toasts::global(cx);
        let subscriptions = [
            cx.observe(&toasts, |_, _, cx| cx.notify()),
            // Nobody reads a toast in a window they're not looking at: its clock waits.
            cx.observe_window_activation(window, |this, window, cx| {
                let active = window.is_window_active();
                this.toasts.update(cx, |toasts, cx| toasts.hold_all(!active, cx));
            }),
        ];
        Self { layers: Vec::new(), next: 1, toasts, _subscriptions: subscriptions }
    }

    fn open(&self) -> impl DoubleEndedIterator<Item = &Layer> {
        self.layers.iter().filter(|layer| !layer.leaving)
    }

    fn add<V: ManagedView>(
        &mut self,
        kind: Kind,
        view: Entity<V>,
        take_focus: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> LayerId {
        let id = self.next;
        self.next += 1;
        let focus = view.read(cx).focus_handle(cx);
        let finished =
            cx.subscribe_in(&view, window, move |this, _, _: &DismissEvent, window, cx| {
                this.close(id, window, cx);
            });
        let before = window.focused(cx);
        self.layers.push(Layer {
            id,
            kind,
            view: view.into(),
            around: cx.focus_handle(),
            before: before.filter(|_| take_focus),
            bounds: Rc::default(),
            leaving: false,
            _finished: finished,
        });
        if take_focus && !focus.contains_focused(window, cx) {
            window.focus(&focus, cx);
        }
        self.changed(window, cx);
        LayerId(id)
    }

    /// Closes a layer and whatever was opened from it.
    fn close(&mut self, id: u64, window: &mut Window, cx: &mut Context<Self>) {
        let Some(from) = self.layers.iter().position(|layer| layer.id == id && !layer.leaving)
        else {
            return;
        };
        let mut before = None;
        for layer in self.layers[from..].iter_mut().rev().filter(|layer| !layer.leaving) {
            layer.leaving = true;
            if let Some(spot) = layer.spot() {
                spot.0.1.set(false);
            }
            let has_focus = layer.around.contains_focused(window, cx);
            // What had the keyboard inside may have gone with a change of what's drawn.
            if has_focus || window.focused(cx).is_none() || before.is_some() {
                before = layer.before.take().or(before);
            }
        }
        if let Some(before) = before {
            window.focus(&before, cx);
        }
        let cover = matches!(self.layers[from].kind, Kind::Cover);
        let still = cover || cx.reduce_motion();
        let lasting = if still { Default::default() } else { motion::MODAL_OUT };
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(lasting).await;
            let _ = this.update(cx, |this, cx| {
                this.layers.retain(|layer| layer.id < id || !layer.leaving);
                cx.notify();
            });
        })
        .detach();
        self.changed(window, cx);
    }

    fn changed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let open = OverlayOpen(self.open().next().is_some());
        if *cx.global::<OverlayOpen>() != open {
            cx.set_global(open);
        }
        // Buttons light up while what they open is open.
        window.refresh();
        cx.notify();
    }

    /// A press anywhere, before anything else hears of it. True if it goes no further.
    fn pressed(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let covered = self.open().next_back().is_some_and(|top| matches!(top.kind, Kind::Cover));
        if covered || self.toasts.read(cx).covers(event.position) {
            return false;
        }
        let landed = self.open().rev().find(|l| l.bounds.get().contains(&event.position));
        // A menu looks after the ones opened from it.
        if matches!(landed, Some(Layer { kind: Kind::Popover { greedy: true, .. }, .. })) {
            return false;
        }
        let landed = landed.map(|layer| layer.id);
        let (mut swallow, mut closed) = (false, false);
        // From the top down.
        let open: Vec<_> = self
            .open()
            .map(|layer| {
                let own = layer.spot().is_some_and(|s| s.bounds().contains(&event.position));
                let greedy = match layer.kind {
                    Kind::Popover { greedy, .. } => Some(greedy),
                    Kind::Dialog { .. } | Kind::Cover => None,
                };
                (layer.id, greedy, own)
            })
            .collect();
        for (id, greedy, own) in open.into_iter().rev() {
            if Some(id) == landed {
                break;
            }
            let Some(greedy) = greedy else {
                // A press that closed a menu in it isn't about the dialog.
                if !closed {
                    self.close(id, window, cx);
                }
                return true;
            };
            let left = event.button == MouseButton::Left;
            swallow |= own || greedy && left && landed.is_none();
            self.close(id, window, cx);
            closed = true;
        }
        swallow
    }

    fn layer(
        &self,
        ix: usize,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let layer = &self.layers[ix];
        let (id, leaving) = (layer.id, layer.leaving);
        let bounds = layer.bounds.clone();
        let theme = cx.theme();
        if let Kind::Cover = layer.kind {
            let size = window.viewport_size();
            let whole = div()
                .id(("cover", id))
                .absolute()
                .top_0()
                .left_0()
                .w(size.width)
                .h(size.height)
                .occlude()
                .font_family(theme.sans())
                .text_size(px(14.))
                .line_height(px(21.))
                .text_color(theme.text_primary)
                .child(layer.view.clone())
                .focus_trap(("cover", id), &layer.around);
            return deferred(whole).with_priority(PRIORITY * 3 + ix);
        }
        let surface = div()
            .on_key_down(cx.listener(move |this, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key == "escape" && !event.keystroke.modifiers.modified() {
                    this.close(id, window, cx);
                    cx.stop_propagation();
                }
            }))
            .occlude()
            .flex()
            .flex_col()
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(21.))
            .text_color(theme.text_primary);
        // Outside what scrolls, or it would scroll with it.
        let mark = canvas(move |at, _, _| bounds.set(at), |_, (), _, _| {}).absolute().inset_0();
        let layer_view = layer.view.clone();
        let drawn = match &layer.kind {
            Kind::Popover { place, bare, focused, .. } => {
                let (corner, anchor) = place.corners();
                let (x, y) = place.slide();
                let surface = surface
                    .id(("popover", id))
                    .max_h(place.room(window))
                    .max_w(window.viewport_size().width - px(16.))
                    .when(!bare, |this| {
                        this.overflow_y_scroll()
                            .rounded(px(8.))
                            .bg(theme.bg_primary)
                            .shadow(theme.shadow_popover.clone())
                    })
                    .child(layer_view);
                let surface = if *focused {
                    surface.focus_trap(("popover", id), &layer.around).into_any_element()
                } else {
                    surface.into_any_element()
                };
                let moving = div().relative().child(mark).child(surface);
                let moving = if leaving {
                    arrive(
                        moving,
                        ("popover-out", id),
                        motion::POP_OUT,
                        ease_exit,
                        |this, t| this.opacity(1. - t),
                        cx,
                    )
                } else {
                    arrive(
                        moving,
                        ("popover-in", id),
                        motion::POP_IN,
                        ease_out,
                        move |this, t| this.opacity(t).left(px(x * (1. - t))).top(px(y * (1. - t))),
                        cx,
                    )
                };
                anchored()
                    .attach(place.bounds(), corner)
                    .anchor(anchor)
                    .offset(place.offset())
                    .snap_to_window_with_margin(MARGIN)
                    .child(moving)
                    .into_any_element()
            }
            Kind::Dialog { width, top } => {
                let size = window.viewport_size();
                let panel = surface
                    .id(("dialog", id))
                    .role(Role::Dialog)
                    .w((*width).min(size.width - px(32.)))
                    .max_h(size.height * top.map_or(0.85, |top| 0.94 - top))
                    .overflow_hidden()
                    .rounded(px(12.))
                    .bg(theme.bg_primary)
                    .shadow(theme.shadow_popover.clone())
                    .child(layer_view)
                    .focus_trap(("dialog", id), &layer.around);
                // Quick find settles down from above; other dialogs rise.
                let from = if top.is_some() { -6. } else { 6. };
                let moving = div().relative().child(mark).child(panel);
                let backdrop = div().absolute().inset_0().bg(theme.bg_overlay);
                let (moving, backdrop) = if leaving {
                    (
                        arrive(
                            moving,
                            ("dialog-out", id),
                            motion::MODAL_OUT,
                            ease_exit,
                            |this, t| this.opacity(1. - t),
                            cx,
                        ),
                        arrive(
                            backdrop,
                            ("backdrop-out", id),
                            motion::MODAL_OUT,
                            ease_exit,
                            |this, t| this.opacity(1. - t),
                            cx,
                        ),
                    )
                } else {
                    let lasting = if top.is_some() { motion::POP_IN } else { motion::MODAL_IN };
                    (
                        arrive(
                            moving,
                            ("dialog-in", id),
                            lasting,
                            ease_out,
                            move |this, t| this.opacity(t).top(px(from * (1. - t))),
                            cx,
                        ),
                        motion::fade_in(backdrop, ("backdrop-in", id), cx),
                    )
                };
                div()
                    .absolute()
                    .top_0()
                    .left_0()
                    .w(size.width)
                    .h(size.height)
                    .flex()
                    .justify_center()
                    .when(!leaving, |this| this.occlude())
                    .map(|this| match top {
                        Some(share) => this.items_start().pt(size.height * *share),
                        None => this.items_center(),
                    })
                    .child(backdrop)
                    .child(moving)
                    .into_any_element()
            }
            Kind::Cover => unreachable!("drawn above"),
        };
        deferred(drawn).with_priority(PRIORITY + ix)
    }
}

impl Render for Overlays {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let this = cx.weak_entity();
        let listening = self.open().next().is_some();
        let toasts = self.toasts.clone();
        let some_toasts = !toasts.read(cx).is_empty();
        div()
            .absolute()
            .inset_0()
            .when(listening, |parent| {
                parent.child(
                    canvas(
                        |_, _, _| {},
                        move |_, (), window, _| {
                            window.on_mouse_event(
                                move |event: &MouseDownEvent, phase, window, cx| {
                                    if phase != DispatchPhase::Capture {
                                        return;
                                    }
                                    let swallow =
                                        this.update(cx, |this, cx| this.pressed(event, window, cx));
                                    if swallow.unwrap_or(false) {
                                        window.prevent_default();
                                        cx.stop_propagation();
                                    }
                                },
                            );
                        },
                    )
                    .size_0(),
                )
            })
            .children(
                (0..self.layers.len()).map(|ix| self.layer(ix, window, cx)).collect::<Vec<_>>(),
            )
            .when(some_toasts, |this| this.child(deferred(toasts).with_priority(PRIORITY * 2)))
            .h(relative(1.))
    }
}
