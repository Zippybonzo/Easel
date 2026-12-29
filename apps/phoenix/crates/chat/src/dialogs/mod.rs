//! Dialogs for starting, finding and running conversations.

mod agents;
mod automations;
mod background;
mod browse;
mod categories;
mod gates;
mod people;
mod play;
mod rankings;
mod settings;
mod start;

use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, AsyncApp, Context, Entity, FocusHandle, FontWeight, InteractiveElement,
    IntoElement, ParentElement, SharedString, Styled, Window, div, px,
};
use phoenix_client::Reply;
use phoenix_ui::{ActiveTheme, Toast, open_dialog as show};
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChatDialog {
    /// Pick people for a DM or a group.
    NewMessage,
    NewChannel,
    /// The same, starting under this category.
    NewChannelIn(Arc<str>),
    /// Every channel there is to join.
    Browse,
    /// Adding, renaming and ordering the headings channels sit under.
    Categories,
    ChessRankings,
}

pub fn open_dialog(dialog: ChatDialog, window: &mut Window, cx: &mut App) {
    match dialog {
        ChatDialog::NewMessage => {
            let view = cx.new(|cx| start::NewMessage::new(window, cx));
            show(view, px(480.), window, cx);
        }
        ChatDialog::NewChannel => {
            let view = cx.new(|cx| start::NewChannel::new(None, window, cx));
            show(view, px(520.), window, cx);
        }
        ChatDialog::NewChannelIn(category) => {
            let view = cx.new(|cx| start::NewChannel::new(Some(category), window, cx));
            show(view, px(520.), window, cx);
        }
        ChatDialog::Browse => {
            let view = cx.new(|cx| browse::Browse::new(window, cx));
            show(view, px(640.), window, cx);
        }
        ChatDialog::Categories => {
            let view = cx.new(|cx| categories::Categories::new(window, cx));
            show(view, px(480.), window, cx);
        }
        ChatDialog::ChessRankings => {
            let view = cx.new(rankings::Rankings::new);
            show(view, px(520.), window, cx);
        }
    }
}

/// What can be opened about one conversation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoomDialog {
    /// Its name and rules, how much it says, and the way out.
    Settings,
    People,
    Background,
    Automations,
    Agents,
    /// Challenging someone in it to a game.
    Chess,
}

pub fn open_room_dialog(dialog: RoomDialog, room: &Arc<str>, window: &mut Window, cx: &mut App) {
    let rooms = crate::rooms(cx);
    let Some(room) = rooms.read(cx).room(room).cloned() else {
        return;
    };
    match dialog {
        RoomDialog::Settings => {
            let view = cx.new(|cx| settings::Settings::new(room, window, cx));
            show(view, px(520.), window, cx);
        }
        RoomDialog::People => {
            let view = cx.new(|cx| start::AddPeople::new(room, window, cx));
            show(view, px(480.), window, cx);
        }
        RoomDialog::Background => {
            let view = cx.new(|cx| background::Background::new(room, window, cx));
            show(view, px(520.), window, cx);
        }
        RoomDialog::Automations => {
            let view = cx.new(|cx| automations::Automations::new(room, window, cx));
            show(view, px(560.), window, cx);
        }
        RoomDialog::Agents => {
            let view = cx.new(|cx| agents::Agents::new(room, cx));
            show(view, px(480.), window, cx);
        }
        RoomDialog::Chess => {
            let view = cx.new(|cx| play::Play::new(room, cx));
            show(view, px(440.), window, cx);
        }
    }
}

/// Waits for an answer and hands it back, having said what went wrong if there isn't one.
fn answer<V: 'static, T: 'static>(
    reply: Reply<T>,
    cx: &mut Context<V>,
    done: impl FnOnce(&mut V, Option<T>, &mut Context<V>) + 'static,
) {
    cx.spawn(async move |this, cx: &mut AsyncApp| {
        let answer = reply.await;
        let _ = this.update(cx, |this, cx| {
            if let Err(error) = &answer {
                Toast::new(error.to_string()).error().show(cx);
            }
            done(this, answer.ok(), cx);
            cx.notify();
        });
    })
    .detach();
}

/// The same, for a dialog that says what went wrong itself.
fn answer_quietly<V: 'static, T: 'static>(
    reply: Reply<T>,
    cx: &mut Context<V>,
    done: impl FnOnce(&mut V, Option<T>, &mut Context<V>) + 'static,
) {
    cx.spawn(async move |this, cx: &mut AsyncApp| {
        let answer = reply.await.ok();
        let _ = this.update(cx, |this, cx| {
            done(this, answer, cx);
            cx.notify();
        });
    })
    .detach();
}

/// A one-line field that takes no more than `most` characters, and draws its owner again as it
/// changes.
fn field<V: 'static>(
    hint: impl Into<SharedString>,
    value: &str,
    most: usize,
    window: &mut Window,
    cx: &mut Context<V>,
) -> Entity<InputState> {
    let (hint, value) = (hint.into(), value.to_string());
    let input = cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(value));
    cx.subscribe_in(&input, window, move |_, input, event, window, cx| {
        if matches!(event, InputEvent::Change) {
            let text = input.read(cx).value();
            if text.chars().count() > most {
                let text: String = text.chars().take(most).collect();
                input.update(cx, |input, cx| input.set_value(text, window, cx));
            }
            cx.notify();
        }
    })
    .detach();
    input
}

fn text(input: &Entity<InputState>, cx: &App) -> String {
    input.read(cx).value().trim().to_string()
}

/// A field's name, with "(optional)" after it when it can stay empty.
fn label(text: &'static str, optional: bool, cx: &App) -> gpui_kit::Div {
    let faint = cx.theme().text_tertiary;
    let more = optional
        .then(|| div().font_weight(FontWeight::NORMAL).text_color(faint).child("(optional)"));
    div()
        .flex()
        .gap(px(4.))
        .text_size(px(13.))
        .line_height(px(19.5))
        .font_weight(FontWeight::MEDIUM)
        .child(text)
        .children(more)
}

/// A field with its name above.
fn named(name: impl IntoElement, control: impl IntoElement) -> gpui_kit::Div {
    div().flex().flex_col().gap(px(6.)).child(name).child(control)
}

/// Around a dialog that has nothing to type in, so the keyboard has somewhere to be.
fn holds(focus: &FocusHandle) -> gpui_kit::Div {
    div().flex().flex_col().min_h_0().max_h_full().track_focus(focus)
}

/// Small words under a field.
fn small(text: impl Into<SharedString>, cx: &App) -> gpui_kit::Div {
    div()
        .text_size(px(12.))
        .line_height(px(18.))
        .text_color(cx.theme().text_tertiary)
        .child(text.into())
}
