//! What the sections that hold server data share: asking, sending, and saying how it went.

use gpui_kit::{AnyElement, App, Context, IntoElement, ParentElement, Styled, Window, div, px};
use phoenix_client::{Error, Method};
use phoenix_core::store;
use phoenix_ui::{Button, EmptyState, Spinner, Toast};
use serde::de::DeserializeOwned;
use serde_json::Value;

/// Reads `path` and hands the answer to `done`, which also redraws.
pub fn get<V: 'static, T: DeserializeOwned + Send + 'static>(
    path: &str,
    cx: &mut Context<V>,
    done: impl FnOnce(&mut V, Result<T, Error>, &mut Context<V>) + 'static,
) {
    let reply = store(cx).read(cx).client.get::<T>(path);
    cx.spawn(async move |this, cx| {
        let answer = reply.await;
        let _ = this.update(cx, |this, cx| {
            done(this, answer, cx);
            cx.notify();
        });
    })
    .detach();
}

/// Sends a change. A refusal is said in the server's words; `done` hears either way.
pub fn send<V: 'static>(
    method: Method,
    path: &str,
    body: Value,
    cx: &mut Context<V>,
    done: impl FnOnce(&mut V, Option<Value>, &mut Context<V>) + 'static,
) {
    let reply = store(cx).read(cx).client.send::<Value>(method, path, &body);
    cx.spawn(async move |this, cx| {
        let answer = reply.await;
        let _ = this.update(cx, |this, cx| {
            let answer =
                answer.map_err(|error| Toast::new(error.to_string()).error().show(cx)).ok();
            done(this, answer, cx);
            cx.notify();
        });
    })
    .detach();
}

pub fn saved(what: &'static str, cx: &mut App) {
    Toast::new(what).success().show(cx);
}

/// In place of a section that hasn't arrived.
pub fn waiting<V: 'static>(
    failed: bool,
    cx: &mut Context<V>,
    again: fn(&mut V, &mut Window, &mut Context<V>),
) -> AnyElement {
    if failed {
        EmptyState::new("Couldn’t load this")
            .icon("WifiOff")
            .action(
                Button::new("again", "Try again")
                    .on_click(cx.listener(move |this, _, window, cx| again(this, window, cx))),
            )
            .into_any_element()
    } else {
        div().flex().justify_center().py(px(40.)).child(Spinner::new(px(18.))).into_any_element()
    }
}

/// A section's rows, one under another.
pub fn column(rows: Vec<AnyElement>) -> impl IntoElement {
    div().flex().flex_col().children(rows)
}
