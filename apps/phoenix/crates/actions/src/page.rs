use crate::create::New;
use crate::{after, create, name, open_move_to, why};
use gpui_kit::{App, ClipboardItem, Window};
use phoenix_client::Method;
use phoenix_core::{Config, Parent, Route, go, go_in_new_tab, store};
use phoenix_model::SidebarNode;
use phoenix_ui::{Menu, Place, Toast};
use serde_json::{Value, json};
use std::sync::Arc;

/// Guests can read what they were given and little else.
pub fn is_member(cx: &App) -> bool {
    &*store(cx).read(cx).user.role != "guest"
}

/// What the actions need to know about a page, for screens that only have its id.
pub fn page_ref(id: &Arc<str>, cx: &App) -> SidebarNode {
    let store = store(cx).read(cx);
    if let Some(node) = store.node(id) {
        return node.clone();
    }
    let page = store.page(id).map(|open| &open.page);
    SidebarNode {
        id: id.clone(),
        title: page.map(|page| page.title.clone()).unwrap_or_default(),
        icon: page.and_then(|page| page.icon_json.clone()),
        kind: page.map(|page| page.kind.clone()).unwrap_or_default(),
        ..SidebarNode::default()
    }
}

fn noun(page: &SidebarNode) -> &'static str {
    match &*page.kind {
        "database" => "Database",
        "base" => "Base",
        _ => "Page",
    }
}

pub fn copy_link(route: &Route, cx: &mut App) {
    let slug = store(cx).read(cx).workspace.slug.clone();
    match cx.global::<Config>().server.join(&route.path(&slug)) {
        Ok(url) => {
            cx.write_to_clipboard(ClipboardItem::new_string(url.into()));
            Toast::new("Link copied").show(cx);
        }
        Err(_) => Toast::new("The link could not be copied").error().show(cx),
    }
}

pub fn toggle_favorite(page: &SidebarNode, cx: &mut App) {
    let store = store(cx);
    let on = !store.read(cx).is_favorite(&page.id);
    let page = page.clone();
    let reply = store.update(cx, |store, cx| {
        store.begin_change();
        store.show_favorite(page.clone(), on, cx);
        if on {
            store.land(&page.id, cx);
        }
        let path = format!("/api/pages/{}/favorite", page.id);
        store.client.send::<Value>(Method::POST, &path, &json!({}))
    });
    after(reply, cx, move |answer, cx| {
        let now = answer.as_ref().ok().and_then(|answer| answer["favorite"].as_bool());
        store.update(cx, |store, cx| {
            if now != Some(on) {
                store.show_favorite(page, now.unwrap_or(!on), cx);
            }
            store.end_change(cx);
        });
        match now {
            Some(true) => Toast::new("Added to Favourites").show(cx),
            Some(false) => Toast::new("Removed from Favourites").show(cx),
            None => Toast::new("Couldn’t update Favourites").error().show(cx),
        }
    });
}

pub fn duplicate(page: &SidebarNode, cx: &mut App) {
    let store = store(cx);
    let reply = store.read(cx).client.send::<Value>(
        Method::POST,
        &format!("/api/pages/{}/duplicate", page.id),
        &json!({}),
    );
    let noun = noun(page);
    after(reply, cx, move |answer, cx| match answer {
        Ok(copy) => {
            store.update(cx, |store, cx| {
                store.refresh_sidebar(cx);
                if let Some(id) = copy["id"].as_str() {
                    store.land(&id.into(), cx);
                }
            });
            Toast::new(format!("{noun} duplicated")).show(cx);
        }
        Err(error) => {
            let otherwise = format!("Couldn’t duplicate the {}", noun.to_lowercase());
            let text = match error {
                phoenix_client::Error::Refused { message, .. } if !message.is_empty() => message,
                _ => otherwise,
            };
            Toast::new(text).error().show(cx);
        }
    });
}

/// It leaves the sidebar on the click. Undo puts it back, and goes back to it if it was open.
pub fn trash(page: &SidebarNode, cx: &mut App) {
    let store = store(cx);
    let open = matches!(&store.read(cx).here, Route::Page(id) if *id == page.id);
    let page = page.clone();
    let (reply, before) = store.update(cx, |store, cx| {
        let before = store.tree();
        store.begin_change();
        store.take_node(&page.id, true, cx);
        let path = format!("/api/pages/{}", page.id);
        (store.client.send::<Value>(Method::DELETE, &path, &json!({})), before)
    });
    if open {
        go(Route::Home, cx);
    }
    after(reply, cx, move |answer, cx| {
        let failed = answer.err().map(|error| why(&error, "Couldn’t move to Trash"));
        store.update(cx, |store, cx| {
            if failed.is_some() {
                store.put_back(before, cx);
            }
            store.end_change(cx);
        });
        if let Some(why) = failed {
            return Toast::new(why).error().show(cx);
        }
        Toast::new("Moved to Trash").action("Undo", move |_, cx| restore(&page, open, cx)).show(cx);
    });
}

/// Out of Trash and back where it was.
pub fn restore(page: &SidebarNode, show: bool, cx: &mut App) {
    let store = store(cx);
    let reply = store.read(cx).client.send::<Value>(
        Method::POST,
        &format!("/api/pages/{}/restore", page.id),
        &json!({}),
    );
    let page = page.clone();
    after(reply, cx, move |answer, cx| match answer {
        Ok(_) => {
            store.update(cx, |store, cx| {
                store.refresh_sidebar(cx);
                store.land(&page.id, cx);
            });
            if show {
                go(Route::Page(page.id), cx);
            }
        }
        Err(_) => {
            let noun = noun(&page).to_lowercase();
            Toast::new(format!("Couldn’t restore the {noun}")).error().show(cx);
        }
    });
}

/// The menu for anything that stands for a page: its row, a card, a result, a crumb.
///
/// ```ignore
/// let page = PageMenu::new(page_ref(&id, cx), cx);
/// Menu::show(Place::at(event.position), window, cx, |menu| page.fill(menu));
/// ```
pub struct PageMenu {
    page: SidebarNode,
    open: bool,
    rename: Option<Place>,
    inside: bool,
    member: bool,
    favorite: bool,
}

impl PageMenu {
    pub fn new(page: SidebarNode, cx: &App) -> Self {
        let member = is_member(cx);
        let favorite = store(cx).read(cx).is_favorite(&page.id);
        Self { page, open: true, rename: None, inside: false, member, favorite }
    }

    /// Leaves out "Open", where a click already does that.
    pub fn is_row(mut self) -> Self {
        self.open = false;
        self
    }

    /// Offers renaming, with the field at `place`.
    pub fn rename_at(mut self, place: Place) -> Self {
        self.rename = Some(place);
        self
    }

    /// Offers making pages inside it.
    pub fn with_inside(mut self) -> Self {
        self.inside = true;
        self
    }

    pub fn fill(self, menu: Menu) -> Menu {
        let Self { page, open, rename, inside, member, favorite } = self;
        let route = Route::Page(page.id.clone());
        let with = |run: fn(&SidebarNode, &mut App)| {
            let page = page.clone();
            move |_: &mut Window, cx: &mut App| run(&page, cx)
        };
        let new = |what: New| {
            let parent = Parent::inside(&page);
            move |window: &mut Window, cx: &mut App| create(what, parent.clone(), window, cx)
        };
        let base = &*page.kind == "base";
        let (star, starred) = if favorite {
            ("StarOff", "Remove from Favourites")
        } else {
            ("Star", "Add to Favourites")
        };
        menu.when(open, |menu| {
            let route = route.clone();
            menu.item("ArrowUpRight", "Open", move |_, cx| go(route.clone(), cx))
        })
        .map(|menu| {
            let to = route.clone();
            menu.item("ExternalLink", "Open in new tab", move |_, cx| {
                go_in_new_tab(to.clone(), true, cx)
            })
        })
        .rule()
        .item(star, starred, with(toggle_favorite))
        .item("Link2", "Copy link", move |_, cx| copy_link(&route, cx))
        .when(member && !base, |menu| menu.item("Copy", "Duplicate", with(duplicate)))
        .when(member, |menu| match rename {
            Some(place) => {
                let page = page.clone();
                menu.item("Pencil", "Rename", move |window, cx| {
                    name::rename_page(&page, place.clone(), window, cx);
                })
            }
            None => menu,
        })
        .when(member, |menu| {
            let page = page.clone();
            menu.item("CornerUpRight", "Move to", move |window, cx| {
                open_move_to(vec![page.id.clone()], |_, _| {}, window, cx);
            })
        })
        .when(member && inside && !base, |menu| {
            menu.rule()
                .item("Plus", "New page inside", new(New::Page))
                .item("Database", "New database inside", new(New::Database))
                .item("Grid3X3", "New base inside", new(New::Base))
                .when(&*page.kind != "database", |menu| {
                    menu.item("LayoutTemplate", "New from template", |_, cx| {
                        go(Route::Templates, cx)
                    })
                })
        })
        .when(member, |menu| menu.rule().item("Trash2", "Move to Trash", with(trash)).danger())
    }
}

/// The menu for a row that goes somewhere other than a page.
pub fn link_menu(route: Route, menu: Menu) -> Menu {
    let (open, tab, copy) = (route.clone(), route.clone(), route);
    menu.item("ArrowUpRight", "Open", move |_, cx| go(open.clone(), cx))
        .item("ExternalLink", "Open in new tab", move |_, cx| go_in_new_tab(tab.clone(), true, cx))
        .item("Link2", "Copy link", move |_, cx| copy_link(&copy, cx))
}
