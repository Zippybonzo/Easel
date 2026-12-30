//! Templates: the workspace's own and the built-in gallery, ready to start a page from.

use crate::list;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, ClickEvent, Context, Entity, InteractiveElement, IntoElement,
    ParentElement, Render, Role, SharedString, StatefulInteractiveElement, Styled, Subscription,
    Task, Window, div, px,
};
use phoenix_client::Method;
use phoenix_core::{Route, Screen, follow, go, store};
use phoenix_ui::{ActiveTheme, Button, EmptyState, PageIcon, Spinner, TextInput, Toast, page_icon};
use serde::Deserialize;
use std::sync::{Arc, LazyLock};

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

/// Written by `scripts/build-templates.ts` from the web app's templates.
#[derive(Deserialize)]
struct Gallery {
    categories: Vec<(String, String)>,
    templates: Vec<BuiltIn>,
}

#[derive(Deserialize)]
struct BuiltIn {
    id: String,
    database: bool,
    category: String,
    name: String,
    description: String,
    emoji: String,
}

static GALLERY: LazyLock<Gallery> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/templates.json")).expect("templates.json is bad")
});

impl BuiltIn {
    fn matches(&self, words: &str) -> bool {
        let text = format!("{} {}", self.name, self.description).to_lowercase();
        words.to_lowercase().split_whitespace().all(|word| text.contains(word))
    }
}

/// What a page is started from.
#[derive(Clone)]
enum From {
    /// A page of the workspace's.
    Page(Arc<str>),
    BuiltIn(&'static str),
    Database(&'static str),
}

pub fn open(window: &mut Window, cx: &mut App) -> Screen {
    let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search templates"));
    let view = cx.new(|cx| Templates {
        typing: cx.subscribe(&search, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        }),
        search,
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
    search: Entity<InputState>,
    #[allow(dead_code)]
    typing: Subscription,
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
    fn start(&mut self, from: From, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.making, true) {
            return;
        }
        cx.notify();
        let client = store(cx).read(cx).client.clone();
        let store = store(cx);
        cx.spawn(async move |this, cx| {
            let made = async {
                let body = match &from {
                    From::Page(id) => serde_json::json!({ "sourcePageId": id.as_ref() }),
                    From::BuiltIn(id) => serde_json::json!({ "templateId": id }),
                    From::Database(id) => {
                        // A database comes with its page.
                        let body = serde_json::json!({
                            "target": { "parentType": "workspace_private", "parentId": null },
                            "templateId": id,
                        });
                        let path = "/api/databases/from-template";
                        let made: serde_json::Value =
                            client.send(Method::POST, path, &body).await?;
                        let page = made["pageId"].as_str().unwrap_or_default();
                        return Ok(Arc::<str>::from(page));
                    }
                };
                let page = client.create_page().await?;
                let path = format!("/api/pages/{}/apply-template", page.id);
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
            .child(Button::new(("use", ix), "Use").small().disabled(self.making).on_click(
                cx.listener(move |this, _, _, cx| this.start(From::Page(id.clone()), cx)),
            ))
            .into_any_element()
    }
}

impl Templates {
    fn built_in(
        &self,
        ix: usize,
        template: &'static BuiltIn,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (hover, secondary) = (theme.bg_hover, theme.text_secondary);
        let from = if template.database {
            From::Database(&template.id)
        } else {
            From::BuiltIn(&template.id)
        };
        div()
            .id(("built-in", ix))
            .flex()
            .items_center()
            .gap(px(10.))
            .px(px(8.))
            .py(px(6.))
            .rounded(px(6.))
            .hover(move |style| style.bg(hover))
            .child(div().w(px(22.)).text_size(px(18.)).child(template.emoji.as_str()))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().child(template.name.as_str()))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.))
                            .text_color(secondary)
                            .child(template.description.as_str()),
                    ),
            )
            .child(
                Button::new(("use-built-in", ix), "Use")
                    .small()
                    .disabled(self.making)
                    .on_click(cx.listener(move |this, _, _, cx| this.start(from.clone(), cx))),
            )
            .into_any_element()
    }

    /// The built-in ones that match what's typed, under their categories.
    fn gallery(&self, words: &str, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let mut rows = Vec::new();
        let gallery: &'static Gallery = &GALLERY;
        for (category, label) in &gallery.categories {
            let found: Vec<_> = gallery
                .templates
                .iter()
                .enumerate()
                .filter(|(_, t)| &t.category == category && t.matches(words))
                .collect();
            if found.is_empty() {
                continue;
            }
            rows.push(list::heading(label.as_str(), cx));
            for (ix, template) in found {
                rows.push(self.built_in(ix, template, cx));
            }
        }
        if rows.is_empty() {
            rows.push(
                EmptyState::new("Nothing matches").icon("Search").compact().into_any_element(),
            );
        }
        rows
    }
}

impl Render for Templates {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let words = self.search.read(cx).value().to_string();
        let mut body = vec![
            TextInput::new(&self.search).icon("Search").clearable().into_any_element(),
            list::heading("Workspace templates", cx),
        ];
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
                let lower = words.to_lowercase();
                for (ix, template) in templates.iter().enumerate() {
                    if template.title.to_lowercase().contains(lower.trim()) {
                        body.push(self.row(ix, template, cx));
                    }
                }
            }
        }
        body.extend(self.gallery(&words, cx));
        let about = "Start a page from something that already has a shape.";
        list::page("LayoutTemplate", "Templates", about, body, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_built_in_template_has_a_category() {
        assert!(GALLERY.templates.iter().any(|t| t.database));
        assert!(GALLERY.templates.iter().any(|t| !t.database));
        for template in &GALLERY.templates {
            assert!(GALLERY.categories.iter().any(|(id, _)| id == &template.category));
        }
    }
}
