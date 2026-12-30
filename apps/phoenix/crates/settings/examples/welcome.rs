//! The welcome over a stand-in for the app: `cargo run -p phoenix-settings --example welcome`.
//! Click Play to see it again. Add `dark` for the dark theme, `still` for how it looks with motion
//! turned off, or `slow` for a tenth of the speed, to record it.

use gpui_kit::{
    App, AppContext, Context, IntoElement, ParentElement, Render, SharedString, Styled, Window,
    WindowBounds, WindowOptions, div, px, size,
};
use phoenix_ui::{ActiveTheme, Button, Mode};

struct Page;

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let line = |width: f32| div().h(px(12.)).w(px(width)).rounded(px(4.)).bg(theme.bg_hover);
        let lines = |widths: [f32; 9]| widths.map(|width| line(width).mt(px(16.)));
        div()
            .size_full()
            .flex()
            .bg(theme.bg_primary)
            .font_family(theme.sans())
            .text_color(theme.text_primary)
            .child(
                div()
                    .w(px(240.))
                    .h_full()
                    .p(px(16.))
                    .bg(theme.bg_secondary)
                    .children(lines([120., 150., 90., 170., 130., 160., 100., 140., 110.])),
            )
            .child(
                div()
                    .p(px(80.))
                    .child(div().text_size(px(40.)).child(SharedString::from("Getting started")))
                    .children(lines([520., 560., 480., 540., 300., 550., 500., 420., 200.]))
                    .child(div().mt(px(24.)).flex().child(Button::new("play", "Play").on_click(
                        |_, window, cx| {
                            phoenix_settings::rise(window, cx);
                        },
                    ))),
            )
    }
}

fn main() {
    let asked = |name: &str| std::env::args().any(|arg| arg == name);
    let mode = if asked("dark") { Mode::Dark } else { Mode::Light };
    let (still, slow) = (asked("still"), asked("slow"));
    gpui_kit::application().with_assets(phoenix_ui::Assets).run(move |cx: &mut App| {
        gpui_kit::init(cx);
        phoenix_ui::init(mode, cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(None, size(px(1280.), px(860.)), cx)),
            ..Default::default()
        };
        gpui_kit::open_window(options, cx, move |window, cx| {
            window.on_next_frame(move |window, cx| {
                if still {
                    cx.set_reduce_motion(true);
                }
                phoenix_settings::rise_at(if slow { 0.1 } else { 1. }, window, cx);
            });
            cx.new(|_| Page)
        })
        .detach();
    });
}
