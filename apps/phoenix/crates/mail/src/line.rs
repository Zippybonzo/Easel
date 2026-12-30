//! How a mailbox reads the rows of its database (src/ui/mail/app/model.ts in the web app). The
//! database decides which rows there are and in what order; this turns each into what a line
//! shows, and folds a conversation's emails into one.

// Some of this is for what Mail doesn't draw yet: filter chips, moving a whole conversation.
#![allow(dead_code)]

use crate::types::{Info, Patch};
use gpui_kit::SharedString;
use jiff::civil::Date;
use jiff::{Timestamp, ZonedDateTime, tz::TimeZone};
use phoenix_model::database::{Id, Row, View};
use phoenix_ui::dates::{DateStyle, MONTHS};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Folder {
    Inbox,
    All,
    Sent,
    Drafts,
    Spam,
    Trash,
}

impl Folder {
    /// The fixed ones, as the sidebar lists them. The inbox goes with the person's own views.
    pub const FIXED: [Self; 5] = [Self::All, Self::Sent, Self::Drafts, Self::Spam, Self::Trash];

    /// Which folder a view is, if any. Older mailboxes only have the names to go by.
    pub fn of(view: &View) -> Option<Self> {
        let marked = view.text("mailFolder").and_then(|key| match key {
            "inbox" => Some(Self::Inbox),
            "all" => Some(Self::All),
            "sent" => Some(Self::Sent),
            "drafts" => Some(Self::Drafts),
            "spam" => Some(Self::Spam),
            "trash" => Some(Self::Trash),
            _ => None,
        });
        marked.or_else(|| match view.name.trim().to_lowercase().as_str() {
            "inbox" => Some(Self::Inbox),
            "all mail" => Some(Self::All),
            "sent" => Some(Self::Sent),
            "drafts" => Some(Self::Drafts),
            "spam" | "junk" => Some(Self::Spam),
            "trash" | "deleted" | "bin" => Some(Self::Trash),
            _ => None,
        })
    }

    pub fn icon(self) -> &'static str {
        match self {
            Self::Inbox => "Inbox",
            Self::All => "Layers",
            Self::Sent => "SendHorizontal",
            Self::Drafts => "FileText",
            Self::Spam => "ShieldAlert",
            Self::Trash => "Trash2",
        }
    }
}

/// One line of the list: an email, or a conversation by its newest.
#[derive(Clone, Debug)]
pub struct Line {
    /// The newest email's row: what opens, and what's acted on first.
    pub id: Id,
    /// Every row folded into this line.
    pub rows: Vec<Id>,
    pub subject: SharedString,
    pub sender: SharedString,
    pub sender_address: SharedString,
    /// Everyone on the line, newest last.
    pub people: Vec<SharedString>,
    pub preview: SharedString,
    pub at: Option<ZonedDateTime>,
    pub labels: Vec<Id>,
    pub unread: bool,
    pub starred: bool,
    pub inbox: bool,
    /// Not sent yet: a draft, or waiting for its time.
    pub unsent: bool,
    pub trashed: bool,
    pub spam: bool,
    pub attachments: bool,
    pub source: Option<Id>,
    pub thread: Option<SharedString>,
    pub count: usize,
}

/// The words in a cell of text.
pub fn plain(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts.iter().map(|part| plain(Some(part))).collect(),
        Some(Value::Object(part)) => part
            .get("text")
            .and_then(Value::as_str)
            .map_or_else(|| plain(part.get("content")), str::to_string),
        _ => String::new(),
    }
}

/// On one line, however it was wrapped.
fn one_line(text: &str) -> SharedString {
    text.split_whitespace().collect::<Vec<_>>().join(" ").into()
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Named {
    pub name: String,
    pub address: String,
    pub me: bool,
}

/// `Ada Lovelace <ada@x.com>` as a name and an address; `Me (me@x.com)` as me.
pub fn parse_person(raw: &str) -> Named {
    let text = raw.trim();
    let start = text.get(..2).is_some_and(|start| start.eq_ignore_ascii_case("me"));
    if start && !text[2..].starts_with(|c: char| c.is_alphanumeric() || c == '_') {
        let inside = text[2..].trim().strip_prefix('(').and_then(|rest| rest.split(')').next());
        // "Me <a@b.c>" is someone called Me only to themselves, so it's still me.
        return Named { name: "me".into(), address: inside.unwrap_or("").trim().into(), me: true };
    }
    if let Some(rest) = text.strip_suffix('>')
        && let Some((name, address)) = rest.rsplit_once('<')
        && !address.is_empty()
    {
        let name = name.trim();
        let name = name.strip_prefix('"').unwrap_or(name);
        let name = name.strip_suffix('"').unwrap_or(name).trim();
        let address = address.trim();
        let name = if name.is_empty() { address } else { name };
        return Named { name: name.into(), address: address.into(), me: false };
    }
    let address = if text.contains('@') { text } else { "" };
    Named { name: text.into(), address: address.into(), me: false }
}

/// Splits a list of people, minding the commas inside `<>` and quotes.
pub fn split_people(raw: &str) -> Vec<Named> {
    let (mut parts, mut part) = (Vec::new(), String::new());
    let (mut angle, mut quote) = (false, false);
    for c in raw.chars() {
        match c {
            '<' => angle = true,
            '>' => angle = false,
            '"' => quote = !quote,
            ',' if !angle && !quote => {
                parts.push(std::mem::take(&mut part));
                continue;
            }
            _ => {}
        }
        part.push(c);
    }
    parts.push(part);
    let people = parts.iter().map(|part| parse_person(part));
    people.filter(|person| !person.name.is_empty()).collect()
}

/// The first of a list of people: "Ada +2".
fn first_of(raw: &str) -> String {
    let people = split_people(raw);
    match people.as_slice() {
        [] => String::new(),
        [one] => one.name.clone(),
        [one, rest @ ..] => format!("{} +{}", one.name, rest.len()),
    }
}

fn ids(value: Option<&Value>) -> Vec<Id> {
    let list = value.and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    list.iter().filter_map(Value::as_str).map(Into::into).collect()
}

pub fn read(row: &Row, info: &Info) -> Line {
    let props = &info.props;
    let value = |id: &Id| row.values.get(id);
    let states = ids(value(&props.state));
    let is = |name: &str| info.state(name).is_some_and(|id| states.contains(id));
    let from = parse_person(&plain(value(&props.from)));
    let unsent = is("Draft") || is("Scheduled");
    let sender = if unsent {
        "Draft".to_string()
    } else if from.me {
        match first_of(&plain(value(&props.to))) {
            to if to.is_empty() => "me".into(),
            to => format!("To: {to}"),
        }
    } else if from.name.is_empty() {
        "Unknown sender".into()
    } else {
        from.name.clone()
    };
    let subject = match row.title.trim() {
        "" => plain(value(&props.subject)),
        title => title.to_string(),
    };
    let address = match from.address.as_str() {
        "" if !from.me => plain(value(&props.from_address)),
        address => address.to_string(),
    };
    Line {
        id: row.id.clone(),
        rows: vec![row.id.clone()],
        subject: match one_line(&subject) {
            subject if subject.is_empty() => "(no subject)".into(),
            subject => subject,
        },
        sender: one_line(&sender),
        sender_address: address.into(),
        people: vec![from.name.into()],
        preview: one_line(&plain(value(&props.preview))),
        at: value(&props.date).and_then(|date| time(date["start"].as_str()?)),
        labels: ids(value(&props.labels)),
        unread: is("Unread"),
        starred: is("Starred"),
        inbox: is("Inbox"),
        unsent,
        trashed: is("Deleted"),
        spam: is("Spam"),
        attachments: value(&props.attachments) == Some(&Value::Bool(true)),
        source: value(&props.source).and_then(Value::as_str).map(Into::into),
        thread: Some(plain(value(&props.thread))).filter(|t| !t.is_empty()).map(Into::into),
        count: 1,
    }
}

/// One line for each conversation, where its newest email was. Drafts stay on their own.
pub fn fold(lines: Vec<Line>) -> Vec<Line> {
    let mut folded: Vec<Line> = Vec::with_capacity(lines.len());
    let mut heads: HashMap<SharedString, usize> = HashMap::new();
    for line in lines {
        let Some(thread) = line.thread.clone().filter(|_| !line.unsent) else {
            folded.push(line);
            continue;
        };
        let Some(&at) = heads.get(&thread) else {
            heads.insert(thread, folded.len());
            folded.push(line);
            continue;
        };
        let head = &mut folded[at];
        head.count += 1;
        head.unread |= line.unread;
        head.starred |= line.starred;
        head.attachments |= line.attachments;
        for person in line.people {
            if !head.people.contains(&person) {
                head.people.insert(0, person);
            }
        }
        for label in line.labels {
            if !head.labels.contains(&label) {
                head.labels.push(label);
            }
        }
        head.rows.extend(line.rows);
    }
    folded
}

/// "Chris Martin" as "Chris M.".
fn short_name(name: &str) -> String {
    let mut words = name.split_whitespace();
    match (words.next(), words.next_back()) {
        (Some(first), Some(last)) if !name.contains('@') => {
            let initial = last.chars().next().unwrap_or(' ').to_uppercase();
            format!("{first} {initial}.")
        }
        _ => name.to_string(),
    }
}

impl Line {
    /// Who it's with: "Chris Martin", or "Ada L., me".
    pub fn names(&self) -> SharedString {
        if self.unsent || self.people.len() < 2 || self.sender.starts_with("To: ") {
            return self.sender.clone();
        }
        let names: Vec<_> = self.people.iter().map(|name| short_name(name)).collect();
        match names.as_slice() {
            [first, second, .., last] if names.len() > 3 => {
                format!("{first}, {second} … {last}").into()
            }
            names => names.join(", ").into(),
        }
    }

    /// The change that a [`Patch`] of the conversation makes to its rows.
    pub fn is_open(&self, id: Option<&Id>) -> bool {
        id.is_some_and(|id| self.rows.contains(id))
    }
}

pub fn time(text: &str) -> Option<ZonedDateTime> {
    if let Ok(at) = text.parse::<Timestamp>() {
        return Some(at.to_zoned_datetime(TimeZone::system()));
    }
    let day: Date = text.get(..10)?.parse().ok()?;
    day.to_zoned_datetime(TimeZone::system()).ok()
}

/// How people here write dates and times: day first unless they're American.
pub fn style() -> DateStyle {
    use phoenix_ui::dates::DateOrder;
    thread_local! {
        static STYLE: DateStyle = {
            let locale = sys_locale::get_locale().unwrap_or_default().replace('_', "-");
            let american = matches!(locale.as_str(), "en-US" | "es-US" | "en-PH");
            DateStyle {
                order: if american { DateOrder::MonthFirst } else { DateOrder::DayFirst },
                twelve_hour: american || matches!(locale.as_str(), "en-CA" | "en-AU" | "en-NZ" | "en-IN"),
                ..DateStyle::default()
            }
        };
    }
    STYLE.with(|style| *style)
}

/// "3 Mar", in the reader's order.
pub fn short_day(day: Date, year: bool) -> String {
    use phoenix_ui::dates::DateOrder;
    let month = &MONTHS[day.month() as usize - 1][..3];
    match (style().order, year) {
        (DateOrder::MonthFirst, false) => format!("{month} {}", day.day()),
        (DateOrder::MonthFirst, true) => format!("{month} {}, {}", day.day(), day.year()),
        (_, false) => format!("{} {month}", day.day()),
        (_, true) => format!("{} {month} {}", day.day(), day.year()),
    }
}

/// The right edge of a line: the time if it's today, otherwise the day.
pub fn when(at: Option<&ZonedDateTime>, today: Date) -> SharedString {
    let Some(at) = at else {
        return SharedString::default();
    };
    if at.date() == today {
        return style().time(at.time()).into();
    }
    short_day(at.date(), at.year() != today.year()).into()
}

/// Over a message: "Tue, 4 Mar 2026, 15:42".
pub fn long_when(at: &ZonedDateTime) -> String {
    let weekday = &phoenix_ui::dates::weekday(at.date())[..3];
    format!("{weekday}, {}, {}", short_day(at.date(), true), style().time(at.time()))
}

/// The heading a list by date puts it under, and what that heading is called when it's folded.
pub fn section(at: Option<&ZonedDateTime>, today: Date) -> (String, String) {
    let Some(at) = at else {
        return ("z".into(), "No date".into());
    };
    let day = at.date();
    let days = (today - day).get_days();
    let (key, label) = match days {
        ..=0 => ("0", "Today"),
        1 => ("1", "Yesterday"),
        2..=6 => ("2", "Last 7 days"),
        7..=29 => ("3", "Last 30 days"),
        _ => {
            let month = MONTHS[day.month() as usize - 1];
            let label = if day.year() == today.year() {
                month.to_string()
            } else {
                format!("{month} {}", day.year())
            };
            // Months count from nought here because the web app's do, and it reads the same folds.
            return (format!("4-{}-{:02}", day.year(), day.month() - 1), label);
        }
    };
    (key.into(), label.into())
}

/// Switches in a State cell, by name.
pub type Switches = Vec<(&'static str, bool)>;

/// A State cell with some of its switches flipped and the rest left alone.
pub fn with_states(current: &Value, info: &Info, change: &[(&'static str, bool)]) -> Value {
    let mut next = ids(Some(current));
    for (name, on) in change {
        let Some(id) = info.state(name) else {
            continue;
        };
        next.retain(|one| one != id);
        if *on {
            next.push(id.clone());
        }
    }
    serde_json::json!(next)
}

/// A change to a conversation, as the switches it flips on one of its rows.
pub fn switches(patch: &Patch, sent: bool) -> Switches {
    let mut change = Vec::new();
    change.extend(patch.unread.map(|on| ("Unread", on)));
    change.extend(patch.starred.map(|on| ("Starred", on)));
    change.extend(patch.trashed.map(|on| ("Deleted", on)));
    change.extend(patch.spam.map(|on| ("Spam", on)));
    // What they sent is Sent. It's never in the inbox, nor archived.
    if !sent {
        if patch.spam == Some(true) {
            change.push(("Inbox", false));
        }
        if let Some(on) = patch.in_inbox {
            change.extend([("Inbox", on), ("Archived", !on)]);
        }
    }
    change
}

/// A row's State and Labels once a change to its conversation has landed.
pub fn after(row: &Row, info: &Info, patch: &Patch) -> Vec<(Id, Value)> {
    let props = &info.props;
    let state = row.values.get(&props.state).unwrap_or(&Value::Null);
    let sent = info.state("Sent").is_some_and(|sent| ids(Some(state)).contains(sent));
    let mut values = Vec::new();
    let change = switches(patch, sent);
    if !change.is_empty() {
        values.push((props.state.clone(), with_states(state, info, &change)));
    }
    if !patch.add_label_ids.is_empty() || !patch.remove_label_ids.is_empty() {
        let current = row.values.get(&props.labels).unwrap_or(&Value::Null);
        let labels = with_labels(current, &patch.add_label_ids, &patch.remove_label_ids);
        values.push((props.labels.clone(), labels));
    }
    values
}

pub fn with_labels(current: &Value, add: &[Id], remove: &[Id]) -> Value {
    let mut labels = ids(Some(current));
    labels.retain(|label| !remove.contains(label) && !add.contains(label));
    labels.extend(add.iter().cloned());
    serde_json::json!(labels)
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;
    use serde_json::json;

    fn info() -> Info {
        let mut info = Info::default();
        info.props.from = "from".into();
        info.props.to = "to".into();
        info.props.state = "state".into();
        info.props.thread = "thread".into();
        info.props.labels = "labels".into();
        for name in ["Inbox", "Unread", "Sent", "Draft", "Archived", "Spam", "Deleted"] {
            info.states.insert(name.into(), name.to_lowercase().into());
        }
        info
    }

    fn row(id: &str, from: &str, thread: &str, states: &[&str]) -> Row {
        let mut row = Row { id: id.into(), title: "Hello".into(), ..Row::default() };
        row.values.insert("from".into(), json!([{ "type": "text", "text": from }]));
        row.values.insert("to".into(), json!("Ada <ada@x.com>, \"Moss, Kit\" <kit@x.com>"));
        row.values.insert("thread".into(), json!(thread));
        row.values.insert("state".into(), json!(states));
        row
    }

    #[test]
    fn people_are_read_as_written() {
        let ada = parse_person("\"Ada Lovelace\" <ada@x.com>");
        assert_eq!((ada.name.as_str(), ada.address.as_str()), ("Ada Lovelace", "ada@x.com"));
        let me = parse_person("Me (me@x.com)");
        assert!(me.me && me.address == "me@x.com");
        assert!(!parse_person("Megan <m@x.com>").me);
        assert_eq!(parse_person("é").name, "é");
        assert_eq!(first_of("Ada <ada@x.com>, \"Moss, Kit\" <kit@x.com>"), "Ada +1");
    }

    #[test]
    fn a_conversation_is_one_line() {
        let info = info();
        let rows = [
            row("3", "Kit Moss <kit@x.com>", "t", &["inbox"]),
            row("2", "Me (me@x.com)", "t", &["sent"]),
            row("1", "Ada Lovelace <ada@x.com>", "t", &["inbox", "unread"]),
            row("0", "Me", "", &["draft"]),
        ];
        let lines = fold(rows.iter().map(|row| read(row, &info)).collect());
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].names(), "Ada L., me, Kit M.");
        assert_eq!(lines[0].rows.len(), 3);
        assert!(lines[0].unread && lines[0].inbox);
        assert_eq!(lines[1].names(), "Draft");
        assert_eq!(read(&rows[1], &info).names(), "To: Ada +1");
    }

    #[test]
    fn what_was_sent_is_never_archived() {
        let info = info();
        let archive = Patch { in_inbox: Some(false), ..Patch::default() };
        let got = after(&row("1", "Ada", "t", &["inbox", "unread"]), &info, &archive);
        assert_eq!(got, vec![("state".into(), json!(["unread", "archived"]))]);
        assert!(after(&row("1", "Me", "t", &["sent"]), &info, &archive).is_empty());
    }

    #[test]
    fn headings_go_by_the_calendar() {
        let today = date(2026, 3, 10);
        let at = |day: Date| day.at(23, 0, 0, 0).to_zoned_datetime(TimeZone::UTC).unwrap();
        assert_eq!(section(Some(&at(date(2026, 3, 10))), today).1, "Today");
        assert_eq!(section(Some(&at(date(2026, 3, 9))), today).1, "Yesterday");
        assert_eq!(section(Some(&at(date(2026, 3, 4))), today).1, "Last 7 days");
        assert_eq!(section(Some(&at(date(2026, 2, 9))), today).1, "Last 30 days");
        assert_eq!(
            section(Some(&at(date(2026, 1, 5))), today),
            ("4-2026-00".into(), "January".into())
        );
        assert_eq!(section(Some(&at(date(2025, 12, 5))), today).1, "December 2025");
    }
}
