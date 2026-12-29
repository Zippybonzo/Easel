//! What the search routes answer with.

use phoenix_model::PageIcon;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hit {
    pub page_id: Arc<str>,
    pub title: Arc<str>,
    /// For a page with no title: its first line, to show in its place.
    pub first_line: Option<Arc<str>>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    /// Safe text with `<mark>` around what matched.
    pub snippet: Option<Arc<str>>,
    pub teamspace_id: Option<Arc<str>>,
    pub kind: Arc<str>,
    pub row: bool,
    pub path: Vec<Step>,
    pub last_edited_at: Option<Arc<str>>,
    pub last_edited_by: Option<Arc<str>>,
    pub created_at: Option<Arc<str>>,
    pub created_by: Option<Arc<str>>,
    pub similar: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Step {
    pub id: Arc<str>,
    pub title: Arc<str>,
    pub first_line: Option<Arc<str>>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HomeItem {
    #[serde(flatten)]
    pub hit: Hit,
    pub favorite: bool,
    pub shared: bool,
    pub visited_at: Option<Arc<str>>,
}

/// What quick find opens on.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Start {
    pub recent: Vec<HomeItem>,
    pub favorites: Vec<HomeItem>,
}

impl Start {
    /// Each page once.
    pub fn all(&self) -> Vec<HomeItem> {
        let mut seen = std::collections::HashSet::new();
        self.recent
            .iter()
            .chain(&self.favorites)
            .filter(|item| seen.insert(item.hit.page_id.clone()))
            .cloned()
            .collect()
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Found {
    pub hits: Vec<Hit>,
    pub next_offset: Option<usize>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub id: Arc<str>,
    pub name: Arc<str>,
    pub username: Option<Arc<str>>,
    pub avatar_url: Option<Arc<str>>,
    pub status: Option<Arc<str>>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct People {
    pub users: Vec<Person>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Space {
    pub id: Arc<str>,
    pub name: Arc<str>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Spaces {
    pub teamspaces: Vec<Space>,
}

/// A conversation with an agent.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    pub id: Arc<str>,
    pub title: Option<Arc<str>>,
    pub last_message_at: Arc<str>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Threads {
    pub threads: Vec<Thread>,
}

/// `/api/pages/:id/preview`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preview {
    pub kind: Arc<str>,
    pub title: Arc<str>,
    pub first_line: Option<Arc<str>>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    pub teamspace_id: Option<Arc<str>>,
    pub last_edited_at: Option<Arc<str>>,
    pub path: Vec<Step>,
    pub blocks: Vec<Block>,
    pub outline: Vec<Heading>,
    pub properties: Vec<Property>,
    #[serde(deserialize_with = "lenient")]
    pub database: Option<Database>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Block {
    pub id: Arc<str>,
    #[serde(rename = "type")]
    pub kind: Arc<str>,
    pub props: Value,
    pub content: Value,
    pub children: Vec<Block>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Heading {
    pub id: Arc<str>,
    pub level: u32,
    pub text: Arc<str>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Property {
    pub name: Arc<str>,
    #[serde(rename = "type")]
    pub kind: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub value: Option<Cell>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Cell {
    Text {
        text: Arc<str>,
    },
    Chips {
        chips: Vec<CellChip>,
        #[serde(default)]
        status: bool,
    },
    Checkbox {
        checked: bool,
    },
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct CellChip {
    pub name: Arc<str>,
    pub color: Arc<str>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Database {
    pub view: Option<View>,
    pub title_name: Arc<str>,
    pub columns: Vec<Column>,
    pub rows: Vec<Row>,
    pub total: usize,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct View {
    pub name: Arc<str>,
    pub layout: Arc<str>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Column {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(rename = "type")]
    pub kind: Arc<str>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Row {
    pub title: Arc<str>,
    #[serde(deserialize_with = "lenient")]
    pub icon: Option<PageIcon>,
    #[serde(deserialize_with = "lenient")]
    pub cells: HashMap<Arc<str>, Option<Cell>>,
}

fn lenient<'de, D: serde::Deserializer<'de>, T: DeserializeOwned + Default>(
    from: D,
) -> Result<T, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}
