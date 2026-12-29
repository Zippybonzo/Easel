//! Trash: what was deleted, to restore or delete for good.

use crate::list;
use gpui_kit::{
    AnyElement, App, AppContext, ClickEvent, Context, Entity, InteractiveElement, IntoElement,
    ParentElement, Render, Role, SharedString, StatefulInteractiveElement, Styled, Subscription,
    Task, Window, base::input::InputEvent, base::input::InputState, div, px,
};
use phoenix_client::Method;
use phoenix_core::{Route, Screen, follow, now, parse_time, relative_time, store};
use phoenix_ui::{
    ActiveTheme, Button, Confirm, EmptyState, IconButton, PageIcon, Spinner, TextInput, Toast,
    page_icon,
};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Trashed {
    id: Arc<str>,
    title: Option<Arc<str>>,
    first_line: Option<Arc<str>>,
    /// As the database has it: JSON in a string.
    icon_json: Option<String>,
    kind: Arc<str>,
    archived_at: Option<Arc<str>>,
    archived_by_name: Option<Arc<str>>,
    location: Option<Arc<str>>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Listing {
    pages: Vec<Trashed>,
}

impl Trashed {
    fn name(&self) -> SharedString {
        let given = [&self.title, &self.first_line]
            .into_iter()
            .flatten()
            .find(|text| !text.trim().is_empty());
        given.map_or_else(|| "Untitled".into(), |text| text.to_string().into())
    }

    fn icon(&self) -> Option<PageIcon> {
        serde_json::from_str(self.icon_json.as_deref()?).ok()
    }

    fn said(&self) -> String {
        let when =
            self.archived_at.as_deref().and_then(parse_time).map(|then| relative_time(then, now()));
        let parts = [
            self.location.as_deref().map(str::to_owned),
            self.archived_by_name.as_deref().map(|who| format!("deleted by {who}")),
            when,
        ];
        parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
    }

    fn matches(&self, needle: &str) -> bool {
        needle.is_empty()
            || self.name().to_lowercase().contains(needle)
            || self.location.as_deref().is_some_and(|place| place.to_lowercase().contains(needle))
    }
}

pub fn open(window: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|cx| Trash::new(window, cx));
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, _, cx| {
        if on {
            let _ = shown.update(cx, |this, cx| this.load(cx));
        }
    })
}

struct Trash {
    search: Entity<InputState>,
    pages: Option<Vec<Trashed>>,
    failed: bool,
    load: Task<()>,
    _typed: Subscription,
}

impl Trash {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search pages in Trash"));
        let typed = cx.subscribe(&search, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        });
        Self { search, pages: None, failed: false, load: Task::ready(()), _typed: typed }
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.get::<Listing>("/api/trash");
        self.load = cx.spawn(async move |this, cx| {
            let listing = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.failed = listing.is_err();
                if let Ok(listing) = listing {
                    this.pages = Some(listing.pages);
                }
                cx.notify();
            });
        });
    }

    /// Takes the row away at once, and brings the list back as the server has it if that fails.
    fn act(&mut self, id: Arc<str>, restore: bool, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let (method, path) = if restore {
            (Method::POST, format!("/api/pages/{id}/restore"))
        } else {
            (Method::DELETE, format!("/api/trash/{id}"))
        };
        let reply = client.send::<serde_json::Value>(method, &path, &serde_json::json!({}));
        if let Some(pages) = &mut self.pages {
            pages.retain(|page| page.id != id);
        }
        cx.notify();
        let store = store(cx);
        cx.spawn(async move |this, cx| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| match done {
                Ok(_) if restore => {
                    store.update(cx, |store, cx| store.refresh_sidebar(cx));
                    Toast::new("Page restored").success().show(cx);
                }
                Ok(_) => {
                    store.update(cx, |store, _| store.forget_page(&id));
                    Toast::new("Page deleted permanently").show(cx);
                }
                Err(error) => {
                    tracing::warn!(?error, restore, "couldn't change the trash");
                    let what = if restore { "restore" } else { "delete" };
                    Toast::new(format!("Couldn’t {what} the page")).error().show(cx);
                    this.load(cx);
                }
            });
        })
        .detach();
    }

    fn row(&self, ix: usize, page: &Trashed, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (hover, faint) = (theme.bg_hover, theme.text_tertiary);
        let name = page.name();
        let fallback = if page.kind.as_ref() == "page" { "FileText" } else { "Database" };
        let route = Route::Page(page.id.clone());
        let (restored, purged) = (page.id.clone(), page.id.clone());
        let asked = SharedString::from(format!("Delete “{name}” permanently?"));
        let view = cx.weak_entity();
        div()
            .id(("page", ix))
            .flex()
            .items_center()
            .gap(px(10.))
            .px(px(8.))
            .py(px(6.))
            .rounded(px(6.))
            .hover(move |style| style.bg(hover))
            .child(page_icon(page.icon().as_ref(), fallback, px(18.)))
            .child(
                div()
                    .id("open")
                    .role(Role::Link)
                    .aria_label(name.clone())
                    .flex_1()
                    .min_w_0()
                    .cursor_pointer()
                    .on_click(move |event: &ClickEvent, _, cx| {
                        follow(route.clone(), event.modifiers(), cx)
                    })
                    .child(div().truncate().child(name))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(faint)
                            .child(SharedString::from(page.said())),
                    ),
            )
            .child(
                IconButton::new(("restore", ix), "RotateCcw", "Restore").on_click(
                    cx.listener(move |this, _, _, cx| this.act(restored.clone(), true, cx)),
                ),
            )
            .child(IconButton::new(("purge", ix), "Trash2", "Delete permanently").on_click(
                move |_, window, cx| {
                    let (view, id) = (view.clone(), purged.clone());
                    Confirm::new(asked.clone())
                        .detail("This cannot be undone.")
                        .action("Delete permanently")
                        .ask(window, cx, move |_, cx| {
                            let _ = view.update(cx, |this, cx| this.act(id, false, cx));
                        });
                },
            ))
            .into_any_element()
    }
}

impl Render for Trash {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let needle = self.search.read(cx).value().trim().to_lowercase();
        let mut body = Vec::new();
        match &self.pages {
            None if self.failed => body.push(
                EmptyState::new("Couldn’t load Trash")
                    .icon("Trash2")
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
            Some(pages) if pages.is_empty() => body.push(
                EmptyState::new("Trash is empty")
                    .icon("Trash2")
                    .description("Pages you delete wait here until they’re restored or removed.")
                    .into_any_element(),
            ),
            Some(pages) => {
                body.push(
                    div()
                        .pb(px(8.))
                        .child(TextInput::new(&self.search).icon("Search").clearable())
                        .into_any_element(),
                );
                let pages = pages.clone();
                let mut none = true;
                for (ix, page) in pages.iter().enumerate().filter(|(_, p)| p.matches(&needle)) {
                    none = false;
                    body.push(self.row(ix, page, cx));
                }
                if none {
                    body.push(EmptyState::new("No pages match").compact().into_any_element());
                }
            }
        }
        list::page("Trash2", "Trash", "Restore what was deleted, or remove it for good.", body, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_trash() {
        let listing: Listing = serde_json::from_str(
            r#"{"pages":[{"id":"a","title":"","first_line":"Notes","kind":"page",
                "icon_json":"{\"type\":\"emoji\",\"emoji\":\"x\"}","location":"Private","parent_id":null}]}"#,
        )
        .unwrap();
        let page = &listing.pages[0];
        assert_eq!(page.name().as_ref(), "Notes");
        assert!(page.icon().is_some());
        assert!(page.matches("priv") && !page.matches("zzz"));
    }
}
