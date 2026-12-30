//! What the server says a base is (apps/web/src/bases/types.ts), and how its values read and are
//! typed (bases/values.ts).

use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::HashMap;

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Bundle {
    pub access: String,
    pub tables: Vec<Table>,
    pub fields: Vec<Field>,
    pub views: Vec<View>,
}

impl Bundle {
    pub fn can_edit(&self) -> bool {
        matches!(self.access.as_str(), "edit" | "manage")
    }

    /// The view a table opens in: its first grid.
    pub fn view_of(&self, table: &str) -> Option<&View> {
        let here = self.views.iter().filter(|view| view.table_id == table && view.kind == "grid");
        here.min_by(|a, b| a.position.total_cmp(&b.position))
    }

    /// The columns of a table, the primary one first, as its view orders and hides them.
    pub fn columns(&self, table: &str) -> Vec<Field> {
        let primary = self.tables.iter().find(|t| t.id == table);
        let primary = primary.and_then(|t| t.primary_field_id.as_deref());
        let config = self.view_of(table).map(|view| view.config.clone()).unwrap_or_default();
        let mut fields: Vec<&Field> = self.fields.iter().filter(|f| f.table_id == table).collect();
        fields.sort_by(|a, b| a.position.total_cmp(&b.position));
        let place = |id: &str| config.order.iter().position(|one| one == id).unwrap_or(usize::MAX);
        fields.sort_by_key(|f| (Some(f.id.as_str()) != primary, place(&f.id)));
        fields
            .into_iter()
            .filter(|f| Some(f.id.as_str()) == primary || !config.hidden.contains(&f.id))
            .cloned()
            .collect()
    }
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Table {
    pub id: String,
    pub name: String,
    pub position: f64,
    pub primary_field_id: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Field {
    pub id: String,
    pub table_id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub config: Config,
    pub position: f64,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub precision: Option<usize>,
    pub thousands: Option<bool>,
    pub symbol: Option<String>,
    pub max: Option<u64>,
    pub include_time: Option<bool>,
    pub options: Vec<Choice>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Choice {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct View {
    pub id: String,
    pub table_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub position: f64,
    pub config: ViewConfig,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct ViewConfig {
    pub hidden: Vec<String>,
    pub order: Vec<String>,
    pub widths: HashMap<String, f32>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Record {
    pub id: u64,
    pub cells: Map<String, Value>,
}

impl Field {
    pub fn choice(&self, id: &str) -> Option<&Choice> {
        self.config.options.iter().find(|choice| choice.id == id)
    }

    pub fn icon(&self) -> &'static str {
        match self.kind.as_str() {
            "number" | "autonumber" | "count" => "Hash",
            "currency" => "Hash",
            "percent" => "Hash",
            "checkbox" => "SquareCheck",
            "single_select" => "ChevronDownCircle",
            "multi_select" => "List",
            "date" | "created_time" | "modified_time" => "Calendar",
            "email" => "AtSign",
            "url" => "Link",
            "phone" => "Phone",
            "rating" => "Star",
            "user" | "created_by" | "modified_by" => "User",
            "attachment" => "Paperclip",
            "link" => "ArrowUpRight",
            "formula" => "Sigma",
            _ => "Type",
        }
    }

    /// Whether a person can type or pick its value here. Links, people and files are only read.
    pub fn editable(&self) -> bool {
        matches!(
            self.kind.as_str(),
            "text"
                | "long_text"
                | "number"
                | "currency"
                | "percent"
                | "checkbox"
                | "single_select"
                | "multi_select"
                | "date"
                | "email"
                | "url"
                | "phone"
                | "rating"
        )
    }

    fn number(&self, n: f64) -> String {
        let n = if self.kind == "percent" { n * 100. } else { n };
        let precision = self.config.precision.or((self.kind == "currency").then_some(2));
        let written = match precision {
            Some(places) => format!("{:.*}", places.min(10), n.abs()),
            None => {
                let long = format!("{:.4}", n.abs());
                long.trim_end_matches('0').trim_end_matches('.').to_string()
            }
        };
        let grouped = self.kind == "currency"
            || (self.config.thousands != Some(false)
                && matches!(self.kind.as_str(), "number" | "percent"));
        let written = if grouped { group(&written) } else { written };
        let sign = if n < 0. { "-" } else { "" };
        match self.kind.as_str() {
            "currency" => {
                format!("{sign}{}{written}", self.config.symbol.as_deref().unwrap_or("$"))
            }
            "percent" => format!("{sign}{written}%"),
            _ => format!("{sign}{written}"),
        }
    }

    /// A value as the grid writes it. `name` says who a person's id is.
    pub fn words(&self, value: &Value, name: impl Fn(&str) -> String) -> String {
        let list = || value.as_array().into_iter().flatten();
        match self.kind.as_str() {
            _ if value.is_null() => String::new(),
            "checkbox" => String::new(),
            "rating" => "★".repeat(value.as_u64().unwrap_or(0).min(10) as usize),
            "number" | "currency" | "percent" => {
                value.as_f64().map_or_else(String::new, |n| self.number(n))
            }
            "single_select" => {
                let choice = value.as_str().and_then(|id| self.choice(id));
                choice.map_or_else(String::new, |choice| choice.name.clone())
            }
            "user" => join(list().filter_map(Value::as_str).map(name)),
            "created_by" | "modified_by" => value.as_str().map_or_else(String::new, name),
            "attachment" => join(list().filter_map(|a| a["name"].as_str()).map(String::from)),
            "link" => join(list().map(|link| match link["label"].as_str() {
                Some(label) if !label.is_empty() => label.to_string(),
                _ => format!("#{}", link["id"]),
            })),
            "date" | "created_time" | "modified_time" => {
                day(value.as_str().unwrap_or_default(), self.config.include_time)
            }
            "button" => String::new(),
            _ => plain(value),
        }
    }

    /// What a text field starts with when a value is edited.
    pub fn draft(&self, value: &Value) -> String {
        match self.kind.as_str() {
            "number" | "currency" => value.as_f64().map_or_else(String::new, |n| n.to_string()),
            "percent" => {
                let percent = value.as_f64().map(|n| (n * 100. * 1e6).round() / 1e6);
                percent.map_or_else(String::new, |n| n.to_string())
            }
            _ => plain(value),
        }
    }

    /// What typed text is saved as. `None` if it can't be read as this field's kind.
    pub fn parse(&self, text: &str) -> Option<Value> {
        let text = text.trim();
        if text.is_empty() {
            return Some(Value::Null);
        }
        if !matches!(self.kind.as_str(), "number" | "currency" | "percent") {
            return Some(json!(text));
        }
        let symbol = self.config.symbol.as_deref().unwrap_or("$");
        let bare = text.replace(symbol, "").replace([',', '%', ' '], "");
        let n: f64 = bare.parse().ok().filter(|n: &f64| n.is_finite())?;
        Some(json!(if self.kind == "percent" { n / 100. } else { n }))
    }
}

fn join(words: impl Iterator<Item = String>) -> String {
    words.collect::<Vec<_>>().join(", ")
}

fn plain(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(list) => join(list.iter().map(plain)),
        other => other.to_string(),
    }
}

/// Puts commas in the whole part of a number that has no sign.
fn group(number: &str) -> String {
    let (whole, rest) = number.split_at(number.find('.').unwrap_or(number.len()));
    let mut out = String::new();
    for (ix, digit) in whole.chars().enumerate() {
        if ix > 0 && (whole.len() - ix).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out + rest
}

/// "5 Jan 2027", with the time when the value has one and the field wants it.
fn day(text: &str, include_time: Option<bool>) -> String {
    let month = |date: jiff::civil::Date| date.strftime("%-d %b %Y").to_string();
    if let Ok(date) = text.parse::<jiff::civil::Date>()
        && text.len() == 10
    {
        return month(date);
    }
    let Ok(at) = text.parse::<jiff::Timestamp>() else {
        return text.to_string();
    };
    let local = at.to_zoned_datetime(jiff::tz::TimeZone::system());
    if include_time == Some(false) {
        month(local.date())
    } else {
        format!("{} {}", month(local.date()), local.strftime("%H:%M"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(kind: &str) -> Field {
        Field { kind: kind.into(), ..Field::default() }
    }

    #[test]
    fn numbers_read_and_type_as_on_the_web() {
        let nobody = |_: &str| String::new();
        assert_eq!(field("currency").words(&json!(-1234.5), nobody), "-$1,234.50");
        assert_eq!(field("percent").words(&json!(0.125), nobody), "12.5%");
        assert_eq!(field("percent").parse("12.5%"), Some(json!(0.125)));
        assert_eq!(field("currency").parse("$1,000"), Some(json!(1000.0)));
        assert_eq!(field("number").parse("many"), None);
        assert_eq!(field("text").parse("  "), Some(Value::Null));
        assert_eq!(field("date").words(&json!("2027-01-05"), nobody), "5 Jan 2027");
    }

    #[test]
    fn columns_follow_the_view() {
        let bundle: Bundle = serde_json::from_value(json!({
            "access": "edit",
            "tables": [{ "id": "t", "primaryFieldId": "b" }],
            "fields": [
                { "id": "a", "tableId": "t", "position": 1 },
                { "id": "b", "tableId": "t", "position": 2 },
                { "id": "c", "tableId": "t", "position": 3 },
                { "id": "d", "tableId": "t", "position": 4 },
            ],
            "views": [{ "tableId": "t", "type": "grid",
                        "config": { "order": ["d", "a"], "hidden": ["c"] } }],
        }))
        .unwrap();
        let ids: Vec<String> = bundle.columns("t").into_iter().map(|f| f.id).collect();
        assert_eq!(ids, ["b", "d", "a"]);
    }
}
