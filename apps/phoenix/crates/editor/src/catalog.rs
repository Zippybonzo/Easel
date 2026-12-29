//! Everything the slash menu can make, and what a block can be turned into. Names, order and
//! keywords are the web app's (apps/web/src/editor/slash-menu.tsx and turn-into.ts).

use crate::act::Act;
use crate::embed::PROVIDERS;
use crate::popup::{Badge, Entry};
use phoenix_doc::{Kind, Props};
use serde_json::{Value, json};
use std::sync::LazyLock;

/// How an item is made.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Make {
    /// A block with these props. If it needs an address or an equation, it's asked for next.
    Block(Kind, Value),
    /// A file from this computer or a link to one.
    File(Kind),
    Table,
    Columns(usize),
    Tabs,
    Synced,
    Page,
    Database {
        layout: &'static str,
        inline: bool,
    },
    Base,
    /// Types this, which opens its own menu.
    Trigger(&'static str),
    Today,
    InlineEquation,
    Turn(usize),
}

pub(crate) struct Item {
    pub key: String,
    pub title: String,
    pub group: &'static str,
    pub about: String,
    aliases: Vec<String>,
    pub badge: Badge,
    /// What to type instead.
    pub short: &'static str,
    pub make: Make,
}

const SUGGESTED: [&str; 6] = ["text", "page", "todo", "heading1", "table-view", "bullet"];
const GROUPS: [&str; 7] =
    ["Basic blocks", "Media", "Database", "Advanced blocks", "Inline", "Embeds", "Turn into"];

pub(crate) struct Turn {
    pub label: &'static str,
    pub kind: Kind,
    pub props: fn() -> Vec<(&'static str, Value)>,
    pub badge: Badge,
    /// With ⌘⌥ on a Mac, Ctrl+Shift elsewhere.
    pub digit: Option<char>,
}

impl Turn {
    /// Whether a block is one already.
    pub fn is(&self, kind: &Kind, props: &Props) -> bool {
        *kind == self.kind
            && (self.props)().iter().all(|(name, value)| match *name {
                "level" => u64::from(props.level()) == value.as_u64().unwrap_or(0),
                "isToggleable" => props.bool(name) == value.as_bool().unwrap_or(false),
                _ => true,
            })
    }
}

macro_rules! heading {
    ($level:literal, $toggle:literal) => {
        || vec![("level", json!($level)), ("isToggleable", json!($toggle))]
    };
}

pub(crate) static TURN_INTO: LazyLock<Vec<Turn>> = LazyLock::new(|| {
    type Of = fn() -> Vec<(&'static str, Value)>;
    let turn = |label, kind, props: Of, badge, digit| Turn {
        label,
        kind,
        props,
        badge: Badge::Icon(badge),
        digit,
    };
    let none: Of = Vec::new;
    vec![
        turn("Text", Kind::Paragraph, none, "Type", Some('0')),
        turn("Heading 1", Kind::Heading, heading!(1, false), "Heading1", Some('1')),
        turn("Heading 2", Kind::Heading, heading!(2, false), "Heading2", Some('2')),
        turn("Heading 3", Kind::Heading, heading!(3, false), "Heading3", Some('3')),
        turn("Heading 4", Kind::Heading, heading!(4, false), "Heading4", None),
        turn("Bulleted list", Kind::BulletListItem, none, "List", Some('5')),
        turn("Numbered list", Kind::NumberedListItem, none, "ListOrdered", Some('6')),
        turn("To-do list", Kind::CheckListItem, none, "CheckSquare", Some('4')),
        turn("Toggle list", Kind::ToggleListItem, none, "ListCollapse", Some('7')),
        turn("Code", Kind::CodeBlock, none, "Code2", Some('8')),
        turn("Quote", Kind::Quote, none, "Quote", None),
        turn(
            "Callout",
            Kind::Callout,
            || vec![("icon", json!("💡")), ("color", json!("gray"))],
            "Info",
            None,
        ),
        turn("Toggle heading 1", Kind::Heading, heading!(1, true), "Heading1", None),
        turn("Toggle heading 2", Kind::Heading, heading!(2, true), "Heading2", None),
        turn("Toggle heading 3", Kind::Heading, heading!(3, true), "Heading3", None),
        turn("Toggle heading 4", Kind::Heading, heading!(4, true), "Heading4", None),
    ]
});

/// What a kind of block is called, for its menu and for a screen reader.
pub(crate) fn name_of(kind: &Kind, props: &Props) -> String {
    if matches!(kind, Kind::Heading | Kind::ToggleHeading) {
        let toggle = *kind == Kind::ToggleHeading || props.bool("isToggleable");
        return format!("{} {}", if toggle { "Toggle heading" } else { "Heading" }, props.level());
    }
    if let Some(turn) = TURN_INTO.iter().find(|turn| turn.kind == *kind) {
        return turn.label.into();
    }
    match kind {
        Kind::Image | Kind::AiImage => "Image",
        Kind::Video => "Video",
        Kind::Audio => "Audio",
        Kind::File => "File",
        Kind::Pdf => "PDF",
        Kind::Embed => "Embed",
        Kind::Bookmark => "Web bookmark",
        Kind::Table => "Table",
        Kind::Divider => "Divider",
        Kind::Equation => "Block equation",
        Kind::TableOfContents => "Table of contents",
        Kind::Breadcrumb => "Breadcrumb",
        Kind::Button => "Button",
        Kind::SyncedBlock => "Synced block",
        Kind::ChildPage => "Page",
        Kind::LinkToPage => "Link to page",
        Kind::PageEmbed => "Embedded page",
        Kind::ChildDatabase => "Database",
        Kind::LinkedDatabase => "Linked database",
        Kind::LinkedBase => "Linked base view",
        Kind::Chart => "Chart",
        Kind::FormEmbed => "Form",
        Kind::Whiteboard => "Whiteboard",
        Kind::Grafana => "Grafana chart",
        Kind::PageBreak => "Page break",
        Kind::Tabs => "Tabs",
        _ => "Block",
    }
    .into()
}

pub(crate) static ITEMS: LazyLock<Vec<Item>> = LazyLock::new(items);

#[rustfmt::skip]
fn items() -> Vec<Item> {
    use Kind::*;
    let mut out: Vec<Item> = Vec::new();
    let none = || json!({});
    let mut add = |group: &'static str, key: &str, title: &str, about: &str, aliases: &[&str], icon: Badge, short: &'static str, make: Make| {
        out.push(Item {
            key: key.into(),
            title: title.into(),
            group,
            about: about.into(),
            aliases: aliases.iter().map(|alias| alias.to_lowercase()).collect(),
            badge: icon,
            short,
            make,
        });
    };
    let i = Badge::Icon;
    const HEADINGS: [&str; 4] = ["Heading1", "Heading2", "Heading3", "Heading4"];

    let basic = "Basic blocks";
    add(basic, "text", "Text", "Just start writing with plain text.", &["p", "paragraph", "plain", "body"], i("Type"), "", Make::Block(Paragraph, none()));
    add(basic, "page", "Page", "Embed a sub-page inside this page.", &["subpage", "child", "new page", "document"], i("FileText"), "", Make::Page);
    add(basic, "todo", "To-do list", "Track tasks with a to-do list.", &["todo", "check", "checkbox", "task", "checklist"], i("CheckSquare"), "[]", Make::Block(CheckListItem, none()));
    for (at, size) in ["Big", "Medium", "Small", "Smallest"].iter().enumerate() {
        let level = at + 1;
        add(basic, &format!("heading{level}"), &format!("Heading {level}"), &format!("{size} section heading."),
            &[&format!("h{level}"), &format!("heading{level}"), "title", "header"],
            i(HEADINGS[at]), ["#", "##", "###", "####"][at], Make::Block(Heading, json!({ "level": level })));
    }
    add(basic, "table", "Table", "Add a simple table to this page.", &["grid", "simple table", "rows", "cells"], i("Table2"), "", Make::Table);
    add(basic, "bullet", "Bulleted list", "Create a simple bulleted list.", &["ul", "bullet", "unordered", "list", "-"], i("List"), "-", Make::Block(BulletListItem, none()));
    add(basic, "numbered", "Numbered list", "Create a list with numbering.", &["ol", "number", "ordered", "list", "1."], i("ListOrdered"), "1.", Make::Block(NumberedListItem, none()));
    add(basic, "toggle", "Toggle list", "Toggles can hide and show content inside.", &["toggle", "collapse", "expand", "details", "dropdown"], i("ListCollapse"), ">", Make::Block(ToggleListItem, none()));
    add(basic, "quote", "Quote", "Capture a quote.", &["blockquote", "citation", "pull quote"], i("Quote"), "\"", Make::Block(Quote, none()));
    add(basic, "divider", "Divider", "Visually divide blocks.", &["hr", "line", "separator", "rule", "horizontal"], i("Minus"), "---", Make::Block(Divider, none()));
    add(basic, "link-to-page", "Link to page", "Link to an existing page.", &["reference", "page link", "link page"], i("FileSymlink"), "", Make::Block(LinkToPage, json!({ "pageId": "" })));
    add(basic, "callout", "Callout", "Make writing stand out.", &["info", "note", "warning", "tip", "aside", "alert"], i("Info"), "", Make::Block(Callout, json!({ "icon": "💡", "color": "gray" })));
    for (at, size) in ["large", "medium", "small", "smallest"].iter().enumerate() {
        let level = at + 1;
        add(basic, &format!("toggle-heading{level}"), &format!("Toggle heading {level}"), &format!("Hide content inside a {size} heading."),
            &[&format!("toggleh{level}"), &format!("toggle h{level}"), &format!("toggle heading {level}"), "collapsible heading"],
            i(HEADINGS[at]), "", Make::Block(Heading, json!({ "level": level, "isToggleable": true })));
    }

    let media = "Media";
    add(media, "image", "Image", "Upload or embed with a link.", &["picture", "photo", "img", "png", "jpg", "gif"], i("Image"), "", Make::File(Image));
    add(media, "bookmark", "Web bookmark", "Save a link as a visual bookmark.", &["bookmark", "link", "url", "preview", "card"], i("Bookmark"), "", Make::Block(Bookmark, json!({ "url": "" })));
    add(media, "video", "Video", "Upload a video or embed one with a link.", &["movie", "mp4", "film", "clip"], i("Video"), "", Make::File(Video));
    add(media, "audio", "Audio", "Upload a recording or embed one with a link.", &["sound", "mp3", "music", "podcast", "voice"], i("AudioLines"), "", Make::File(Audio));
    add(media, "code", "Code", "Capture a code snippet or draw a Mermaid diagram.", &["snippet", "pre", "programming", "mermaid", "diagram", "flowchart"], i("Code2"), "```", Make::Block(CodeBlock, json!({ "language": "text" })));
    add(media, "file", "File", "Upload or embed with a link.", &["attachment", "upload", "document", "download"], i("Paperclip"), "", Make::File(File));
    add(media, "pdf", "PDF", "Upload a PDF and read it inline.", &["pdf", "document", "paper", "acrobat"], i("FileText"), "", Make::File(Pdf));

    let database = "Database";
    let layouts: [(&str, &'static str, &str, Badge, &[&str]); 10] = [
        ("Table view", "table", "Add a table view of a new database.", i("Table2"), &["grid"]),
        ("Board view", "board", "Add a kanban board of a new database.", i("SquareKanban"), &["kanban"]),
        ("Gallery view", "gallery", "Add a gallery of cards.", i("LayoutGrid"), &["cards"]),
        ("List view", "list", "Add a minimal list of pages.", i("List"), &["minimal"]),
        ("Calendar view", "calendar", "Add a calendar of dated pages.", i("Calendar"), &["dates"]),
        ("Timeline view", "timeline", "Add a timeline of dated pages.", i("GanttChart"), &["gantt"]),
        ("Chart view", "chart", "Start a new database as a chart.", i("BarChart3"), &["graph", "bar"]),
        ("Map view", "map", "Add a map of places.", i("Map"), &["location", "places"]),
        ("Feed view", "feed", "Add a feed of pages.", i("Newspaper"), &["posts"]),
        ("Dashboard view", "dashboard", "Add charts, numbers and views side by side.", i("LayoutDashboard"), &["widgets", "charts", "kpi", "numbers"]),
    ];
    for (title, layout, about, icon, extra) in layouts {
        let aliases = [&[layout, "database", "view"], extra].concat();
        add(database, &format!("{layout}-view"), title, about, &aliases, icon, "", Make::Database { layout, inline: true });
    }
    add(database, "database-inline", "Database – Inline", "Add an inline database to this page.", &["database", "db", "inline", "table"], i("Database"), "", Make::Database { layout: "table", inline: true });
    add(database, "database-page", "Database – Full page", "Add a database as a sub-page.", &["database", "db", "full page", "page"], i("Database"), "", Make::Database { layout: "table", inline: false });
    add(database, "linked-view", "Linked view of database", "Show a view of an existing database.", &["linked", "database", "view", "data source"], i("Link2"), "", Make::Block(LinkedDatabase, json!({ "databaseId": "", "viewId": "" })));
    add(database, "base", "Base", "Add a base as a sub-page: linked tables, automations, interfaces and forms.", &["base", "airtable", "spreadsheet", "relational", "tables", "full page"], i("Grid3X3"), "", Make::Base);
    add(database, "linked-base", "Linked base view", "Show a grid from a base on this page.", &["base", "linked", "embed", "grid", "view"], i("Grid3X3"), "", Make::Block(LinkedBase, json!({ "baseId": "", "tableId": "", "viewId": "" })));
    add(database, "chart", "Chart", "Chart the data in an existing database.", &["chart", "graph", "bar", "line", "donut", "pie", "number", "kpi", "metric", "visualise"], i("BarChart3"), "", Make::Block(Chart, json!({ "databaseId": "", "viewId": "" })));

    let advanced = "Advanced blocks";
    add(advanced, "toc", "Table of contents", "Show an outline of the content on this page.", &["toc", "outline", "headings", "contents"], i("ListTree"), "", Make::Block(TableOfContents, none()));
    add(advanced, "equation", "Block equation", "Display a standalone math equation.", &["math", "latex", "katex", "formula", "tex", "equation"], i("Sigma"), "$$", Make::Block(Equation, json!({ "latex": "" })));
    add(advanced, "whiteboard", "Whiteboard", "Sketch and diagram together on a shared canvas.", &["whiteboard", "draw", "drawing", "sketch", "canvas", "excalidraw", "freehand"], i("PenTool"), "", Make::Block(Whiteboard, none()));
    add(advanced, "grafana", "Grafana chart", "Chart Prometheus metrics through the workspace’s Grafana.", &["grafana", "prometheus", "promql", "metrics", "monitoring", "graph", "dashboard", "observability"], i("Activity"), "", Make::Block(Grafana, none()));
    add(advanced, "button", "Button", "Run actions with one click.", &["action", "automation", "template", "trigger"], i("MousePointerClick"), "", Make::Block(Button, json!({ "label": "New button", "actions": "[]" })));
    add(advanced, "breadcrumb", "Breadcrumb", "Show where this page sits in the workspace.", &["path", "parents", "navigation", "location"], i("ChevronsRight"), "", Make::Block(Breadcrumb, none()));
    add(advanced, "synced", "Synced block", "Sync content across multiple pages.", &["sync", "mirror", "transclusion", "reuse"], i("RefreshCw"), "", Make::Synced);
    add(advanced, "tabs", "Tabs", "Switch between sections of content.", &["tabs", "tabbed", "tab group", "tab", "sections"], i("PanelTop"), "", Make::Tabs);
    for count in 2..=5 {
        add(advanced, &format!("columns-{count}"), &format!("{count} columns"), &format!("Create {count} columns of blocks side by side."),
            &["columns", "column", "layout", "side by side", "split", &format!("{count} col"), &format!("{count}col")],
            i(["Columns2", "Columns3", "Columns4", "Columns4"][count - 2]), "", Make::Columns(count));
    }
    add(advanced, "page-break", "Page break", "Start a new page when printing.", &["break", "print", "pagebreak"], i("SeparatorHorizontal"), "", Make::Block(PageBreak, none()));

    let inline = "Inline";
    add(inline, "mention-person", "Mention a person", "Ping someone so they get a notification.", &["user", "people", "member", "@", "mention"], i("AtSign"), "@", Make::Trigger("@"));
    add(inline, "mention-page", "Mention a page", "Link to a page inline in your text.", &["page", "link", "reference", "mention", "[["], i("FileSymlink"), "[[", Make::Trigger("[["));
    add(inline, "date", "Date or reminder", "Insert a date, or set a reminder.", &["today", "now", "reminder", "time", "due", "deadline"], i("CalendarDays"), "", Make::Today);
    add(inline, "inline-equation", "Inline equation", "Insert mathematical symbols in text.", &["math", "latex", "inline math", "formula", "tex"], i("Radical"), "", Make::InlineEquation);
    add(inline, "emoji", "Emoji", "Search for an emoji to place in your text.", &["emoji", "emoticon", "smiley", "reaction", ":"], i("Smile"), ":", Make::Trigger(":"));

    let embeds = "Embeds";
    add(embeds, "embed", "Embed", "Embed any website that allows it.", &["iframe", "website", "site", "url", "link", "widget"], i("Globe"), "", Make::Block(Embed, json!({ "url": "", "provider": "" })));
    for provider in &PROVIDERS {
        let title = if provider.id == "twitter" { "X (Tweet)" } else { provider.name };
        let aliases = [&[provider.id], provider.keywords, &["embed"]].concat();
        add(embeds, &format!("embed-{}", provider.id), title, provider.hint, &aliases, i(provider.icon), "",
            Make::Block(Embed, json!({ "url": "", "provider": provider.id })));
    }
    add(embeds, "form", "Form", "Embed one of your forms.", &["survey", "questionnaire", "responses"], i("ClipboardList"), "", Make::Block(FormEmbed, json!({ "token": "" })));
    add(embeds, "page-embed", "Embed a page", "Show a preview of another page’s content.", &["embed", "page", "preview", "transclude"], i("AppWindow"), "", Make::Block(PageEmbed, json!({ "pageId": "" })));

    for (at, turn) in TURN_INTO.iter().enumerate() {
        let name = turn.label.to_lowercase();
        add("Turn into", &format!("turn-{}", turn.label), &format!("Turn into {name}"), &format!("Convert this block into {name}."),
            &["turn", "convert", turn.kind.name(), &name], turn.badge.clone(), "", Make::Turn(at));
    }
    out
}

impl Item {
    fn score(&self, query: &str) -> u32 {
        let title = self.title.to_lowercase();
        let words = || title.split([' ', '–', '(', ')', '-']);
        if title == query {
            100
        } else if title.starts_with(query) {
            80
        } else if self.aliases.iter().any(|alias| alias == query) {
            70
        } else if words().any(|word| word.starts_with(query)) {
            60
        } else if self.aliases.iter().any(|alias| alias.starts_with(query)) {
            40
        } else if title.contains(query) {
            30
        } else if self.aliases.iter().any(|alias| alias.contains(query)) {
            20
        } else {
            0
        }
    }

    fn entry(&self, at: usize, group: &'static str) -> Entry {
        Entry {
            about: self.about.clone().into(),
            ..Entry::new(self.badge.clone(), self.title.clone(), Act::Make(at))
                .hint(self.short)
                .group(group)
        }
    }
}

/// The slash menu where only some of it is offered. Empty for all of it.
pub(crate) fn find_among(query: &str, only: &[&str]) -> Vec<Entry> {
    let mut out = find(query);
    if !only.is_empty() {
        out.retain(|entry| matches!(&entry.act, Act::Make(at) if only.contains(&&*ITEMS[*at].key)));
    }
    out
}

/// The slash menu for what's been typed after the slash.
pub(crate) fn find(query: &str) -> Vec<Entry> {
    let query = query.trim().to_lowercase();
    let items = || ITEMS.iter().enumerate();
    if query.is_empty() {
        let suggested = SUGGESTED
            .iter()
            .filter_map(|key| items().find(|(_, item)| item.key == *key))
            .map(|(at, item)| item.entry(at, "Suggested"));
        let rest = items().filter(|(_, item)| item.group != "Turn into");
        return suggested.chain(rest.map(|(at, item)| item.entry(at, item.group))).collect();
    }
    let mut found: Vec<(usize, &Item, u32)> = items()
        .map(|(at, item)| (at, item, item.score(&query)))
        .filter(|(.., score)| *score > 0)
        .collect();
    let best = |group: &str| {
        found.iter().filter(|(_, item, _)| item.group == group).map(|(.., score)| *score).max()
    };
    let best: Vec<_> = GROUPS.iter().map(|group| (*group, best(group))).collect();
    let place = |group: &str| {
        let at = best.iter().position(|(name, _)| *name == group).unwrap_or(0);
        (std::cmp::Reverse(best[at].1), at)
    };
    found.sort_by_key(|(at, item, score)| (place(item.group), std::cmp::Reverse(*score), *at));
    found.into_iter().map(|(at, item, _)| item.entry(at, item.group)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(query: &str) -> Vec<String> {
        find(query).iter().map(|entry| entry.label.to_string()).collect()
    }

    #[test]
    fn finds_what_the_web_app_would() {
        assert_eq!(
            titles("")[..7],
            ["Text", "Page", "To-do list", "Heading 1", "Table view", "Bulleted list", "Text"]
        );
        assert!(!titles("").iter().any(|title| title.starts_with("Turn into")));
        assert_eq!(titles("h2")[0], "Heading 2");
        assert_eq!(titles("todo")[0], "To-do list");
        assert_eq!(titles("yout")[0], "YouTube");
        assert_eq!(titles("math")[0], "Block equation");
        assert_eq!(titles("table")[0], "Table");
        assert_eq!(titles("turn into q"), ["Turn into quote"]);
        assert!(titles("zzz").is_empty());
    }

    #[test]
    fn every_icon_and_key_is_real() {
        let mut keys: Vec<_> = ITEMS.iter().map(|item| &item.key).collect();
        for item in ITEMS.iter() {
            let Badge::Icon(name) = item.badge else { panic!("{}", item.key) };
            // Panics for one that isn't in the set.
            phoenix_ui::icon(name);
        }
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), ITEMS.len());
    }
}
