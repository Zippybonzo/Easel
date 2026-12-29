//! Colouring rows by what's in them ("Conditional color"), which needs a view's filters read here
//! as the server reads them (properties/_util.ts).

use crate::data::Data;
use crate::date;
use crate::filters::pending;
use crate::value::plain;
use gpui_kit::{App, SharedString};
use jiff::ToSpan;
use jiff::civil::Date;
use phoenix_core::try_store;
use phoenix_model::database::{Condition, Filter, FilterGroup, Id, Property, Row};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    filter: FilterGroup,
    color: String,
    /// One property's cell, rather than the whole row.
    property_id: Option<Id>,
}

#[derive(Default)]
pub struct Colors {
    pub row: Option<SharedString>,
    pub cells: Vec<(Id, SharedString)>,
}

#[derive(Default)]
pub struct Rules {
    list: Vec<Rule>,
    me: Option<Id>,
}

impl Rules {
    pub fn of(data: &Data, cx: &App) -> Self {
        let rules = data.view().and_then(|view| view.options.get("colorRules")?.as_array());
        let rules = rules.into_iter().flatten().filter_map(|rule| Rule::deserialize(rule).ok());
        // One with nothing chosen yet would colour everything.
        let list = rules.filter(|rule| crate::filters::active(&rule.filter) > 0).collect();
        Self { list, me: me(cx) }
    }

    /// The first rule that fits wins, for the row and for each cell.
    pub fn colors(&self, row: &Row, data: &Data) -> Colors {
        let mut colors = Colors::default();
        for rule in &self.list {
            let taken = match &rule.property_id {
                Some(id) => colors.cells.iter().any(|(cell, _)| cell == id),
                None => colors.row.is_some(),
            };
            if taken || !fits(row, &rule.filter, data, self.me.as_ref()) {
                continue;
            }
            let color = SharedString::from(rule.color.clone());
            match &rule.property_id {
                Some(id) => colors.cells.push((id.clone(), color)),
                None => colors.row = Some(color),
            }
        }
        colors
    }
}

/// Whether a row belongs in what `group` lets through, without asking the server. `me` is whoever
/// is reading, for rules about them.
pub fn fits(row: &Row, group: &FilterGroup, data: &Data, me: Option<&Id>) -> bool {
    let mut each = group
        .conditions
        .iter()
        .filter(|one| !matches!(one, Filter::Is(rule) if pending(rule)))
        .map(|one| match one {
            Filter::Group(group) => fits(row, group, data, me),
            Filter::Is(rule) => data.property(&rule.property).is_none_or(|property| {
                let value = row.values.get(&rule.property).unwrap_or(&Value::Null);
                match me.filter(|_| rule.value == "@me") {
                    Some(me) => {
                        let value_for = Condition { value: me.as_ref().into(), ..rule.clone() };
                        matches(property, value, &value_for)
                    }
                    None => matches(property, value, rule),
                }
            }),
        })
        .peekable();
    if each.peek().is_none() {
        return true;
    }
    if &*group.op == "or" { each.any(|fits| fits) } else { each.all(|fits| fits) }
}

fn matches(property: &Property, value: &Value, rule: &Condition) -> bool {
    let operator = &*rule.operator;
    let yes = rule.value == Value::Bool(true) || rule.value == "true" || rule.value == 1;
    match &*property.kind {
        "checkbox" => value.as_bool().unwrap_or(false) == yes,
        "number" | "unique_id" => number(value.as_f64(), &rule.value, operator),
        "select" | "status" => {
            let (held, asked) = (value.as_str().unwrap_or(""), rule.value.as_str().unwrap_or(""));
            match operator {
                "is" => held == asked,
                "is_not" => held != asked,
                "is_empty" => held.is_empty(),
                "is_not_empty" => !held.is_empty(),
                "group_is" => property.option(held).and_then(|o| o.group.as_deref()) == Some(asked),
                _ => text(property.option(held).map_or("", |o| &o.name), &rule.value, operator),
            }
        }
        "multi_select" | "person" | "relation" | "files" | "created_by" | "last_edited_by" => {
            // Who made a row is one person, not a list of them.
            let list = match value {
                Value::Array(list) => list.as_slice(),
                Value::String(_) => std::slice::from_ref(value),
                _ => &[],
            };
            let has = list.contains(&rule.value);
            match operator {
                "contains" | "is" => has,
                "does_not_contain" | "is_not" => !has,
                "is_empty" => list.is_empty(),
                "is_not_empty" => !list.is_empty(),
                _ => true,
            }
        }
        "verification" => {
            let status = verified(value);
            match operator {
                "is" => rule.value == status,
                "is_not" => rule.value != status,
                "is_empty" => status == "unverified",
                "is_not_empty" => status != "unverified",
                _ => true,
            }
        }
        "date" => day(value["start"].as_str(), &rule.value, operator),
        "created_time" | "last_edited_time" => day(value.as_str(), &rule.value, operator),
        "formula" | "rollup" => match property.text("resultType") {
            Some("number") => number(value.as_f64(), &rule.value, operator),
            Some("date") => day(value.as_str(), &rule.value, operator),
            Some("boolean") => value.as_bool().unwrap_or(false) == yes,
            _ => text(&plain_of(value), &rule.value, operator),
        },
        _ => text(&plain_of(value), &rule.value, operator),
    }
}

fn verified(value: &Value) -> &'static str {
    if value["verifiedAt"].as_str().is_none() {
        return "unverified";
    }
    let until = value["expiresAt"].as_str().and_then(date::parse_iso);
    if until.is_some_and(|until| until < jiff::Timestamp::now()) { "expired" } else { "verified" }
}

fn plain_of(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        value => plain(value),
    }
}

fn text(held: &str, asked: &Value, operator: &str) -> bool {
    let (held, asked) = (held.to_lowercase(), plain_of(asked).to_lowercase());
    match operator {
        "is" | "equals" => held == asked,
        "is_not" | "not_equals" => held != asked,
        "contains" => held.contains(&asked),
        "does_not_contain" => !held.contains(&asked),
        "starts_with" => held.starts_with(&asked),
        "ends_with" => held.ends_with(&asked),
        "is_empty" => held.is_empty(),
        "is_not_empty" => !held.is_empty(),
        _ => true,
    }
}

fn number(held: Option<f64>, asked: &Value, operator: &str) -> bool {
    match (operator, held) {
        ("is_empty", held) => return held.is_none(),
        ("is_not_empty", held) => return held.is_some(),
        _ => {}
    }
    let Some(held) = held else {
        return false;
    };
    let asked = asked.as_f64().or_else(|| asked.as_str()?.parse().ok()).unwrap_or(f64::NAN);
    match operator {
        "equals" | "is" => held == asked,
        "not_equals" | "is_not" => held != asked,
        "greater_than" => held > asked,
        "less_than" => held < asked,
        "greater_than_or_equal" => held >= asked,
        "less_than_or_equal" => held <= asked,
        _ => true,
    }
}

fn day(held: Option<&str>, asked: &Value, operator: &str) -> bool {
    match (operator, held) {
        ("is_empty", held) => return held.is_none(),
        ("is_not_empty", held) => return held.is_some(),
        _ => {}
    }
    let Some(held) = held.and_then(|text| date::day_of(text, !date::is_all_day(text))) else {
        return false;
    };
    let habits = date::Habits::current();
    let Some((from, to)) = range(asked, date::today(), habits.week_start) else {
        return true;
    };
    match operator {
        "is" | "is_within" => held >= from && held < to,
        "is_before" => held < from,
        "is_after" => held >= to,
        "is_on_or_before" => held < to,
        "is_on_or_after" => held >= from,
        _ => true,
    }
}

/// The days "this week" or a date stands for: from the first up to, not including, the last.
fn range(asked: &Value, today: Date, starts_on: i8) -> Option<(Date, Date)> {
    let days = |n: i64| today.saturating_add(n.days());
    let months = |n: i64| today.saturating_add(n.months());
    let after = |day: Date| (day, day.saturating_add(1.day()));
    let tomorrow = days(1);
    Some(match asked["kind"].as_str() {
        None => after(date::day_of(asked.as_str()?, false)?),
        Some("exact") => after(date::day_of(asked["value"].as_str()?, false)?),
        Some("today") => (today, tomorrow),
        Some("tomorrow") => after(tomorrow),
        Some("yesterday") => (days(-1), today),
        Some("one_week_ago") => after(days(-7)),
        Some("one_week_from_now") => after(days(7)),
        Some("one_month_ago") => after(months(-1)),
        Some("one_month_from_now") => after(months(1)),
        Some("past_week") => (days(-7), tomorrow),
        Some("past_month") => (months(-1), tomorrow),
        Some("past_year") => (months(-12), tomorrow),
        Some("next_week") => (today, days(8)),
        Some("next_month") => (today, after(months(1)).1),
        Some("next_year") => (today, after(months(12)).1),
        Some("this_week") => {
            let start = date::week_start(today, starts_on);
            (start, start.saturating_add(7.days()))
        }
        Some("this_month") => {
            let start = today.first_of_month();
            (start, start.saturating_add(1.month()))
        }
        Some("this_year") => {
            let start = today.first_of_year();
            (start, start.saturating_add(1.year()))
        }
        Some(_) => return None,
    })
}

/// Who "Me" is in a filter.
pub fn me(cx: &App) -> Option<Id> {
    Some(try_store(cx)?.read(cx).user.id.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;
    use serde_json::json;

    fn rule(operator: &str, value: Value) -> Condition {
        Condition { property: "p".into(), operator: operator.into(), value }
    }

    #[test]
    fn weeks_start_where_the_reader_starts_them() {
        let week = json!({ "kind": "this_week" });
        // A Tuesday.
        let today = date(2026, 12, 29);
        assert_eq!(range(&week, today, 1), Some((date(2026, 12, 28), date(2027, 1, 4))));
        assert_eq!(range(&week, today, 0), Some((date(2026, 12, 27), date(2027, 1, 3))));
    }

    #[test]
    fn compares_as_the_server_does() {
        let about = |kind: &str| Property { kind: kind.into(), ..Property::default() };
        assert!(matches(&about("number"), &json!(5), &rule("greater_than", json!("4"))));
        assert!(!matches(&about("number"), &Value::Null, &rule("less_than", json!(4))));
        assert!(matches(&about("url"), &json!("Easel.app"), &rule("contains", json!("easel"))));
        assert!(matches(&about("checkbox"), &Value::Null, &rule("is", json!(false))));
        assert!(matches(&about("multi_select"), &json!(["a"]), &rule("contains", json!("a"))));
        assert!(matches(&about("select"), &Value::Null, &rule("is_empty", Value::Null)));
    }
}
