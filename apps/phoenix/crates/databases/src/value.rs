//! What a cell holds, ready to draw or copy.
//!
//! Values stay as the server's JSON. Turning one into words and chips happens once, the first time
//! it's on screen, and [`crate::data::Data`] keeps the result until the value changes.

use crate::date::{self, Habits};
use crate::kind::aggregation_name;
use crate::number;
use gpui_kit::SharedString;
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, LinkedFile, LinkedPage, Person, Property, Row};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::Arc;

/// Everyone and everything rows point at, by id.
#[derive(Default)]
pub struct Named {
    pub people: HashMap<Id, Person>,
    pub pages: HashMap<Id, LinkedPage>,
    pub files: HashMap<Id, LinkedFile>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Shown {
    /// Nothing there. Tables leave it blank; lists of fields say "Empty".
    Empty,
    Text(SharedString),
    /// Worked out by the server, so it's in the quieter colour.
    Muted(SharedString),
    Number(SharedString),
    Meter {
        text: SharedString,
        part: f32,
        color: Arc<str>,
        ring: bool,
    },
    Chips {
        chips: Vec<Chip>,
        status: bool,
    },
    Check(bool),
    People(Vec<Person>),
    Pages(Vec<LinkedPage>),
    Files(Vec<LinkedFile>),
    Link {
        text: SharedString,
        address: Option<SharedString>,
    },
    Place(SharedString),
    Button(SharedString),
    /// Verified, or once was.
    Verified {
        by: Option<Person>,
        expired: bool,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Chip {
    pub id: Id,
    pub name: SharedString,
    pub color: Arc<str>,
}

/// The words in a piece of rich text (lib/rich-text.ts).
pub fn plain(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().map(plain).collect(),
        Value::Object(node) => {
            let props = &content["props"];
            match node.get("type").and_then(Value::as_str) {
                Some("text") => node.get("text").and_then(Value::as_str).unwrap_or("").into(),
                Some("mention") => mention(props),
                Some("inlineEquation") => props["latex"].as_str().unwrap_or("").into(),
                _ => plain(&content["content"]),
            }
        }
        _ => String::new(),
    }
}

fn mention(props: &Value) -> String {
    let label = props["label"].as_str().unwrap_or("");
    match props["kind"].as_str() {
        Some("page") if label.is_empty() => "Untitled".into(),
        Some("page") => label.into(),
        Some("link") if label.is_empty() => props["url"].as_str().unwrap_or("").into(),
        Some("link") => label.into(),
        Some("date") if label.is_empty() => "@date".into(),
        _ => format!("@{label}"),
    }
}

/// Plain words as the rich text the server keeps.
pub fn rich(text: &str) -> Value {
    if text.is_empty() {
        json!([])
    } else {
        json!([{ "type": "text", "text": text, "styles": {} }])
    }
}

pub fn title_of(row: &Row, title_property: &str) -> String {
    let written = row.values.get(title_property).map(plain).unwrap_or_default();
    if written.is_empty() { row.title.to_string() } else { written }
}

fn ids(value: &Value) -> impl Iterator<Item = &str> {
    let one = value.as_str().filter(|id| !id.is_empty());
    one.into_iter().chain(value.as_array().into_iter().flatten().filter_map(Value::as_str))
}

fn setting<'a>(config: &'a Map<String, Value>, key: &str, otherwise: &'a str) -> &'a str {
    config.get(key).and_then(Value::as_str).unwrap_or(otherwise)
}

pub fn is_empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(text) => text.is_empty(),
        Value::Array(list) => list.is_empty(),
        Value::Object(map) if map.contains_key("start") => value["start"].as_str().is_none(),
        _ => false,
    }
}

pub fn show(property: &Property, value: &Value, named: &Named) -> Shown {
    let config = &property.config;
    let text = |text: String| if text.is_empty() { Shown::Empty } else { Shown::Text(text.into()) };
    match property.kind.as_ref() {
        "title" | "text" => text(one_line(plain(value))),
        "number" => match value.as_f64() {
            Some(number) => {
                let words = number_text(number, config, "format").into();
                measured(number, words, config, 100.0).unwrap_or_else(Shown::Number)
            }
            None => Shown::Empty,
        },
        "select" | "status" | "multi_select" => {
            let chips: Vec<Chip> = ids(value)
                .map(|id| match property.option(id) {
                    Some(option) => Chip {
                        id: option.id.clone(),
                        name: SharedString::from(option.name.clone()),
                        color: option.color.clone(),
                    },
                    // Typed just now, and on its way to being an option.
                    None => Chip {
                        id: id.into(),
                        name: id.strip_prefix("new:").unwrap_or("Unknown").to_string().into(),
                        color: "default".into(),
                    },
                })
                .collect();
            if chips.is_empty() {
                Shown::Empty
            } else {
                Shown::Chips { chips, status: property.kind.as_ref() == "status" }
            }
        }
        "date" => text(date::value(
            value,
            setting(config, "dateFormat", "default"),
            setting(config, "timeFormat", "default"),
            Habits::current(),
        )),
        "person" | "created_by" | "last_edited_by" => {
            let people: Vec<Person> = ids(value)
                .map(|id| {
                    named.people.get(id).cloned().unwrap_or_else(|| Person {
                        id: id.into(),
                        name: "Someone".into(),
                        avatar_url: None,
                    })
                })
                .collect();
            if people.is_empty() { Shown::Empty } else { Shown::People(people) }
        }
        "relation" => {
            let pages: Vec<LinkedPage> = ids(value)
                .map(|id| {
                    named.pages.get(id).cloned().unwrap_or_else(|| LinkedPage {
                        id: id.into(),
                        title: "Untitled".into(),
                        ..LinkedPage::default()
                    })
                })
                // Still linked, so restoring it brings it back.
                .filter(|page| !page.archived)
                .collect();
            if pages.is_empty() { Shown::Empty } else { Shown::Pages(pages) }
        }
        "files" => {
            let files: Vec<LinkedFile> = ids(value)
                .map(|id| {
                    named.files.get(id).cloned().unwrap_or_else(|| LinkedFile {
                        id: id.into(),
                        name: "File".into(),
                        mime: "".into(),
                    })
                })
                .collect();
            if files.is_empty() { Shown::Empty } else { Shown::Files(files) }
        }
        "checkbox" => Shown::Check(value.as_bool().unwrap_or(false)),
        "url" | "email" | "phone" => {
            match value.as_str().map(str::trim).filter(|t| !t.is_empty()) {
                Some(link) => {
                    let short = property.kind.as_ref() == "url"
                        && config.get("showFullUrl").and_then(Value::as_bool) == Some(false);
                    let words = if short { host_of(link) } else { link.to_string() };
                    Shown::Link {
                        text: words.into(),
                        address: address(link, &property.kind).map(Into::into),
                    }
                }
                None => Shown::Empty,
            }
        }
        "formula" | "rollup" => computed(property, value),
        "created_time" | "last_edited_time" => match value.as_str() {
            Some(at) => Shown::Muted(
                date::moment(
                    at,
                    true,
                    setting(config, "dateFormat", "default"),
                    setting(config, "timeFormat", "default"),
                    Habits::current(),
                    date::today(),
                )
                .into(),
            ),
            None => Shown::Empty,
        },
        "unique_id" => match value["number"].as_i64() {
            Some(number) => {
                let prefix = config
                    .get("prefix")
                    .and_then(Value::as_str)
                    .or(value["prefix"].as_str())
                    .unwrap_or("");
                let dash = if prefix.is_empty() { "" } else { "-" };
                Shown::Muted(format!("{prefix}{dash}{number}").into())
            }
            None => Shown::Empty,
        },
        "button" => Shown::Button(setting(config, "label", "Click").to_string().into()),
        "place" => match value["name"].as_str() {
            Some(name) => Shown::Place(name.to_string().into()),
            None => Shown::Empty,
        },
        "verification" => match value["verifiedAt"].as_str() {
            Some(_) => Shown::Verified {
                by: value["verifiedBy"].as_str().and_then(|id| named.people.get(id)).cloned(),
                expired: value["expiresAt"]
                    .as_str()
                    .and_then(phoenix_core::parse_time)
                    .is_some_and(|end| end <= phoenix_core::now()),
            },
            None => Shown::Empty,
        },
        _ => match loose(value) {
            words if words.is_empty() => Shown::Empty,
            words => Shown::Muted(words.into()),
        },
    }
}

/// A formula's or rollup's answer, which can be of any type.
fn computed(property: &Property, value: &Value) -> Shown {
    let config = &property.config;
    let is_date = match property.kind.as_ref() {
        "formula" => {
            setting(config, "resultType", "") == "date" && config.contains_key("dateFormat")
        }
        _ => matches!(setting(config, "function", ""), "earliest_date" | "latest_date"),
    };
    match value {
        Value::Bool(checked) => Shown::Check(*checked),
        Value::Null if setting(config, "resultType", "") == "boolean" => Shown::Check(false),
        Value::Number(number) => {
            let number = number.as_f64().unwrap_or(0.0);
            let words = SharedString::from(if config.contains_key("numberFormat") {
                number_text(number, config, "numberFormat")
            } else {
                number::plain(number)
            });
            let whole = if setting(config, "numberFormat", "") == "percent" { 1.0 } else { 100.0 };
            measured(number, words, config, whole).unwrap_or_else(Shown::Muted)
        }
        Value::String(at) if is_date => Shown::Muted(
            date::loose(
                at,
                setting(config, "dateFormat", "default"),
                setting(config, "timeFormat", "default"),
                Habits::current(),
            )
            .into(),
        ),
        _ => match one_line(loose(value)) {
            words if words.is_empty() => Shown::Empty,
            words => Shown::Muted(words.into()),
        },
    }
}

fn loose(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::Bool(yes) => if *yes { "Yes" } else { "No" }.into(),
        Value::Number(number) => number::plain(number.as_f64().unwrap_or(0.0)),
        Value::String(text) => text.clone(),
        Value::Array(list) => list.iter().map(loose).collect::<Vec<_>>().join(", "),
        Value::Object(_) => plain(value),
    }
}

fn number_text(number: f64, config: &Map<String, Value>, key: &str) -> String {
    let precision = config.get("precision").and_then(Value::as_u64).map(|p| p as usize);
    number::format(number, setting(config, key, "number"), precision)
}

/// The number as a bar or ring if that's how it's shown, else the words back.
fn measured(
    number: f64,
    text: SharedString,
    config: &Map<String, Value>,
    whole: f64,
) -> Result<Shown, SharedString> {
    let how = setting(config, "showAs", "number");
    if how != "bar" && how != "ring" {
        return Err(text);
    }
    let whole =
        config.get("divideBy").and_then(Value::as_f64).filter(|n| *n != 0.0).unwrap_or(whole);
    Ok(Shown::Meter {
        text,
        part: (number / whole).clamp(0.0, 1.0) as f32,
        color: setting(config, "color", "blue").into(),
        ring: how == "ring",
    })
}

/// A cell is one line, unless it wraps, when GPUI breaks lines itself.
fn one_line(text: String) -> String {
    if text.contains(['\n', '\r']) {
        text.replace("\r\n", " ").replace(['\n', '\r'], " ")
    } else {
        text
    }
}

fn host_of(link: &str) -> String {
    let whole = if link.contains("://") { link.to_string() } else { format!("https://{link}") };
    url::Url::parse(&whole)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_else(|| link.to_string())
}

/// Where a link goes, or `None` when its text shouldn't be a link: a stored `javascript:` never is.
pub fn address(text: &str, kind: &str) -> Option<String> {
    let text = text.trim();
    match kind {
        "email" => (!text.contains(char::is_whitespace)).then(|| format!("mailto:{text}")),
        "phone" => {
            let digits: String =
                text.chars().filter(|c| c.is_ascii_digit() || "+*#".contains(*c)).collect();
            (!digits.is_empty()).then(|| format!("tel:{digits}"))
        }
        _ => {
            let whole =
                if text.contains("://") { text.to_string() } else { format!("https://{text}") };
            let url = url::Url::parse(&whole).ok()?;
            let safe = matches!(url.scheme(), "http" | "https")
                && url.username().is_empty()
                && url.password().is_none();
            safe.then(|| url.to_string())
        }
    }
}

impl Shown {
    pub fn is_empty(&self) -> bool {
        *self == Self::Empty
    }

    /// As it's copied, and as a screen reader says it.
    pub fn words(&self) -> String {
        let join = |words: Vec<&str>| words.join(", ");
        match self {
            Self::Empty => String::new(),
            Self::Text(text)
            | Self::Muted(text)
            | Self::Number(text)
            | Self::Meter { text, .. }
            | Self::Link { text, .. }
            | Self::Place(text)
            | Self::Button(text) => text.to_string(),
            Self::Chips { chips, .. } => join(chips.iter().map(|c| c.name.as_ref()).collect()),
            Self::Check(on) => if *on { "Yes" } else { "No" }.into(),
            Self::People(people) => join(people.iter().map(|p| p.name.as_ref()).collect()),
            Self::Pages(pages) => join(pages.iter().map(|p| p.title.as_ref()).collect()),
            Self::Files(files) => join(files.iter().map(|f| f.name.as_ref()).collect()),
            Self::Verified { expired, .. } => if *expired { "Expired" } else { "Verified" }.into(),
        }
    }
}

/// What someone typed or pasted into a cell, as the value to save. `None` when it doesn't fit.
pub fn parse(property: &Property, text: &str, named: &Named) -> Option<Value> {
    let typed = text.trim();
    let option = |name: &str| {
        let key = squeeze(name);
        let found = property.options.iter().find(|o| squeeze(&o.name) == key);
        // The server makes an option out of a `new:` name.
        json!(found.map_or_else(|| format!("new:{name}"), |o| o.id.to_string()))
    };
    let list = || typed.split([',', ';', '\n']).map(str::trim).filter(|part| !part.is_empty());
    Some(match property.kind.as_ref() {
        "title" => rich(&squeeze_spaces(text)),
        "text" => rich(text),
        "number" => number::parse(typed).ok()?.map_or(Value::Null, |n| json!(n)),
        "select" | "status" if typed.is_empty() => Value::Null,
        "select" | "status" => option(typed),
        "multi_select" => list().map(option).collect(),
        "checkbox" => {
            let yes = ["true", "yes", "y", "1", "x", "checked", "✓", "✔"];
            json!(yes.contains(&typed.to_lowercase().as_str()))
        }
        "url" | "email" | "phone" => json!(typed),
        "date" if typed.is_empty() => Value::Null,
        "date" => typed_date(typed)?,
        "person" => list()
            .map(|name| {
                let key = squeeze(name.trim_start_matches('@'));
                let person = named.people.values().find(|p| squeeze(&p.name) == key)?;
                Some(json!(person.id))
            })
            .collect::<Option<Vec<_>>>()?
            .into(),
        _ => return None,
    })
}

/// A date as it's copied out of a cell, or typed: "14 Nov 2026", "2026-11-14", "Nov 14, 2026".
fn typed_date(text: &str) -> Option<Value> {
    let (start, end) = match text.split_once('→').or_else(|| text.split_once("->")) {
        Some((start, end)) => (start.trim(), Some(end.trim())),
        None => (text, None),
    };
    let start = read_day(start)?;
    let mut value = json!({ "start": date::iso_day(start) });
    if let Some(end) = end.and_then(read_day).filter(|end| *end >= start) {
        value["end"] = json!(date::iso_day(end));
    }
    Some(value)
}

pub fn read_day(text: &str) -> Option<jiff::civil::Date> {
    let today = date::today();
    let lower = text.trim().to_lowercase();
    match lower.as_str() {
        "today" | "now" => return Some(today),
        "tomorrow" => return Some(date::add_days(today, 1)),
        "yesterday" => return Some(date::add_days(today, -1)),
        _ => {}
    }
    let parts: Vec<&str> = lower
        .split(|c: char| c.is_whitespace() || ",/.-".contains(c))
        .filter(|part| !part.is_empty())
        .collect();
    let month = |word: &str| {
        let at = date::MONTHS.iter().position(|name| {
            let name = name.to_lowercase();
            word.len() >= 3 && (name.starts_with(word) || (word == "sept" && name == "september"))
        })?;
        Some(at as i8 + 1)
    };
    // "14th" is 14.
    let number =
        |word: &str| word.trim_end_matches(|c: char| c.is_ascii_alphabetic()).parse::<i16>().ok();
    let year_or_this = |word: Option<&&str>| word.map_or(Some(today.year()), |w| w.parse().ok());
    let (y, m, d) = match parts.as_slice() {
        [first, rest @ ..] if month(first).is_some() => {
            (year_or_this(rest.get(1))?, month(first)?, number(rest.first()?)?)
        }
        [first, second, rest @ ..] if month(second).is_some() => {
            (year_or_this(rest.first())?, month(second)?, number(first)?)
        }
        [y, m, d] if y.len() == 4 => (y.parse().ok()?, m.parse().ok()?, number(d)?),
        [a, b, rest @ ..] => {
            let year = year_or_this(rest.first())?;
            let year = if year < 100 { year + 2000 } else { year };
            match Habits::current().order {
                date::Order::Mdy => (year, a.parse().ok()?, number(b)?),
                _ => (year, b.parse().ok()?, number(a)?),
            }
        }
        _ => return None,
    };
    jiff::civil::Date::new(y, m, i8::try_from(d).ok()?).ok()
}

/// Names match whatever their case and spacing.
pub fn squeeze(text: &str) -> String {
    squeeze_spaces(text).to_lowercase()
}

fn squeeze_spaces(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What a cell is emptied to.
pub fn cleared(kind: &str) -> Value {
    match kind {
        "title" | "text" | "multi_select" | "person" | "relation" | "files" => json!([]),
        "checkbox" => json!(false),
        "url" | "email" | "phone" => json!(""),
        _ => Value::Null,
    }
}

/// What a text cell starts from when it's edited: a percentage as "45%", so leaving it alone can
/// never change it.
pub fn draft(property: &Property, value: &Value) -> String {
    match property.kind.as_ref() {
        "title" | "text" => plain(value),
        "number" => match value.as_f64() {
            Some(n) if property.text("format") == Some("percent") => {
                let hundred: f64 = format!("{:.11e}", n * 100.0).parse().unwrap_or(n * 100.0);
                format!("{}%", number::plain(hundred))
            }
            Some(n) => number::plain(n),
            None => String::new(),
        },
        _ => value.as_str().unwrap_or("").to_string(),
    }
}

/// A figure in a table's footer or a group's heading (`formatAggregation`).
pub fn total(aggregation: &str, value: &Value, property: Option<&Property>) -> String {
    if value.is_null() {
        return String::new();
    }
    let number = value.as_f64().or_else(|| value.as_str()?.parse().ok());
    if aggregation.starts_with("percent") {
        return number.map(|n| format!("{}%", (n * 100.0).round())).unwrap_or_default();
    }
    match aggregation {
        "date_range" => format!("{} days", loose(value)),
        "earliest_date" | "latest_date" => {
            { value.as_str().map(|at| date::loose(at, "default", "default", Habits::current())) }
                .unwrap_or_default()
        }
        _ => match (number, property) {
            (Some(n), Some(property))
                if property.kind.as_ref() == "number"
                    && matches!(
                        aggregation,
                        "sum" | "average" | "median" | "min" | "max" | "range"
                    ) =>
            {
                number_text(n, &property.config, "format")
            }
            (Some(n), _) if n.fract() == 0.0 => number::plain(n),
            (Some(n), _) => format!("{n:.2}"),
            _ => loose(value),
        },
    }
}

/// For a screen reader: "Sum: 12".
pub fn total_label(aggregation: &str, figure: &str) -> String {
    format!("{}: {figure}", aggregation_name(aggregation))
}

pub fn icon_of(row: &Row) -> Option<&PageIcon> {
    row.icon.as_ref()
}

#[cfg(test)]
mod tests {
    use super::*;
    use phoenix_model::database::SelectOption;

    fn property(kind: &str, config: Value) -> Property {
        Property {
            id: "p".into(),
            kind: kind.into(),
            config: config.as_object().cloned().unwrap_or_default(),
            options: vec![
                SelectOption {
                    id: "o1".into(),
                    name: "To do".into(),
                    color: "red".into(),
                    ..SelectOption::default()
                },
                SelectOption {
                    id: "o2".into(),
                    name: "Done".into(),
                    color: "green".into(),
                    ..SelectOption::default()
                },
            ],
            ..Property::default()
        }
    }

    fn words(kind: &str, config: Value, value: Value) -> String {
        show(&property(kind, config), &value, &Named::default()).words()
    }

    #[test]
    fn shows_each_type() {
        assert_eq!(
            words(
                "text",
                json!({}),
                json!([
                    { "type": "text", "text": "Hello " },
                    { "type": "link", "href": "x", "content": [{ "type": "text", "text": "there\nyou" }] },
                    { "type": "mention", "props": { "kind": "user", "label": "Ann" } }
                ])
            ),
            "Hello there you@Ann"
        );
        assert_eq!(words("number", json!({ "format": "percent" }), json!(0.5)), "50%");
        assert_eq!(words("select", json!({}), json!("o1")), "To do");
        assert_eq!(words("multi_select", json!({}), json!(["o2", "new:Later"])), "Done, Later");
        assert_eq!(words("checkbox", json!({}), Value::Null), "No");
        assert_eq!(
            words("unique_id", json!({ "prefix": "TASK" }), json!({ "prefix": "", "number": 7 })),
            "TASK-7"
        );
        assert_eq!(
            words("url", json!({ "showFullUrl": false }), json!("https://www.example.com/a?b")),
            "www.example.com"
        );
        assert_eq!(words("formula", json!({ "resultType": "number" }), json!(1.5)), "1.5");
        assert_eq!(
            words("rollup", json!({ "function": "show_original" }), json!(["a", 2])),
            "a, 2"
        );
        assert_eq!(words("something_new", json!({}), json!("kept")), "kept");
    }

    #[test]
    fn meters_have_a_part() {
        let shown = show(
            &property("number", json!({ "showAs": "bar", "divideBy": 10 })),
            &json!(5),
            &Named::default(),
        );
        assert!(matches!(shown, Shown::Meter { part, ring: false, .. } if part == 0.5));
    }

    #[test]
    fn a_stored_script_is_never_a_link() {
        assert_eq!(address("javascript:alert(1)", "url"), None);
        assert_eq!(address("https://user:pass@example.com", "url"), None);
        assert_eq!(address("example.com", "url").as_deref(), Some("https://example.com/"));
        assert_eq!(address("+44 (0)20 7946", "phone").as_deref(), Some("tel:+440207946"));
        assert_eq!(address("a b@c", "email"), None);
    }

    #[test]
    fn reads_what_is_typed_and_pasted() {
        let named = Named::default();
        let read = |kind: &str, text: &str| parse(&property(kind, json!({})), text, &named);
        assert_eq!(read("select", " to  DO "), Some(json!("o1")));
        assert_eq!(read("select", "Later"), Some(json!("new:Later")));
        assert_eq!(read("multi_select", "Done, Later"), Some(json!(["o2", "new:Later"])));
        assert_eq!(read("number", "ten"), None);
        assert_eq!(read("number", ""), Some(Value::Null));
        assert_eq!(read("checkbox", "Yes"), Some(json!(true)));
        assert_eq!(read("title", "  a\n b "), Some(rich("a b")));
        let day = json!({ "start": "2026-11-14T00:00:00.000Z" });
        for text in ["14 Nov 2026", "Nov 14, 2026", "2026-11-14", "November 14, 2026"] {
            assert_eq!(read("date", text), Some(day.clone()), "{text}");
        }
        assert_eq!(read("date", "1 Sept 2026").unwrap()["start"], "2026-09-01T00:00:00.000Z");
        assert_eq!(read("date", "soon"), None);
        assert_eq!(read("formula", "1"), None);
    }

    #[test]
    fn editing_a_percentage_starts_from_the_percentage() {
        assert_eq!(draft(&property("number", json!({ "format": "percent" })), &json!(0.07)), "7%");
        assert_eq!(draft(&property("number", json!({})), &json!(1.25)), "1.25");
    }

    #[test]
    fn totals() {
        let money = property("number", json!({ "format": "currency_gbp" }));
        assert_eq!(total("sum", &json!(12), Some(&money)), "£12.00");
        assert_eq!(total("average", &json!(1.234), None), "1.23");
        assert_eq!(total("percent_empty", &json!(0.256), None), "26%");
        assert_eq!(total("count_all", &json!(4), Some(&money)), "4");
        assert_eq!(total("sum", &Value::Null, None), "");
    }
}
