//! What opens to change a value that isn't typed straight into its cell. Tables, cards and the
//! properties on a page all open the same ones.

use crate::cells::{chip, face};
use crate::data::{Data, Edit};
use crate::date::{self, Habits, Order};
use crate::prompt;
use crate::value::{self, Chip};
use gpui_kit::{
    App, AppContext, AsyncApp, Entity, ParentElement, PathPromptOptions, SharedString, Styled,
    Task, Window, div, px,
};
use jiff::civil::DateTime;
use phoenix_client::{Client, Error};
use phoenix_core::store;
use phoenix_model::database::{Id, LinkedPage, Property, Row, SelectOption};
use phoenix_ui::dates::{DateOrder, DateStyle};
use phoenix_ui::{
    DatePicker, Dates, Menu, PickList, PickRow, Place, Toast, open_popover, page_icon,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;

/// Opens what changes `property` of one row at `place`. `typed` is what opened it, for lists that
/// search. A checkbox just changes.
pub fn open(
    data: &Entity<Data>,
    row: &Id,
    property: &Id,
    place: Place,
    typed: Option<&str>,
    window: &mut Window,
    cx: &mut App,
) {
    open_all(data, std::slice::from_ref(row), property, place, typed, window, cx);
}

/// The same for many rows at once. They all get the value picked; in a list, what's picked goes
/// into or out of each, and what else each holds stays.
pub fn open_all(
    data: &Entity<Data>,
    rows: &[Id],
    property: &Id,
    place: Place,
    typed: Option<&str>,
    window: &mut Window,
    cx: &mut App,
) {
    let Some(row) = rows.first() else {
        return;
    };
    let here = data.read(cx);
    let Some(about) = here.property(property).cloned() else {
        return;
    };
    let now = here.value_of(row, property);
    let set = {
        let (data, rows, property) = (data.clone(), rows.to_vec(), property.clone());
        move |value: Value, cx: &mut App| {
            let edit = |row: &Id| Edit {
                row: row.clone(),
                property: property.clone(),
                value: value.clone(),
            };
            let edits = rows.iter().map(edit).collect();
            data.update(cx, |data, cx| data.edit(edits, cx));
        }
    };
    // What they all have, which is what's shown as picked.
    let held = {
        let (data, rows, property) = (data.clone(), rows.to_vec(), property.clone());
        move |cx: &App| {
            let data = data.read(cx);
            common(rows.iter().map(|row| data.value_of(row, &property)))
        }
    };
    // In or out of every row's list: out only if all of them had it.
    let flip = {
        let (data, rows, property, held) =
            (data.clone(), rows.to_vec(), property.clone(), held.clone());
        move |id: &str, cx: &mut App| {
            let off = held(cx).as_array().is_some_and(|list| list.iter().any(|v| v == id));
            let here = data.read(cx);
            let edits = rows.iter().filter_map(|row| {
                let value = here.value_of(row, &property);
                let has = value.as_array().is_some_and(|list| list.iter().any(|v| v == id));
                (has == off).then(|| Edit {
                    row: row.clone(),
                    property: property.clone(),
                    value: toggled(&value, id),
                })
            });
            let edits = edits.collect();
            data.update(cx, |data, cx| data.edit(edits, cx));
        }
    };
    match &*about.kind {
        "checkbox" => set(json!(now != json!(true)), cx),
        "button" => data.update(cx, |data, cx| data.press(row, property, cx)),
        "select" | "status" => {
            options(&about, &held(cx), false, place, typed, window, cx, move |id, _, cx| {
                let same = held(cx).as_str() == Some(&id);
                set(if same { Value::Null } else { json!(id) }, cx);
            });
        }
        "multi_select" => {
            options(&about, &held(cx), true, place, typed, window, cx, move |id, _, cx| {
                flip(&id, cx);
            });
        }
        "person" => people(data, &held(cx), place, typed, window, cx, move |id, _, cx| {
            flip(&id, cx);
        }),
        "relation" => relation(data, &about, &held(cx), place, typed, window, cx, {
            move |id, cx| flip(&id, cx)
        }),
        "date" => {
            let reminder = now.get("reminder").cloned();
            let change = move |dates: Dates, _: &mut Window, cx: &mut App| {
                set(from_dates(&dates, reminder.as_ref()), cx);
            };
            let picker = cx.new(|cx| DatePicker::new(to_dates(&now), style(), change, window, cx));
            open_popover(place, picker, window, cx);
        }
        "files" => files(data, &now, place, window, cx, set),
        "place" => {
            let name = now["name"].as_str().unwrap_or("").to_string();
            prompt::text(
                place,
                "Name of the place",
                name.into(),
                window,
                cx,
                move |text, _, cx| {
                    let found = json!({ "name": text, "lat": 0, "lng": 0 });
                    set(if text.is_empty() { Value::Null } else { found }, cx);
                },
            );
        }
        _ if crate::kind::kind_of(&about.kind).computed => {}
        _ => {
            let (data, now) = (data.clone(), value::draft(&about, &now));
            let name = SharedString::from(about.name.clone());
            prompt::text(place, name, now.into(), window, cx, move |text, _, cx| {
                let value = value::parse(&about, &text, &data.read(cx).named);
                match value {
                    Some(value) => set(value, cx),
                    None => Toast::new(format!("“{text}” isn’t a number")).error().show(cx),
                }
            });
        }
    }
}

/// What every value has: for lists the entries they share, otherwise the value if it's one.
fn common(mut values: impl Iterator<Item = Value>) -> Value {
    let first = values.next().unwrap_or(Value::Null);
    values.fold(first, |shared, value| match (shared, value) {
        (Value::Array(shared), Value::Array(value)) => {
            Value::Array(shared.into_iter().filter(|v| value.contains(v)).collect())
        }
        (shared, value) if shared == value => shared,
        _ => Value::Null,
    })
}

/// A list with `id` put in, or taken out if it was there.
fn toggled(value: &Value, id: &str) -> Value {
    let mut list: Vec<Value> = value.as_array().cloned().unwrap_or_default();
    let before = list.len();
    list.retain(|held| held.as_str() != Some(id));
    if list.len() == before {
        list.push(json!(id));
    }
    json!(list)
}

/// The groups a status property's options are sorted into (types.ts, `statusGroupsOf`).
pub fn status_groups(property: &Property) -> Vec<(String, String)> {
    let stored = property.config.get("statusGroups").and_then(Value::as_array);
    let named = |group: &Value| {
        Some((group["id"].as_str()?.to_string(), group["name"].as_str()?.to_string()))
    };
    let stored: Vec<_> = stored.into_iter().flatten().filter_map(named).collect();
    if !stored.is_empty() {
        return stored;
    }
    [("todo", "To-do"), ("in_progress", "In progress"), ("complete", "Complete")]
        .map(|(id, name)| (id.into(), name.into()))
        .to_vec()
}

fn option_rows(property: &Property, held: &Value) -> Vec<PickRow> {
    let is_held = |id: &str| match held {
        Value::Array(list) => list.iter().any(|value| value.as_str() == Some(id)),
        value => value.as_str() == Some(id),
    };
    let row = |option: &SelectOption| {
        let name = SharedString::from(option.name.clone());
        PickRow::new(SharedString::from(option.id.clone()), name).checked(is_held(&option.id))
    };
    if &*property.kind != "status" {
        return property.options.iter().map(row).collect();
    }
    let groups = status_groups(property);
    let known = |id: &str| groups.iter().any(|(group, _)| group == id);
    let mut rows = Vec::new();
    for (ix, (group, name)) in groups.iter().enumerate() {
        let inside = property.options.iter().filter(|option| match option.group.as_deref() {
            Some(own) if known(own) => own == group,
            _ => ix == 0,
        });
        rows.extend(inside.map(|option| row(option).section(name.clone())));
    }
    rows
}

/// Tags or statuses, drawn as themselves, with a way to make one that isn't there.
#[expect(clippy::too_many_arguments, reason = "each is one thing about the same list")]
pub fn options(
    property: &Property,
    held: &Value,
    many: bool,
    place: Place,
    typed: Option<&str>,
    window: &mut Window,
    cx: &mut App,
    pick: impl Fn(SharedString, &mut Window, &mut App) + 'static,
) {
    let status = &*property.kind == "status";
    let rows = option_rows(property, held);
    let placeholder =
        if rows.is_empty() { "Type to create an option…" } else { "Search for an option…" };
    let chips: HashMap<SharedString, Chip> = property
        .options
        .iter()
        .map(|option| {
            let drawn = Chip {
                id: option.id.clone(),
                name: SharedString::from(option.name.clone()),
                color: option.color.clone(),
            };
            (SharedString::from(option.id.clone()), drawn)
        })
        .collect();
    let pick = Rc::new(pick);
    let create = pick.clone();
    let typed = typed.map(str::to_string);
    let list = cx.new(|cx| {
        let list = PickList::new(rows, window, cx)
            .placeholder(placeholder, window, cx)
            .empty("No options yet")
            .draw(move |row, _, cx| {
                div()
                    .min_w_0()
                    .flex()
                    .overflow_hidden()
                    .children(chips.get(&row.id).map(|tag| chip(tag, status, cx)))
            })
            .on_pick(move |id, window, cx| pick(id, window, cx))
            // The server makes an option out of a `new:` name.
            .on_create("Create", move |name, window, cx| {
                create(format!("new:{name}").into(), window, cx);
            });
        let list = if many { list.multiple() } else { list };
        match typed {
            Some(typed) => list.typed(typed, window, cx),
            None => list,
        }
    });
    open_popover(place, list, window, cx);
}

pub fn people(
    data: &Entity<Data>,
    held: &Value,
    place: Place,
    typed: Option<&str>,
    window: &mut Window,
    cx: &mut App,
    pick: impl Fn(SharedString, &mut Window, &mut App) + 'static,
) {
    let me = store(cx).read(cx).user.id.clone();
    let is_held =
        |id: &str| held.as_array().into_iter().flatten().any(|value| value.as_str() == Some(id));
    let mut everyone: Vec<_> = data.read(cx).named.people.values().cloned().collect();
    // Whoever's there already, then you, then everyone by name.
    everyone.sort_by_key(|p| (!is_held(&p.id), *p.id != *me, p.name.to_lowercase()));
    let rows = everyone
        .into_iter()
        .map(|person| {
            let name = SharedString::from(person.name.clone());
            let row = PickRow::new(SharedString::from(person.id.clone()), name)
                .checked(is_held(&person.id));
            let row = if *person.id == *me { row.hint("You") } else { row };
            row.mark(move |_, _| face(&person, px(20.)))
        })
        .collect();
    let typed = typed.map(str::to_string);
    let list = cx.new(|cx| {
        let list = PickList::new(rows, window, cx)
            .placeholder("Search for a person…", window, cx)
            .empty("Nobody by that name")
            .multiple()
            .on_pick(pick);
        match typed {
            Some(typed) => list.typed(typed, window, cx),
            None => list,
        }
    });
    open_popover(place, list, window, cx);
}

#[derive(Deserialize)]
struct Found {
    #[serde(default)]
    rows: Vec<Row>,
}

#[derive(Deserialize)]
struct Made {
    row: Row,
}

/// Rows of another database, found as someone types.
#[expect(clippy::too_many_arguments, reason = "each is one thing about the same list")]
fn relation(
    data: &Entity<Data>,
    property: &Property,
    held: &Value,
    place: Place,
    typed: Option<&str>,
    window: &mut Window,
    cx: &mut App,
    pick: impl Fn(SharedString, &mut App) + 'static,
) {
    let Some(target) = property.text("targetDatabaseId").map(str::to_string) else {
        let words = "This relation is not linked to a database yet. Choose one in the property’s \
                     settings.";
        return Toast::new(words).show(cx);
    };
    let linked: Vec<Id> =
        held.as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(Id::from).collect();
    let known: Vec<LinkedPage> = {
        let named = &data.read(cx).named;
        linked.iter().filter_map(|id| named.pages.get(id).cloned()).collect()
    };
    let row = |page: &LinkedPage, checked: bool| {
        let title = if page.title.is_empty() { "Untitled".into() } else { page.title.clone() };
        let picture = page.icon.clone();
        PickRow::new(SharedString::from(page.id.clone()), SharedString::from(title))
            .checked(checked)
            .mark(move |_, _| page_icon(picture.as_ref(), "FileText", px(16.)))
    };
    let first: Vec<PickRow> = known.iter().map(|page| row(page, true)).collect();
    let pick = Rc::new(pick);
    let (made, client) = (pick.clone(), store(cx).read(cx).client.clone());
    let path = format!("/api/databases/{target}/rows");
    let list = cx.new(|cx| {
        PickList::new(first.clone(), window, cx)
            .placeholder("Search for a page…", window, cx)
            .empty("No pages yet. Type a title to create one.")
            .width(px(300.))
            .multiple()
            .on_pick(move |id, _, cx| pick(id, cx))
    });
    // The last search asked for is the only one whose answer counts.
    let looking: Rc<RefCell<Task<()>>> = Rc::new(RefCell::new(Task::ready(())));
    let look = {
        let (list, data, path) = (list.downgrade(), data.clone(), path.clone());
        let client = client.clone();
        move |text: SharedString, cx: &mut App| {
            let query = url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();
            let reply = client.get::<Found>(&format!("{path}?q={query}&limit=25"));
            let (list, data) = (list.clone(), data.clone());
            let (first, linked) = (first.clone(), linked.clone());
            *looking.borrow_mut() = cx.spawn(async move |cx: &mut AsyncApp| {
                cx.background_executor().timer(Duration::from_millis(80)).await;
                let Ok(found) = reply.await else {
                    return;
                };
                let pages: Vec<LinkedPage> = found.rows.iter().map(as_page).collect();
                let mut rows = if text.trim().is_empty() { first } else { Vec::new() };
                let shown: Vec<_> = rows.iter().map(|row| row.id.clone()).collect();
                rows.extend(
                    pages
                        .iter()
                        .filter(|page| !shown.iter().any(|id| **id == *page.id))
                        .map(|page| row(page, linked.contains(&page.id))),
                );
                data.update(cx, |data, cx| data.name(vec![], pages, vec![], cx));
                let _ = list.update(cx, |list, cx| list.set_rows(rows, cx));
            });
        }
    };
    let search = look.clone();
    let data = data.clone();
    let create = move |title: SharedString, _: &mut Window, cx: &mut App| {
        let reply = client.send::<Made>(Method::POST, &path, &json!({ "title": title }));
        let (made, data) = (made.clone(), data.clone());
        cx.spawn(async move |cx: &mut AsyncApp| {
            let reply = reply.await;
            cx.update(|cx| match reply {
                Ok(Made { row }) => {
                    data.update(cx, |data, cx| data.name(vec![], vec![as_page(&row)], vec![], cx));
                    made(SharedString::from(row.id), cx);
                }
                Err(error) => trouble(&error, "Couldn’t create that page", cx),
            });
        })
        .detach();
    };
    let typed = typed.map(str::to_string);
    list.update(cx, |list, cx| {
        let taken = std::mem::replace(list, PickList::new(Vec::new(), window, cx));
        let taken =
            taken.on_search(move |text, _, cx| search(text, cx)).on_create("Create", create);
        *list = match typed {
            Some(typed) => taken.typed(typed, window, cx),
            None => taken,
        };
    });
    look(SharedString::default(), cx);
    open_popover(place, list, window, cx);
}

fn as_page(row: &Row) -> LinkedPage {
    LinkedPage {
        id: row.id.clone(),
        title: row.title.clone(),
        icon: value::icon_of(row).cloned(),
        ..LinkedPage::default()
    }
}

fn trouble(error: &Error, what: &str, cx: &mut App) {
    tracing::warn!(%error, what);
    let words = match error {
        Error::Refused { message, .. } => message.clone(),
        _ => what.to_string(),
    };
    Toast::new(words).error().show(cx);
}

/// The files in a cell: each opens, or comes out.
fn files(
    data: &Entity<Data>,
    held: &Value,
    place: Place,
    window: &mut Window,
    cx: &mut App,
    set: impl Fn(Value, &mut App) + 'static,
) {
    let named = &data.read(cx).named;
    let ids: Vec<Id> =
        held.as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(Id::from).collect();
    let list: Vec<(Id, SharedString)> = ids
        .iter()
        .map(|id| {
            let name = named.files.get(id).map_or("File".into(), |file| file.name.clone());
            (id.clone(), SharedString::from(name))
        })
        .collect();
    let (set, held, client) = (Rc::new(set), held.clone(), store(cx).read(cx).client.clone());
    Menu::show(place, window, cx, move |menu| {
        let menu = menu.width(px(280.));
        let add = {
            let (set, held, client) = (set.clone(), held.clone(), client.clone());
            move |window: &mut Window, cx: &mut App| {
                upload(client.clone(), held.clone(), set.clone(), window, cx);
            }
        };
        let menu = menu.item("FileUp", "Upload a file", add);
        list.into_iter().fold(menu.rule(), |menu, (id, name)| {
            let (set, held, client) = (set.clone(), held.clone(), client.clone());
            menu.submenu("FileText", name, move |menu| {
                let (address, gone) = (client.url(&format!("/api/files/{id}")), id.clone());
                let (set, held) = (set.clone(), held.clone());
                menu.item("ExternalLink", "Open", move |_, cx| cx.open_url(address.as_str()))
                    .item("Trash2", "Remove", move |_, cx| set(toggled(&held, &gone), cx))
                    .danger()
            })
        })
    });
}

/// Asks for files, sends them, and adds them to what the cell holds.
fn upload(
    client: Client,
    held: Value,
    set: Rc<impl Fn(Value, &mut App) + 'static>,
    window: &mut Window,
    cx: &mut App,
) {
    let paths = cx.prompt_for_paths(PathPromptOptions {
        files: true,
        directories: false,
        multiple: true,
        prompt: Some("Upload".into()),
    });
    window
        .spawn(cx, async move |cx| {
            let Ok(Ok(Some(paths))) = paths.await else {
                return;
            };
            let mut held = held.as_array().cloned().unwrap_or_default();
            for path in paths {
                let name = path.file_name().map(|name| name.to_string_lossy().into_owned());
                let name = name.unwrap_or_else(|| "file".into());
                let mime = mime_of(&name);
                let read = cx.background_spawn(async move { std::fs::read(path) });
                let sent = match read.await {
                    Ok(bytes) => client.upload(&name, mime, bytes).await.map_err(|e| e.to_string()),
                    Err(error) => Err(error.to_string()),
                };
                let done = cx.update(|_, cx| match sent {
                    Ok(id) => {
                        let id = json!(id.as_ref());
                        if !held.contains(&id) {
                            held.push(id);
                            set(Value::Array(held.clone()), cx);
                        }
                    }
                    Err(error) => {
                        Toast::new(format!("Couldn’t upload “{name}”. {error}")).error().show(cx);
                    }
                });
                if done.is_err() {
                    return;
                }
            }
        })
        .detach();
}

/// What the server is told a file is, so that pictures and PDFs open as themselves.
fn mime_of(name: &str) -> &'static str {
    let end = name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    match end.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

// ----- dates ------------------------------------------------------------------------------------

/// How the reader writes dates, as the shared date picker wants to know it.
pub fn style() -> DateStyle {
    let habits = Habits::current();
    DateStyle {
        order: match habits.order {
            Order::Dmy => DateOrder::DayFirst,
            Order::Mdy => DateOrder::MonthFirst,
            Order::Ymd => DateOrder::YearFirst,
        },
        twelve_hour: habits.twelve_hour,
        week_start: habits.week_start,
    }
}

pub fn to_dates(value: &Value) -> Dates {
    let with_time = value["hasTime"].as_bool().unwrap_or(false);
    let zone = if with_time { date::here() } else { jiff::tz::TimeZone::UTC };
    let read = |key: &str| -> Option<DateTime> {
        Some(date::parse_iso(value[key].as_str()?)?.to_zoned_datetime(zone.clone()).datetime())
    };
    Dates { start: read("start"), end: read("end"), with_time }
}

pub fn from_dates(dates: &Dates, reminder: Option<&Value>) -> Value {
    let Some(start) = dates.start else {
        return Value::Null;
    };
    let write = |at: DateTime| {
        if dates.with_time {
            at.to_zoned_datetime(date::here())
                .map_or_else(|_| date::iso_day(at.date()), |zoned| date::iso(zoned.timestamp()))
        } else {
            date::iso_day(at.date())
        }
    };
    let mut value = json!({ "start": write(start) });
    if let Some(end) = dates.end {
        value["end"] = json!(write(end));
    }
    if dates.with_time {
        value["hasTime"] = json!(true);
    }
    if let Some(reminder) = reminder.filter(|reminder| !reminder.is_null()) {
        value["reminder"] = reminder.clone();
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_go_there_and_back() {
        for stored in [
            json!({ "start": "2026-11-14T00:00:00.000Z" }),
            json!({ "start": "2026-11-14T00:00:00.000Z", "end": "2026-11-16T00:00:00.000Z" }),
            json!({ "start": "2026-11-14T09:30:00.000Z", "hasTime": true }),
        ] {
            assert_eq!(from_dates(&to_dates(&stored), None), stored);
        }
        assert_eq!(from_dates(&to_dates(&Value::Null), None), Value::Null);
    }

    #[test]
    fn picking_again_takes_it_out() {
        assert_eq!(toggled(&json!(["a", "b"]), "a"), json!(["b"]));
        assert_eq!(toggled(&Value::Null, "a"), json!(["a"]));
    }
}
