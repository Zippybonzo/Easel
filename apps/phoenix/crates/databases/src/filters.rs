//! The filter and sort panels, and the chips under the tabs that say what's being filtered.

use crate::data::Data;
use crate::date::{self, Habits};
use crate::kind::{kind_of, operator_name, property_icon, stands_alone};
use crate::pickers;
use crate::surface::Surface;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, InteractiveElement, IntoElement, ParentElement, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Window, div, prelude::FluentBuilder, px,
};
use phoenix_model::database::{Condition, Filter, FilterGroup, Id, Property, Sort, View};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, DatePicker, Dates, IconButton, PickList, PickRow,
    Place, Select, Spot, TextInput, Toast, icon, open_popover, tooltip,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::rc::Rc;

/// A rule that's still waiting for its value, which leaves every row in (filters.ts).
pub fn pending(rule: &Condition) -> bool {
    !stands_alone(&rule.operator)
        && match &rule.value {
            Value::Null => true,
            Value::String(text) => text.trim().is_empty(),
            Value::Array(list) => list.is_empty(),
            _ => false,
        }
}

pub fn count(group: &FilterGroup) -> usize {
    let each = group.conditions.iter().map(|one| match one {
        Filter::Group(group) => count(group),
        Filter::Is(_) => 1,
    });
    each.sum()
}

/// How many rules are narrowing anything.
pub fn active(group: &FilterGroup) -> usize {
    let each = group.conditions.iter().map(|one| match one {
        Filter::Group(group) => active(group),
        Filter::Is(rule) => usize::from(!pending(rule)),
    });
    each.sum()
}

/// What a row needs to stay in a filtered view, so one made while the view shows "Status is Doing"
/// starts as Doing and doesn't vanish (views/table/new-row.ts).
pub fn values_for(
    filter: Option<&FilterGroup>,
    data: &Data,
    me: Option<&str>,
) -> serde_json::Map<String, Value> {
    fn visit(
        group: &FilterGroup,
        data: &Data,
        me: Option<&str>,
        out: &mut serde_json::Map<String, Value>,
    ) {
        let rules: Vec<&Filter> = group
            .conditions
            .iter()
            .filter(|one| !matches!(one, Filter::Is(rule) if pending(rule)))
            .collect();
        if &*group.op == "or" && rules.len() != 1 {
            return;
        }
        for rule in rules {
            match rule {
                Filter::Group(group) => visit(group, data, me, out),
                Filter::Is(rule) => fill(rule, data, me, out),
            }
        }
    }
    fn fill(
        rule: &Condition,
        data: &Data,
        me: Option<&str>,
        out: &mut serde_json::Map<String, Value>,
    ) {
        let Some(property) = data.property(&rule.property) else {
            return;
        };
        let asked = if rule.value == "@me" { json!(me) } else { rule.value.clone() };
        let id = property.id.to_string();
        let value = match (&*property.kind, &*rule.operator) {
            ("checkbox", "is") => json!(asked == true || asked == "true" || asked == 1),
            ("select" | "status", "is") => match asked.as_str() {
                Some(option) if property.option(option).is_some() => asked,
                _ => return,
            },
            ("multi_select" | "person" | "relation", "contains" | "is") if asked.is_string() => {
                let list = out.entry(id).or_insert_with(|| json!([]));
                if let Some(list) = list.as_array_mut().filter(|list| !list.contains(&asked)) {
                    list.push(asked);
                }
                return;
            }
            ("number", "equals") if asked.is_number() => asked,
            ("text", "is" | "contains") => match asked.as_str() {
                Some(text) => crate::value::rich(text),
                None => return,
            },
            ("url" | "email" | "phone", "is" | "contains") if asked.is_string() => asked,
            _ => return,
        };
        out.entry(id).or_insert(value);
    }
    let mut out = serde_json::Map::new();
    if let Some(filter) = filter {
        visit(filter, data, me, &mut out);
    }
    out
}

// ----- words ------------------------------------------------------------------------------------

const DATE_KINDS: [&str; 3] = ["date", "created_time", "last_edited_time"];
const PERSON_KINDS: [&str; 3] = ["person", "created_by", "last_edited_by"];
const RELATIVE: [&str; 16] = [
    "today",
    "tomorrow",
    "yesterday",
    "one_week_ago",
    "one_week_from_now",
    "one_month_ago",
    "one_month_from_now",
    "past_week",
    "past_month",
    "past_year",
    "next_week",
    "next_month",
    "next_year",
    "this_week",
    "this_month",
    "this_year",
];

fn spelled(kind: &str) -> String {
    let words = kind.replace('_', " ");
    let mut letters = words.chars();
    letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
}

fn a_day(text: &str) -> Option<String> {
    let day = date::day_of(text, false)?;
    Some(date::day(day, "default", Habits::current(), date::today()))
}

fn operand(property: &Property, value: &Value, data: &Data) -> String {
    if let Some(kind) = value["kind"].as_str() {
        return kind.replace('_', " ");
    }
    let text = match value {
        Value::Null => return String::new(),
        Value::String(text) => text.clone(),
        value => value.to_string(),
    };
    match &*property.kind {
        kind if PERSON_KINDS.contains(&kind) => match data.named.people.get(text.as_str()) {
            _ if text == "@me" => "Me".into(),
            Some(person) => person.name.to_string(),
            None => "Someone".into(),
        },
        "select" | "status" | "multi_select" => {
            property.option(&text).map_or(text, |option| option.name.to_string())
        }
        kind if DATE_KINDS.contains(&kind) => a_day(&text).unwrap_or(text),
        "checkbox" => if text == "true" { "checked" } else { "unchecked" }.into(),
        "verification" => spelled(&text),
        _ => text,
    }
}

fn chip_words(one: &Filter, data: &Data) -> Option<SharedString> {
    let rule = match one {
        Filter::Group(group) => {
            let rules = group.conditions.len();
            let s = if rules == 1 { "" } else { "s" };
            return Some(format!("Advanced filter, {rules} rule{s}").into());
        }
        Filter::Is(rule) => rule,
    };
    let property = data.property(&rule.property)?;
    let says = operator_name(&rule.operator).to_lowercase();
    if stands_alone(&rule.operator) {
        return Some(format!("{} {says}", property.name).into());
    }
    if pending(rule) {
        return Some(property.name.to_string().into());
    }
    Some(format!("{} {says} {}", property.name, operand(property, &rule.value, data)).into())
}

/// Which way round a sort goes, in the property's own terms (sorts.ts).
fn direction(property: Option<&Property>, down: bool) -> &'static str {
    let ways = match property.map(|p| &*p.kind) {
        None => ["Ascending", "Descending"],
        Some("number" | "unique_id") => ["1 → 9", "9 → 1"],
        Some("date" | "created_time" | "last_edited_time") => {
            ["Earliest → Latest", "Latest → Earliest"]
        }
        Some("checkbox") => ["Unchecked → Checked", "Checked → Unchecked"],
        Some(_) => ["A → Z", "Z → A"],
    };
    ways[usize::from(down)]
}

/// What someone most likely filters by next (ui/suggest.ts).
fn likely_filter(data: &Data) -> Option<Id> {
    const LIKELY: [&str; 6] = ["status", "select", "person", "checkbox", "multi_select", "date"];
    let view = data.view()?;
    let used: Vec<&Id> = view
        .filter
        .iter()
        .flat_map(|filter| &filter.conditions)
        .filter_map(|one| match one {
            Filter::Is(rule) => Some(&rule.property),
            Filter::Group(_) => None,
        })
        .collect();
    let open = |id: &Id| data.property(id).filter(|p| &*p.kind != "button" && !used.contains(&id));
    if let Some(grouped) = view.group.as_ref().and_then(|group| open(&group.property_id)) {
        return Some(grouped.id.clone());
    }
    let sorted = view.sorts.iter().filter_map(|sort| open(&sort.property));
    if let Some(property) = sorted.into_iter().find(|p| LIKELY.contains(&&*p.kind)) {
        return Some(property.id.clone());
    }
    LIKELY.iter().find_map(|kind| {
        let mut each = data.properties().iter();
        each.find(|p| &*p.kind == *kind && !used.contains(&&p.id)).map(|p| p.id.clone())
    })
}

fn likely_sort(data: &Data) -> Option<Sort> {
    let sorts = &data.view()?.sorts;
    let open = || {
        data.properties()
            .iter()
            .filter(|p| &*p.kind != "button" && !sorts.iter().any(|sort| sort.property == p.id))
    };
    let first = |kind: &str| open().find(|p| &*p.kind == kind);
    let (property, down) = first("date")
        .or_else(|| {
            open().find(|p| &*p.kind == "select" && p.name.to_lowercase().contains("priorit"))
        })
        .map(|p| (p, false))
        .or_else(|| first("created_time").map(|p| (p, true)))
        .or_else(|| first("last_edited_time").map(|p| (p, true)))
        .or_else(|| first("status").or_else(|| first("title")).map(|p| (p, false)))
        .or_else(|| open().next().map(|p| (p, false)))?;
    let direction = if down { "desc" } else { "asc" }.into();
    Some(Sort { property: property.id.clone(), direction })
}

fn properties_as_choices(data: &Data) -> Vec<Choice> {
    data.properties()
        .iter()
        .filter(|p| &*p.kind != "button")
        .map(|p| {
            Choice::new(SharedString::from(p.id.clone()), SharedString::from(p.name.clone()))
                .icon(kind_of(&p.kind).icon)
        })
        .collect()
}

// ----- where a rule is --------------------------------------------------------------------------

/// A rule's place: its index in the filter, then in the group there, and so on.
type Path = Vec<usize>;

fn group_at<'a>(filter: &'a mut FilterGroup, path: &[usize]) -> Option<&'a mut FilterGroup> {
    path.iter().try_fold(filter, |group, ix| match group.conditions.get_mut(*ix)? {
        Filter::Group(group) => Some(group),
        Filter::Is(_) => None,
    })
}

fn rule_at<'a>(filter: &'a mut FilterGroup, path: &[usize]) -> Option<&'a mut Condition> {
    let (last, outer) = path.split_last()?;
    match group_at(filter, outer)?.conditions.get_mut(*last)? {
        Filter::Is(rule) => Some(rule),
        Filter::Group(_) => None,
    }
}

pub(crate) fn nothing() -> FilterGroup {
    FilterGroup { op: "and".into(), conditions: Vec::new() }
}

/// A new rule. Blank where blank means "not chosen yet", so it narrows nothing to start with.
fn new_rule(property: &Property) -> Filter {
    let value = match &*property.kind {
        "checkbox" => json!(true),
        "verification" => json!("verified"),
        _ => Value::Null,
    };
    let operator = kind_of(&property.kind).operators.first().copied().unwrap_or("is").into();
    Filter::Is(Condition { property: property.id.clone(), operator, value })
}

/// Changes the filter of the view on screen.
fn change(data: &Entity<Data>, cx: &mut App, with: impl FnOnce(&mut FilterGroup, &Data)) {
    data.update(cx, |data, cx| {
        let before = data.view().and_then(|view| view.filter.clone());
        let mut filter = before.clone().unwrap_or_else(nothing);
        with(&mut filter, data);
        if before.as_ref() != Some(&filter) {
            data.change_view(json!({ "filter": filter }), cx);
        }
    });
}

fn put_back(
    data: &Entity<Data>,
    view: &Id,
    change: Value,
) -> impl Fn(&mut Window, &mut App) + use<> {
    let (data, view) = (data.clone(), view.clone());
    move |_, cx| data.update(cx, |data, cx| data.change_a_view(&view, change.clone(), cx))
}

/// Which property to filter by, with the likeliest first.
fn pick_property(
    data: &Entity<Data>,
    place: Place,
    advanced: bool,
    window: &mut Window,
    cx: &mut App,
    pick: impl Fn(Option<Id>, &mut Window, &mut App) + 'static,
) {
    const ADVANCED: &str = "+advanced";
    let here = data.read(cx);
    let likely = likely_filter(here);
    let row = |p: &Property| {
        let about = p.clone();
        let row =
            PickRow::new(SharedString::from(p.id.clone()), SharedString::from(p.name.clone()))
                .mark(move |_, cx| {
                    property_icon(&about).size(px(15.)).color(cx.theme().text_secondary)
                });
        if likely.as_ref() == Some(&p.id) { row.hint("Suggested") } else { row }
    };
    let mut properties: Vec<&Property> =
        here.properties().iter().filter(|p| &*p.kind != "button").collect();
    properties.sort_by_key(|p| likely.as_ref() != Some(&p.id));
    let mut rows: Vec<PickRow> = properties.into_iter().map(row).collect();
    if advanced {
        rows.push(
            PickRow::new(ADVANCED, "Add advanced filter")
                .section("More")
                .mark(|_, cx| icon("Plus").size(px(15.)).color(cx.theme().text_secondary)),
        );
    }
    let list = cx.new(|cx| {
        PickList::new(rows, window, cx)
            .placeholder("Filter by…", window, cx)
            .empty("No properties match")
            .on_pick(move |id, window, cx| {
                let id = (id.as_ref() != ADVANCED).then(|| Id::from(id.as_ref()));
                // After the list has gone, since this may open something in its place.
                let pick = &pick;
                pick(id, window, cx);
            })
    });
    open_popover(place, list, window, cx);
}

// ----- the filter panel -------------------------------------------------------------------------

struct Typing {
    state: Entity<InputState>,
    _heard: Subscription,
}

pub struct FilterPanel {
    data: Entity<Data>,
    view: Id,
    /// The colour setting whose conditions these are, rather than the view's own filter.
    rule: Option<String>,
    focus: FocusHandle,
    /// A text field for each rule that's typed into.
    typing: HashMap<Path, Typing>,
    spots: HashMap<Path, Spot>,
    _changed: Subscription,
}

impl EventEmitter<DismissEvent> for FilterPanel {}

impl Focusable for FilterPanel {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl FilterPanel {
    fn new(data: &Entity<Data>, rule: Option<String>, cx: &mut Context<Self>) -> Self {
        let changed = cx.observe(data, |this: &mut Self, data, cx| {
            if data.read(cx).view_id != this.view {
                cx.emit(DismissEvent);
            }
            cx.notify();
        });
        Self {
            data: data.clone(),
            view: data.read(cx).view_id.clone(),
            rule,
            focus: cx.focus_handle(),
            typing: HashMap::new(),
            spots: HashMap::new(),
            _changed: changed,
        }
    }

    /// Puts the keyboard in the value of a rule that was just added.
    fn type_into(&mut self, path: &Path, window: &mut Window, cx: &mut Context<Self>) {
        let mut filter = self.filter(cx);
        let kind = rule_at(&mut filter, path)
            .and_then(|rule| self.data.read(cx).property(&rule.property))
            .map(|property| property.kind.clone());
        if kind.is_some_and(|kind| is_typed(&kind)) {
            let state = self.field(path, &Value::Null, window, cx);
            state.update(cx, |state, cx| state.focus(window, cx));
        }
    }

    fn filter(&self, cx: &App) -> FilterGroup {
        let data = self.data.read(cx);
        match &self.rule {
            Some(rule) => crate::settings::rule_filter(data, rule),
            None => data.view().and_then(|view| view.filter.clone()),
        }
        .unwrap_or_else(nothing)
    }

    fn change(&mut self, cx: &mut Context<Self>, with: impl FnOnce(&mut FilterGroup, &Data)) {
        match &self.rule {
            Some(rule) => crate::settings::change_rule(&self.data, rule, cx, |filter, data| {
                with(filter, data);
            }),
            None => change(&self.data, cx, with),
        }
    }

    /// Rules after one that's gone move up, so what was typed no longer lines up.
    fn remove(&mut self, path: &Path, cx: &mut Context<Self>) {
        self.typing.clear();
        self.change(cx, |filter, _| {
            if let Some((last, outer)) = path.split_last()
                && let Some(group) = group_at(filter, outer)
                && *last < group.conditions.len()
            {
                group.conditions.remove(*last);
            }
        });
    }

    fn field(
        &mut self,
        path: &Path,
        value: &Value,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<InputState> {
        if let Some(typing) = self.typing.get(path) {
            return typing.state.clone();
        }
        let text = match value {
            Value::Null => String::new(),
            Value::String(text) => text.clone(),
            value => value.to_string(),
        };
        let state =
            cx.new(|cx| InputState::new(window, cx).placeholder("Value").default_value(text));
        let to = path.clone();
        let heard = cx.subscribe(&state, move |this, state, event, cx| {
            if !matches!(event, InputEvent::Change) {
                return;
            }
            let text = state.read(cx).value();
            this.change(cx, |filter, data| {
                let Some(rule) = rule_at(filter, &to) else {
                    return;
                };
                let number = data.property(&rule.property).is_some_and(|p| &*p.kind == "number");
                rule.value = match text.trim().parse::<f64>() {
                    Ok(value) if number => json!(value),
                    _ if number => Value::Null,
                    _ => json!(text.as_ref()),
                };
            });
        });
        self.typing.insert(path.clone(), Typing { state: state.clone(), _heard: heard });
        state
    }

    fn add(&mut self, path: &Path, window: &mut Window, cx: &mut Context<Self>) {
        let spot = self.spots.entry(path.clone()).or_default().clone();
        let (panel, path) = (cx.weak_entity(), path.clone());
        let pick = move |id: Option<Id>, window: &mut Window, cx: &mut App| {
            let _ = panel.update(cx, |this, cx| {
                let Some(id) = id else {
                    return;
                };
                let mut at = path.clone();
                this.change(cx, |filter, data| {
                    if let Some(property) = data.property(&id)
                        && let Some(group) = group_at(filter, &path)
                    {
                        at.push(group.conditions.len());
                        group.conditions.push(new_rule(property));
                    }
                });
                this.type_into(&at, window, cx);
            });
        };
        pick_property(&self.data, Place::below(&spot), false, window, cx, pick);
    }

    fn rules(
        &mut self,
        group: &FilterGroup,
        path: &Path,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let mut rows = Vec::new();
        for (ix, one) in group.conditions.iter().enumerate() {
            let mut at = path.clone();
            at.push(ix);
            let name = at.iter().map(|ix| format!("-{ix}")).collect::<String>();
            let dim = cx.theme().text_secondary;
            let start = div().w(px(68.)).flex_none();
            let start = match ix {
                0 => start.px(px(8.)).text_color(dim).child("Where"),
                1 => {
                    let outer = path.clone();
                    let choices = [Choice::new("and", "And"), Choice::new("or", "Or")];
                    let op = SharedString::from(group.op.clone());
                    start.child(
                        Select::new(
                            SharedString::from(format!("op{name}")),
                            "Match rules with",
                            op,
                            choices,
                        )
                        .on_change(
                            cx.listener(move |this, op: &SharedString, _, cx| {
                                this.change(cx, |filter, _| {
                                    if let Some(group) = group_at(filter, &outer) {
                                        group.op = op.as_ref().into();
                                    }
                                });
                            })
                            .by_value(),
                        ),
                    )
                }
                _ => {
                    let word = if &*group.op == "or" { "Or" } else { "And" };
                    start.px(px(8.)).text_color(dim).child(word)
                }
            };
            let gone = at.clone();
            let trash = |label: &'static str| {
                IconButton::new(SharedString::from(format!("remove{name}")), "Trash2", label)
                    .size(px(24.), px(14.))
                    .color(cx.theme().text_tertiary)
                    .on_click(cx.listener(move |this, _, _, cx| this.remove(&gone, cx)))
            };
            let row = div().flex().gap(px(4.)).mb(px(4.));
            rows.push(match one {
                Filter::Group(inner) => {
                    let bin = trash("Remove filter group");
                    let more = self.spots.entry(at.clone()).or_default().clone();
                    let edge = cx.theme().border;
                    let to = at.clone();
                    row.items_start()
                        .child(start.pt(px(6.)))
                        .child(
                            div()
                                .min_w_0()
                                .flex_1()
                                .rounded(px(6.))
                                .border_1()
                                .border_color(edge)
                                .p(px(6.))
                                .children(self.rules(inner, &at, window, cx))
                                .child(
                                    Button::new(
                                        SharedString::from(format!("add{name}")),
                                        "Add filter",
                                    )
                                    .kind(ButtonKind::Subtle)
                                    .small()
                                    .icon("Plus")
                                    .spot(&more)
                                    .on_click(cx.listener(
                                        move |this, _, window, cx| {
                                            this.add(&to, window, cx);
                                        },
                                    )),
                                ),
                        )
                        .child(bin)
                        .into_any_element()
                }
                Filter::Is(rule) => {
                    let bin = trash("Remove filter");
                    let about = self.data.read(cx).property(&rule.property).cloned();
                    let row = row.items_center().child(start);
                    let Some(about) = about else {
                        return rows;
                    };
                    let choices = properties_as_choices(self.data.read(cx));
                    let (to, other) = (at.clone(), at.clone());
                    let property = Select::new(
                        SharedString::from(format!("property{name}")),
                        "Property",
                        SharedString::from(rule.property.clone()),
                        choices,
                    )
                    .on_change(
                        cx.listener(move |this, id: &SharedString, _, cx| {
                            this.typing.remove(&to);
                            this.change(cx, |filter, data| {
                                if let Some(property) = data.property(id)
                                    && let Some(rule) = rule_at(filter, &to)
                                    && let Filter::Is(new) = new_rule(property)
                                {
                                    *rule = new;
                                }
                            });
                        })
                        .by_value(),
                    );
                    let operators = kind_of(&about.kind).operators;
                    let operator = Select::new(
                        SharedString::from(format!("operator{name}")),
                        "Condition",
                        SharedString::from(rule.operator.clone()),
                        operators.iter().map(|id| Choice::new(*id, operator_name(id))),
                    )
                    .on_change(
                        cx.listener(move |this, id: &SharedString, _, cx| {
                            this.change(cx, |filter, _| {
                                if let Some(rule) = rule_at(filter, &other) {
                                    rule.operator = id.as_ref().into();
                                }
                            });
                        })
                        .by_value(),
                    );
                    let value = if stands_alone(&rule.operator) {
                        div().into_any_element()
                    } else {
                        self.value(&about, rule, &at, &name, window, cx)
                    };
                    row.child(div().w(px(116.)).flex_none().overflow_hidden().child(property))
                        .child(div().w(px(100.)).flex_none().overflow_hidden().child(operator))
                        .child(div().min_w_0().flex_1().child(value))
                        .child(bin)
                        .into_any_element()
                }
            });
        }
        rows
    }

    /// What picks or takes a rule's value.
    fn value(
        &mut self,
        about: &Property,
        rule: &Condition,
        path: &Path,
        name: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = SharedString::from(format!("value{name}"));
        let held = rule.value.as_str().unwrap_or("").to_string();
        let to = path.clone();
        let set = move |value: Value, this: &mut Self, cx: &mut Context<Self>| {
            this.change(cx, |filter, _| {
                if let Some(rule) = rule_at(filter, &to) {
                    rule.value = value;
                }
            });
        };
        let kind = &*about.kind;
        let group_rule = rule.operator.starts_with("group_is");
        let choices: Vec<Choice> = match kind {
            "status" if group_rule => pickers::status_groups(about)
                .into_iter()
                .map(|(id, name)| Choice::new(id, name))
                .collect(),
            "select" | "status" | "multi_select" => about
                .options
                .iter()
                .map(|option| {
                    let id = SharedString::from(option.id.clone());
                    Choice::new(id, SharedString::from(option.name.clone()))
                })
                .collect(),
            kind if PERSON_KINDS.contains(&kind) => {
                let me = crate::rules::me(cx);
                let mut people: Vec<_> = self
                    .data
                    .read(cx)
                    .named
                    .people
                    .values()
                    .filter(|person| me.as_ref() != Some(&person.id))
                    .map(|person| {
                        let id = SharedString::from(person.id.clone());
                        Choice::new(id, SharedString::from(person.name.clone()))
                    })
                    .collect();
                people.sort_by_key(|choice| choice.label.to_lowercase());
                people.insert(0, Choice::new("@me", "Me"));
                if !held.is_empty() && !people.iter().any(|choice| choice.value == held) {
                    people.push(Choice::new(held.clone(), "Former member"));
                }
                people
            }
            "verification" => ["verified", "unverified", "expired"]
                .map(|id| Choice::new(id, spelled(id)))
                .to_vec(),
            "checkbox" => {
                vec![Choice::new("true", "Checked"), Choice::new("false", "Unchecked")]
            }
            kind if DATE_KINDS.contains(&kind) => {
                let spec = rule.value["kind"].as_str().filter(|kind| *kind != "exact");
                let exact = Choice::new("exact", "Exact date");
                let choices =
                    std::iter::once(exact).chain(RELATIVE.map(|id| Choice::new(id, spelled(id))));
                let set = Rc::new(set);
                let pick = set.clone();
                let select = Select::new(id, "Date", spec.unwrap_or("exact").to_string(), choices)
                    .on_change(
                        cx.listener(move |this, kind: &SharedString, _, cx| {
                            let value = if kind.as_ref() == "exact" {
                                json!(date::today().to_string())
                            } else {
                                json!({ "kind": kind.as_ref() })
                            };
                            pick(value, this, cx);
                        })
                        .by_value(),
                    );
                let row = div().flex().gap(px(4.)).child(div().min_w_0().flex_1().child(select));
                if spec.is_some() {
                    return row.into_any_element();
                }
                let mut spot = path.clone();
                spot.push(usize::MAX);
                let spot = self.spots.entry(spot).or_default().clone();
                let day = date::day_of(&held, false);
                let words = a_day(&held).unwrap_or_else(|| "Pick a date".into());
                let at = spot.clone();
                let button = Button::new(SharedString::from(format!("day{name}")), words)
                    .small()
                    .spot(&spot)
                    .on_click(cx.listener(move |_, _, window, cx| {
                        let dates =
                            Dates { start: day.map(|day| day.at(0, 0, 0, 0)), ..Dates::default() };
                        let (panel, set) = (cx.weak_entity(), set.clone());
                        let picked = move |dates: Dates, _: &mut Window, cx: &mut App| {
                            let day = dates.start.map(|at| at.date().to_string());
                            let _ = panel.update(cx, |this, cx| set(json!(day), this, cx));
                        };
                        let picker = cx.new(|cx| {
                            DatePicker::new(dates, pickers::style(), picked, window, cx).only_day()
                        });
                        open_popover(&at, picker, window, cx);
                    }));
                return row.child(button).into_any_element();
            }
            _ => {
                let state = self.field(path, &rule.value, window, cx);
                return TextInput::new(&state).height(px(28.)).into_any_element();
            }
        };
        let checkbox = kind == "checkbox";
        let current = if checkbox { rule.value.to_string() } else { held };
        Select::new(id, "Value", current, choices)
            .placeholder("Choose…")
            .on_change(
                cx.listener(move |this, picked: &SharedString, _, cx| {
                    let value =
                        if checkbox { json!(picked == "true") } else { json!(picked.as_ref()) };
                    set(value, this, cx);
                })
                .by_value(),
            )
            .into_any_element()
    }
}

/// Whether a rule about it is typed rather than picked.
fn is_typed(kind: &str) -> bool {
    !matches!(kind, "select" | "status" | "multi_select" | "verification" | "checkbox")
        && !DATE_KINDS.contains(&kind)
        && !PERSON_KINDS.contains(&kind)
}

impl Render for FilterPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let filter = self.filter(cx);
        let rules = self.rules(&filter, &Vec::new(), window, cx);
        let (edge, dim) = (cx.theme().border, cx.theme().text_secondary);
        let more = self.spots.entry(Vec::new()).or_default().clone();
        let any = !rules.is_empty();
        div()
            .w(px(480.))
            .track_focus(&self.focus)
            .text_size(px(14.))
            .child(
                div()
                    .id("filter-rules")
                    .max_h(px(360.))
                    .overflow_y_scroll()
                    .p(px(8.))
                    .children(rules)
                    .when(!any, |this| {
                        this.child(
                            div()
                                .py(px(12.))
                                .text_size(px(13.))
                                .text_center()
                                .text_color(dim)
                                .child(if self.rule.is_some() {
                                    "No conditions yet. Nothing is coloured."
                                } else {
                                    "No filters yet. Every row is showing."
                                }),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .p(px(8.))
                    .border_t_1()
                    .border_color(edge)
                    .child(
                        Button::new("add-filter", "Add filter")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .icon("Plus")
                            .spot(&more)
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.add(&Vec::new(), window, cx);
                            })),
                    )
                    .child(
                        Button::new("add-filter-group", "Add filter group")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .icon("Plus")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.change(cx, |filter, _| {
                                    filter.conditions.push(Filter::Group(nothing()));
                                });
                            })),
                    )
                    .when(any && self.rule.is_none(), |this| {
                        this.child(div().flex_1()).child(
                            Button::new("delete-filters", "Delete all")
                                .kind(ButtonKind::Danger)
                                .small()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    let before = json!({ "filter": this.filter(cx) });
                                    this.typing.clear();
                                    this.change(cx, |filter, _| *filter = nothing());
                                    Toast::new("Filters deleted")
                                        .action("Undo", put_back(&this.data, &this.view, before))
                                        .show(cx);
                                })),
                        )
                    }),
            )
    }
}

// ----- the sort panel ---------------------------------------------------------------------------

pub struct SortPanel {
    data: Entity<Data>,
    view: Id,
    focus: FocusHandle,
    _changed: Subscription,
}

impl EventEmitter<DismissEvent> for SortPanel {}

impl Focusable for SortPanel {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl SortPanel {
    fn new(data: &Entity<Data>, cx: &mut Context<Self>) -> Self {
        let changed = cx.observe(data, |this: &mut Self, data, cx| {
            if data.read(cx).view_id != this.view {
                cx.emit(DismissEvent);
            }
            cx.notify();
        });
        Self {
            data: data.clone(),
            view: data.read(cx).view_id.clone(),
            focus: cx.focus_handle(),
            _changed: changed,
        }
    }

    fn change(&self, cx: &mut Context<Self>, with: impl FnOnce(&mut Vec<Sort>)) {
        self.data.update(cx, |data, cx| {
            let mut sorts = data.view().map(|view| view.sorts.clone()).unwrap_or_default();
            with(&mut sorts);
            data.change_view(json!({ "sorts": sorts }), cx);
        });
    }
}

impl Render for SortPanel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let data = self.data.read(cx);
        let sorts = data.view().map(|view| view.sorts.clone()).unwrap_or_default();
        let theme = cx.theme();
        let (edge, dim, faint) = (theme.border, theme.text_secondary, theme.text_tertiary);
        let rows: Vec<AnyElement> = sorts
            .iter()
            .enumerate()
            .map(|(ix, sort)| {
                let about = data.property(&sort.property);
                let property = Select::new(
                    ("sort-property", ix),
                    "Sort by",
                    SharedString::from(sort.property.clone()),
                    properties_as_choices(data),
                )
                .on_change(
                    cx.listener(move |this, id: &SharedString, _, cx| {
                        this.change(cx, |sorts| {
                            if let Some(sort) = sorts.get_mut(ix) {
                                sort.property = id.as_ref().into();
                            }
                        });
                    })
                    .by_value(),
                );
                let ways = [
                    Choice::new("asc", direction(about, false)),
                    Choice::new("desc", direction(about, true)),
                ];
                let now = SharedString::from(sort.direction.clone());
                let way = Select::new(("sort-direction", ix), "Order", now, ways).on_change(
                    cx.listener(move |this, way: &SharedString, _, cx| {
                        this.change(cx, |sorts| {
                            if let Some(sort) = sorts.get_mut(ix) {
                                sort.direction = way.as_ref().into();
                            }
                        });
                    })
                    .by_value(),
                );
                div()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .mb(px(4.))
                    .child(div().w(px(150.)).flex_none().overflow_hidden().child(property))
                    .child(div().min_w_0().flex_1().child(way))
                    .child(
                        IconButton::new(("remove-sort", ix), "Trash2", "Remove sort")
                            .size(px(24.), px(14.))
                            .color(faint)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.change(cx, |sorts| {
                                    if ix < sorts.len() {
                                        sorts.remove(ix);
                                    }
                                });
                            })),
                    )
                    .into_any_element()
            })
            .collect();
        let any = !rows.is_empty();
        div()
            .w(px(380.))
            .track_focus(&self.focus)
            .text_size(px(14.))
            .child(
                div()
                    .id("sorts")
                    .max_h(px(300.))
                    .overflow_y_scroll()
                    .p(px(8.))
                    .children(rows)
                    .when(!any, |this| {
                        this.child(
                            div()
                                .py(px(16.))
                                .text_size(px(13.))
                                .text_center()
                                .text_color(dim)
                                .child("No sorts yet. Rows keep their manual order."),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .p(px(8.))
                    .border_t_1()
                    .border_color(edge)
                    .child(
                        Button::new("add-sort", "Add sort")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .icon("Plus")
                            .on_click(cx.listener(|this, _, _, cx| {
                                if let Some(next) = likely_sort(this.data.read(cx)) {
                                    this.change(cx, |sorts| sorts.push(next));
                                }
                            })),
                    )
                    .when(any, |this| {
                        this.child(div().flex_1()).child(
                            Button::new("delete-sorts", "Delete all")
                                .kind(ButtonKind::Danger)
                                .small()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    let before = json!({ "sorts": sorts });
                                    this.change(cx, Vec::clear);
                                    Toast::new("Sorts deleted")
                                        .action("Undo", put_back(&this.data, &this.view, before))
                                        .show(cx);
                                })),
                        )
                    }),
            )
    }
}

// ----- on the page ------------------------------------------------------------------------------

/// Opens the filters of the view on screen. With none yet, it starts by asking what to filter by.
pub fn open(data: &Entity<Data>, place: Place, window: &mut Window, cx: &mut App) {
    let view = data.read(cx).view();
    let empty = view.and_then(|view| view.filter.as_ref()).is_none_or(|f| f.conditions.is_empty());
    if !empty {
        return show(data, place, None, window, cx);
    }
    let (own, at) = (data.clone(), place.clone());
    pick_property(data, place, true, window, cx, move |id, window, cx| {
        change(&own, cx, |filter, data| {
            let property = id.as_ref().and_then(|id| data.property(id));
            filter.conditions.push(property.map_or_else(|| Filter::Group(nothing()), new_rule));
        });
        let (data, place) = (own.clone(), at.clone());
        window.defer(cx, move |window, cx| show(&data, place, Some(vec![0]), window, cx));
    });
}

pub fn open_sorts(data: &Entity<Data>, place: Place, window: &mut Window, cx: &mut App) {
    let panel = cx.new(|cx| SortPanel::new(data, cx));
    open_popover(place, panel, window, cx);
}

/// The conditions of one of the view's colour settings.
pub fn open_rule(
    data: &Entity<Data>,
    rule: String,
    place: Place,
    window: &mut Window,
    cx: &mut App,
) {
    let panel = cx.new(|cx| FilterPanel::new(data, Some(rule), cx));
    open_popover(place, panel, window, cx);
}

/// The panel, with the keyboard on the value of a rule that was just added.
fn show(data: &Entity<Data>, place: Place, new: Option<Path>, window: &mut Window, cx: &mut App) {
    let panel = cx.new(|cx| FilterPanel::new(data, None, cx));
    open_popover(place, panel.clone(), window, cx);
    if let Some(path) = new {
        window.defer(cx, move |window, cx| {
            panel.update(cx, |panel, cx| panel.type_into(&path, window, cx));
        });
    }
}

impl Surface {
    fn at_filters(&self) -> Place {
        Place::below(&self.spots.filter).end()
    }

    pub fn open_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        open(&self.data, self.at_filters(), window, cx);
    }

    /// Adds a rule about `property` and opens the panel on it.
    pub fn filter_by(&mut self, property: &Id, window: &mut Window, cx: &mut Context<Self>) {
        let mut at = 0;
        change(&self.data, cx, |filter, data| {
            at = filter.conditions.len();
            filter.conditions.extend(data.property(property).map(new_rule));
        });
        show(&self.data, self.at_filters(), Some(vec![at]), window, cx);
    }

    pub fn open_sorts(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        open_sorts(&self.data, Place::below(&self.spots.sort).end(), window, cx);
    }

    /// What the view is filtered by, a chip each. Pressing one opens the panel.
    pub fn filter_chips(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let data = self.data.read(cx);
        let view: &View = data.view()?;
        if view.flag("hideFilterBar") == Some(true) {
            return None;
        }
        let filter = view.filter.as_ref().filter(|filter| !filter.conditions.is_empty())?;
        let theme = cx.theme();
        let (tint, wash) = (theme.accent_bg, theme.bg_hover);
        let (ink, dim) = (theme.text_primary, theme.text_secondary);
        let chips = filter.conditions.iter().enumerate().filter_map(|(ix, one)| {
            let words = chip_words(one, data)?;
            let gone = words.clone();
            let before = json!({ "filter": filter });
            Some(
                div()
                    .h(px(24.))
                    .min_w_0()
                    .max_w_full()
                    .flex()
                    .items_center()
                    .rounded_full()
                    .bg(tint)
                    .text_size(px(13.))
                    .text_color(ink)
                    .child(
                        div()
                            .id(("filter-chip", ix))
                            .role(Role::Button)
                            .aria_label(words.clone())
                            .h_full()
                            .min_w_0()
                            .flex()
                            .items_center()
                            .rounded_l_full()
                            .pl(px(8.))
                            .pr(px(4.))
                            .cursor_pointer()
                            .hover(move |style| style.bg(wash))
                            .child(div().truncate().child(words))
                            .on_click(cx.listener(|this, _, window, cx| {
                                show(&this.data, this.at_filters(), None, window, cx);
                            })),
                    )
                    .child(
                        div()
                            .id(("filter-chip-x", ix))
                            .role(Role::Button)
                            .aria_label(format!("Remove filter: {gone}"))
                            .size(px(24.))
                            .flex_none()
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .cursor_pointer()
                            .hover(move |style| style.bg(wash))
                            .tooltip(tooltip("Remove filter"))
                            .child(icon("X").size(px(14.)).color(dim))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                let view = this.data.read(cx).view_id.clone();
                                change(&this.data, cx, |filter, _| {
                                    if ix < filter.conditions.len() {
                                        filter.conditions.remove(ix);
                                    }
                                });
                                Toast::new(format!("Removed “{gone}”"))
                                    .action("Undo", put_back(&this.data, &view, before.clone()))
                                    .show(cx);
                            })),
                    ),
            )
        });
        Some(
            div()
                .py(px(4.))
                .flex()
                .flex_wrap()
                .items_center()
                .gap(px(4.))
                .children(chips)
                .into_any_element(),
        )
    }
}

/// `cx.listener` hands its event over by reference; what a [`Select`] picks comes by value.
trait ByValue<T> {
    fn by_value(self) -> impl Fn(T, &mut Window, &mut App) + 'static;
}

impl<T, F: Fn(&T, &mut Window, &mut App) + 'static> ByValue<T> for F {
    fn by_value(self) -> impl Fn(T, &mut Window, &mut App) + 'static {
        move |value, window, cx| self(&value, window, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filter() -> FilterGroup {
        serde_json::from_value(json!({ "op": "and", "conditions": [
            { "property": "a", "operator": "is", "value": "x" },
            { "op": "or", "conditions": [
                { "property": "b", "operator": "is_empty" },
                { "property": "c", "operator": "contains", "value": " " }
            ]}
        ]}))
        .unwrap()
    }

    #[test]
    fn counts_every_rule_but_only_some_narrow() {
        assert_eq!((count(&filter()), active(&filter())), (3, 2));
    }

    #[test]
    fn finds_a_rule_inside_a_group() {
        let mut filter = filter();
        assert_eq!(&*rule_at(&mut filter, &[1, 1]).unwrap().property, "c");
        assert!(rule_at(&mut filter, &[1]).is_none());
        assert_eq!(group_at(&mut filter, &[1]).unwrap().conditions.len(), 2);
        assert_eq!(group_at(&mut filter, &[]).unwrap().conditions.len(), 2);
    }

    #[test]
    fn spells_dates_out() {
        assert_eq!(spelled("one_week_from_now"), "One week from now");
    }
}
