//! The welcome that plays when someone switches over from the older app: the window's edge catches
//! fire, a phoenix rises behind Easel's icon, and it all burns away to the app, which has been
//! loading underneath meanwhile.
//!
//! The fire is a picture worked out afresh for every frame (`flame`) on other threads. GPUI draws
//! the icon and the words over it. Any key or click ends it early.

mod bird;
mod flame;
mod noise;
mod timeline;

use flame::Fire;
use gpui_kit::{
    App, AppContext, BoxShadow, Context, DismissEvent, EventEmitter, FocusHandle, Focusable, Hsla,
    InteractiveElement, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent, ObjectFit,
    ParentElement, Render, RenderImage, Rgba, Role, StatefulInteractiveElement, Styled,
    StyledImage, Transformation, Window, div, hsla, img, linear_color_stop, linear_gradient, point,
    prelude::FluentBuilder, px, size, svg,
};
use std::sync::Arc;
use std::time::{Duration, Instant};
use timeline::{Front, Moment};

const WELCOME_TO: &[u8] = include_bytes!("../../assets/welcome-to.svg");
const PHOENIX: &[u8] = include_bytes!("../../assets/phoenix.svg");
/// The easel alone, tight in its box and drawn a little bolder than the logo is at this size.
const EASEL: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 6.4 40 40" fill="none"><g stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M16.35 35.2l-2.85 7.3M31.65 35.2l2.85 7.3M24 35.2v5.3"/><path d="M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z"/><path d="M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0"/></g><g fill="#000"><ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3"/><ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3"/></g></svg>"##;

/// The most pixels a frame of fire has. It's all soft edges, so more wouldn't look like more.
const PIXELS: f32 = 720_000.0;
/// Frames that take longer than this to work out are made smaller.
const BUDGET: Duration = Duration::from_micros(13_500);
/// How long the plain version, for people who'd rather things didn't move, stays up.
const STILL: f32 = 2.6;

/// Plays the welcome over the whole window. The app carries on underneath.
pub fn rise(window: &mut Window, cx: &mut App) {
    rise_at(1.0, window, cx);
}

/// The same with time slowed to `pace`, to record it on a computer too slow to play it.
#[doc(hidden)]
pub fn rise_at(pace: f32, window: &mut Window, cx: &mut App) {
    let view = cx.new(|cx| Welcome {
        focus: cx.focus_handle(),
        still: cx.reduce_motion(),
        pace,
        began: None,
        skipped: None,
        fire: Some(Box::new(Fire::new(threads()))),
        picture: None,
        shown: 0.0,
        slow: 0,
        detail: 1.0,
    });
    phoenix_ui::open_cover(view, window, cx);
}

/// Leaves room for the app, which is starting at the same moment.
fn threads() -> usize {
    std::thread::available_parallelism().map_or(2, |n| n.get().saturating_sub(1).clamp(1, 8))
}

struct Welcome {
    focus: FocusHandle,
    still: bool,
    pace: f32,
    began: Option<Instant>,
    skipped: Option<f32>,
    /// Here unless a frame is being worked out.
    fire: Option<Box<Fire>>,
    picture: Option<Arc<RenderImage>>,
    /// The moment `picture` shows. The icon and the words keep to it, or they'd run ahead.
    shown: f32,
    slow: u32,
    /// How finely the fire is drawn, from 1 down, by what this computer can keep up with.
    detail: f32,
}

impl EventEmitter<DismissEvent> for Welcome {}

impl Focusable for Welcome {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Welcome {
    fn moment(&self, time: f32) -> Moment {
        Moment { time, skipped: self.skipped }
    }

    /// Seconds in. It starts when it's first asked, which is when it's first drawn.
    fn time(&mut self) -> f32 {
        self.began.get_or_insert_with(Instant::now).elapsed().as_secs_f32() * self.pace
    }

    fn skip(&mut self, cx: &mut Context<Self>) {
        let time = self.time();
        // Once it's on its way out by itself there's nothing to hurry.
        if self.skipped.is_none() && time < timeline::LEAVES + 0.4 {
            self.skipped = Some(time);
            cx.notify();
        }
    }

    /// Starts on the next frame, unless one is still being worked out.
    fn stoke(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(mut fire) = self.fire.take() else {
            return;
        };
        let time = self.time();
        let moment = self.moment(time);
        if moment.done() {
            if let Some(picture) = self.picture.take() {
                cx.drop_image(picture, Some(window));
            }
            cx.emit(DismissEvent);
            return;
        }
        let area = window.viewport_size();
        let area = (f32::from(area.width), f32::from(area.height));
        let most = (PIXELS / (area.0 * area.1)).sqrt().min(window.scale_factor());
        let scale = most * self.detail;
        let since = self.shown;
        let drawn = cx.background_spawn(async move {
            let began = Instant::now();
            let (pixels, width, height) = fire.draw(&moment.scene(since, area), area, scale);
            let picture = image::RgbaImage::from_raw(width, height, pixels)
                .map(|image| Arc::new(RenderImage::new(vec![image::Frame::new(image)])));
            (fire, picture, began.elapsed())
        });
        cx.spawn_in(window, async move |this, cx| {
            let (fire, picture, took) = drawn.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.fire = Some(fire);
                this.shown = time;
                if let Some(old) = std::mem::replace(&mut this.picture, picture) {
                    cx.drop_image(old, Some(window));
                }
                tracing::trace!(us = took.as_micros() as u64, detail = this.detail, "fire");
                this.slow = if took > BUDGET && this.pace == 1.0 { this.slow + 1 } else { 0 };
                if this.slow >= 4 && this.detail > 0.4 {
                    this.slow = 0;
                    this.detail = (this.detail * 0.82).max(0.4);
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Where it's up to when nothing is to move: everything fades in, waits and fades out.
    fn fade(&mut self, window: &mut Window, cx: &mut Context<Self>) -> f32 {
        let time = self.time();
        let end = self.skipped.map_or(STILL, |at| (at + 0.2).min(STILL));
        if time >= end {
            cx.emit(DismissEvent);
        } else {
            window.request_animation_frame();
        }
        (time / 0.25).min((end - time) / 0.2).clamp(0.0, 1.0)
    }

    fn icon(&self, front: Front, area: (f32, f32), side: f32) -> impl IntoElement + use<> {
        let (x, y) = timeline::heart(area);
        let side = side * front.icon_scale;
        let gold = rgb(0xffd9a0);
        let glow = |blur: f32, spread: f32, color: Hsla| BoxShadow {
            color,
            offset: point(px(0.), px(0.)),
            blur_radius: px(blur),
            spread_radius: px(spread),
            inset: false,
        };
        let radius = px(side * 0.23);
        let heat = front.icon_heat;
        div()
            .absolute()
            .left(px(x - side / 2.))
            .top(px(y - side / 2. + front.icon_y))
            .size(px(side))
            .opacity(front.icon)
            .rounded(radius)
            .border_1()
            .border_color(gold)
            .bg(linear_gradient(
                180.,
                linear_color_stop(rgb(0xe5301c), 0.15),
                linear_color_stop(rgb(0xff8a1f), 1.),
            ))
            .shadow(vec![
                glow(10. + 14. * heat, 1. + 3. * heat, hsla(0.09, 1., 0.62, 0.75)),
                glow(44. + 40. * heat, 4. + 12. * heat, hsla(0.03, 1., 0.5, 0.55)),
            ])
            .child(
                svg()
                    .data(EASEL)
                    .absolute()
                    .inset_0()
                    .size_full()
                    .text_color(gpui_kit::white())
                    .with_transformation(Transformation::scale(size(0.74, 0.74))),
            )
            // Fresh from the fire, it's too bright to make out.
            .when(heat > 0.01, |this| {
                this.child(
                    div().absolute().inset_0().rounded(radius).bg(rgb(0xfff3d6)).opacity(heat),
                )
            })
    }

    fn words(&self, front: Front, area: (f32, f32)) -> impl IntoElement + use<> {
        let (_, y) = timeline::words(area);
        let em = timeline::size(area) * 0.152;
        let line = |data: &'static [u8], width: f32| {
            svg().data(data).h(px(em)).w(px(em * width / 100.)).text_color(gpui_kit::white())
        };
        div()
            .absolute()
            .left_0()
            .right_0()
            .top(px(y - em + front.words_y))
            .flex()
            .flex_col()
            .items_center()
            .opacity(front.words)
            .child(line(WELCOME_TO, 555.2))
            .child(line(PHOENIX, 374.9).mt(px(em * -0.08)))
    }
}

impl Render for Welcome {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let area = window.viewport_size();
        let area = (f32::from(area.width), f32::from(area.height));
        let side = timeline::size(area) * 0.31;
        let (front, still) = if self.still {
            (Front { icon: 1., icon_scale: 1., words: 1., ..Front::NONE }, self.fade(window, cx))
        } else {
            self.stoke(window, cx);
            window.request_animation_frame();
            (self.moment(self.shown).front(area), 1.)
        };
        div()
            .id("welcome")
            .role(Role::Dialog)
            .aria_label("Welcome to Phoenix")
            .track_focus(&self.focus)
            .size_full()
            .occlude()
            .overflow_hidden()
            .opacity(still)
            .on_key_down(cx.listener(|this, _: &KeyDownEvent, _, cx| {
                this.skip(cx);
                cx.stop_propagation();
            }))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, _, cx| this.skip(cx)),
            )
            .when(self.still, |this| this.bg(rgb(0x120505).opacity(0.955)))
            .children(self.picture.clone().map(|picture| {
                img(picture).absolute().inset_0().size_full().object_fit(ObjectFit::Fill)
            }))
            .when(front.words > 0.001, |this| this.child(self.words(front, area)))
            .when(front.icon > 0.001, |this| this.child(self.icon(front, area, side)))
    }
}

fn rgb(hex: u32) -> Hsla {
    Rgba::from(gpui_kit::rgb(hex)).into()
}
