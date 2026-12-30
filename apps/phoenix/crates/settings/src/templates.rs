//! Templates: the workspace's own, ready to start a page from. The built-in gallery is on the web.

use crate::list;
use gpui_kit::{
    AnyElement, App, AppContext, ClickEvent, Context, InteractiveElement, IntoElement,
    ParentElement, Render, Role, SharedString, StatefulInteractiveElement, Styled, Task, Window,
    div, px,
};
use phoenix_client::Method;
use phoenix_core::{Route, Screen, follow, go, open_in_browser, store};
use phoenix_ui::{ActiveTheme, Button, EmptyState, PageIcon, Spinner, Toast, page_icon};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Template {
    id: Arc<str>,
    title: Arc<str>,
    icon: Option<PageIcon>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Listing {
    templates: Vec<Template>,
}

pub fn open(_: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|_| Templates {
        templates: None,
        failed: false,
        making: false,
        load: Task::ready(()),
    });
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, _, cx| {
        if on {
            let _ = shown.update(cx, |this, cx| this.load(cx));
        }
    })
}

struct Templates {
    templates: Option<Vec<Template>>,
    failed: bool,
    /// One page at a time, so that two clicks don't make two.
    making: bool,
    load: Task<()>,
}

impl Templates {
    fn load(&mut self, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.get::<Listing>("/api/templates/workspace");
        self.load = cx.spawn(async move |this, cx| {
            let listing = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.failed = listing.is_err();
                if let Ok(listing) = listing {
                    this.templates = Some(listing.templates);
                }
                cx.notify();
            });
        });
    }

    /// A new private page with what's in the template.
    fn start(&mut self, template: Arc<str>, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.making, true) {
            return;
        }
        cx.notify();
        let client = store(cx).read(cx).client.clone();
        let store = store(cx);
        cx.spawn(async move |this, cx| {
            let made = async {
                let page = client.create_page().await?;
                let path = format!("/api/pages/{}/apply-template", page.id);
                let body = serde_json::json!({ "sourcePageId": template.as_ref() });
                client.send::<serde_json::Value>(Method::POST, &path, &body).await?;
                Ok::<_, phoenix_client::Error>(page.id)
            }
            .await;
            let _ = this.update(cx, |this, cx| {
                this.making = false;
                match made {
                    Ok(id) => {
                        store.update(cx, |store, cx| store.refresh_sidebar(cx));
                        go(Route::Page(id), cx);
                    }
                    Err(error) => {
                        tracing::warn!(?error, "couldn't start from the template");
                        Toast::new("Couldn’t use that template").error().show(cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn row(&self, ix: usize, template: &Template, cx: &mut Context<Self>) -> AnyElement {
        let hover = cx.theme().bg_hover;
        let name: SharedString = if template.title.trim().is_empty() {
            "Untitled".into()
        } else {
            template.title.to_string().into()
        };
        let route = Route::Page(template.id.clone());
        let id = template.id.clone();
        div()
            .id(("template", ix))
            .flex()
            .items_center()
            .gap(px(10.))
            .px(px(8.))
            .py(px(6.))
            .rounded(px(6.))
            .hover(move |style| style.bg(hover))
            .child(page_icon(template.icon.as_ref(), "FileText", px(18.)))
            .child(
                div()
                    .id("open")
                    .role(Role::Link)
                    .aria_label(name.clone())
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .cursor_pointer()
                    .on_click(move |event: &ClickEvent, _, cx| {
                        follow(route.clone(), event.modifiers(), cx)
                    })
                    .child(name),
            )
            .child(
                Button::new(("use", ix), "Use")
                    .small()
                    .disabled(self.making)
                    .on_click(cx.listener(move |this, _, _, cx| this.start(id.clone(), cx))),
            )
            .into_any_element()
    }
}

impl Render for Templates {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut body = vec![list::heading("Workspace templates", cx)];
        match self.templates.clone() {
            None if self.failed => body.push(
                EmptyState::new("Couldn’t load templates")
                    .icon("LayoutTemplate")
                    .action(
                        Button::new("again", "Try again")
                            .on_click(cx.listener(|this, _, _, cx| this.load(cx))),
                    )
                    .into_any_element(),
            ),
            None => body.push(
                div()
                    .flex()
                    .justify_center()
                    .py(px(40.))
                    .child(Spinner::new(px(18.)))
                    .into_any_element(),
            ),
            Some(templates) if templates.is_empty() => body.push(
                EmptyState::new("No templates yet")
                    .icon("LayoutTemplate")
                    .description("Mark a page as a template and it shows up here.")
                    .compact()
                    .into_any_element(),
            ),
            Some(templates) => {
                for (ix, template) in templates.iter().enumerate() {
                    body.push(self.row(ix, template, cx));
                }
            }
        }
        body.push(
            div()
                .flex()
                .pt(px(20.))
                .child(
                    Button::new("gallery", "Browse the template gallery")
                        .trailing("ExternalLink")
                        .on_click(|_, _, cx| open_in_browser(&Route::Templates, cx)),
                )
                .into_any_element(),
        );
        let about = "Start a page from something that already has a shape.";
        list::page("LayoutTemplate", "Templates", about, body, cx)
    }
}
