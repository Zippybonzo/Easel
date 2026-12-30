//! The small editor on its own, in a box like the one a message is written in.
//! `cargo run -p phoenix-editor --example compact`

use gpui_kit::{
    App, AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, Role,
    StatefulInteractiveElement, Styled, Window, WindowBounds, WindowOptions, div, px, size,
};
use phoenix_editor::{Compact, Editor, NoHost, bind_keys};
use phoenix_ui::{ActiveTheme, Assets, Mode, init};
use serde_json::{Value, json};
use std::rc::Rc;

struct Demo {
    editor: Entity<Editor>,
}

impl Render for Demo {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let button = |id: &'static str, label: &'static str| {
            div()
                .id(id)
                .role(Role::Button)
                .px(px(10.))
                .py(px(4.))
                .rounded(px(6.))
                .border_1()
                .border_color(theme.border)
                .cursor_pointer()
                .child(label)
        };
        div()
            .size_full()
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .p(px(24.))
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(div().border_1().border_color(theme.border).p(px(8.)).child(self.editor.clone()))
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .child(button("insert", "Insert").on_click(cx.listener(|this, _, _, cx| {
                        let blocks = json!([{ "type": "quote", "content": "Inserted" }]);
                        this.editor.update(cx, |editor, cx| editor.insert_blocks(&blocks, cx));
                    })))
                    .child(button("print", "Print").on_click(cx.listener(|this, _, _, cx| {
                        println!("{}", this.editor.read(cx).blocks_json());
                    }))),
            )
    }
}

fn main() {
    gpui_kit::application().with_assets(Assets).run(|cx: &mut App| {
        gpui_kit::init(cx);
        init(Mode::Light, cx);
        bind_keys(cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(None, size(px(720.), px(560.)), cx)),
            ..Default::default()
        };
        let opened = gpui_kit::open_window(options, cx, |window, cx| {
            let editor = cx.new(|cx| {
                let compact = Compact { placeholder: "Write your message", blocks: &[] };
                Editor::from_blocks(Rc::new(NoHost), &Value::Null, compact, window, cx)
            });
            cx.new(|_| Demo { editor })
        });
        opened.detach();
    });
}
