//! An email and a site in boxes that scroll, with a menu and a toast to go over them.
//! `cargo build -p phoenix-webview-host --features wry` first on Linux, then
//! `cargo run -p phoenix-webview --example boxes`.

use std::rc::Rc;

use gpui_kit::{
    AppContext, Context, InteractiveElement, IntoElement, ParentElement, Pixels, Render,
    StatefulInteractiveElement, Styled, Window, WindowBounds, WindowOptions, div, px, size,
};
use phoenix_ui::*;
use phoenix_webview::{Content, WebBox, cover};

struct Boxes {
    email: Rc<Content>,
    height: Pixels,
    site: String,
    menu: Spot,
}

impl Render for Boxes {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let this = cx.weak_entity();
        let spot = self.menu.clone();
        let theme = cx.theme();
        div()
            .size_full()
            .relative()
            .flex()
            .flex_col()
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .child(div().h(px(48.)).flex().items_center().gap(px(8.)).px(px(16.)).child(
                Button::new("menu", "Menu").spot(&self.menu).on_click(move |_, window, cx| {
                    Menu::show(&spot, window, cx, |menu| {
                        menu.item("Copy", "Copy", |_, cx| Toast::new("Copied").show(cx))
                            .item("Star", "Favourite", |_, _| {})
                            .item("Trash2", "Delete", |window, cx| {
                                Confirm::new("Delete it?").ask(window, cx, |_, _| {})
                            })
                    });
                }),
            ))
            .child(
                div().id("scroll").flex_1().overflow_y_scroll().child(
                    div()
                        .p(px(24.))
                        .flex()
                        .flex_col()
                        .gap(px(16.))
                        .child("Above")
                        .child(div().h(self.height).child(
                            WebBox::html("email", self.email.clone()).on_height(
                                move |height, _, cx| {
                                    let _ = this.update(cx, |this, cx| {
                                        this.height = height;
                                        cx.notify();
                                    });
                                },
                            ),
                        ))
                        .child("Between")
                        .child(
                            div().h(px(360.)).child(
                                WebBox::url("site", self.site.clone())
                                    .referrer("https://easel.example/"),
                            ),
                        )
                        .child(div().h(px(700.)).child("Below")),
                ),
            )
            .child(
                div()
                    .absolute()
                    .bottom(px(16.))
                    .right(px(16.))
                    .size(px(160.))
                    .p(px(12.))
                    .bg(theme.accent_bg)
                    .child("Floats over")
                    .child(cover("floats")),
            )
    }
}

fn main() {
    gpui_kit::application().with_assets(Assets).run(|cx| {
        gpui_kit::init(cx);
        let dark = std::env::args().any(|arg| arg == "dark");
        init(if dark { Mode::Dark } else { Mode::Light }, cx);
        let lines: String = (1..40)
            .map(|n| format!("<p>Line {n} of a <a href='https://example.com/{n}'>long</a> email.</p>"))
            .collect();
        let email = Rc::new(Content::Html(format!(
            "<!doctype html><style>body{{margin:0;font:15px sans-serif;background:#eef}}</style>{lines}"
        )));
        let site = std::env::var("SITE").unwrap_or("https://example.com/".into());
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(None, size(px(900.), px(700.)), cx)),
            ..Default::default()
        };
        gpui_kit::open_window(options, cx, |_, cx| {
            cx.new(|_| Boxes { email, height: px(80.), site, menu: Spot::default() })
        })
        .detach();
    });
}
