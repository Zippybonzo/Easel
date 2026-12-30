//! The workspace's own settings, for its owners and admins.

use crate::{list, remote};
use gpui_kit::base::input::InputState;
use gpui_kit::{
    AnyElement, App, AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled,
    Window, div, px,
};
use phoenix_client::Method;
use phoenix_core::{Route, StoreEvent, open_in_browser, store};
use phoenix_ui::{Button, ButtonKind, Choice, Select, Switch, TextInput, setting};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::sync::Arc;

#[derive(Deserialize)]
struct Answer {
    workspace: Found,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Found {
    name: String,
    #[serde(default)]
    settings_json: Map<String, Value>,
}

pub struct Workspace {
    name: Entity<InputState>,
    settings: Option<Map<String, Value>>,
    failed: bool,
}

/// Everything here is on unless someone turned it off.
const TOGGLES: [(&str, &str, &str); 4] = [
    ("pageAnalyticsEnabled", "Page analytics", "Record page views and show view counts to members"),
    ("spellcheckEnabled", "Spell check", "Underline spelling and grammar as people write"),
    ("allowAnonymousForms", "Anonymous form responses", "Forms can take answers from anyone"),
    (
        "adminsSeePrivateTeamspaces",
        "Admins can open private teamspaces",
        "Turn off to keep private teamspaces private from admins too",
    ),
];

impl Workspace {
    pub fn new(window: &mut Window, cx: &mut App) -> Entity<Self> {
        let name = cx.new(|cx| InputState::new(window, cx));
        cx.new(|_| Self { name, settings: None, failed: false })
    }

    pub fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.failed = false;
        let handle = window.window_handle();
        remote::get::<Self, Answer>("/api/workspace", cx, move |this, answer, cx| {
            let Ok(Answer { workspace }) = answer else {
                this.failed = this.settings.is_none();
                return;
            };
            if this.settings.is_none() {
                let field = this.name.clone();
                let _ = handle.update(cx, |_, window, cx| {
                    field.update(cx, |state, cx| state.set_value(workspace.name, window, cx));
                });
            }
            this.settings = Some(workspace.settings_json);
        });
    }

    fn change(&mut self, key: &'static str, value: Value, cx: &mut Context<Self>) {
        let Some(settings) = &mut self.settings else { return };
        let before = settings.insert(key.into(), value.clone());
        let body = json!({ "settings": { key: value } });
        remote::send(Method::PATCH, "/api/workspace", body, cx, move |this, done, _| {
            if done.is_none()
                && let Some(settings) = &mut this.settings
            {
                match before {
                    Some(before) => settings.insert(key.into(), before),
                    None => settings.remove(key),
                };
            }
        });
        cx.notify();
    }

    fn rename(&mut self, cx: &mut Context<Self>) {
        let name: Arc<str> = self.name.read(cx).value().trim().into();
        if name.is_empty() {
            return;
        }
        let body = json!({ "name": name.as_ref() });
        remote::send(Method::PATCH, "/api/workspace", body, cx, move |_, done, cx| {
            if done.is_none() {
                return;
            }
            remote::saved("Workspace renamed", cx);
            store(cx).update(cx, |store, cx| {
                store.workspace.name = name.clone();
                let id = store.workspace.id.clone();
                for workspace in store.workspaces.iter_mut().filter(|w| w.id == id) {
                    workspace.name = name.clone();
                }
                cx.emit(StoreEvent::SidebarChanged);
                cx.notify();
            });
        });
    }

    fn toggle(
        &self,
        key: &'static str,
        label: &'static str,
        description: &'static str,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let on = self.on(key);
        let this = cx.weak_entity();
        let switch = Switch::new(key, label, on).on_change(move |on, _, cx| {
            let _ = this.update(cx, |this, cx| this.change(key, on.into(), cx));
        });
        setting(label, Some(description.into()), switch, cx).into_any_element()
    }

    fn on(&self, key: &str) -> bool {
        self.settings.as_ref().and_then(|s| s.get(key)) != Some(&Value::Bool(false))
    }

    fn rows(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let rename = Button::new("rename", "Rename")
            .kind(ButtonKind::Primary)
            .on_click(cx.listener(|this, _, _, cx| this.rename(cx)));
        let mut rows = vec![
            list::heading("Workspace", cx),
            list::field("Name", TextInput::new(&self.name), cx),
            list::actions(vec![rename.into_any_element()]),
            list::heading("Defaults", cx),
        ];
        let settings = self.settings.as_ref();
        let week = settings.and_then(|s| s.get("startWeekOn")).and_then(Value::as_u64);
        let this = cx.weak_entity();
        let days = [Choice::new("0", "Sunday"), Choice::new("1", "Monday")];
        let select = Select::new("week", "Week starts on", week.unwrap_or(1).to_string(), days)
            .boxed()
            .on_change(move |day, _, cx| {
                let Ok(day) = day.parse::<u8>() else { return };
                let _ = this.update(cx, |this, cx| this.change("startWeekOn", day.into(), cx));
            });
        rows.push(
            setting("Week starts on", None, div().w(px(180.)).child(select), cx).into_any_element(),
        );
        for (key, label, description) in TOGGLES {
            rows.push(self.toggle(key, label, description, cx));
        }
        rows.push(list::heading("Easel Chat", cx));
        rows.push(self.toggle("chatEnabled", "Easel Chat", "Channels and direct messages", cx));
        if self.on("chatEnabled") {
            rows.push(self.toggle(
                "chatAgents",
                "Agents in chat",
                "People can bring Easel Agent and custom agents into conversations",
                cx,
            ));
        }
        if self.on("chatEnabled") && self.on("chatAgents") {
            let admins = settings.and_then(|s| s.get("chatAgentAdders")).and_then(Value::as_str)
                == Some("admins");
            let this = cx.weak_entity();
            let who = [Choice::new("everyone", "Anyone who can"), Choice::new("admins", "Admins")];
            let chosen = if admins { "admins" } else { "everyone" };
            let select = Select::new("adders", "Who can bring agents in", chosen, who)
                .boxed()
                .on_change(move |who, _, cx| {
                    let value = Value::from(who.to_string());
                    let _ = this.update(cx, |this, cx| this.change("chatAgentAdders", value, cx));
                });
            rows.push(
                setting("Who can bring agents in", None, div().w(px(180.)).child(select), cx)
                    .into_any_element(),
            );
        }
        let web = Button::new("web-workspace", "Open in browser")
            .trailing("ExternalLink")
            .on_click(|_, _, cx| open_in_browser(&Route::Settings, cx));
        rows.push(list::heading("Elsewhere", cx));
        rows.push(
            setting(
                "Icon, teamspaces, guests, import, emoji and the rest",
                Some("These are still changed on the web".into()),
                web,
                cx,
            )
            .into_any_element(),
        );
        rows
    }
}

impl Render for Workspace {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = if self.settings.is_some() {
            self.rows(cx)
        } else {
            vec![remote::waiting(self.failed, cx, Self::load)]
        };
        remote::column(rows)
    }
}
