//! How things move: the web app's durations and curves (src/ui/tokens.css, "Motion").

use gpui_kit::base::Easing;
use gpui_kit::{Animation, AnimationExt, AnyElement, App, ElementId, IntoElement, Styled, px};
use std::time::Duration;

pub const POP_IN: Duration = Duration::from_millis(110);
pub const POP_OUT: Duration = Duration::from_millis(80);
pub const MODAL_IN: Duration = Duration::from_millis(160);
pub const MODAL_OUT: Duration = Duration::from_millis(100);
pub const FADE: Duration = Duration::from_millis(150);
pub const COLLAPSE: Duration = Duration::from_millis(180);
pub const TOAST: Duration = Duration::from_millis(200);
pub const PANEL: Duration = Duration::from_millis(200);
pub const SIDEBAR: Duration = Duration::from_millis(240);

thread_local! {
    static OUT: Easing = curve(0.2, 0., 0., 1.);
    static EXIT: Easing = curve(0., 0., 0.58, 1.);
    static SPATIAL: Easing = curve(0.32, 0.72, 0., 1.);
    static IN_OUT: Easing = curve(0.4, 0., 0.2, 1.);
}

fn curve(x1: f32, y1: f32, x2: f32, y2: f32) -> Easing {
    Easing::cubic_bezier(x1, y1, x2, y2).unwrap_or(Easing::Linear)
}

/// For what arrives. Most things.
pub fn ease_out(t: f32) -> f32 {
    OUT.with(|curve| curve.sample(t))
}

/// For what leaves.
pub fn ease_exit(t: f32) -> f32 {
    EXIT.with(|curve| curve.sample(t))
}

/// For what crosses the window: the sidebar, a panel.
pub fn ease_spatial(t: f32) -> f32 {
    SPATIAL.with(|curve| curve.sample(t))
}

/// For what changes size in place.
pub fn ease_in_out(t: f32) -> f32 {
    IN_OUT.with(|curve| curve.sample(t))
}

/// Plays once when `id` first appears: `draw` gets how far along it is, from 0 to 1. Ends at 1 at
/// once when the system asks for less motion.
pub fn arrive<E: IntoElement + 'static>(
    element: E,
    id: impl Into<ElementId>,
    lasting: Duration,
    easing: fn(f32) -> f32,
    draw: impl Fn(E, f32) -> E + 'static,
    cx: &App,
) -> AnyElement {
    if cx.reduce_motion() {
        return draw(element, 1.).into_any_element();
    }
    element.with_animation(id, Animation::new(lasting).with_easing(easing), draw).into_any_element()
}

/// Fades in where it stands, so a list that replaces its skeleton doesn't pop.
pub fn fade_in<E: IntoElement + Styled + 'static>(
    element: E,
    id: impl Into<ElementId>,
    cx: &App,
) -> AnyElement {
    arrive(element, id, FADE, ease_out, |this, t| this.opacity(t), cx)
}

/// Rises a few pixels as it fades in.
pub fn rise_in<E: IntoElement + Styled + 'static>(
    element: E,
    id: impl Into<ElementId>,
    cx: &App,
) -> AnyElement {
    arrive(element, id, FADE, ease_out, |this, t| this.opacity(t).top(px(6. * (1. - t))), cx)
}
