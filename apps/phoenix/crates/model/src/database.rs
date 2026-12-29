//! Databases as the server sends them (src/database/types.ts in the web app).
//!
//! What a property holds, and most of what a view or property is set to, is kept as the JSON it
//! came as: there are twenty-odd shapes, and what this version doesn't know has to survive being
//! saved again.

use crate::{Cover, PageIcon, lenient, readable};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::sync::Arc;

pub type Id = Arc<str>;

/// `GET /api/databases/:id`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Database {
    pub page_id: Id,
    pub title: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    pub description: Value,
    pub title_property_id: Id,
    pub locked: bool,
    #[serde(deserialize_with = "readable")]
    pub properties: Vec<Property>,
    #[serde(deserialize_with = "readable")]
    pub views: Vec<View>,
    #[serde(deserialize_with = "readable")]
    pub sources: Vec<Source>,
    pub default_template_id: Option<Id>,
}

/// Where a view's rows come from: the database itself, or another one shown in it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Source {
    pub id: Id,
    pub title: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    pub origin: Arc<str>,
    pub accessible: bool,
    pub can_edit: bool,
    pub title_property_id: Id,
    pub locked: bool,
    #[serde(deserialize_with = "readable")]
    pub properties: Vec<Property>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Property {
    pub id: Id,
    pub database_id: Id,
    pub name: Arc<str>,
    #[serde(rename = "type")]
    pub kind: Arc<str>,
    pub description: Option<Arc<str>>,
    pub config: Map<String, Value>,
    pub sort_index: f64,
    pub hidden_by_default: bool,
    pub width: Option<f32>,
    #[serde(deserialize_with = "readable")]
    pub options: Vec<SelectOption>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SelectOption {
    pub id: Id,
    pub name: Arc<str>,
    pub color: Arc<str>,
    pub sort_index: f64,
    /// Which of the property's groups a status belongs to.
    pub group: Option<Id>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct View {
    pub id: Id,
    pub database_id: Id,
    pub name: Arc<str>,
    pub layout: Arc<str>,
    pub icon: Option<Arc<str>>,
    pub sort_index: f64,
    #[serde(deserialize_with = "lenient")]
    pub filter: Option<FilterGroup>,
    #[serde(deserialize_with = "readable")]
    pub sorts: Vec<Sort>,
    #[serde(deserialize_with = "lenient")]
    pub group: Option<Grouping>,
    #[serde(deserialize_with = "lenient")]
    pub sub_group: Option<Grouping>,
    /// `None` until someone picks: every property that isn't hidden by default.
    pub visible_properties: Option<Vec<Id>>,
    pub options: Map<String, Value>,
    pub is_default: bool,
    pub locked: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FilterGroup {
    pub op: Arc<str>,
    pub conditions: Vec<Filter>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Filter {
    Group(FilterGroup),
    Is(Condition),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Condition {
    pub property: Id,
    pub operator: Arc<str>,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub value: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sort {
    pub property: Id,
    pub direction: Arc<str>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Grouping {
    pub property_id: Id,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<Vec<Arc<str>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collapsed: Option<Vec<Arc<str>>>,
    /// Buckets, order and the rest, as they came.
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Row {
    pub id: Id,
    pub title: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    #[serde(deserialize_with = "lenient")]
    pub cover: Option<Cover>,
    pub sort_index: f64,
    pub created_at: Arc<str>,
    pub last_edited_at: Option<Arc<str>>,
    pub values: BTreeMap<Id, Value>,
    #[serde(deserialize_with = "lenient")]
    pub restricted: Option<Restricted>,
}

/// A row only the people added to it can change, or see.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Restricted {
    pub mode: Arc<str>,
    pub member: bool,
    pub people: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RowGroup {
    pub key: Arc<str>,
    pub label: Arc<str>,
    pub color: Option<Arc<str>>,
    pub count: u32,
    #[serde(deserialize_with = "lenient")]
    pub aggregations: Map<String, Value>,
    #[serde(deserialize_with = "readable")]
    pub rows: Vec<Row>,
    #[serde(deserialize_with = "readable")]
    pub sub_groups: Vec<RowGroup>,
    pub next_cursor: Option<Arc<str>>,
}

/// `POST /api/databases/:id/query`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rows {
    #[serde(deserialize_with = "readable")]
    pub rows: Vec<Row>,
    /// `None` when the view isn't grouped.
    pub groups: Option<Vec<RowGroup>>,
    #[serde(deserialize_with = "readable")]
    pub hidden_groups: Vec<RowGroup>,
    #[serde(deserialize_with = "lenient")]
    pub aggregations: Map<String, Value>,
    pub next_cursor: Option<Arc<str>>,
    pub total: u32,
}

/// `POST /api/databases/:id/aggregate`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChartData {
    pub series: Vec<Series>,
    pub categories: Vec<Arc<str>>,
    #[serde(deserialize_with = "lenient")]
    pub category_colors: Vec<Option<Arc<str>>>,
    pub total: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Series {
    pub key: Arc<str>,
    pub label: Arc<str>,
    pub color: Option<Arc<str>>,
    pub points: Vec<ChartPoint>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ChartPoint {
    pub x: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub y: Option<f64>,
}

/// The dates a calendar's rows were read for.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DateWindow {
    pub property_id: Id,
    pub end_property_id: Option<Id>,
    pub from: Arc<str>,
    pub to: Arc<str>,
}

/// Someone a row names.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub id: Id,
    pub name: Arc<str>,
    pub avatar_url: Option<Arc<str>>,
}

/// A page a row links to.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LinkedPage {
    pub id: Id,
    pub title: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    pub archived: bool,
}

/// A file a row holds.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LinkedFile {
    pub id: Id,
    pub name: Arc<str>,
    pub mime: Arc<str>,
}

/// `GET /api/databases/:id/open`: everything the first paint needs.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OpenDatabase {
    pub database: Database,
    pub level: Arc<str>,
    pub view_id: Option<Id>,
    pub result: Option<Rows>,
    pub chart: Option<ChartData>,
    pub date_window: Option<DateWindow>,
    #[serde(deserialize_with = "readable")]
    pub users: Vec<Person>,
    #[serde(deserialize_with = "readable")]
    pub pages: Vec<LinkedPage>,
    #[serde(deserialize_with = "readable")]
    pub files: Vec<LinkedFile>,
}

impl Property {
    /// What it's set to, as text.
    pub fn text(&self, key: &str) -> Option<&str> {
        self.config.get(key)?.as_str()
    }

    pub fn option(&self, id: &str) -> Option<&SelectOption> {
        self.options.iter().find(|o| o.id.as_ref() == id)
    }
}

impl View {
    pub fn text(&self, key: &str) -> Option<&str> {
        self.options.get(key)?.as_str()
    }

    /// `None` when nobody has chosen, which can mean either.
    pub fn flag(&self, key: &str) -> Option<bool> {
        self.options.get(key)?.as_bool()
    }

    pub fn number(&self, key: &str) -> Option<f64> {
        self.options.get(key)?.as_f64()
    }

    /// The footer's calculation under a property.
    pub fn aggregation(&self, property: &str) -> Option<&str> {
        self.options.get("aggregations")?.get(property)?.as_str().filter(|a| *a != "none")
    }
}

impl Database {
    pub fn view(&self, id: Option<&str>) -> Option<&View> {
        self.views
            .iter()
            .find(|v| Some(v.id.as_ref()) == id)
            .or_else(|| self.views.iter().find(|v| v.is_default))
            .or_else(|| self.views.first())
    }

    /// The properties of the rows a view shows, which can be another database's.
    pub fn properties_of(&self, source: &str) -> &[Property] {
        if source == self.page_id.as_ref() {
            return &self.properties;
        }
        self.sources
            .iter()
            .find(|s| s.id.as_ref() == source)
            .map_or(&[], |source| &source.properties)
    }
}

impl Rows {
    /// Every row loaded, whichever group it's in. A row can be in more than one.
    pub fn each(&self) -> impl Iterator<Item = &Row> {
        self.rows.iter().chain(self.groups.iter().flatten().flat_map(RowGroup::each))
    }

    pub fn each_mut(&mut self) -> impl Iterator<Item = &mut Row> {
        self.rows.iter_mut().chain(self.groups.iter_mut().flatten().flat_map(|group| {
            group
                .rows
                .iter_mut()
                .chain(group.sub_groups.iter_mut().flat_map(|sub| sub.rows.iter_mut()))
        }))
    }

    pub fn find(&self, id: &str) -> Option<&Row> {
        self.each().find(|row| row.id.as_ref() == id)
    }

    /// Takes rows out everywhere, keeping the counts true.
    pub fn remove(&mut self, gone: impl Fn(&Row) -> bool) -> u32 {
        let before = self.rows.len();
        self.rows.retain(|row| !gone(row));
        let mut removed = (before - self.rows.len()) as u32;
        for group in self.groups.iter_mut().flatten() {
            let before = group.rows.len();
            group.rows.retain(|row| !gone(row));
            let fewer = (before - group.rows.len()) as u32;
            group.count = group.count.saturating_sub(fewer);
            removed += fewer;
        }
        self.total = self.total.saturating_sub(removed);
        removed
    }
}

impl RowGroup {
    pub fn each(&self) -> Box<dyn Iterator<Item = &Row> + '_> {
        Box::new(self.rows.iter().chain(self.sub_groups.iter().flat_map(RowGroup::each)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_this_version_does_not_know_survives_a_round_trip() {
        let sent = json!({
            "propertyId": "p", "bucket": "month", "hidden": ["a"], "newThing": { "x": 1 }
        });
        let group: Grouping = serde_json::from_value(sent.clone()).unwrap();
        assert_eq!(group.hidden.as_deref(), Some(&["a".into()][..]));
        assert_eq!(serde_json::to_value(&group).unwrap(), sent);
    }

    #[test]
    fn reads_nested_filters_and_skips_broken_entries() {
        let view: View = serde_json::from_value(json!({
            "id": "v", "layout": "table", "sorts": [{ "property": "p", "direction": "asc" }, 5],
            "filter": { "op": "and", "conditions": [
                { "property": "p", "operator": "is_empty" },
                { "op": "or", "conditions": [{ "property": "q", "operator": "is", "value": "x" }] }
            ]},
            "options": { "aggregations": { "p": "sum", "q": "none" }, "wrap": true }
        }))
        .unwrap();
        assert_eq!(view.sorts.len(), 1);
        let filter = view.filter.as_ref().unwrap();
        assert!(matches!(&filter.conditions[1], Filter::Group(g) if g.op.as_ref() == "or"));
        assert_eq!(view.aggregation("p"), Some("sum"));
        assert_eq!(view.aggregation("q"), None);
        assert_eq!(view.flag("wrap"), Some(true));
    }

    #[test]
    fn removing_rows_keeps_the_counts_true() {
        let row = |id: &str| Row { id: id.into(), ..Row::default() };
        let mut rows = Rows {
            groups: Some(vec![RowGroup {
                count: 5,
                rows: vec![row("a"), row("b")],
                ..RowGroup::default()
            }]),
            total: 5,
            ..Rows::default()
        };
        assert_eq!(rows.remove(|r| r.id.as_ref() == "a"), 1);
        assert_eq!((rows.total, rows.groups.unwrap()[0].count), (4, 4));
    }
}
