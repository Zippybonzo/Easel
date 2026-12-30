//! The sidebar's menus: for a page, a section, a teamspace, a layout and the "⋯" at the foot.

use super::{Sidebar, is_row, layout_icon, route_of};
use gpui_kit::{App, Context, Entity, Pixels, Point, SharedString, Window};
use phoenix_actions::{New, PageMenu, ask_name, create, link_menu};
use phoenix_core::{Parent, Route, Store, go, new_id};
use phoenix_model::{CHAT_LAYOUT, HOME_LAYOUT, SidebarNode, SidebarPrefs, built_in_name};
use phoenix_ui::{Menu, Place, Spot};
use std::sync::Arc;

/// A menu action that changes the person's layout.
pub(super) fn change(
    store: &Entity<Store>,
    with: impl Fn(&mut SidebarPrefs) + 'static,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let store = store.clone();
    move |_, cx| {
        store.update(cx, |store, cx| store.change_prefs(|prefs| with(prefs), cx));
    }
}

/// The "New …" rows for somewhere pages can be made.
fn new_inside(menu: Menu, parent: &Parent) -> Menu {
    let new = |what: New| {
        let parent = parent.clone();
        move |window: &mut Window, cx: &mut App| create(what, parent.clone(), window, cx)
    };
    menu.item("FileText", "New page", new(New::Page))
        .item("Database", "New database", new(New::Database))
        .item("Grid3X3", "New base", new(New::Base))
        .item("LayoutTemplate", "New from template", |_, cx| go(Route::Templates, cx))
}

impl Sidebar {
    pub(super) fn page_menu(
        &mut self,
        node: &SidebarNode,
        section: &Arc<str>,
        spot: &Spot,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let sections: Vec<_> = store.read(cx).prefs().custom_sections.clone();
        let entry = format!("page:{}", node.id);
        let own = section.starts_with("section:").then(|| section.clone());
        let actions =
            PageMenu::new(node.clone(), cx).is_row().rename_at(Place::over(spot)).with_inside();
        Menu::show(Place::at(at), window, cx, |menu| {
            actions
                .fill(menu)
                .rule()
                .when(!sections.is_empty(), |menu| {
                    let (store, entry) = (store.clone(), entry.clone());
                    menu.submenu("Plus", "Add to section", move |menu| {
                        sections.iter().fold(menu, |menu, section| {
                            let key = format!("section:{}", section.id);
                            let entry = entry.clone();
                            menu.plain(
                                section.name.to_string(),
                                change(&store, move |prefs| {
                                    prefs.place(&entry, Some(&key), None, None)
                                }),
                            )
                        })
                    })
                })
                .when(own.is_some(), |menu| {
                    let from = own.clone().unwrap_or_default();
                    let entry = entry.clone();
                    menu.item(
                        "X",
                        "Remove from section",
                        change(&store, move |prefs| {
                            prefs.place(&entry, None, None, Some(&from));
                            // A page only leaves the section it's taken from.
                            if let Some(list) = prefs.placements.get_mut(&*from) {
                                list.retain(|have| **have != *entry);
                            }
                        }),
                    )
                })
        });
    }

    pub(super) fn nav_menu(
        &mut self,
        id: Arc<str>,
        route: Option<Route>,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let layout = self.layout(store.read(cx).prefs()).map(|layout| layout.id.clone());
        Menu::show(Place::at(at), window, cx, |menu| {
            let menu = match route {
                Some(route) => link_menu(route, menu),
                None => menu,
            };
            let layout = layout.clone();
            menu.rule().item(
                "EyeOff",
                "Hide from sidebar",
                change(&store, move |prefs| {
                    if let Some(layout) = layout.as_ref().and_then(|id| prefs.preset_mut(id)) {
                        layout.remove(&id);
                    }
                }),
            )
        });
    }

    pub(super) fn section_menu(
        &mut self,
        id: Arc<str>,
        label: SharedString,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let prefs = store.read(cx).prefs();
        let layout = self.layout(prefs).map(|layout| layout.id.clone());
        // The ones shown around it, to swap places with.
        let shown: Vec<_> = self
            .layout(prefs)
            .into_iter()
            .flat_map(|layout| &layout.items)
            .filter(|item| item.visible && !is_row(&item.id))
            .map(|item| item.id.clone())
            .collect();
        let at_ix = shown.iter().position(|have| *have == id);
        let up = at_ix.and_then(|ix| ix.checked_sub(1)).map(|ix| shown[ix].clone());
        let down = at_ix.and_then(|ix| shown.get(ix + 1).cloned());
        let custom = id.strip_prefix("section:").map(Arc::<str>::from);
        let shift = |to: Option<Arc<str>>| {
            let (id, layout) = (id.clone(), layout.clone());
            change(&store, move |prefs| {
                if let (Some(layout), Some(to)) =
                    (layout.as_ref().and_then(|id| prefs.preset_mut(id)), &to)
                {
                    layout.shift(&id, to);
                }
            })
        };
        let (no_up, no_down) = (up.is_none(), down.is_none());
        let (up, down) = (shift(up), shift(down));
        let this = cx.weak_entity();
        let all = |open: bool| {
            let this = this.clone();
            let id = id.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| this.unfold_all(&id, open, cx));
            }
        };
        let (open_all, close_all) = (all(true), all(false));
        let hide = {
            let (id, layout) = (id.clone(), layout.clone());
            change(&store, move |prefs| {
                if let Some(layout) = layout.as_ref().and_then(|id| prefs.preset_mut(id)) {
                    layout.remove(&id);
                }
            })
        };
        Menu::show(Place::at(at), window, cx, |menu| {
            menu.when(&*id == "private", |menu| new_inside(menu, &Parent::Private).rule())
                .when(matches!(&*id, "channels" | "direct-messages"), |menu| {
                    super::rooms::add_items(menu, &id).rule()
                })
                .item("ChevronsUpDown", "Expand all pages", open_all)
                .item("ChevronsDownUp", "Collapse all pages", close_all)
                .rule()
                .item("ArrowUp", "Move up", up)
                .disabled(no_up)
                .item("ArrowDown", "Move down", down)
                .disabled(no_down)
                .item("EyeOff", "Hide section", hide)
                .when(custom.is_some(), |menu| {
                    let section = custom.clone().unwrap_or_default();
                    let (store, renamed, name) = (store.clone(), section.clone(), label.clone());
                    menu.rule()
                        .item("Pencil", "Rename", move |window, cx| {
                            let (store, id) = (store.clone(), renamed.clone());
                            ask_name(
                                "Rename section",
                                "",
                                "Untitled section",
                                name.clone(),
                                "Rename",
                                window,
                                cx,
                                move |name, _, cx| {
                                    store.update(cx, |store, cx| {
                                        store.change_prefs(
                                            |prefs| prefs.rename_section(&id, &name),
                                            cx,
                                        )
                                    });
                                },
                            );
                        })
                        .item(
                            "Trash2",
                            "Delete section",
                            change(&self.store, move |prefs| prefs.remove_section(&section)),
                        )
                        .danger()
                })
        });
    }

    /// Opens or shuts every page listed in a section, or under a teamspace.
    fn unfold_all(&mut self, section: &str, open: bool, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let spaces = &store.sidebar.teamspaces;
        let ids: Vec<Arc<str>> = if section == "teamspaces" {
            spaces.iter().flat_map(|space| &space.pages).map(|node| node.id.clone()).collect()
        } else if let Some(space) = spaces.iter().find(|space| *space.id == *section) {
            space.pages.iter().map(|node| node.id.clone()).collect()
        } else {
            let listed = self.rows.iter().filter_map(|row| match row {
                super::Row::Page { node, section: within, .. } if **within == *section => {
                    Some(node.id.clone())
                }
                _ => None,
            });
            listed.collect()
        };
        for id in ids {
            if open {
                self.unfolded.insert(id);
            } else {
                self.unfolded.remove(&id);
            }
        }
        self.keep_folds(cx);
        self.lay_out(cx);
    }

    pub(super) fn space_menu(
        &mut self,
        id: Arc<str>,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let known = store.read(cx);
        let spaces = known.prefs().in_order(&known.sidebar.teamspaces, |space| &space.id);
        let order: Vec<_> = spaces.iter().map(|space| space.id.clone()).collect();
        let Some(ix) = order.iter().position(|have| *have == id) else {
            return;
        };
        let moved = |by: isize| {
            let mut order = order.clone();
            let to = ix.saturating_add_signed(by).min(order.len() - 1);
            order.swap(ix, to);
            change(&store, move |prefs| prefs.teamspace_order = order.clone())
        };
        let (up, down) = (moved(-1), moved(1));
        let this = cx.weak_entity();
        let all = |open: bool| {
            let (this, id) = (this.clone(), id.clone());
            move |_: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| this.unfold_all(&id, open, cx));
            }
        };
        let (open_all, close_all) = (all(true), all(false));
        let hidden = id.clone();
        let hide = change(&store, move |prefs| prefs.hidden_teamspaces.push(hidden.clone()));
        Menu::show(Place::at(at), window, cx, |menu| {
            new_inside(menu, &Parent::Teamspace(id.clone()))
                .rule()
                .item("ChevronsUpDown", "Expand all pages", open_all)
                .item("ChevronsDownUp", "Collapse all pages", close_all)
                .item("ArrowUp", "Move up", up)
                .disabled(ix == 0)
                .item("ArrowDown", "Move down", down)
                .disabled(ix + 1 == order.len())
                .item("EyeOff", "Hide from sidebar", hide)
        });
    }

    pub(super) fn layout_menu(
        &mut self,
        id: Arc<str>,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let store = self.store.clone();
        let prefs = store.read(cx).prefs();
        let name: SharedString =
            prefs.preset(&id).map(|layout| layout.name.clone()).unwrap_or_default().into();
        let built_in = matches!(&*id, HOME_LAYOUT | CHAT_LAYOUT);
        let full = prefs.presets.len() >= phoenix_model::MOST_LAYOUTS;
        let (copy, gone, renamed) = (id.clone(), id.clone(), id);
        let duplicate = change(&store, move |prefs| prefs.duplicate_layout(&copy));
        let delete = change(&store, move |prefs| prefs.delete_layout(&gone));
        Menu::show(Place::at(at), window, cx, |menu| {
            let store = store.clone();
            menu.item("Pencil", "Rename", move |window, cx| {
                let (store, id) = (store.clone(), renamed.clone());
                ask_name(
                    "Rename layout",
                    "",
                    "Layout",
                    name.clone(),
                    "Rename",
                    window,
                    cx,
                    move |name, _, cx| {
                        store.update(cx, |store, cx| {
                            store.change_prefs(|prefs| prefs.rename_layout(&id, &name), cx)
                        });
                    },
                );
            })
            .item("Copy", "Duplicate", duplicate)
            .disabled(full)
            .when(!built_in, |menu| menu.item("Trash2", "Delete layout", delete).danger())
        });
    }

    /// The "⋯" at the foot: the quiet rows, and what's in the sidebar.
    pub(super) fn foot_menu(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.clone();
        let known = store.read(cx);
        let prefs = known.prefs();
        let Some(layout) = self.layout(prefs).cloned() else {
            return;
        };
        let tucked: Vec<_> = layout
            .items
            .iter()
            .filter(|item| prefs.foot_menu.contains(&item.id))
            .cloned()
            .collect();
        let hidden: Vec<(Arc<str>, Arc<str>)> = known
            .sidebar
            .teamspaces
            .iter()
            .filter(|space| prefs.hidden_teamspaces.contains(&space.id))
            .map(|space| (space.id.clone(), space.name.clone()))
            .collect();
        let full = prefs.presets.len() >= phoenix_model::MOST_LAYOUTS;
        let new_section = {
            let (store, layout) = (store.clone(), layout.id.clone());
            move |window: &mut Window, cx: &mut App| {
                let (store, layout) = (store.clone(), layout.clone());
                ask_name(
                    "New section",
                    "Drag pages into it to keep them together.",
                    "Untitled section",
                    "",
                    "Create",
                    window,
                    cx,
                    move |name, _, cx| {
                        store.update(cx, |store, cx| {
                            let id = new_id();
                            store.change_prefs(|prefs| prefs.add_section(&id, &name, &layout), cx);
                        });
                    },
                );
            }
        };
        let new_layout = change(&store, |prefs| {
            prefs.new_layout();
        });
        let from = self.more.clone();
        Menu::show(Place::above(&from), window, cx, |menu| {
            let menu = tucked.iter().fold(menu, |menu, item| {
                let Some(route) = route_of(&item.id) else {
                    return menu;
                };
                let label = built_in_name(&item.id).unwrap_or_default();
                menu.item(route.icon(), label, move |_, cx| go(route.clone(), cx))
            });
            let (store, layout) = (store.clone(), layout.clone());
            let shown_store = store.clone();
            menu.rule()
                .submenu(layout_icon(layout.icon.as_deref()), "Show in sidebar", move |menu| {
                    let ids = layout.items.iter().filter(|item| {
                        is_row(&item.id)
                            || built_in_name(&item.id).is_some_and(|_| {
                                matches!(
                                    &*item.id,
                                    "recents"
                                        | "favorites"
                                        | "teamspaces"
                                        | "shared"
                                        | "private"
                                        | "channels"
                                        | "direct-messages"
                                )
                            })
                    });
                    let ids = ids.filter(|item| !phoenix_model::FOOT.contains(&&*item.id));
                    ids.fold(menu, |menu, item| {
                        let (store, id, layout) =
                            (shown_store.clone(), item.id.clone(), layout.id.clone());
                        let label = built_in_name(&item.id).unwrap_or_default();
                        menu.toggle(label, item.visible, move |on, _, cx| {
                            store.update(cx, |store, cx| {
                                store.change_prefs(
                                    |prefs| {
                                        if let Some(layout) = prefs.preset_mut(&layout) {
                                            if on { layout.add(&id) } else { layout.remove(&id) }
                                        }
                                    },
                                    cx,
                                )
                            });
                        })
                    })
                })
                .when(!hidden.is_empty(), |menu| {
                    let store = store.clone();
                    menu.submenu("Eye", "Hidden teamspaces", move |menu| {
                        hidden.iter().fold(menu, |menu, (id, name)| {
                            let id = id.clone();
                            menu.plain(
                                name.to_string(),
                                change(&store, move |prefs| {
                                    prefs.hidden_teamspaces.retain(|have| *have != id)
                                }),
                            )
                        })
                    })
                })
                .item("Plus", "New section", new_section)
                .item("LayoutGrid", "New layout", new_layout)
                .disabled(full)
        });
    }
}
