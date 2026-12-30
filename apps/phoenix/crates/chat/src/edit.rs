//! Changing a message that's been sent, where it stands.

use crate::body::{Pair, to_display, to_tokens};
use crate::rooms::Rooms;
use gpui_kit::base::input::{Escape, InputEvent, Textarea, TextareaState};
use gpui_kit::{
    AppContext, Context, Entity, EventEmitter, InteractiveElement, IntoElement, ParentElement,
    Render, Styled, Subscription, Window, div, px,
};
use phoenix_ui::{ActiveTheme, SANS};

pub(crate) enum EditEvent {
    Cancel,
    Save(String),
    /// It may be a line taller or shorter.
    Grew,
}

pub(crate) struct EditBox {
    input: Entity<TextareaState>,
    pairs: Vec<Pair>,
    lines: usize,
    _typing: Subscription,
}

impl EventEmitter<EditEvent> for EditBox {}

impl EditBox {
    pub fn new(
        body: &str,
        rooms: Entity<Rooms>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let (text, pairs) = to_display(body, rooms.read(cx));
        let input = cx.new(|cx| {
            let mut input = TextareaState::new(window, cx)
                .auto_grow(1, 14)
                .submit_on_enter(true)
                .default_value(text.clone());
            input.set_selected_range(text.len()..text.len(), cx);
            input.focus(window, cx);
            input
        });
        let typing = cx.subscribe(&input, |this, input, event, cx| match event {
            InputEvent::PressEnter { shift: false, .. } => {
                let text = input.read(cx).value();
                cx.emit(EditEvent::Save(to_tokens(text.trim(), &this.pairs)));
            }
            InputEvent::Change => {
                let lines = input.read(cx).value().len();
                if std::mem::replace(&mut this.lines, lines) != lines {
                    cx.emit(EditEvent::Grew);
                }
            }
            _ => {}
        });
        Self { input, pairs, lines: 0, _typing: typing }
    }
}

impl Render for EditBox {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        div()
            .mt(px(2.))
            .pt(px(8.))
            .px(px(10.))
            .pb(px(6.))
            .rounded(px(8.))
            // Solid, or the ring shows through it.
            .bg(theme.bg_primary.blend(theme.bg_input))
            .shadow(theme.shadow_focus.clone())
            .font_family(SANS)
            .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                cx.stop_propagation();
                cx.emit(EditEvent::Cancel);
            }))
            .child(div().text_size(px(14.)).line_height(px(21.)).child(Textarea::new(&self.input)))
            .child(
                div()
                    .mt(px(4.))
                    .text_size(px(11.))
                    .line_height(px(16.))
                    .text_color(theme.text_tertiary)
                    .child("Escape to cancel · Enter to save"),
            )
    }
}
