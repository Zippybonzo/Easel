use crate::Head;
use crate::model::{Bundle, Field, Record};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, ClickEvent, Context, DismissEvent, Entity, EventEmitter,
    FocusHandle, Focusable, InteractiveElement, IntoElement, ParentElement, Render, Role,
    SharedString, StatefulInteractiveElement, Styled, Subscription, Task, UniformListScrollHandle,
    Window, div, prelude::FluentBuilder, px, uniform_list,
};
use phoenix_client::{Error, Reply};
use phoenix_core::{Route, StoreEvent, open_in_browser, store};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, EmptyState, Menu, Place, Spinner, TextInput, Toast,
    color_swatch, icon, open_popover, scrollbar,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

const PAGE: usize = 100;
const ROW: f32 = 33.;
const NUMBER: f32 = 56.;

#[derive(Deserialize)]
struct Found {
    records: Vec<Record>,
    total: Option<usize>,
}

#[derive(Deserialize)]
struct Changed {
    records: Vec<Record>,
}

#[derive(Deserialize)]
struct Person {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct Members {
    users: Vec<Person>,
}

pub struct Base {
    id: Arc<str>,
    head: Head,
    bundle: Option<Bundle>,
    table: String,
    records: Vec<Record>,
    total: usize,
    people: HashMap<String, String>,
    trouble: Option<SharedString>,
    loading: bool,
    on_screen: bool,
    scroll: UniformListScrollHandle,
    /// Replaced to drop an answer that's no longer wanted.
    reading: Task<()>,
}

impl Base {
    pub fn new(id: Arc<str>, head: Head) -> Self {
        Self {
            id,
            head,
            bundle: None,
            table: String::new(),
            records: Vec::new(),
            total: 0,
            people: HashMap::new(),
            trouble: None,
            loading: false,
            on_screen: false,
            scroll: UniformListScrollHandle::new(),
            reading: Task::ready(()),
        }
    }

    /// Reads everything again each time it comes on screen, keeping what's there meanwhile.
    pub fn shown(&mut self, on: bool, cx: &mut Context<Self>) {
        if on && !self.on_screen {
            self.load(cx);
        }
        self.on_screen = on;
    }

    fn client(cx: &App) -> phoenix_client::Client {
        store(cx).read(cx).client.clone()
    }

    fn failed(&mut self, error: &Error, what: &str, cx: &mut Context<Self>) {
        if *error == Error::SignedOut {
            store(cx).update(cx, |_, cx| cx.emit(StoreEvent::SignedOut));
            return;
        }
        let words = match error {
            Error::Refused { message, .. } => message.clone(),
            _ => format!("{what}. {error}"),
        };
        Toast::new(words).error().show(cx);
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        let client = Self::client(cx);
        if client.session().is_none() {
            return;
        }
        if self.people.is_empty() {
            let members = client.get::<Members>("/api/members");
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                let Ok(found) = members.await else {
                    return;
                };
                let _ = this.update(cx, |this, cx| {
                    this.people = found.users.into_iter().map(|p| (p.id, p.name)).collect();
                    cx.notify();
                });
            })
            .detach();
        }
        let bundle = client.get::<Bundle>(&format!("/api/bases/{}", self.id));
        self.loading = true;
        self.reading = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = bundle.await;
            let _ = this.update(cx, |this, cx| match found {
                Ok(bundle) => {
                    this.trouble = None;
                    if !bundle.tables.iter().any(|t| t.id == this.table) {
                        let first = bundle.tables.iter();
                        let first = first.min_by(|a, b| a.position.total_cmp(&b.position));
                        this.table = first.map(|t| t.id.clone()).unwrap_or_default();
                        this.records.clear();
                    }
                    this.bundle = Some(bundle);
                    this.read(0, cx);
                }
                Err(error) => {
                    this.loading = false;
                    this.trouble = Some(error.to_string().into());
                    cx.notify();
                }
            });
        });
        cx.notify();
    }

    /// Asks for a page of records from `offset`, which replaces everything from there on.
    fn read(&mut self, offset: usize, cx: &mut Context<Self>) {
        let Some(bundle) = &self.bundle else {
            return;
        };
        if self.table.is_empty() {
            self.loading = false;
            return;
        }
        let mut body = json!({ "offset": offset, "limit": PAGE, "withTotal": true });
        if let Some(view) = bundle.view_of(&self.table) {
            body["viewId"] = json!(view.id);
        }
        let path = format!("/api/bases/{}/tables/{}/query", self.id, self.table);
        let found: Reply<Found> = Self::client(cx).send(Method::POST, &path, &body);
        self.loading = true;
        self.reading = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let found = found.await;
            let _ = this.update(cx, |this, cx| {
                this.loading = false;
                match found {
                    Ok(found) => {
                        this.records.truncate(offset);
                        this.records.extend(found.records);
                        this.total = found.total.unwrap_or(this.records.len());
                    }
                    Err(error) => this.failed(&error, "Couldn’t load the records", cx),
                }
                cx.notify();
            });
        });
        cx.notify();
    }

    fn pick_table(&mut self, table: String, cx: &mut Context<Self>) {
        if self.table == table {
            return;
        }
        self.table = table;
        self.records.clear();
        self.total = 0;
        self.scroll = UniformListScrollHandle::new();
        self.read(0, cx);
    }

    fn records_path(&self) -> String {
        format!("/api/bases/{}/tables/{}/records", self.id, self.table)
    }

    /// Shows the value at once and saves it; the server's own version of the record follows.
    fn set(&mut self, record: u64, field: &str, value: Value, cx: &mut Context<Self>) {
        let Some(row) = self.records.iter_mut().find(|r| r.id == record) else {
            return;
        };
        row.cells.insert(field.to_string(), value.clone());
        let mut cells = Map::new();
        cells.insert(field.to_string(), value);
        let body = json!({ "records": [{ "id": record, "cells": cells }] });
        let path = self.records_path();
        let saved: Reply<Changed> = Self::client(cx).send(Method::PATCH, &path, &body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let saved = saved.await;
            let _ = this.update(cx, |this, cx| {
                match saved {
                    Ok(saved) => {
                        for record in saved.records {
                            if let Some(row) = this.records.iter_mut().find(|r| r.id == record.id) {
                                *row = record;
                            }
                        }
                    }
                    Err(error) => {
                        this.failed(&error, "Couldn’t save that", cx);
                        this.read(0, cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    fn add(&mut self, cx: &mut Context<Self>) {
        let body = json!({ "records": [{ "cells": {} }] });
        let path = self.records_path();
        let made: Reply<Changed> = Self::client(cx).send(Method::POST, &path, &body);
        let table = self.table.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = made.await;
            let _ = this.update(cx, |this, cx| match made {
                Ok(made) if this.table == table => {
                    this.total += made.records.len();
                    this.records.extend(made.records);
                    this.scroll.scroll_to_bottom();
                    cx.notify();
                }
                Ok(_) => {}
                Err(error) => this.failed(&error, "Couldn’t add a record", cx),
            });
        })
        .detach();
    }

    fn delete(&mut self, record: u64, cx: &mut Context<Self>) {
        let path = format!("{}/{record}", self.records_path());
        let gone: Reply<Value> = Self::client(cx).send(Method::DELETE, &path, &json!({}));
        self.records.retain(|r| r.id != record);
        self.total = self.total.saturating_sub(1);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            if let Err(error) = gone.await {
                let _ = this.update(cx, |this, cx| {
                    this.failed(&error, "Couldn’t delete the record", cx);
                    this.read(0, cx);
                });
            }
        })
        .detach();
        cx.notify();
    }

    /// Opens what changes one value, where it was pressed.
    fn edit(
        &mut self,
        record: u64,
        field: &Field,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(row) = self.records.iter().find(|r| r.id == record) else {
            return;
        };
        if !field.editable() || !self.bundle.as_ref().is_some_and(Bundle::can_edit) {
            return;
        }
        let now = row.cells.get(&field.id).cloned().unwrap_or(Value::Null);
        let base = cx.entity();
        let save = {
            let field = field.id.clone();
            Rc::new(move |value: Value, cx: &mut App| {
                base.update(cx, |base, cx| base.set(record, &field, value, cx));
            })
        };
        match field.kind.as_str() {
            "checkbox" => {
                let on = now.as_bool().unwrap_or(false);
                self.set(record, &field.id, json!(!on), cx);
            }
            "single_select" | "multi_select" => {
                let many = field.kind == "multi_select";
                let options = field.config.options.clone();
                let held: Vec<String> = match &now {
                    Value::Array(list) => {
                        list.iter().filter_map(Value::as_str).map(String::from).collect()
                    }
                    other => other.as_str().map(String::from).into_iter().collect(),
                };
                Menu::show(place, window, cx, move |menu| {
                    let menu = options.iter().fold(menu.width(px(240.)), |menu, choice| {
                        let on = held.contains(&choice.id);
                        let next = if many {
                            let mut next = held.clone();
                            if on {
                                next.retain(|id| *id != choice.id);
                            } else {
                                next.push(choice.id.clone());
                            }
                            json!(next)
                        } else {
                            json!(choice.id)
                        };
                        let (save, color) = (save.clone(), choice.color.clone());
                        let name = SharedString::from(choice.name.clone());
                        menu.plain(name, move |_, cx| save(next.clone(), cx))
                            .mark(move |_, cx| color_swatch(&color, true, cx))
                            .checked(on)
                    });
                    menu.rule().plain("Clear", move |_, cx| save(Value::Null, cx))
                });
            }
            "rating" => {
                let max = field.config.max.unwrap_or(5).min(10);
                let stars = now.as_u64().unwrap_or(0);
                Menu::show(place, window, cx, move |menu| {
                    let menu = (1..=max).fold(menu.width(px(200.)), |menu, n| {
                        let save = save.clone();
                        let label = SharedString::from("★".repeat(n as usize));
                        menu.plain(label, move |_, cx| save(json!(n), cx)).checked(n == stars)
                    });
                    menu.rule().plain("Clear", move |_, cx| save(Value::Null, cx))
                });
            }
            _ => {
                let field = field.clone();
                let draft = SharedString::from(field.draft(&now));
                let hint = match field.kind.as_str() {
                    "date" if field.config.include_time == Some(true) => "2027-01-31T14:00",
                    "date" => "2027-01-31",
                    _ => "Empty",
                };
                let prompt = cx.new(|cx| {
                    let done = move |text: &str, cx: &mut App| match field.parse(text) {
                        Some(value) => save(value, cx),
                        None => Toast::new(format!("“{text}” isn’t a number")).error().show(cx),
                    };
                    Prompt::new(hint, draft, done, window, cx)
                });
                open_popover(place, prompt, window, cx);
            }
        }
    }

    fn person(&self, id: &str) -> String {
        self.people.get(id).cloned().unwrap_or_else(|| "Someone".into())
    }

    fn cell(&self, row: usize, field: &Field, width: f32, cx: &Context<Self>) -> AnyElement {
        let record = &self.records[row];
        let value = record.cells.get(&field.id).unwrap_or(&Value::Null);
        let theme = cx.theme();
        let (edge, wash, dim) = (theme.border, theme.bg_hover, theme.text_secondary);
        let words = field.words(value, |id| self.person(id));
        let content = match field.kind.as_str() {
            "checkbox" => {
                let on = value.as_bool().unwrap_or(false);
                let mark = if on { "SquareCheck" } else { "Square" };
                let color = if on { theme.accent } else { dim };
                icon(mark).size(px(16.)).color(color).into_any_element()
            }
            "single_select" | "multi_select" => {
                let held: Vec<&str> = match value {
                    Value::Array(list) => list.iter().filter_map(Value::as_str).collect(),
                    other => other.as_str().into_iter().collect(),
                };
                div()
                    .flex()
                    .gap(px(4.))
                    .overflow_hidden()
                    .children(held.into_iter().filter_map(|id| field.choice(id)).map(|choice| {
                        div()
                            .px(px(6.))
                            .rounded(px(4.))
                            .bg(theme.chip_color(&choice.color))
                            .flex_none()
                            .child(SharedString::from(choice.name.clone()))
                    }))
                    .into_any_element()
            }
            _ => div()
                .truncate()
                .when(!field.editable(), |this| this.text_color(dim))
                .child(SharedString::from(words.replace('\n', " ")))
                .into_any_element(),
        };
        let (id, field_id) = (record.id, field.id.clone());
        div()
            .id(SharedString::from(format!("cell-{id}-{field_id}")))
            .role(Role::Button)
            .aria_label(SharedString::from(field.name.clone()))
            .w(px(width))
            .h_full()
            .flex_none()
            .flex()
            .items_center()
            .px(px(8.))
            .border_r_1()
            .border_color(edge)
            .overflow_hidden()
            .hover(move |style| style.bg(wash))
            .child(content)
            .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                let field = this.bundle.as_ref();
                let field = field.and_then(|b| b.fields.iter().find(|f| f.id == field_id)).cloned();
                if let Some(field) = field {
                    this.edit(id, &field, Place::at(event.position()), window, cx);
                }
            }))
            .into_any_element()
    }

    fn row(&self, row: usize, columns: &[(Field, f32)], cx: &Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (edge, faint, wash) = (theme.border, theme.text_tertiary, theme.bg_hover);
        let id = self.records[row].id;
        let can_edit = self.bundle.as_ref().is_some_and(Bundle::can_edit);
        div()
            .flex()
            .h(px(ROW))
            .border_b_1()
            .border_color(edge)
            .child(
                div()
                    .id(SharedString::from(format!("record-{id}")))
                    .role(Role::Button)
                    .aria_label("Record actions")
                    .w(px(NUMBER))
                    .h_full()
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .text_size(px(12.))
                    .text_color(faint)
                    .hover(move |style| style.bg(wash))
                    .child(SharedString::from((row + 1).to_string()))
                    .on_click(cx.listener(move |_, event: &ClickEvent, window, cx| {
                        if !can_edit {
                            return;
                        }
                        let base = cx.entity();
                        Menu::show(Place::at(event.position()), window, cx, move |menu| {
                            menu.item("Trash2", "Delete record", move |_, cx| {
                                base.update(cx, |base, cx| base.delete(id, cx));
                            })
                            .danger()
                        });
                    })),
            )
            .children(columns.iter().map(|(field, width)| self.cell(row, field, *width, cx)))
            .into_any_element()
    }

    fn tabs(&self, bundle: &Bundle, cx: &Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (wash, dim, text) = (theme.bg_hover, theme.text_secondary, theme.text_primary);
        let mut tables: Vec<_> = bundle.tables.iter().collect();
        tables.sort_by(|a, b| a.position.total_cmp(&b.position));
        let page = Route::Page(self.id.clone());
        div()
            .flex()
            .items_center()
            .gap(px(4.))
            .children(tables.into_iter().map(|table| {
                let on = table.id == self.table;
                let id = table.id.clone();
                div()
                    .id(SharedString::from(format!("table-{id}")))
                    .role(Role::Tab)
                    .aria_label(SharedString::from(table.name.clone()))
                    .px(px(10.))
                    .py(px(4.))
                    .rounded(px(14.))
                    .cursor_pointer()
                    .text_color(if on { text } else { dim })
                    .when(on, |this| this.bg(wash))
                    .hover(move |style| style.bg(wash))
                    .child(SharedString::from(table.name.clone()))
                    .on_click(cx.listener(move |this, _, _, cx| this.pick_table(id.clone(), cx)))
            }))
            .child(div().flex_1())
            .child(
                Button::new("base-browser", "Open in browser")
                    .kind(ButtonKind::Subtle)
                    .small()
                    .on_click(move |_, _, cx| open_in_browser(&page, cx)),
            )
            .when(bundle.can_edit() && !self.table.is_empty(), |this| {
                this.child(
                    Button::new("base-new", "New record")
                        .small()
                        .icon("Plus")
                        .on_click(cx.listener(|this, _, _, cx| this.add(cx))),
                )
            })
            .into_any_element()
    }

    fn grid(&self, bundle: &Bundle, cx: &mut Context<Self>) -> AnyElement {
        let view = bundle.view_of(&self.table);
        let widths = view.map(|view| view.config.widths.clone()).unwrap_or_default();
        let columns: Vec<(Field, f32)> = bundle
            .columns(&self.table)
            .into_iter()
            .enumerate()
            .map(|(ix, field)| {
                let usual = if ix == 0 { 240. } else { 180. };
                let width = widths.get(&field.id).copied().unwrap_or(usual);
                (field, width)
            })
            .collect();
        let across = NUMBER + columns.iter().map(|(_, width)| width).sum::<f32>();
        let theme = cx.theme();
        let (edge, dim) = (theme.border, theme.text_secondary);
        let header = div()
            .flex()
            .h(px(ROW))
            .flex_none()
            .border_t_1()
            .border_b_1()
            .border_color(edge)
            .text_color(dim)
            .child(div().w(px(NUMBER)).flex_none())
            .children(columns.iter().map(|(field, width)| {
                div()
                    .w(px(*width))
                    .h_full()
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .px(px(8.))
                    .border_r_1()
                    .border_color(edge)
                    .child(icon(field.icon()).size(px(14.)).color(dim))
                    .child(div().truncate().child(SharedString::from(field.name.clone())))
            }));
        let count = self.records.len();
        let rows = uniform_list(
            "records",
            count,
            cx.processor(move |this, range: Range<usize>, _, cx| {
                // The next page is asked for as the end comes into sight.
                let loaded = this.records.len();
                if range.end + 20 >= loaded && loaded < this.total && !this.loading {
                    cx.defer_in_next(loaded);
                }
                range.map(|ix| this.row(ix, &columns, cx)).collect::<Vec<_>>()
            }),
        )
        .track_scroll(&self.scroll)
        .size_full();
        div()
            .id("base-across")
            .flex_1()
            .min_h_0()
            .overflow_x_scroll()
            .child(
                div()
                    .w(px(across))
                    .h_full()
                    .flex()
                    .flex_col()
                    .child(header)
                    .child(div().flex_1().min_h_0().child(rows)),
            )
            .into_any_element()
    }
}

trait LaterPage {
    fn defer_in_next(&mut self, from: usize);
}

impl LaterPage for Context<'_, Base> {
    /// Reading changes the view, which can't happen while it's being drawn.
    fn defer_in_next(&mut self, from: usize) {
        let base = self.entity();
        self.defer(move |cx| {
            base.update(cx, |base, cx| {
                if !base.loading && base.records.len() == from {
                    base.read(from, cx);
                }
            });
        });
    }
}

impl Render for Base {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let head = (self.head)(window, cx);
        let name = store(cx).read(cx).page(&self.id).map(|open| open.page.title.clone());
        let name = name.filter(|name| !name.is_empty());
        let name = name.map_or_else(|| "Untitled base".to_string(), |name| name.to_string());
        let root = div().size_full().flex().flex_col().text_size(px(14.)).child(head);
        let Some(bundle) = self.bundle.clone() else {
            return match &self.trouble {
                Some(trouble) => root.child(
                    EmptyState::new("Couldn’t open this base").description(trouble.clone()).action(
                        Button::new("base-retry", "Try again")
                            .on_click(cx.listener(|this, _, _, cx| this.load(cx))),
                    ),
                ),
                None => root.child(div().p(px(24.)).child(Spinner::new(px(20.)))),
            };
        };
        let grid = self.grid(&bundle, cx);
        root.child(
            div()
                .flex_1()
                .min_h_0()
                .flex()
                .flex_col()
                .px(px(48.))
                .pb(px(8.))
                .gap(px(8.))
                .child(div().text_size(px(30.)).child(SharedString::from(name)))
                .child(self.tabs(&bundle, cx))
                .child(grid),
        )
        .child(scrollbar("base-scrollbar", &self.scroll))
    }
}

// ----- one thing to type ------------------------------------------------------------------------

type Done = Box<dyn FnOnce(&str, &mut App)>;

struct Prompt {
    state: Entity<InputState>,
    done: Option<Done>,
    _typing: Subscription,
}

impl EventEmitter<DismissEvent> for Prompt {}

impl Focusable for Prompt {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.state.focus_handle(cx)
    }
}

impl Prompt {
    /// Keeps what's typed on Enter, and when it's closed by a press elsewhere, but not on Escape.
    fn new(
        hint: &'static str,
        value: SharedString,
        done: impl FnOnce(&str, &mut App) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let before = value.clone();
        let state = cx.new(|cx| {
            let mut state = InputState::new(window, cx).placeholder(hint).default_value(value);
            state.select_all(window, cx);
            state
        });
        let typing = cx.subscribe_in(&state, window, move |this, state, event, window, cx| {
            if !matches!(event, InputEvent::PressEnter { .. } | InputEvent::Blur) {
                return;
            }
            let text = state.read(cx).value().to_string();
            if let Some(done) = this.done.take()
                && text != before.as_ref()
            {
                window.defer(cx, move |_, cx| done(&text, cx));
            }
            cx.emit(DismissEvent);
        });
        Self { state, done: Some(Box::new(done)), _typing: typing }
    }
}

impl Render for Prompt {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .w(px(300.))
            .p(px(8.))
            .capture_action(cx.listener(|this, _: &gpui_kit::base::input::Escape, _, _| {
                this.done = None;
            }))
            .child(TextInput::new(&self.state))
    }
}
