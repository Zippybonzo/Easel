//! Short messages at the foot of the window: `Toast::new("Link copied").show(cx)`.

use crate::motion::{self, arrive, ease_exit, ease_in_out, ease_out};
use crate::{ActiveTheme, IconName, icon, shortcut};
use gpui_kit::{
    App, AppContext, AsyncApp, Bounds, Context, Entity, FontWeight, Global, InteractiveElement,
    IntoElement, KeyBinding, ParentElement, Pixels, Point, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, actions, canvas, div,
    prelude::FluentBuilder, px,
};
use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

actions!(easel, [TakeBack]);

/// The most on screen at once; a newer one pushes the oldest out.
const MOST: usize = 3;

type Action = Rc<dyn Fn(&mut Window, &mut App)>;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Tone {
    #[default]
    Plain,
    Success,
    Warning,
    Error,
}

/// It needs only an `App`, so it can be shown when a request comes back, wherever that is.
#[must_use = "a toast appears when it's shown"]
#[derive(Clone)]
pub struct Toast {
    message: SharedString,
    tone: Tone,
    action: Option<(SharedString, Action)>,
}

impl Toast {
    /// Where toasts are now. They don't count as [`OverlayOpen`](crate::OverlayOpen), so a system
    /// webview has to keep out of their way.
    pub fn on_screen(cx: &App) -> Vec<Bounds<Pixels>> {
        let toasts = Toasts::global(cx).read(cx);
        let there = toasts.list.iter().filter(|shown| !shown.leaving);
        there.map(|shown| shown.bounds.get()).filter(|bounds| !bounds.is_empty()).collect()
    }

    /// Calls `changed` when one comes or goes. A new one's place is known a frame later.
    pub fn observe(cx: &mut App, mut changed: impl FnMut(&mut App) + 'static) -> Subscription {
        cx.observe(&Toasts::global(cx), move |_, cx| changed(cx))
    }

    pub fn new(message: impl Into<SharedString>) -> Self {
        Self { message: message.into(), tone: Tone::Plain, action: None }
    }

    pub fn success(mut self) -> Self {
        self.tone = Tone::Success;
        self
    }

    pub fn warning(mut self) -> Self {
        self.tone = Tone::Warning;
        self
    }

    pub fn error(mut self) -> Self {
        self.tone = Tone::Error;
        self
    }

    /// One button. Called "Undo", it also answers to the undo shortcut outside a text field.
    pub fn action(
        mut self,
        label: impl Into<SharedString>,
        run: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        self.action = Some((label.into(), Rc::new(run)));
        self
    }

    pub fn show(self, cx: &mut App) {
        Toasts::global(cx).update(cx, |toasts, cx| toasts.push(self, cx));
    }

    fn undoes(&self) -> bool {
        self.action.as_ref().is_some_and(|(label, _)| label.as_ref() == "Undo")
    }

    /// Long enough to read, and longer for what went wrong or can be taken back.
    fn lasting(&self) -> Duration {
        let reading = (self.message.chars().count().saturating_sub(40) as u64 * 45).min(4000);
        Duration::from_millis(match (&self.action, self.tone) {
            (Some(_), _) if self.undoes() => 8000,
            (Some(_), _) => 7000,
            (_, Tone::Error) => 5500 + reading,
            (_, Tone::Warning) => 4500 + reading,
            _ => 2500 + reading,
        })
    }
}

struct Shown {
    id: u64,
    toast: Toast,
    left: Duration,
    since: Option<Instant>,
    timer: Task<()>,
    leaving: bool,
    bounds: Rc<Cell<Bounds<Pixels>>>,
}

pub(crate) struct Toasts {
    list: Vec<Shown>,
    next: u64,
    /// The window's in the background, so nothing's clock runs.
    away: bool,
}

struct Current(Entity<Toasts>);
impl Global for Current {}

pub(crate) fn init(cx: &mut App) {
    let toasts = cx.new(|_| Toasts { list: Vec::new(), next: 0, away: false });
    cx.set_global(Current(toasts));
    cx.bind_keys([KeyBinding::new(crate::keys("mod-z"), TakeBack, None)]);
    // Whatever has the keyboard hears it first: an editor undoes its own typing.
    cx.on_action(|_: &TakeBack, cx| {
        let toasts = Toasts::global(cx);
        let window = cx
            .active_window()
            .or_else(|| cx.windows().first().copied())
            .filter(|_| toasts.read(cx).can_take_back());
        match window {
            Some(window) => cx.defer(move |cx| {
                let _ = window.update(cx, |_, window, cx| {
                    toasts.update(cx, |toasts, cx| toasts.take_back(window, cx));
                });
            }),
            None => cx.propagate(),
        }
    });
}

impl Toasts {
    pub(crate) fn global(cx: &App) -> Entity<Self> {
        cx.global::<Current>().0.clone()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.list.is_empty()
    }

    pub(crate) fn covers(&self, point: Point<Pixels>) -> bool {
        self.list.iter().any(|shown| !shown.leaving && shown.bounds.get().contains(&point))
    }

    pub(crate) fn can_take_back(&self) -> bool {
        self.list.iter().any(|shown| !shown.leaving && shown.toast.undoes())
    }

    /// Runs the newest Undo, so taking something back never means chasing the toast.
    pub(crate) fn take_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let newest = self.list.iter().rev().find(|shown| !shown.leaving && shown.toast.undoes());
        if let Some(id) = newest.map(|shown| shown.id) {
            self.act(id, window, cx);
        }
    }

    fn push(&mut self, toast: Toast, cx: &mut Context<Self>) {
        // The same thing said again is one toast whose clock starts over, not a stack.
        let same = self.list.iter_mut().find(|shown| {
            !shown.leaving && shown.toast.message == toast.message && shown.toast.tone == toast.tone
        });
        let left = toast.lasting();
        let id = match same {
            Some(shown) => {
                (shown.toast, shown.left, shown.since) = (toast, left, None);
                shown.id
            }
            None => {
                self.next += 1;
                self.list.push(Shown {
                    id: self.next,
                    toast,
                    left,
                    since: None,
                    timer: Task::ready(()),
                    leaving: false,
                    bounds: Rc::default(),
                });
                self.next
            }
        };
        let staying = self.list.iter().filter(|shown| !shown.leaving);
        let extra: Vec<_> = staying.map(|shown| shown.id).collect();
        for id in extra.iter().take(extra.len().saturating_sub(MOST)) {
            self.dismiss(*id, cx);
        }
        self.run(id, cx);
        cx.notify();
    }

    fn run(&mut self, id: u64, cx: &mut Context<Self>) {
        if self.away {
            return;
        }
        let Some(shown) = self.list.iter_mut().find(|s| s.id == id && !s.leaving) else {
            return;
        };
        let left = shown.left;
        shown.since = Some(Instant::now());
        shown.timer = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(left).await;
            let _ = this.update(cx, |this, cx| this.dismiss(id, cx));
        });
    }

    fn hold(&mut self, id: u64) {
        if let Some(shown) = self.list.iter_mut().find(|s| s.id == id && !s.leaving)
            && let Some(since) = shown.since.take()
        {
            // Enough left to act on, however late it was caught.
            shown.left = shown.left.saturating_sub(since.elapsed()).max(Duration::from_secs(1));
            shown.timer = Task::ready(());
        }
    }

    pub(crate) fn hold_all(&mut self, away: bool, cx: &mut Context<Self>) {
        self.away = away;
        let ids: Vec<_> = self.list.iter().map(|shown| shown.id).collect();
        for id in ids {
            if away {
                self.hold(id);
            } else {
                self.run(id, cx);
            }
        }
    }

    fn dismiss(&mut self, id: u64, cx: &mut Context<Self>) {
        let Some(shown) = self.list.iter_mut().find(|s| s.id == id && !s.leaving) else {
            return;
        };
        shown.leaving = true;
        shown.timer = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(motion::COLLAPSE).await;
            let _ = this.update(cx, |this, cx| {
                this.list.retain(|shown| shown.id != id);
                cx.notify();
            });
        });
        cx.notify();
    }

    fn act(&mut self, id: u64, window: &mut Window, cx: &mut Context<Self>) {
        let shown = self.list.iter().find(|shown| shown.id == id);
        let action = shown.and_then(|shown| shown.toast.action.as_ref());
        if let Some((_, run)) = action {
            let run = run.clone();
            window.defer(cx, move |window, cx| run(window, cx));
        }
        self.dismiss(id, cx);
    }

    fn card(&self, shown: &Shown, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (id, toast) = (shown.id, &shown.toast);
        let (mark, accent, tint): (IconName, _, _) = match toast.tone {
            Tone::Plain => ("Info", theme.text_secondary, theme.bg_hover),
            Tone::Success => ("CheckCircle2", theme.color_text_green, theme.color_bg_green),
            Tone::Warning => ("TriangleAlert", theme.color_text_orange, theme.color_bg_orange),
            Tone::Error => ("TriangleAlert", theme.color_text_red, theme.color_bg_red),
        };
        let (hover, faint) = (theme.bg_hover, theme.text_tertiary);
        let bounds = shown.bounds.clone();
        div()
            .id(("toast", id))
            .role(Role::Status)
            .aria_label(toast.message.clone())
            .occlude()
            .max_w(px(420.))
            .flex()
            .items_center()
            .gap(px(10.))
            .py(px(8.))
            .pl(px(8.))
            .pr(px(6.))
            .rounded(px(10.))
            .border_1()
            .border_color(theme.border_strong.blend(accent.opacity(0.4)))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .text_size(px(14.))
            .line_height(px(20.))
            .text_color(theme.text_primary)
            .on_hover(cx.listener(move |this, over: &bool, _, cx| {
                if *over {
                    this.hold(id);
                } else {
                    this.run(id, cx);
                }
            }))
            .child(canvas(move |at, _, _| bounds.set(at), |_, (), _, _| {}).absolute().inset_0())
            .child(
                div()
                    .size(px(24.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .bg(tint)
                    .child(icon(mark).size(px(14.)).color(accent)),
            )
            .child(div().min_w_0().py(px(2.)).child(toast.message.clone()))
            .when_some(toast.action.as_ref(), |this, (label, _)| {
                this.child(
                    div()
                        .id("act")
                        .role(Role::Button)
                        .aria_label(label.clone())
                        .flex_none()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .px(px(8.))
                        .py(px(2.))
                        .rounded(px(6.))
                        .cursor_pointer()
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.accent_text)
                        .hover(move |style| style.bg(hover))
                        .child(label.clone())
                        .when(toast.undoes(), |this| {
                            this.child(
                                div()
                                    .text_size(px(12.))
                                    .font_weight(FontWeight::NORMAL)
                                    .text_color(faint)
                                    .child(shortcut("mod+z")),
                            )
                        })
                        .on_click(cx.listener(move |this, _, window, cx| this.act(id, window, cx))),
                )
            })
            .child(
                div()
                    .id("dismiss")
                    .role(Role::Button)
                    .aria_label("Dismiss")
                    .size(px(24.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |style| style.bg(hover))
                    .child(icon("X").size(px(14.)).color(faint))
                    .on_click(cx.listener(move |this, _, _, cx| this.dismiss(id, cx))),
            )
    }
}

impl Render for Toasts {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let size = window.viewport_size();
        let slots: Vec<_> = self
            .list
            .iter()
            .map(|shown| {
                let (id, height) = (shown.id, shown.bounds.get().size.height + px(8.));
                let card = div().relative().pt(px(8.)).child(self.card(shown, cx));
                if shown.leaving {
                    // The ones above settle into its place.
                    let fading = arrive(
                        card,
                        ("toast-out", id),
                        Duration::from_millis(120),
                        ease_exit,
                        |this, t| this.opacity(1. - t).top(px(4. * t)),
                        cx,
                    );
                    arrive(
                        div().child(fading),
                        ("toast-slot", id),
                        motion::COLLAPSE,
                        ease_in_out,
                        move |this, t| this.h(height * (1. - t)),
                        cx,
                    )
                } else {
                    arrive(
                        card,
                        ("toast-in", id),
                        motion::TOAST,
                        ease_out,
                        |this, t| this.opacity(t).top(px(8. * (1. - t))),
                        cx,
                    )
                }
            })
            .collect();
        div()
            .absolute()
            .top_0()
            .left_0()
            .w(size.width)
            .h(size.height)
            .px(px(16.))
            .pb(px(16.))
            .flex()
            .flex_col()
            .items_center()
            .justify_end()
            .children(slots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_long_enough_to_read() {
        let short = Toast::new("Copied");
        assert_eq!(short.lasting().as_millis(), 2500);
        assert_eq!(short.clone().error().lasting().as_millis(), 5500);
        assert_eq!(short.clone().action("Undo", |_, _| {}).lasting().as_millis(), 8000);
        assert_eq!(short.action("Open", |_, _| {}).lasting().as_millis(), 7000);
        assert_eq!(Toast::new("a".repeat(400)).lasting().as_millis(), 6500);
    }
}
