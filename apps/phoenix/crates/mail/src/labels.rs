//! Making, changing and deleting a label.

use crate::desk::Desk;
use crate::types::{Label, LabelInput};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    IntoElement, ParentElement, Render, Styled, Subscription, Window, div, px,
};
use phoenix_ui::{
    Button, ButtonKind, ColorGrid, Confirm, DialogFrame, Switch, TextInput, open_dialog, setting,
};
use reqwest::Method;
use serde_json::{Value, json};
use std::sync::Arc;

struct Editing {
    desk: Entity<Desk>,
    label: Option<Label>,
    color: Arc<str>,
    auto: bool,
    name: Entity<InputState>,
    description: Entity<InputState>,
    _typed: Subscription,
}

impl EventEmitter<DismissEvent> for Editing {}

impl Focusable for Editing {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.focus_handle(cx)
    }
}

impl Editing {
    fn save(&mut self, cx: &mut Context<Self>) {
        let name = self.name.read(cx).value().trim().to_string();
        if name.is_empty() {
            return;
        }
        let description = self.description.read(cx).value().trim().to_string();
        let input = LabelInput {
            name,
            color: self.color.clone(),
            description: Some(description).filter(|words| !words.is_empty()),
            auto: self.auto,
        };
        let (method, path) = match &self.label {
            Some(label) => (Method::PATCH, format!("/api/mail/labels/{}", label.id)),
            None => (Method::POST, "/api/mail/labels".to_string()),
        };
        self.send(method, path, json!(input), "Couldn’t save the label", cx);
    }

    fn send(
        &mut self,
        method: Method,
        path: String,
        body: Value,
        trouble: &'static str,
        cx: &mut Context<Self>,
    ) {
        let mailbox = self.desk.read(cx).mailbox.clone();
        mailbox.update(cx, |mailbox, cx| mailbox.save(method, &path, body, trouble, cx));
        cx.emit(DismissEvent);
    }

    fn delete(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(label) = self.label.clone() else {
            return;
        };
        let desk = self.desk.clone();
        cx.emit(DismissEvent);
        Confirm::new(format!("Delete the label “{}”?", label.name))
            .detail("Emails keep everything but this tag.")
            .action("Delete label")
            .ask(window, cx, move |_, cx| {
                desk.update(cx, |desk, cx| {
                    if desk.label.as_ref() == Some(&label.id) {
                        desk.set_label(None, cx);
                    }
                });
                let path = format!("/api/mail/labels/{}", label.id);
                let mailbox = desk.read(cx).mailbox.clone();
                mailbox.update(cx, |mailbox, cx| {
                    let wrong = "Couldn’t delete the label";
                    mailbox.save(Method::DELETE, &path, json!({}), wrong, cx);
                });
            });
    }
}

impl Render for Editing {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let title = if self.label.is_some() { "Edit label" } else { "New label" };
        let this = cx.entity();
        let colors = ColorGrid::new("label-color", self.color.to_string(), {
            let this = this.clone();
            move |color, _, cx| {
                this.update(cx, |this, cx| {
                    this.color = color.into();
                    cx.notify();
                });
            }
        });
        let auto = Switch::new("auto", "Auto label", self.auto).on_change(move |on, _, cx| {
            this.update(cx, |this, cx| {
                this.auto = on;
                cx.notify();
            });
        });
        let mut frame = DialogFrame::new(title).child(
            div()
                .flex()
                .flex_col()
                .gap(px(12.))
                .child(TextInput::new(&self.name))
                .child(colors)
                .child(setting("Auto label", Some("AI files new mail under it.".into()), auto, cx))
                .child(TextInput::new(&self.description)),
        );
        if self.label.is_some() {
            frame = frame.footer(
                Button::new("delete", "Delete")
                    .kind(ButtonKind::Danger)
                    .small()
                    .on_click(cx.listener(|this, _, window, cx| this.delete(window, cx))),
            );
        }
        frame.footer(
            Button::new("save", "Save")
                .kind(ButtonKind::Primary)
                .small()
                .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
        )
    }
}

pub fn edit(
    desk: &Entity<Desk>,
    label: Option<Label>,
    auto: bool,
    window: &mut Window,
    cx: &mut App,
) {
    let desk = desk.clone();
    let dialog = cx.new(|cx| {
        let had = label.clone().unwrap_or_default();
        let mut field = |value: String, hint: &str, cx: &mut Context<Editing>| {
            let hint = hint.to_string();
            cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(value))
        };
        let name = field(had.name.to_string(), "Label name", cx);
        let about = had.description.as_deref().unwrap_or_default().to_string();
        let description = field(about, "What belongs under it", cx);
        let typed = cx.subscribe(&name, |this: &mut Editing, _, event, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.save(cx);
            }
        });
        Editing {
            desk,
            color: if had.color.is_empty() { "gray".into() } else { had.color.clone() },
            auto: label.as_ref().map_or(auto, |label| label.auto),
            label,
            name,
            description,
            _typed: typed,
        }
    });
    open_dialog(dialog, px(420.), window, cx);
}
