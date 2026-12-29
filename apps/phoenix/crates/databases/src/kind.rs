//! What there is to know about each type of property (properties/registry.ts).

use phoenix_ui::IconName;

pub struct Kind {
    pub id: &'static str,
    pub name: &'static str,
    pub icon: IconName,
    /// Worked out by the server: nobody types into it.
    pub computed: bool,
    pub operators: &'static [&'static str],
    pub aggregations: &'static [&'static str],
}

const TEXT: &[&str] = &[
    "is",
    "is_not",
    "contains",
    "does_not_contain",
    "starts_with",
    "ends_with",
    "is_empty",
    "is_not_empty",
];
const NUMBER: &[&str] = &[
    "equals",
    "not_equals",
    "greater_than",
    "less_than",
    "greater_than_or_equal",
    "less_than_or_equal",
    "is_empty",
    "is_not_empty",
];
const ONE: &[&str] = &["is", "is_not", "is_empty", "is_not_empty"];
const STATUS: &[&str] = &["is", "is_not", "is_empty", "is_not_empty", "group_is", "group_is_not"];
const MANY: &[&str] = &["contains", "does_not_contain", "is_empty", "is_not_empty"];
const DATE: &[&str] = &[
    "is",
    "is_before",
    "is_after",
    "is_on_or_before",
    "is_on_or_after",
    "is_within",
    "is_empty",
    "is_not_empty",
];
const FORMULA: &[&str] = &[
    "is",
    "is_not",
    "contains",
    "does_not_contain",
    "starts_with",
    "ends_with",
    "is_empty",
    "is_not_empty",
    "equals",
    "not_equals",
    "greater_than",
    "less_than",
    "greater_than_or_equal",
    "less_than_or_equal",
    "is_before",
    "is_after",
    "is_on_or_before",
    "is_on_or_after",
    "is_within",
];
const ROLLUP: &[&str] = &[
    "is",
    "is_not",
    "contains",
    "does_not_contain",
    "starts_with",
    "ends_with",
    "is_empty",
    "is_not_empty",
    "equals",
    "not_equals",
    "greater_than",
    "less_than",
    "greater_than_or_equal",
    "less_than_or_equal",
];
const UNIQUE: &[&str] = &[
    "equals",
    "not_equals",
    "greater_than",
    "less_than",
    "greater_than_or_equal",
    "less_than_or_equal",
    "is_empty",
    "is_not_empty",
    "is",
    "is_not",
    "contains",
    "does_not_contain",
    "starts_with",
    "ends_with",
];

const COUNTS: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
];
const NUMBERS: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "sum",
    "average",
    "median",
    "min",
    "max",
    "range",
];
const DATES: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "earliest_date",
    "latest_date",
    "date_range",
];
const FORMULAS: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
    "sum",
    "average",
    "median",
    "min",
    "max",
    "range",
    "checked",
    "unchecked",
    "percent_checked",
    "earliest_date",
    "latest_date",
    "date_range",
];
const ROLLUPS: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_empty",
    "count_not_empty",
    "sum",
    "average",
    "median",
    "min",
    "max",
    "range",
];
const CHECKS: &[&str] =
    &["none", "count_all", "checked", "unchecked", "percent_checked", "percent_unchecked"];
const TIMES: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_unique_values",
    "earliest_date",
    "latest_date",
    "date_range",
];
const PEOPLE: &[&str] = &["none", "count_all", "count_values", "count_unique_values"];
const HELD: &[&str] = &[
    "none",
    "count_all",
    "count_values",
    "count_empty",
    "count_not_empty",
    "percent_empty",
    "percent_not_empty",
];
const FEW: &[&str] = &["none", "count_all", "count_values", "count_empty", "count_not_empty"];
const NUMBERED: &[&str] = &["none", "count_all", "count_values", "min", "max", "range"];
const ALL: &[&str] = &["none", "count_all"];

const fn kind(
    id: &'static str,
    name: &'static str,
    icon: IconName,
    computed: bool,
    operators: &'static [&'static str],
    aggregations: &'static [&'static str],
) -> Kind {
    Kind { id, name, icon, computed, operators, aggregations }
}

/// In the order the "new property" menu lists them.
pub const KINDS: &[Kind] = &[
    kind("title", "Title", "prop.title", false, TEXT, COUNTS),
    kind("text", "Text", "prop.text", false, TEXT, COUNTS),
    kind("number", "Number", "prop.number", false, NUMBER, NUMBERS),
    kind("select", "Select", "prop.select", false, ONE, COUNTS),
    kind("multi_select", "Multi-select", "prop.multi_select", false, MANY, COUNTS),
    kind("status", "Status", "prop.status", false, STATUS, COUNTS),
    kind("date", "Date", "prop.date", false, DATE, DATES),
    kind("person", "Person", "prop.person", false, MANY, COUNTS),
    kind("files", "Files & media", "prop.files", false, MANY, HELD),
    kind("checkbox", "Checkbox", "prop.checkbox", false, &["is"], CHECKS),
    kind("url", "URL", "prop.url", false, TEXT, COUNTS),
    kind("email", "Email", "prop.email", false, TEXT, COUNTS),
    kind("phone", "Phone", "prop.phone", false, TEXT, COUNTS),
    kind("place", "Place", "prop.place", false, TEXT, FEW),
    kind("relation", "Relation", "prop.relation", false, MANY, COUNTS),
    kind("formula", "Formula", "prop.formula", true, FORMULA, FORMULAS),
    kind("rollup", "Rollup", "prop.rollup", true, ROLLUP, ROLLUPS),
    kind("created_time", "Created time", "prop.created_time", true, DATE, TIMES),
    kind("last_edited_time", "Last edited time", "prop.last_edited_time", true, DATE, TIMES),
    kind("created_by", "Created by", "prop.created_by", true, MANY, PEOPLE),
    kind("last_edited_by", "Last edited by", "prop.last_edited_by", true, MANY, PEOPLE),
    kind("unique_id", "ID", "prop.unique_id", true, UNIQUE, NUMBERED),
    kind("button", "Button", "prop.button", false, &[], ALL),
    kind("verification", "Verification", "prop.verification", true, ONE, ALL),
];

/// One this version doesn't know is shown as text and left alone.
pub fn kind_of(id: &str) -> &'static Kind {
    const UNKNOWN: Kind = kind("", "Property", "prop.text", true, &[], ALL);
    KINDS.iter().find(|kind| kind.id == id).unwrap_or(&UNKNOWN)
}

/// The icon someone picked for a property, or its type's.
pub fn property_icon(property: &phoenix_model::database::Property) -> phoenix_ui::Icon {
    let picked = property.config.get("icon").and_then(serde_json::Value::as_str);
    picked
        .and_then(phoenix_ui::Icon::lucide)
        .unwrap_or_else(|| phoenix_ui::icon(kind_of(&property.kind).icon))
}

pub fn operator_name(operator: &str) -> &'static str {
    match operator {
        "is" => "Is",
        "is_not" => "Is not",
        "contains" => "Contains",
        "does_not_contain" => "Does not contain",
        "starts_with" => "Starts with",
        "ends_with" => "Ends with",
        "is_empty" => "Is empty",
        "is_not_empty" => "Is not empty",
        "equals" => "=",
        "not_equals" => "≠",
        "greater_than" => ">",
        "less_than" => "<",
        "greater_than_or_equal" => "≥",
        "less_than_or_equal" => "≤",
        "is_before" => "Is before",
        "is_after" => "Is after",
        "is_on_or_before" => "Is on or before",
        "is_on_or_after" => "Is on or after",
        "is_within" => "Is within",
        "group_is" => "Group is",
        "group_is_not" => "Group is not",
        _ => "Is",
    }
}

/// Whether it's complete without a value to compare with.
pub fn stands_alone(operator: &str) -> bool {
    matches!(operator, "is_empty" | "is_not_empty")
}

pub fn aggregation_name(id: &str) -> &'static str {
    match id {
        "count_all" => "Count all",
        "count_values" => "Count values",
        "count_unique_values" => "Count unique values",
        "count_empty" => "Count empty",
        "count_not_empty" => "Count not empty",
        "percent_empty" => "Percent empty",
        "percent_not_empty" => "Percent not empty",
        "sum" => "Sum",
        "average" => "Average",
        "median" => "Median",
        "min" => "Min",
        "max" => "Max",
        "range" => "Range",
        "earliest_date" => "Earliest date",
        "latest_date" => "Latest date",
        "date_range" => "Date range",
        "checked" => "Checked",
        "unchecked" => "Unchecked",
        "percent_checked" => "Percent checked",
        "percent_unchecked" => "Percent unchecked",
        "percent_per_group" => "Percent per group",
        _ => "None",
    }
}

/// What the footer calls it, beside the figure.
pub fn aggregation_label(id: &str) -> &'static str {
    match id {
        "count_all" => "Count",
        "count_values" => "Values",
        "count_unique_values" => "Unique",
        "count_empty" | "percent_empty" => "Empty",
        "count_not_empty" | "percent_not_empty" => "Not empty",
        "earliest_date" => "Earliest",
        "latest_date" => "Latest",
        "date_range" => "Range",
        "percent_checked" => "Checked",
        "percent_unchecked" => "Unchecked",
        other => aggregation_name(other),
    }
}

pub fn layout_icon(layout: &str) -> IconName {
    match layout {
        "board" => "view.board",
        "gallery" => "view.gallery",
        "list" => "view.list",
        "calendar" => "view.calendar",
        "timeline" => "view.timeline",
        "chart" => "view.chart",
        "map" => "view.map",
        "feed" => "view.feed",
        "form" => "view.form",
        "dashboard" => "view.dashboard",
        _ => "view.table",
    }
}

/// The icon someone picked for a view: a name from Lucide with or without a colour, an uploaded
/// picture or an emoji. `None` when it has its layout's.
pub fn picked_icon(view: &phoenix_model::database::View) -> Option<phoenix_ui::PageIcon> {
    use phoenix_ui::PageIcon;
    let text = view.icon.as_deref().filter(|icon| !icon.is_empty())?;
    if let Some(id) = text.strip_prefix("file:") {
        return Some(PageIcon::File { file_id: id.into() });
    }
    let bare = text.chars().next().is_some_and(|first| first.is_ascii_alphabetic())
        && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let Some(rest) = text.strip_prefix("lucide:").or(bare.then_some(text)) else {
        return Some(PageIcon::Emoji { emoji: text.into() });
    };
    let (name, color) = match rest.rsplit_once(':') {
        Some((name, color)) if !name.is_empty() => (name, Some(color)),
        _ => (rest, None),
    };
    Some(PageIcon::Lucide {
        name: name.into(),
        color: color.filter(|color| *color != "default").map(Into::into),
    })
}

/// A view's icon, in `color` unless someone gave it one of its own.
pub fn view_icon(
    view: &phoenix_model::database::View,
    size: gpui_kit::Pixels,
    color: gpui_kit::Hsla,
) -> gpui_kit::AnyElement {
    use gpui_kit::IntoElement;
    use phoenix_ui::{Icon, PageIcon, icon, page_icon};
    match picked_icon(view) {
        Some(PageIcon::Lucide { name, color: None }) => Icon::lucide(&name)
            .unwrap_or_else(|| icon(layout_icon(&view.layout)))
            .size(size)
            .color(color)
            .into_any_element(),
        Some(picked) => {
            page_icon(Some(&picked), layout_icon(&view.layout), size).into_any_element()
        }
        None => icon(layout_icon(&view.layout)).size(size).color(color).into_any_element(),
    }
}

/// The layouts this app draws. The rest open in the browser.
pub const LAYOUTS: &[&str] = &["table", "board", "gallery", "list", "calendar", "chart"];

pub fn layout_name(layout: &str) -> &'static str {
    match layout {
        "board" => "Board",
        "gallery" => "Gallery",
        "list" => "List",
        "calendar" => "Calendar",
        "timeline" => "Timeline",
        "chart" => "Chart",
        "map" => "Map",
        "feed" => "Feed",
        "form" => "Form",
        "dashboard" => "Dashboard",
        _ => "Table",
    }
}
