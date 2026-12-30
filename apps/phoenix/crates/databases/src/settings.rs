//! Settings that need more than a fixed list of answers: relations, rollups, formulas and a
//! view's colour settings (ui/property-config.tsx, ui/color-rules-panel.tsx).

use crate::data::{Data, new_id};
use crate::filters;
use crate::prompt::Prompt;
use crate::property::{answers, colors, config, named, number_settings};
use gpui_kit::{App, AppContext, Entity, SharedString, Window, px};
use phoenix_core::store;
use phoenix_model::database::{FilterGroup, Id, Property, View};
use phoenix_ui::{Menu, Place, color_swatch, open_popover};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Database {
    id: Id,
    #[serde(default)]
    title: String,
}

#[derive(Deserialize)]
struct Databases {
    databases: Vec<Database>,
}

#[derive(Deserialize)]
struct Properties {
    properties: Vec<Property>,
}

fn untitled(title: &str) -> SharedString {
    SharedString::from(if title.is_empty() { "Untitled" } else { title }.to_string())
}

/// Fetches what a list is made of, then shows it where the menu was.
fn pick_from<T: serde::de::DeserializeOwned + Send + 'static>(
    path: String,
    at: Place,
    window: &mut Window,
    cx: &mut App,
    build: impl FnOnce(Menu, T) -> Menu + 'static,
) {
    let found = store(cx).read(cx).client.clone().get::<T>(&path);
    window
        .spawn(cx, async move |cx| {
            let Ok(found) = found.await else {
                return;
            };
            let _ = cx.update(|window, cx| {
                Menu::show(at, window, cx, move |menu| build(menu.width(px(260.)), found));
            });
        })
        .detach();
}

pub fn relation(menu: Menu, data: &Entity<Data>, property: &Property, at: &Place) -> Menu {
    let pick = {
        let (data, id, at) = (data.clone(), property.id.clone(), at.clone());
        let now = property.text("targetDatabaseId").map(str::to_string);
        move |window: &mut Window, cx: &mut App| {
            let (data, id, now) = (data.clone(), id.clone(), now.clone());
            // This database's own sources go first, named as their tabs name them.
            let sources = &data.read(cx).database.sources;
            let own: Vec<(Id, SharedString)> =
                sources.iter().map(|s| (s.id.clone(), untitled(&s.title))).collect();
            let path = "/api/databases".to_string();
            pick_from::<Databases>(path, at.clone(), window, cx, move |menu, found| {
                let mut all = own;
                for other in found.databases {
                    if !all.iter().any(|(id, _)| *id == other.id) {
                        all.push((other.id, untitled(&other.title)));
                    }
                }
                all.into_iter().fold(menu, |menu, (target, title)| {
                    let on = now.as_deref() == Some(&*target);
                    let set = config(&data, &id, json!({ "targetDatabaseId": target }));
                    menu.plain(title, set).checked(on)
                })
            });
        }
    };
    let menu = menu.item("Database", "Related database", pick);
    let limits = named([("single", "One page"), ("multiple", "No limit")]);
    let menu =
        answers(menu, data, property, "ArrowDownUp", "Limit", "limit", json!("multiple"), limits);
    let on = property.config.get("twoWay") == Some(&json!(true));
    let (data, id) = (data.clone(), property.id.clone());
    menu.toggle("Show on the related database", on, move |on, window, cx| {
        config(&data, &id, json!({ "twoWay": on }))(window, cx);
    })
}

/// How a rollup can add things up (properties/rollup.ts).
const FUNCTIONS: [(&str, &str); 21] = [
    ("show_original", "Show original"),
    ("count_all", "Count all"),
    ("count_values", "Count values"),
    ("count_unique", "Count unique values"),
    ("count_empty", "Count empty"),
    ("count_not_empty", "Count not empty"),
    ("percent_empty", "Percent empty"),
    ("percent_not_empty", "Percent not empty"),
    ("sum", "Sum"),
    ("average", "Average"),
    ("median", "Median"),
    ("min", "Min"),
    ("max", "Max"),
    ("range", "Range"),
    ("earliest_date", "Earliest date"),
    ("latest_date", "Latest date"),
    ("date_range", "Date range"),
    ("checked", "Checked"),
    ("unchecked", "Unchecked"),
    ("percent_checked", "Percent checked"),
    ("percent_unchecked", "Percent unchecked"),
];

pub fn rollup(mut menu: Menu, data: &Entity<Data>, property: &Property, at: &Place) -> Menu {
    let (own, id) = (data.clone(), property.id.clone());
    let through = property.text("relationPropertyId").map(str::to_string);
    let relation = {
        let through = through.clone();
        move |menu: Menu, cx_data: &[(Id, SharedString)]| {
            cx_data.iter().fold(menu, |menu, (relation, name)| {
                let on = through.as_deref() == Some(&**relation);
                let set = config(&own, &id, json!({ "relationPropertyId": relation }));
                menu.plain(name.clone(), set).checked(on)
            })
        }
    };
    let pick_relation = {
        let (data, at) = (data.clone(), at.clone());
        move |window: &mut Window, cx: &mut App| {
            let relations: Vec<(Id, SharedString)> = data
                .read(cx)
                .properties()
                .iter()
                .filter(|p| &*p.kind == "relation")
                .map(|p| (p.id.clone(), untitled(&p.name)))
                .collect();
            let relation = relation.clone();
            Menu::show(at.clone(), window, cx, move |menu| {
                if relations.is_empty() {
                    return menu.plain("Add a relation property first", |_, _| {}).disabled(true);
                }
                relation(menu.width(px(240.)), &relations)
            });
        }
    };
    menu = menu.item("ArrowUpRight", "Relation", pick_relation);

    let pick_property = {
        let (data, id, at) = (data.clone(), property.id.clone(), at.clone());
        let now = property.text("targetPropertyId").map(str::to_string);
        let through = through.clone();
        move |window: &mut Window, cx: &mut App| {
            let relation = through.as_deref().and_then(|id| data.read(cx).property(id));
            let Some(target) = relation.and_then(|p| p.text("targetDatabaseId")) else {
                return;
            };
            let path = format!("/api/databases/{target}/properties");
            let (data, id, now) = (data.clone(), id.clone(), now.clone());
            pick_from::<Properties>(path, at.clone(), window, cx, move |menu, found| {
                found.properties.into_iter().fold(menu, |menu, other| {
                    let on = now.as_deref() == Some(&*other.id);
                    let set = config(&data, &id, json!({ "targetPropertyId": other.id }));
                    menu.plain(untitled(&other.name), set).checked(on)
                })
            });
        }
    };
    menu = menu.item("Type", "Property", pick_property).disabled(through.is_none());

    let functions =
        FUNCTIONS.iter().map(|(id, name)| (json!(id), SharedString::from(*name))).collect();
    let unset = json!("count_all");
    menu = answers(menu, data, property, "Sigma", "Calculate", "function", unset, functions);
    if property.text("resultType") == Some("number") {
        menu = number_settings(menu, data, property);
    }
    menu
}

pub fn formula(menu: Menu, data: &Entity<Data>, property: &Property, at: &Place) -> Menu {
    let (own, id, at_prompt) = (data.clone(), property.id.clone(), at.clone());
    let now = SharedString::from(property.text("expression").unwrap_or("").to_string());
    let edit = move |window: &mut Window, cx: &mut App| {
        let (data, id, now) = (own.clone(), id.clone(), now.clone());
        let done = move |text: SharedString, window: &mut Window, cx: &mut App| {
            // The server works out what type it answers with, and says why if it can't.
            config(&data, &id, json!({ "expression": text }))(window, cx);
        };
        let prompt = cx.new(|cx| {
            let hint = r#"prop("Price") * prop("Quantity")"#;
            Prompt::new(hint, now, done, window, cx).width(px(460.))
        });
        open_popover(at_prompt.clone(), prompt, window, cx);
    };
    let menu = menu.item("Sigma", "Edit formula", edit);
    if property.text("resultType") == Some("number") {
        number_settings(menu, data, property)
    } else {
        menu
    }
}

// ----- colour settings --------------------------------------------------------------------------

fn rules(data: &Data) -> Vec<Value> {
    let rules = data.view().and_then(|view| view.options.get("colorRules")?.as_array());
    rules.cloned().unwrap_or_default()
}

fn save_rules(data: &mut Data, rules: Vec<Value>, cx: &mut gpui_kit::Context<Data>) {
    data.change_view(json!({ "options": { "colorRules": rules } }), cx);
}

pub fn rule_filter(data: &Data, rule: &str) -> Option<FilterGroup> {
    let rules = rules(data);
    let found = rules.iter().find(|one| one["id"] == rule)?;
    FilterGroup::deserialize(&found["filter"]).ok()
}

/// Changes one colour setting, or takes it away when `with` says `false`.
fn change_one(
    data: &Entity<Data>,
    rule: &str,
    cx: &mut App,
    with: impl FnOnce(&mut Value, &Data) -> bool,
) {
    data.update(cx, |data, cx| {
        let mut all = rules(data);
        let Some(ix) = all.iter().position(|one| one["id"] == rule) else {
            return;
        };
        let before = all[ix].clone();
        if !with(&mut all[ix], data) {
            all.remove(ix);
        } else if all[ix] == before {
            return;
        }
        save_rules(data, all, cx);
    });
}

pub fn change_rule(
    data: &Entity<Data>,
    rule: &str,
    cx: &mut App,
    with: impl FnOnce(&mut FilterGroup, &Data),
) {
    change_one(data, rule, cx, |one, data| {
        let filter = FilterGroup::deserialize(&one["filter"]);
        let mut filter = filter.unwrap_or_else(|_| filters::nothing());
        with(&mut filter, data);
        one["filter"] = json!(filter);
        true
    });
}

/// "Status: green", or what's left to do on one that colours nothing yet.
fn describe(rule: &Value, properties: &[Property]) -> SharedString {
    let conditions = rule["filter"]["conditions"].as_array();
    let first = conditions.and_then(|list| list.first());
    let named = first
        .and_then(|one| one["property"].as_str())
        .and_then(|id| properties.iter().find(|p| &*p.id == id));
    let count = conditions.map_or(0, Vec::len);
    SharedString::from(match named {
        Some(property) if count > 1 => format!("{} +{}", property.name, count - 1),
        Some(property) => property.name.to_string(),
        None if count > 0 => format!("{count} conditions"),
        None => "No conditions yet".to_string(),
    })
}

/// "Conditional color" in a view's settings.
pub fn color_menu(
    menu: Menu,
    data: &Entity<Data>,
    view: &View,
    properties: &[Property],
    at: &Place,
) -> Menu {
    const NEXT: [&str; 8] = ["green", "yellow", "red", "blue", "purple", "orange", "pink", "gray"];
    let list = view.options.get("colorRules").and_then(Value::as_array).cloned();
    let list = list.unwrap_or_default();
    let count = list.len();
    let (data, properties, at) = (data.clone(), properties.to_vec(), at.clone());
    let menu = menu.submenu("Palette", "Conditional color", move |mut menu| {
        for rule in &list {
            let Some(id) = rule["id"].as_str().map(str::to_string) else {
                continue;
            };
            let color = rule["color"].as_str().unwrap_or("gray").to_string();
            let target = rule["propertyId"].as_str().map(str::to_string);
            let (data, properties, at) = (data.clone(), properties.clone(), at.clone());
            let name = describe(rule, &properties);
            let shade = color.clone();
            menu = menu
                .submenu("Palette", name, move |menu| {
                    one_rule(menu, &data, &properties, &at, &id, &color, target.as_deref())
                })
                .mark(move |_, cx| color_swatch(&shade, true, cx));
        }
        let (data, at) = (data.clone(), at.clone());
        menu.rule().item("Plus", "New color setting", move |window, cx| {
            let id = new_id();
            let rule = json!({
                "id": id,
                "filter": filters::nothing(),
                "color": NEXT[count % NEXT.len()],
                "propertyId": null,
            });
            data.update(cx, |data, cx| {
                let mut all = rules(data);
                all.push(rule);
                save_rules(data, all, cx);
            });
            filters::open_rule(&data, id, at.clone(), window, cx);
        })
    });
    if count == 0 { menu } else { menu.hint(count.to_string()) }
}

fn one_rule(
    menu: Menu,
    data: &Entity<Data>,
    properties: &[Property],
    at: &Place,
    id: &str,
    color: &str,
    target: Option<&str>,
) -> Menu {
    let edit = {
        let (data, at, id) = (data.clone(), at.clone(), id.to_string());
        move |window: &mut Window, cx: &mut App| {
            filters::open_rule(&data, id.clone(), at.clone(), window, cx);
        }
    };
    let (own, rule, now) = (data.clone(), id.to_string(), color.to_string());
    let menu = menu.item("ListFilter", "Edit conditions", edit);
    let menu = menu.submenu("Palette", "Color", move |menu| {
        let (data, rule) = (own.clone(), rule.clone());
        colors(menu, &now, move |color, cx| {
            change_one(&data, &rule, cx, |one, _| {
                one["color"] = json!(color);
                true
            });
        })
    });
    let (own, rule) = (data.clone(), id.to_string());
    let (all, now) = (properties.to_vec(), target.map(str::to_string));
    let menu = menu.submenu("Table2", "Applies to", move |menu| {
        let to = |property: Option<Id>| {
            let (data, rule) = (own.clone(), rule.clone());
            move |_: &mut Window, cx: &mut App| {
                change_one(&data, &rule, cx, |one, _| {
                    one["propertyId"] = json!(property);
                    true
                });
            }
        };
        let menu = menu.plain("Whole row", to(None)).checked(now.is_none());
        all.iter().fold(menu, |menu, property| {
            let on = now.as_deref() == Some(&*property.id);
            menu.plain(untitled(&property.name), to(Some(property.id.clone()))).checked(on)
        })
    });
    let (data, rule) = (data.clone(), id.to_string());
    menu.rule()
        .item("Trash2", "Delete setting", move |_, cx| {
            change_one(&data, &rule, cx, |_, _| false);
        })
        .danger()
}
