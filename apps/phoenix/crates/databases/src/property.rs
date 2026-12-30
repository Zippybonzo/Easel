//! Changing what a property is: its name, type, icon and settings, and adding new ones.

use crate::data::Data;
use crate::kind::{KINDS, Kind, kind_of};
use crate::number;
use crate::pickers::status_groups;
use crate::prompt;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, InteractiveElement, IntoElement, ParentElement, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Window, div, prelude::FluentBuilder, px,
};
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, Property, SelectOption};
use phoenix_ui::{
    ActiveTheme, COLORS, Confirm, IconPicked, IconPicker, IconTab, Menu, Place, TextInput, Toast,
    color_swatch, icon, open_popover,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

/// The types whose values can come out of it whole (convert.ts, `LOSSLESS`).
fn becomes(kind: &str) -> &'static [&'static str] {
    match kind {
        "title" => &["text"],
        "text" => &["select", "multi_select", "status", "url", "email", "phone", "number", "date"],
        "number" => &["text"],
        "select" => &["multi_select", "status", "text"],
        "multi_select" => &["select", "status", "text"],
        "status" => &["select", "multi_select", "text"],
        "url" => &["text", "email", "phone"],
        "email" => &["text", "url", "phone"],
        "phone" => &["text", "url", "email"],
        "checkbox" | "unique_id" => &["text", "number"],
        "date" | "person" | "files" | "formula" | "rollup" | "relation" | "place" => &["text"],
        "created_time" | "last_edited_time" => &["date", "text"],
        "created_by" | "last_edited_by" => &["person", "text"],
        _ => &[],
    }
}

/// Whether its values are text that can run over a line (lines.ts).
fn has_lines(kind: &str) -> bool {
    matches!(kind, "title" | "text" | "url" | "email" | "phone" | "formula" | "rollup")
}

pub(crate) fn config(
    data: &Entity<Data>,
    id: &Id,
    change: Value,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let (data, id) = (data.clone(), id.clone());
    move |_, cx| {
        data.update(cx, |data, cx| {
            data.change_property(&id, &json!({ "config": change }), cx);
        });
    }
}

/// A setting with a few answers, each a value to save.
pub(crate) fn answers(
    menu: Menu,
    data: &Entity<Data>,
    property: &Property,
    icon: &'static str,
    label: &'static str,
    key: &'static str,
    unset: Value,
    choices: Vec<(Value, SharedString)>,
) -> Menu {
    let now = property.config.get(key).filter(|value| !value.is_null()).cloned().unwrap_or(unset);
    let hint = choices.iter().find(|(value, _)| *value == now).map(|(_, name)| name.clone());
    let (data, id) = (data.clone(), property.id.clone());
    menu.submenu(icon, label, move |menu| {
        choices.iter().fold(menu, |menu, (value, name)| {
            menu.plain(name.clone(), config(&data, &id, json!({ key: value })))
                .checked(*value == now)
        })
    })
    .hint(hint.unwrap_or_default())
}

pub(crate) fn named<const N: usize>(
    list: [(&'static str, &'static str); N],
) -> Vec<(Value, SharedString)> {
    list.iter().map(|(id, name)| (json!(id), SharedString::from(*name))).collect()
}

/// How a number looks, whether it's typed or worked out.
pub(crate) fn number_settings(menu: Menu, data: &Entity<Data>, property: &Property) -> Menu {
    let key = if &*property.kind == "number" { "format" } else { "numberFormat" };
    let formats =
        number::FORMATS.iter().map(|(id, name)| (json!(id), SharedString::from(*name))).collect();
    let menu =
        answers(menu, data, property, "Hash", "Number format", key, json!("number"), formats);
    let mut places: Vec<(Value, SharedString)> = vec![(Value::Null, "Automatic".into())];
    places.extend((0..5).map(|n| {
        let name = match n {
            0 => "No decimals".to_string(),
            1 => "1 decimal".to_string(),
            n => format!("{n} decimals"),
        };
        (json!(n), name.into())
    }));
    let menu =
        answers(menu, data, property, "Hash", "Decimal places", "precision", Value::Null, places);
    let shapes = named([("number", "Number"), ("bar", "Bar"), ("ring", "Ring")]);
    let menu =
        answers(menu, data, property, "BarChart3", "Show as", "showAs", json!("number"), shapes);
    if matches!(property.text("showAs"), None | Some("number")) {
        return menu;
    }
    let (data, id) = (data.clone(), property.id.clone());
    let now = property.text("color").unwrap_or("blue").to_string();
    menu.submenu("Palette", "Colour", move |menu| {
        let (data, id) = (data.clone(), id.clone());
        colors(menu, &now, move |color, cx| {
            data.update(cx, |data, cx| {
                data.change_property(&id, &json!({ "config": { "color": color } }), cx);
            });
        })
    })
}

pub(crate) fn colors(
    menu: Menu,
    now: &str,
    pick: impl Fn(&'static str, &mut App) + Clone + 'static,
) -> Menu {
    COLORS.iter().fold(menu, |menu, (id, name)| {
        let pick = pick.clone();
        menu.plain(*name, move |_, cx| pick(id, cx))
            .mark(move |_, cx| color_swatch(id, true, cx))
            .checked(*id == now)
    })
}

// ----- options ----------------------------------------------------------------------------------

fn send(
    data: &Entity<Data>,
    method: Method,
    path: String,
    body: Value,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let data = data.clone();
    move |_, cx| {
        data.update(cx, |data, cx| {
            data.change(method.clone(), &path, &body, "Couldn’t save the property", cx);
        });
    }
}

/// Two options with one name would be picked between by eye.
fn taken(property: &Property, name: &str, except: Option<&str>) -> bool {
    let key = crate::value::squeeze(name).to_lowercase();
    property.options.iter().any(|option| {
        Some(&*option.id) != except && crate::value::squeeze(&option.name).to_lowercase() == key
    })
}

fn refuse(name: &str, cx: &mut App) {
    Toast::new(format!("“{name}” is already an option here")).error().show(cx);
}

fn option_path(property: &Property, option: &SelectOption) -> String {
    format!("/api/properties/{}/options/{}", property.id, option.id)
}

/// Renaming and recolouring an option, which a board's columns can do too.
pub fn option_looks(
    menu: Menu,
    data: &Entity<Data>,
    property: &Property,
    option: &SelectOption,
    at: &Place,
) -> Menu {
    let path = option_path(property, option);
    let rename = {
        let (data, property, at) = (data.clone(), property.clone(), at.clone());
        let (path, id, now) = (path.clone(), option.id.clone(), option.name.clone());
        move |window: &mut Window, cx: &mut App| {
            let (data, property) = (data.clone(), property.clone());
            let (path, id) = (path.clone(), id.clone());
            let now = SharedString::from(now.clone());
            prompt::text(at.clone(), "Option name", now, window, cx, move |name, window, cx| {
                if taken(&property, &name, Some(&id)) {
                    return refuse(&name, cx);
                }
                send(&data, Method::PATCH, path.clone(), json!({ "name": name }))(window, cx);
            });
        }
    };
    let (data, now) = (data.clone(), option.color.clone());
    menu.item("Pencil", "Rename", rename).submenu("Palette", "Colour", move |menu| {
        let (data, path) = (data.clone(), path.clone());
        colors(menu, &now, move |color, cx| {
            data.update(cx, |data, cx| {
                let what = "Couldn’t save the property";
                data.change(Method::PATCH, &path, &json!({ "color": color }), what, cx);
            });
        })
    })
}

fn option_menu(
    menu: Menu,
    data: &Entity<Data>,
    property: &Property,
    option: &SelectOption,
    at: &Place,
) -> Menu {
    let path = option_path(property, option);
    let patch = |body: Value| send(data, Method::PATCH, path.clone(), body);
    let menu = option_looks(menu, data, property, option, at);
    let status = &*property.kind == "status";
    let groups = status_groups(property);
    let own = option.group.as_deref().or_else(|| groups.first().map(|(id, _)| id.as_str()));
    let same = |other: &&SelectOption| {
        !status || other.group.as_deref().or_else(|| groups.first().map(|g| g.0.as_str())) == own
    };
    let mut beside: Vec<&SelectOption> = property.options.iter().filter(same).collect();
    beside.sort_by(|a, b| a.sort_index.total_cmp(&b.sort_index));
    let ix = beside.iter().position(|other| other.id == option.id).unwrap_or(0);
    let index = |ix: Option<usize>| ix.and_then(|ix| beside.get(ix)).map(|o| o.sort_index);
    let up = crate::data::between(index(ix.checked_sub(2)), index(ix.checked_sub(1)));
    let down = crate::data::between(index(Some(ix + 1)), index(Some(ix + 2)));
    let menu = menu
        .item("ArrowUp", "Move up", patch(json!({ "sortIndex": up })))
        .disabled(ix == 0)
        .item("ArrowDown", "Move down", patch(json!({ "sortIndex": down })))
        .disabled(ix + 1 >= beside.len());
    let menu = menu.when(status, |menu| {
        let (data, path) = (data.clone(), path.clone());
        let (groups, own) = (groups.clone(), own.map(str::to_string));
        menu.submenu("Layers", "Group", move |menu| {
            groups.iter().fold(menu, |menu, (id, name)| {
                let to = send(&data, Method::PATCH, path.clone(), json!({ "group": id }));
                menu.plain(name.clone(), to).checked(Some(id) == own.as_ref())
            })
        })
    });
    let ask = |name: &str| format!("Delete the option “{name}”?");
    delete_option(menu.rule(), data, property, option, "Delete option", ask, "row")
}

/// Asks first when anything has it.
pub fn delete_option(
    menu: Menu,
    data: &Entity<Data>,
    property: &Property,
    option: &SelectOption,
    label: &'static str,
    ask: impl Fn(&str) -> String,
    each: &'static str,
) -> Menu {
    #[derive(Deserialize)]
    struct Usage {
        count: u32,
    }
    let path = option_path(property, option);
    let (data, title) = (data.clone(), ask(&option.name));
    menu.item("Trash2", label, move |window, cx| {
        let client = phoenix_core::store(cx).read(cx).client.clone();
        let used = client.get::<Usage>(&format!("{path}/usage"));
        let delete = send(&data, Method::DELETE, path.clone(), json!({}));
        let title = title.clone();
        window
            .spawn(cx, async move |cx| {
                let count = used.await.map_or(0, |used| used.count);
                let _ = cx.update(|window, cx| {
                    if count == 0 {
                        return delete(window, cx);
                    }
                    let detail = match (each, count) {
                        ("card", 1) => {
                            "1 card is in this group. The card itself is not deleted.".into()
                        }
                        ("card", _) => format!(
                            "{count} cards are in this group. The cards themselves are not deleted."
                        ),
                        (_, 1) => "It is used by 1 row, which will lose this value.".into(),
                        _ => format!("It is used by {count} rows, which will lose this value."),
                    };
                    Confirm::new(title).detail(detail).action(label).ask(window, cx, delete);
                });
            })
            .detach();
    })
    .danger()
}

/// Names a new option, as a board does for a new column.
pub fn ask_for_option(
    data: &Entity<Data>,
    property: &Property,
    group: Option<String>,
    place: impl Into<Place>,
    window: &mut Window,
    cx: &mut App,
) {
    let (data, property) = (data.clone(), property.clone());
    let empty = SharedString::default();
    prompt::text(place, "Option name", empty, window, cx, move |name, window, cx| {
        if taken(&property, &name, None) {
            return refuse(&name, cx);
        }
        let path = format!("/api/properties/{}/options", property.id);
        let body = match &group {
            Some(group) => json!({ "name": name, "group": group }),
            None => json!({ "name": name }),
        };
        send(&data, Method::POST, path, body)(window, cx);
    });
}

fn options_menu(menu: Menu, data: &Entity<Data>, property: &Property, at: &Place) -> Menu {
    let status = &*property.kind == "status";
    let groups =
        if status { status_groups(property) } else { vec![(String::new(), String::new())] };
    let known = |id: &str| groups.iter().any(|(group, _)| group == id);
    let mut sorted: Vec<&SelectOption> = property.options.iter().collect();
    sorted.sort_by(|a, b| a.sort_index.total_cmp(&b.sort_index));
    let mut menu = menu.width(px(240.));
    for (ix, (group, title)) in groups.iter().enumerate() {
        if status {
            menu = menu.label(title.clone());
        }
        let inside = sorted.iter().filter(|option| match option.group.as_deref() {
            _ if !status => true,
            Some(own) if known(own) => own == group,
            _ => ix == 0,
        });
        for option in inside {
            let (data, property, one) = (data.clone(), property.clone(), (*option).clone());
            let (at, color) = (at.clone(), option.color.clone());
            menu = menu
                .submenu("Tag", SharedString::from(option.name.clone()), move |menu| {
                    option_menu(menu, &data, &property, &one, &at)
                })
                .mark(move |_, cx| color_swatch(&color, true, cx));
        }
        let (data, property, at) = (data.clone(), property.clone(), at.clone());
        let group = status.then(|| group.clone());
        menu = menu.item("Plus", "Add option", move |window, cx| {
            ask_for_option(&data, &property, group.clone(), at.clone(), window, cx);
        });
    }
    menu
}

// ----- one property's menu ----------------------------------------------------------------------

/// The settings a type has of its own.
fn configure(menu: Menu, data: &Entity<Data>, property: &Property, at: &Place) -> Menu {
    let id = property.id.clone();
    match &*property.kind {
        "number" => number_settings(menu, data, property),
        "formula" => crate::settings::formula(menu, data, property, at),
        "relation" => crate::settings::relation(menu, data, property, at),
        "rollup" => crate::settings::rollup(menu, data, property, at),
        "select" | "multi_select" | "status" => options_menu(menu, data, property, at),
        "date" | "created_time" | "last_edited_time" => {
            let dates = named([
                ("default", "Default"),
                ("full", "Full date"),
                ("relative", "Relative"),
                ("month_day_year", "Month/Day/Year"),
                ("day_month_year", "Day/Month/Year"),
                ("year_month_day", "Year/Month/Day"),
            ]);
            let times = named([("default", "Default"), ("12", "12 hour"), ("24", "24 hour")]);
            let unset = json!("default");
            let menu = answers(
                menu,
                data,
                property,
                "Calendar",
                "Date format",
                "dateFormat",
                unset.clone(),
                dates,
            );
            answers(menu, data, property, "Clock", "Time format", "timeFormat", unset, times)
        }
        "person" => {
            let limits = named([("single", "One person"), ("multiple", "No limit")]);
            let menu =
                answers(menu, data, property, "User", "Limit", "limit", json!("multiple"), limits);
            let on = property.config.get("notifyOnAssign") != Some(&json!(false));
            let data = data.clone();
            menu.toggle("Notify when assigned", on, move |on, window, cx| {
                config(&data, &id, json!({ "notifyOnAssign": on }))(window, cx);
            })
        }
        "url" => {
            let on = property.config.get("showFullUrl") != Some(&json!(false));
            let data = data.clone();
            menu.toggle("Show full URL", on, move |on, window, cx| {
                config(&data, &id, json!({ "showFullUrl": on }))(window, cx);
            })
        }
        "unique_id" => {
            let (data, at) = (data.clone(), at.clone());
            let now = SharedString::from(property.text("prefix").unwrap_or("").to_string());
            let hint = now.clone();
            menu.item("Hash", "Prefix", move |window, cx| {
                let (data, id) = (data.clone(), id.clone());
                prompt::text(at.clone(), "TASK", now.clone(), window, cx, move |text, w, cx| {
                    config(&data, &id, json!({ "prefix": text }))(w, cx);
                });
            })
            .hint(hint)
        }
        _ => menu,
    }
}

fn has_settings(property: &Property) -> bool {
    matches!(
        &*property.kind,
        "number"
            | "formula"
            | "relation"
            | "rollup"
            | "select"
            | "multi_select"
            | "status"
            | "date"
            | "created_time"
            | "last_edited_time"
            | "person"
            | "url"
            | "unique_id"
    )
}

/// The first part of a column's menu: what the property is.
pub fn entries(menu: Menu, data: &Entity<Data>, property: &Property, at: Place) -> Menu {
    let id = property.id.clone();
    let kind = kind_of(&property.kind);
    let title = &*property.kind == "title";
    let rename = {
        let (data, id, at) = (data.clone(), id.clone(), at.clone());
        let now = SharedString::from(property.name.clone());
        move |window: &mut Window, cx: &mut App| {
            let (data, id) = (data.clone(), id.clone());
            prompt::text(
                at.clone(),
                "Property name",
                now.clone(),
                window,
                cx,
                move |name, _, cx| {
                    if !name.is_empty() {
                        data.update(cx, |data, cx| {
                            data.change_property(&id, &json!({ "name": name }), cx);
                        });
                    }
                },
            );
        }
    };
    let menu = menu.item("Pencil", "Rename", rename);
    let menu = {
        let (data, property) = (data.clone(), property.clone());
        let kinds = becomes(&property.kind);
        menu.submenu(kind.icon, "Type", move |menu| {
            kinds.iter().fold(menu, |menu, to| {
                let (data, property) = (data.clone(), property.clone());
                let to = kind_of(to);
                menu.item(to.icon, to.name, move |_, cx| convert(&data, &property, to, cx))
            })
        })
        .hint(kind.name)
        .disabled(title || kinds.is_empty())
    };
    let pick_icon = {
        let (data, id, at) = (data.clone(), id.clone(), at.clone());
        let now =
            property.text("icon").map(|name| PageIcon::Lucide { name: name.into(), color: None });
        move |window: &mut Window, cx: &mut App| {
            let (data, id) = (data.clone(), id.clone());
            let picker =
                cx.new(|cx| IconPicker::new(now.clone(), window, cx).tabs(&[IconTab::Icons]));
            cx.subscribe(&picker, move |_, picked: &IconPicked, cx| {
                let name = match &picked.0 {
                    Some(PageIcon::Lucide { name, .. }) => json!(name),
                    _ => Value::Null,
                };
                data.update(cx, |data, cx| {
                    data.change_property(&id, &json!({ "config": { "icon": name } }), cx);
                });
            })
            .detach();
            open_popover(at.clone(), picker, window, cx);
        }
    };
    let menu = menu.item("Smile", "Icon", pick_icon).when(has_settings(property), |menu| {
        let (data, property, at) = (data.clone(), property.clone(), at.clone());
        let label = match &*property.kind {
            "select" | "multi_select" | "status" => "Edit options",
            _ => "Configure",
        };
        menu.submenu("Settings2", label, move |menu| configure(menu, &data, &property, &at))
    });
    menu.when(has_lines(&property.kind), |menu| {
        let now = property.config.get("multiline").cloned().unwrap_or(Value::Null);
        let data = data.clone();
        let hint = match now.as_bool() {
            None => "Automatic",
            Some(true) => "Multiple lines",
            Some(false) => "One line",
        };
        menu.submenu("WrapText", "Lines", move |menu| {
            let choices = [
                (Value::Null, "Automatic", "Long values wrap on pages"),
                (json!(true), "Multiple lines", "On pages and in tables"),
                (json!(false), "One line", "Cut off at the edge"),
            ];
            choices.into_iter().fold(menu, |menu, (value, name, about)| {
                let on = value == now;
                let set = config(&data, &id, json!({ "multiline": value }));
                menu.plain(name, set).description(about).checked(on)
            })
        })
        .hint(hint)
    })
}

/// The last part: copying it and taking it away.
pub fn ending(menu: Menu, data: &Entity<Data>, property: &Property) -> Menu {
    let title = &*property.kind == "title";
    let whole = matches!(
        &*property.kind,
        "text"
            | "number"
            | "select"
            | "multi_select"
            | "status"
            | "date"
            | "person"
            | "checkbox"
            | "url"
            | "email"
            | "phone"
            | "files"
            | "place"
    );
    let path = format!("/api/properties/{}", property.id);
    let copy = |values: bool| {
        let (data, path) = (data.clone(), format!("{path}/duplicate"));
        move |_: &mut Window, cx: &mut App| {
            data.update(cx, |data, cx| {
                let body = json!({ "withValues": values });
                let what = "Couldn’t duplicate the property";
                data.change(Method::POST, &path, &body, what, cx);
            });
        }
    };
    let gone = {
        let (data, path) = (data.clone(), path.clone());
        move |_: &mut Window, cx: &mut App| {
            let (own, restore) = (data.clone(), format!("{path}/restore"));
            data.update(cx, |data, cx| {
                let what = "Couldn’t delete the property";
                data.ask(Method::DELETE, &path, &json!({}), what, cx, move |_, _: Value, cx| {
                    Toast::new("Property deleted. It can be restored for 30 days.")
                        .action("Undo", move |_, cx| {
                            own.update(cx, |data, cx| {
                                let what = "Couldn’t restore the property";
                                data.change(Method::POST, &restore, &json!({}), what, cx);
                            });
                        })
                        .show(cx);
                });
            });
        }
    };
    menu.rule()
        .item("Copy", "Duplicate property", copy(false))
        .disabled(title)
        .when(whole, |menu| menu.item("CopyPlus", "Duplicate with values", copy(true)))
        .rule()
        .item("Trash2", "Delete property", gone)
        .danger()
        .disabled(title)
}

fn convert(data: &Entity<Data>, property: &Property, to: &'static Kind, cx: &mut App) {
    let path = format!("/api/properties/{}/convert", property.id);
    data.update(cx, |data, cx| {
        let what = "Couldn’t change the property type";
        let body = json!({ "type": to.id });
        data.ask(Method::POST, &path, &body, what, cx, |_, _: Value, cx| {
            Toast::new(format!("Changed to {}", to.name)).show(cx);
        });
    });
}

/// Makes a property. `then` hears its id, once it's among the others.
pub fn create(
    data: &Entity<Data>,
    name: &str,
    kind: &str,
    config: &Value,
    cx: &mut App,
    then: impl FnOnce(&mut Data, Id, &mut Context<Data>) + 'static,
) {
    #[derive(Deserialize)]
    struct Made {
        property: Property,
    }
    data.update(cx, |data, cx| {
        let path = format!("/api/databases/{}/properties", data.source());
        let body = json!({ "name": name, "type": kind, "config": config });
        let what = "Couldn’t add the property";
        data.ask(Method::POST, &path, &body, what, cx, |data, made: Made, cx| {
            let id = made.property.id.clone();
            data.add_property(made.property);
            then(data, id, cx);
        });
    });
}

// ----- a new one --------------------------------------------------------------------------------

/// The type a name asks for: "Due date" is a date, "Budget" money (ui/suggest.ts).
fn suggest(name: &str) -> Option<(&'static str, Option<&'static str>)> {
    const WORDS: [(&str, &str); 13] = [
        ("email", "email e-mail mail"),
        ("phone", "phone mobile telephone tel"),
        ("url", "url urls link links website site homepage linkedin github recording"),
        (
            "date",
            "date dates deadline due birthday when start starts started end ends finished \
             scheduled timeline",
        ),
        (
            "money",
            "price prices cost costs budget amount salary revenue fee fees spend expense \
             expenses income payment mrr arr",
        ),
        ("percent", "progress percent percentage % probability completion grade weight"),
        (
            "person",
            "owner owners assignee assignees assigned reviewer reviewers approver interviewer \
             manager attendee attendees participant participants member members people who host",
        ),
        (
            "files",
            "file files attachment attachments image images photo photos picture pictures \
             screenshot screenshots receipt receipts document documents cv resume logo",
        ),
        ("place", "address venue place"),
        ("status", "status state stage phase"),
        ("multi_select", "tags labels topics skills keywords genres channels platforms categories"),
        (
            "select",
            "priority category type kind level severity size tier quarter effort impact \
             department difficulty mood",
        ),
        (
            "number",
            "count number qty quantity total points score estimate hours minutes min mins days \
             weeks age rank # stock",
        ),
    ];
    let name = name.trim().to_lowercase();
    if name.is_empty() {
        return None;
    }
    let asks = ["is ", "has ", "have ", "can ", "should ", "did ", "was ", "were ", "needs "];
    let done = ["done", "complete", "completed", "archived", "approved", "paid", "booked"];
    if name.ends_with('?')
        || asks.iter().any(|word| name.starts_with(word))
        || done.contains(&&*name)
    {
        return Some(("checkbox", None));
    }
    let words: Vec<&str> =
        name.split(|c: char| !c.is_alphanumeric() && !"%#-".contains(c)).collect();
    let kind = |word: &str| {
        WORDS.iter().find(|(_, list)| list.split_whitespace().any(|w| w == word)).map(|(k, _)| *k)
    };
    // The last word is the thing ("Payment status" is a status, not money); an earlier one only
    // says so when nothing better does ("Price per seat").
    let last = words.last().and_then(|word| kind(word));
    let found = last.or_else(|| words.iter().find_map(|word| kind(word)));
    match found {
        Some("money") => Some(("number", Some(number::own_currency()))),
        Some("percent") => Some(("number", Some("percent"))),
        Some(kind) => Some((kind, None)),
        None if name.ends_with(" on") || name.ends_with(" at") => Some(("date", None)),
        None => None,
    }
}

struct NewProperty {
    data: Entity<Data>,
    name: Entity<InputState>,
    _typing: Subscription,
}

impl EventEmitter<DismissEvent> for NewProperty {}

impl Focusable for NewProperty {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.focus_handle(cx)
    }
}

/// Asks for a new property's name and type.
pub fn ask_for_new(data: &Entity<Data>, place: Place, window: &mut Window, cx: &mut App) {
    let data = data.clone();
    let menu = cx.new(|cx| {
        let name = cx.new(|cx| InputState::new(window, cx).placeholder("Property name"));
        let typing = cx.subscribe(&name, |this: &mut NewProperty, name, event, cx| match event {
            InputEvent::Change => cx.notify(),
            InputEvent::PressEnter { .. } if !name.read(cx).value().trim().is_empty() => {
                let (kind, format) = suggest(&name.read(cx).value()).unwrap_or(("text", None));
                this.make(kind, format, cx);
            }
            _ => {}
        });
        NewProperty { data, name, _typing: typing }
    });
    open_popover(place, menu, window, cx);
}

impl NewProperty {
    fn make(&mut self, kind: &str, format: Option<&str>, cx: &mut Context<Self>) {
        let typed = self.name.read(cx).value().trim().to_string();
        let name = if typed.is_empty() { kind_of(kind).name.to_string() } else { typed };
        let config = format.map_or_else(|| json!({}), |format| json!({ "format": format }));
        create(&self.data, &name, kind, &config, cx, |_, _, _| {});
        cx.emit(DismissEvent);
    }

    fn row(
        &self,
        id: &str,
        kind: &'static Kind,
        format: Option<&'static str>,
        lit: bool,
        cx: &Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (wash, dim, faint) = (theme.bg_hover, theme.text_secondary, theme.text_tertiary);
        let shown = format.map(|format| format!("as {}", number::format_name(format)));
        div()
            .id(SharedString::from(format!("{id}-{}", kind.id)))
            .role(Role::MenuItem)
            .aria_label(kind.name)
            .h(px(28.))
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .when(lit, |this| this.bg(wash))
            .hover(move |style| style.bg(wash))
            .child(icon(kind.icon).size(px(15.)).color(dim))
            .child(
                div()
                    .min_w_0()
                    .flex_1()
                    .truncate()
                    .child(kind.name)
                    .children(shown.map(|as_| div().pl(px(4.)).text_color(faint).child(as_))),
            )
            .when(lit, |this| this.child(div().text_size(px(12.)).text_color(faint).child("Enter")))
            .on_click(cx.listener(move |this, _, _, cx| this.make(kind.id, format, cx)))
            .into_any_element()
    }
}

impl Render for NewProperty {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let typed = self.name.read(cx).value();
        let suggested = suggest(&typed);
        let faint = cx.theme().text_secondary;
        let heading = |text: &'static str| {
            div()
                .px(px(8.))
                .pt(px(8.))
                .pb(px(4.))
                .text_size(px(12.))
                .text_color(faint)
                .child(text)
                .into_any_element()
        };
        let mut rows = Vec::new();
        if let Some((kind, format)) = suggested {
            rows.push(heading("Suggested"));
            rows.push(self.row("suggested", kind_of(kind), format, true, cx));
        }
        const ADVANCED: [&str; 5] = ["relation", "formula", "rollup", "button", "verification"];
        const AUTOMATIC: [&str; 5] =
            ["created_time", "created_by", "last_edited_time", "last_edited_by", "unique_id"];
        let group = |kind: &Kind| match kind.id {
            id if ADVANCED.contains(&id) => 1,
            id if AUTOMATIC.contains(&id) => 2,
            _ => 0,
        };
        for (ix, name) in ["Basic", "Advanced", "Automatic"].into_iter().enumerate() {
            rows.push(heading(name));
            for kind in KINDS.iter().filter(|kind| kind.id != "title" && group(kind) == ix) {
                // What's suggested is above already, unless it has a format this one doesn't.
                if suggested != Some((kind.id, None)) {
                    let lit = suggested.is_none() && !typed.trim().is_empty() && kind.id == "text";
                    rows.push(self.row("kind", kind, None, lit, cx));
                }
            }
        }
        div()
            .w(px(240.))
            .text_size(px(14.))
            .child(div().p(px(6.)).pb(px(0.)).child(TextInput::new(&self.name).height(px(30.))))
            .child(
                div()
                    .id("new-property-types")
                    .max_h(px(360.))
                    .overflow_y_scroll()
                    .p(px(4.))
                    .children(rows),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_ask_for_types() {
        assert_eq!(suggest("Due date"), Some(("date", None)));
        assert_eq!(suggest("Payment status"), Some(("status", None)));
        assert_eq!(suggest("Shipped?"), Some(("checkbox", None)));
        assert_eq!(suggest("Progress"), Some(("number", Some("percent"))));
        assert_eq!(suggest("Price per seat").map(|(kind, _)| kind), Some("number"));
        assert_eq!(suggest("Applied on"), Some(("date", None)));
        assert_eq!(suggest("Banana"), None);
    }
}
