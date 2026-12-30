//! What right-clicking a row or a column offers, what's behind a column's name, and the view's
//! settings.

use crate::data::Data;
use crate::filters;
use crate::kind::{LAYOUTS, aggregation_name, kind_of, layout_icon, layout_name};
use crate::pickers;
use crate::property;
use crate::surface::Surface;
use gpui_kit::{App, ClipboardItem, Context, Entity, Pixels, Point, SharedString, Window, px};
use phoenix_core::{Route, go, store};
use phoenix_model::database::{Id, Property, Row, Sort, View};
use phoenix_ui::{Menu, Place, Spot, Toast};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Map, Value, json};

/// What a menu's row does to a screen.
fn on(
    surface: &Entity<Surface>,
    act: impl Fn(&mut Surface, &mut Window, &mut Context<Surface>) + 'static,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let surface = surface.downgrade();
    move |window, cx| {
        let _ = surface.update(cx, |this, cx| act(this, window, cx));
    }
}

/// The same for what's behind it.
fn to(
    data: &Entity<Data>,
    act: impl Fn(&mut Data, &mut Context<Data>) + 'static,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let data = data.clone();
    move |_, cx| data.update(cx, |data, cx| act(data, cx))
}

fn option(
    data: &Entity<Data>,
    key: &'static str,
    value: Value,
) -> impl Fn(&mut Window, &mut App) + 'static {
    to(data, move |data, cx| data.set_option(key, value.clone(), cx))
}

/// A row for one of the view's options that's on or off.
fn switch(
    menu: Menu,
    data: &Entity<Data>,
    label: &'static str,
    key: &'static str,
    now: bool,
) -> Menu {
    let data = data.clone();
    menu.toggle(label, now, move |on, _, cx| {
        data.update(cx, |data, cx| data.set_option(key, json!(on), cx));
    })
}

/// A row that opens an option's choices.
fn pick_one(
    menu: Menu,
    data: &Entity<Data>,
    icon: &'static str,
    label: &'static str,
    key: &'static str,
    now: &Value,
    choices: Vec<(Value, SharedString)>,
) -> Menu {
    let (data, now) = (data.clone(), now.clone());
    let chosen = choices.iter().find(|(value, _)| *value == now).map(|(_, name)| name.clone());
    menu.submenu(icon, label, move |menu| {
        choices.iter().fold(menu, |menu, (value, name)| {
            menu.plain(name.clone(), option(&data, key, value.clone())).checked(*value == now)
        })
    })
    .hint(chosen.unwrap_or_default())
}

const GROUPS: [&str; 15] = [
    "select",
    "status",
    "multi_select",
    "person",
    "relation",
    "checkbox",
    "date",
    "created_time",
    "last_edited_time",
    "created_by",
    "last_edited_by",
    "number",
    "text",
    "title",
    "formula",
];
/// What a board's columns can be: something a card can be given by dropping it there.
const COLUMNS: [&str; 5] = ["select", "status", "multi_select", "person", "checkbox"];

fn group_menu(
    menu: Menu,
    data: &Entity<Data>,
    view: &View,
    sub: bool,
    properties: &[Property],
) -> Menu {
    let current = if sub { &view.sub_group } else { &view.group };
    let current = current.as_ref().map(|group| group.property_id.clone());
    let board = &*view.layout == "board" && !sub;
    let allowed = if board { COLUMNS.as_slice() } else { GROUPS.as_slice() };
    let fits: Vec<(Id, SharedString, &'static str)> = properties
        .iter()
        .filter(|property| allowed.contains(&&*property.kind))
        .map(|p| (p.id.clone(), SharedString::from(p.name.clone()), kind_of(&p.kind).icon))
        .collect();
    let name = fits.iter().find(|(id, ..)| Some(id) == current.as_ref());
    let hint = name.map_or("None".into(), |(_, name, _)| name.clone());
    let key = if sub { "subGroup" } else { "group" };
    let data = data.clone();
    menu.submenu("Layers", if sub { "Sub-group" } else { "Group" }, move |menu| {
        let none = to(&data, move |data, cx| data.change_view(json!({ key: null }), cx));
        let menu = menu.when(!board, |menu| menu.plain("None", none).checked(current.is_none()));
        fits.iter().fold(menu, |menu, (id, name, icon)| {
            let property = id.clone();
            let pick = to(&data, move |data, cx| {
                data.change_view(json!({ key: { "propertyId": property } }), cx);
            });
            menu.item(icon, name.clone(), pick).checked(Some(id) == current.as_ref())
        })
    })
    .hint(hint)
}

/// What each layout lets you choose about itself.
fn layout_options(menu: Menu, data: &Entity<Data>, view: &View, properties: &[Property]) -> Menu {
    let flag = |key: &str, unset: bool| view.flag(key).unwrap_or(unset);
    let value = |key: &str| view.options.get(key).cloned().unwrap_or(Value::Null);
    let icons = |menu| switch(menu, data, "Show page icon", "pageIcons", flag("pageIcons", true));
    let limit = |menu| {
        let now = view.number("loadLimit").unwrap_or(50.) as u32;
        let choices = [10_u32, 25, 50, 100, 10_000].map(|limit| {
            let name = if limit > 100 { "All".into() } else { format!("{limit} pages").into() };
            (json!(limit), name)
        });
        pick_one(
            menu,
            data,
            "ChevronsUpDown",
            "Load limit",
            "loadLimit",
            &json!(now),
            choices.to_vec(),
        )
    };
    let cards = |menu| {
        let unset = if &*view.layout == "gallery" { "cover" } else { "none" };
        let mut previews: Vec<(Value, SharedString)> =
            vec![(json!("none"), "None".into()), (json!("cover"), "Page cover".into())];
        let files = properties.iter().filter(|p| &*p.kind == "files");
        previews.extend(files.map(|p| (json!(p.id), SharedString::from(p.name.clone()))));
        let now = view.text("cardPreview").unwrap_or(unset);
        let menu =
            pick_one(menu, data, "Image", "Card preview", "cardPreview", &json!(now), previews);
        let sizes = [("small", "Small"), ("medium", "Medium"), ("large", "Large")];
        let sizes = sizes.map(|(id, name)| (json!(id), name.into())).to_vec();
        let now = json!(view.text("cardSize").unwrap_or("medium"));
        let menu = pick_one(menu, data, "Maximize2", "Card size", "cardSize", &now, sizes);
        switch(menu, data, "Fit image", "fitImage", flag("fitImage", false))
    };
    match &*view.layout {
        "table" => {
            let lines = flag("showVerticalLines", true);
            let menu = switch(menu, data, "Show vertical lines", "showVerticalLines", lines);
            let menu = icons(menu);
            let all = data.clone();
            let menu = menu.toggle("Wrap all content", flag("wrap", false), move |on, _, cx| {
                let change = json!({ "options": { "wrap": on, "wrapColumns": {} } });
                all.update(cx, |data, cx| data.change_view(change, cx));
            });
            limit(menu)
        }
        "board" => {
            let menu = cards(menu);
            let colored = flag("colorColumns", false);
            let menu = switch(menu, data, "Color columns", "colorColumns", colored);
            let hidden = flag("hideEmptyGroups", false);
            limit(icons(switch(menu, data, "Hide empty groups", "hideEmptyGroups", hidden)))
        }
        "gallery" => limit(icons(cards(menu))),
        "list" => limit(icons(menu)),
        "calendar" => {
            let dates = properties
                .iter()
                .filter(|p| matches!(&*p.kind, "date" | "created_time" | "last_edited_time"))
                .map(|p| (json!(p.id), SharedString::from(p.name.clone())))
                .collect();
            let now = value("dateProperty");
            let menu =
                pick_one(menu, data, "Calendar", "Show calendar by", "dateProperty", &now, dates);
            switch(menu, data, "Show weekends", "showWeekends", flag("showWeekends", true))
        }
        _ => menu,
    }
}

/// The settings of the view on screen.
pub fn settings(data: &Entity<Data>, place: Place, window: &mut Window, cx: &mut App) {
    let here = data.read(cx);
    let Some(view) = here.view().cloned() else {
        return;
    };
    let can = here.can_shape();
    let can_lock = here.can_edit() && !here.database.locked;
    let properties = here.properties().to_vec();
    let shown: Vec<Id> = here.columns().iter().map(|p| p.id.clone()).collect();
    let (data, at) = (data.clone(), place.clone());
    let link = {
        let path = format!("/{}/v/{}", here.id, view.id);
        store(cx).read(cx).client.url(&path).to_string()
    };
    let rows = !matches!(&*view.layout, "form" | "dashboard");
    let columns = rows && &*view.layout != "chart";
    let groups = matches!(&*view.layout, "table" | "board" | "list" | "gallery");
    let filters = view.filter.as_ref().map_or(0, filters::count);
    let sorts = view.sorts.len();
    let counted = |count: usize, one: &str| match count {
        0 => "None".to_string(),
        1 => format!("1 {one}"),
        count => format!("{count} {one}s"),
    };
    Menu::show(place, window, cx, move |menu| {
        let menu = menu.width(px(290.)).label("View settings");
        let (own, about, all) = (data.clone(), view.clone(), properties.clone());
        let layout = move |menu: Menu| {
            let menu = LAYOUTS.iter().fold(menu, |menu, layout| {
                let pick = to(&own, move |data, cx| {
                    data.change_view(json!({ "layout": layout }), cx);
                });
                menu.item(layout_icon(layout), layout_name(layout), pick)
                    .checked(&*about.layout == *layout)
            });
            layout_options(menu.rule(), &own, &about, &all)
        };
        let menu = menu.when(can, |menu| {
            menu.submenu(layout_icon(&view.layout), "Layout", layout)
                .hint(layout_name(&view.layout))
        });
        let (own, all, on_show) = (data.clone(), properties.clone(), shown.clone());
        let menu = menu.when(columns && can, |menu| {
            menu.submenu("Eye", "Property visibility", move |menu| {
                all.iter().filter(|p| &*p.kind != "title").fold(menu, |menu, property| {
                    let (data, id) = (own.clone(), property.id.clone());
                    let name = SharedString::from(property.name.clone());
                    menu.toggle(name, on_show.contains(&property.id), move |on, _, cx| {
                        data.update(cx, |data, cx| show_property(data, &id, on, cx));
                    })
                    .icon(kind_of(&property.kind).icon)
                })
            })
            .hint(format!("{} shown", shown.len()))
        });
        let (filter_data, sort_data) = (data.clone(), data.clone());
        let (filter_at, sort_at) = (at.clone(), at.clone());
        let menu = menu.when(rows, |menu| {
            menu.item("ListFilter", "Filter", move |window, cx| {
                filters::open(&filter_data, filter_at.clone(), window, cx);
            })
            .hint(counted(filters, "filter"))
            .item("ArrowDownUp", "Sort", move |window, cx| {
                filters::open_sorts(&sort_data, sort_at.clone(), window, cx);
            })
            .hint(counted(sorts, "sort"))
        });
        let menu = menu
            .when(groups && can, |menu| group_menu(menu, &data, &view, false, &properties))
            .when(can && matches!(&*view.layout, "table" | "board"), |menu| {
                group_menu(menu, &data, &view, true, &properties)
            });
        let menu = menu.when(can && columns, |menu| {
            crate::settings::color_menu(menu, &data, &view, &properties, &at)
        });
        let (id, locked) = (view.id.clone(), view.locked);
        let lock = to(&data, move |data, cx| {
            data.change_a_view(&id, json!({ "locked": !locked }), cx);
        });
        menu.rule()
            .when(can_lock, |menu| {
                menu.item("Lock", if locked { "Unlock view" } else { "Lock view" }, lock)
            })
            .item("Link", "Copy link to view", move |_, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string(link.clone()));
                Toast::new("Link to view copied").show(cx);
            })
    });
}

fn show_property(data: &mut Data, id: &Id, on: bool, cx: &mut Context<Data>) {
    let mut order: Vec<Id> = data.columns().iter().map(|p| p.id.clone()).collect();
    order.retain(|other| other != id);
    if on {
        order.push(id.clone());
    }
    data.change_view(json!({ "visibleProperties": order }), cx);
}

#[derive(Deserialize)]
struct Made {
    row: Row,
}

impl Surface {
    // ----- a row ------------------------------------------------------------------------------

    /// What can be done with a row, or with every ticked row when it's one of them.
    pub fn row_menu(
        &mut self,
        id: &Id,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let data = self.data.read(cx);
        let ticked = data.rows.as_ref().map(|rows| self.grid.row_ids(rows)).unwrap_or_default();
        let mut ids: Vec<Id> =
            ticked.into_iter().filter(|id| self.grid.ticked.contains(id)).collect();
        if !ids.contains(id) {
            ids = vec![id.clone()];
        }
        ids.dedup();
        let many = ids.len();
        let can = data.can_edit();
        let properties: Vec<Property> = data
            .properties()
            .iter()
            .filter(|p| !kind_of(&p.kind).computed && !matches!(&*p.kind, "title" | "button"))
            .cloned()
            .collect();
        let (surface, first) = (cx.entity(), id.clone());
        let links: Vec<String> = {
            let client = &store(cx).read(cx).client;
            ids.iter().map(|id| client.url(&format!("/{id}")).to_string()).collect()
        };
        // Moving a row by hand means nothing while the view sorts them.
        let by_hand = many == 1 && can && data.view().is_some_and(|view| view.sorts.is_empty());
        let place = Place::at(at);
        Menu::show(Place::at(at), window, cx, move |menu| {
            let copied = if many > 1 { "Links copied" } else { "Link copied" };
            let menu = menu
                .when(many > 1, |menu| menu.label(format!("{many} rows selected")))
                .when(many == 1, |menu| {
                    let open = first.clone();
                    menu.item(
                        "ArrowUpRight",
                        "Open",
                        on(&surface, move |this, _, cx| {
                            this.open_row(&open, cx);
                        }),
                    )
                    .rule()
                })
                .item("Link", if many > 1 { "Copy links" } else { "Copy link" }, move |_, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(links.join("\n")));
                    Toast::new(copied).show(cx);
                });
            if !can {
                return menu;
            }
            let (edit, edited, moved) = (surface.clone(), ids.clone(), first.clone());
            let menu = menu.rule().submenu("Pencil", "Edit property", move |menu| {
                properties.iter().fold(menu, |menu, property| {
                    let (id, rows, place) = (property.id.clone(), edited.clone(), place.clone());
                    let name = SharedString::from(property.name.clone());
                    let open = on(&edit, move |this, window, cx| {
                        let (data, id) = (this.data.clone(), id.clone());
                        let (rows, place) = (rows.clone(), place.clone());
                        window.defer(cx, move |window, cx| {
                            pickers::open_all(&data, &rows, &id, place, None, window, cx);
                        });
                    });
                    menu.item(kind_of(&property.kind).icon, name, open)
                })
            });
            let copies = ids.clone();
            let duplicate = on(&surface, move |this, _, cx| {
                this.data.update(cx, |data, cx| data.duplicate_rows(copies.clone(), cx));
            });
            let words =
                if many > 1 { format!("Duplicate {many} rows") } else { "Duplicate".into() };
            let (up, down) = (moved.clone(), moved);
            let remove = ids.clone();
            let delete = on(&surface, move |this, _, cx| this.delete(remove.clone(), cx));
            let gone = if many > 1 { format!("Delete {many} rows") } else { "Delete".into() };
            menu.item("Copy", words, duplicate)
                .when(by_hand, |menu| {
                    menu.item(
                        "ArrowUp",
                        "Move up",
                        on(&surface, move |this, _, cx| {
                            this.shift(&up, false, cx);
                        }),
                    )
                    .item(
                        "ArrowDown",
                        "Move down",
                        on(&surface, move |this, _, cx| {
                            this.shift(&down, true, cx);
                        }),
                    )
                })
                .rule()
                .item("Trash2", gone, delete)
                .danger()
        });
    }

    pub fn delete(&mut self, ids: Vec<Id>, cx: &mut Context<Self>) {
        self.grid.ticked.retain(|id| !ids.contains(id));
        self.grid.pick(None);
        self.data.update(cx, |data, cx| data.delete_rows(ids, cx));
    }

    /// One place up or down among the rows it's with.
    fn shift(&mut self, id: &Id, down: bool, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| {
            let Some(rows) = &data.rows else {
                return;
            };
            let group = rows.groups.iter().flatten().find(|g| g.rows.iter().any(|r| r.id == *id));
            let list = group.map_or(&rows.rows, |group| &group.rows);
            let Some(ix) = list.iter().position(|row| row.id == *id) else {
                return;
            };
            let key = group.map(|group| group.key.clone());
            let last = list.len() - 1;
            let ix = if down { ix + 1 } else { ix.wrapping_sub(1) };
            if ix <= last {
                data.move_row(id, key.as_deref(), key.as_deref(), ix, cx);
            }
        });
    }

    // ----- a column ----------------------------------------------------------------------------

    /// Behind a column's name.
    pub fn property_menu(&mut self, id: &Id, window: &mut Window, cx: &mut Context<Self>) {
        let place = Place::below(self.spots.columns.entry(id.clone()).or_default());
        self.show_column_menu(id, place, window, cx);
    }

    pub fn column_menu(
        &mut self,
        id: &Id,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.show_column_menu(id, Place::at(at), window, cx);
    }

    fn show_column_menu(
        &mut self,
        id: &Id,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.finish_edit(window, cx);
        let data = self.data.read(cx);
        let Some(property) = data.property(id).cloned() else {
            return;
        };
        let view = data.view().cloned().unwrap_or_default();
        let columns: Vec<Id> = data.columns().iter().map(|p| p.id.clone()).collect();
        let Some(position) = columns.iter().position(|other| other == id) else {
            return;
        };
        let (can_shape, title) = (data.can_shape(), &*property.kind == "title");
        let last = columns.len() - 1;
        let wrapped = crate::grid::wraps(&view, &property);
        let frozen = view.text("frozenPropertyId") == Some(id);
        let (surface, id, at) = (cx.entity(), id.clone(), place.clone());
        let data = self.data.clone();
        Menu::show(place, window, cx, move |menu| {
            let menu = menu.width(px(260.));
            let menu =
                menu.when(can_shape, |menu| property::entries(menu, &data, &property, at.clone()));
            let sort = |down: bool| {
                let id = id.clone();
                on(&surface, move |this, _, cx| {
                    let direction = if down { "desc" } else { "asc" }.into();
                    this.data.update(cx, |data, cx| {
                        let sorts = data.view().map(|view| view.sorts.clone());
                        let mut sorts = sorts.unwrap_or_default();
                        sorts.retain(|sort| sort.property != id);
                        sorts.insert(0, Sort { property: id.clone(), direction });
                        data.change_view(json!({ "sorts": sorts }), cx);
                    });
                })
            };
            let filter = id.clone();
            let menu = menu
                .rule()
                .item("ArrowUp", "Sort ascending", sort(false))
                .item("ArrowDown", "Sort descending", sort(true))
                .item(
                    "ListFilter",
                    "Filter",
                    on(&surface, move |_, window, cx| {
                        let (this, id) = (cx.entity(), filter.clone());
                        window.defer(cx, move |window, cx| {
                            this.update(cx, |this, cx| this.filter_by(&id, window, cx));
                        });
                    }),
                );
            if !can_shape {
                return menu;
            }
            let own = kind_of(&property.kind).aggregations;
            let now = view.aggregation(&id).unwrap_or("none").to_string();
            let hint = if now == "none" { "None" } else { aggregation_name(&now) };
            let (sums, summed) = (surface.clone(), id.clone());
            let menu = menu
                .submenu("Sigma", "Calculate", move |menu| totals(menu, &sums, &summed, own, &now))
                .hint(hint);
            let wide = view.options.get("wrapColumns").cloned();
            let wrap = {
                let (id, wide) = (id.clone(), wide.clone());
                on(&surface, move |this, _, cx| {
                    let mut each = wide.clone().unwrap_or_else(|| json!({}));
                    each[id.as_ref()] = json!(!wrapped);
                    this.data.update(cx, |data, cx| data.set_option("wrapColumns", each, cx));
                })
            };
            let widths = {
                let (surface, id) = (surface.clone(), id.clone());
                move |menu: Menu| {
                    let fit = id.clone();
                    let fitted = on(&surface, move |this, window, cx| {
                        this.fit_column(&fit, window, cx);
                    });
                    let sizes =
                        [("Narrow", 120.), ("Medium", 180.), ("Wide", 280.), ("Extra wide", 400.)];
                    sizes.iter().fold(
                        menu.plain("Fit to content", fitted).rule(),
                        |menu, (name, width)| {
                            let (id, width) = (id.clone(), *width);
                            menu.plain(
                                *name,
                                on(&surface, move |this, _, cx| {
                                    this.set_width(&id, width, cx);
                                }),
                            )
                        },
                    )
                }
            };
            let freeze = {
                let id = id.clone();
                on(&surface, move |this, _, cx| {
                    let to = if frozen { Value::Null } else { json!(id) };
                    this.data.update(cx, |data, cx| data.set_option("frozenPropertyId", to, cx));
                })
            };
            let insert = |after: bool| {
                let id = id.clone();
                on(&surface, move |this, _, cx| this.insert_column(&id, after, cx))
            };
            let shift = |to: usize| {
                let id = id.clone();
                on(&surface, move |this, _, cx| this.move_column(&id, to, cx))
            };
            let hide = id.clone();
            let menu = menu
                .item("WrapText", "Wrap text", wrap)
                .checked(wrapped)
                .submenu("ArrowLeftRight", "Width", widths)
                .item(
                    "Pin",
                    if frozen { "Unfreeze columns" } else { "Freeze up to column" },
                    freeze,
                )
                .rule()
                .item("ArrowLeftToLine", "Insert left", insert(false))
                .item("ArrowRightToLine", "Insert right", insert(true))
                .item("ArrowLeft", "Move left", shift(position.saturating_sub(1)))
                .disabled(position == 0)
                .item("ArrowRight", "Move right", shift(position + 2))
                .disabled(position == last)
                .item(
                    "EyeOff",
                    "Hide in view",
                    on(&surface, move |this, _, cx| {
                        this.data.update(cx, |data, cx| show_property(data, &hide, false, cx));
                    }),
                )
                .disabled(title);
            property::ending(menu, &data, &property)
        });
    }

    /// Adds a text column beside another and lets it be named.
    fn insert_column(&mut self, beside: &Id, after: bool, cx: &mut Context<Self>) {
        let beside = beside.clone();
        property::create(&self.data, "Property", "text", &json!({}), cx, move |data, made, cx| {
            let mut order: Vec<Id> = data.columns().iter().map(|p| p.id.clone()).collect();
            order.retain(|id| *id != made);
            let at = order.iter().position(|id| *id == beside).unwrap_or(order.len());
            order.insert((at + usize::from(after)).min(order.len()), made);
            data.change_view(json!({ "visibleProperties": order }), cx);
        });
    }

    pub fn totals_menu(&mut self, id: &Id, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(property) = data.property(id) else {
            return;
        };
        let own = kind_of(&property.kind).aggregations;
        let now = data.view().and_then(|view| view.aggregation(id)).unwrap_or("none").to_string();
        let (surface, id) = (cx.entity(), id.clone());
        let spot = self.spots.totals.entry(id.clone()).or_default().clone();
        Menu::show(Place::above(&spot), window, cx, move |menu| {
            totals(menu.label("Calculate"), &surface, &id, own, &now)
        });
    }

    pub fn new_property(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let place = Place::below(&self.spots.add_property).end();
        property::ask_for_new(&self.data, place, window, cx);
    }

    // ----- the page's tools ---------------------------------------------------------------------

    pub fn settings_menu(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        settings(&self.data, Place::below(&self.spots.settings).end(), window, cx);
    }

    /// The arrow beside "New": a blank row, or one of the database's templates.
    pub fn template_menu(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        #[derive(Deserialize)]
        struct Template {
            id: Id,
            title: String,
        }
        #[derive(Deserialize)]
        struct Templates {
            templates: Vec<Template>,
        }
        let data = self.data.read(cx);
        let source = data.source().clone();
        let default = data.database.default_template_id.clone();
        let client = store(cx).read(cx).client.clone();
        let found = client.get::<Templates>(&format!("/api/databases/{source}/templates"));
        let spot = spot.clone();
        cx.spawn_in(window, async move |this, cx| {
            let templates = found.await.map(|found| found.templates).unwrap_or_default();
            let _ = this.update_in(cx, |_, window, cx| {
                let surface = cx.entity();
                Menu::show(Place::below(&spot).end(), window, cx, move |menu| {
                    let blank = on(&surface, |this, window, cx| this.new_row(None, window, cx));
                    let menu = menu
                        .width(px(260.))
                        .label("Templates")
                        .item("FileText", "Blank row", blank)
                        .checked(default.is_none() && !templates.is_empty());
                    if templates.is_empty() {
                        return menu.plain("No templates yet", |_, _| {}).disabled(true);
                    }
                    templates.iter().fold(menu, |menu, template| {
                        let id = template.id.clone();
                        let title = match template.title.trim() {
                            "" => "Untitled".to_string(),
                            title => title.to_string(),
                        };
                        let make = on(&surface, move |this, _, cx| this.new_from(&id, cx));
                        menu.item("FileText", title, make)
                            .checked(default.as_ref() == Some(&template.id))
                    })
                });
            });
        })
        .detach();
    }

    fn new_from(&mut self, template: &Id, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let filter = data.view().and_then(|view| view.filter.as_ref());
        let me = crate::rules::me(cx);
        let values = filters::values_for(filter, data, me.as_deref());
        let path = format!("/api/databases/{}/rows", data.source());
        let body = json!({ "templateId": template, "values": values });
        self.data.update(cx, |data, cx| {
            let what = "Couldn’t make a row from that template";
            data.ask(Method::POST, &path, &body, what, cx, |_, made: Made, cx| {
                go(Route::Page(made.row.id), cx);
            });
        });
    }
}

fn totals(
    menu: Menu,
    surface: &Entity<Surface>,
    id: &Id,
    own: &'static [&'static str],
    now: &str,
) -> Menu {
    own.iter().fold(menu, |menu, aggregation| {
        let id = id.clone();
        let pick = on(surface, move |this, _, cx| {
            this.data.update(cx, |data, cx| {
                let all = data.view().and_then(|v| v.options.get("aggregations")?.as_object());
                let mut all: Map<String, Value> = all.cloned().unwrap_or_default();
                if *aggregation == "none" {
                    all.remove(id.as_ref());
                } else {
                    all.insert(id.to_string(), json!(aggregation));
                }
                data.set_option("aggregations", Value::Object(all), cx);
            });
        });
        menu.plain(aggregation_name(aggregation), pick).checked(*aggregation == now)
    })
}
