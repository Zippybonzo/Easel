//! Filters typed as words: `in:general`, `by:me`, `type:database`, `edited:week`, `@sam`
//! (query-syntax.ts in the web app). A finished one that names exactly one thing becomes a
//! filter and leaves the text. The one being typed gets suggestions.

use crate::data::{Person, Space};
use crate::filters::{Edited, Filters, Key, Kind, Sort, Where};
use crate::matching;
use jiff::civil::Date;
use std::rc::Rc;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Operator {
    Type,
    In,
    By,
    Editor,
    Edited,
    After,
    Before,
    Is,
    Sort,
}

/// What people put before the colon.
const NAMES: [(&str, Operator); 18] = [
    ("type", Operator::Type),
    ("t", Operator::Type),
    ("in", Operator::In),
    ("where", Operator::In),
    ("by", Operator::By),
    ("author", Operator::By),
    ("creator", Operator::By),
    ("editor", Operator::Editor),
    ("edited-by", Operator::Editor),
    ("editedby", Operator::Editor),
    ("edited", Operator::Edited),
    ("updated", Operator::Edited),
    ("after", Operator::After),
    ("since", Operator::After),
    ("before", Operator::Before),
    ("until", Operator::Before),
    ("is", Operator::Is),
    ("sort", Operator::Sort),
];

pub struct Help {
    pub key: &'static str,
    pub example: &'static str,
    pub means: &'static str,
}

pub const HELP: [Help; 7] = [
    Help { key: "in:", example: "in:general", means: "A teamspace, private, here or title" },
    Help { key: "by:", example: "by:me", means: "Created by" },
    Help { key: "editor:", example: "editor:ada", means: "Last edited by" },
    Help { key: "type:", example: "type:database", means: "Pages, rows, databases or bases" },
    Help { key: "edited:", example: "edited:week", means: "Today, week, month, year or a date" },
    Help { key: "is:", example: "is:favorite", means: "Favourite, shared or private" },
    Help { key: "sort:", example: "sort:edited", means: "Best, edited or created" },
];

/// What names can mean.
#[derive(Default)]
pub struct Context {
    pub me: Arc<str>,
    pub people: Vec<Person>,
    pub spaces: Vec<Space>,
    /// The page quick find was opened on, for `in:here`.
    pub here: Option<(Arc<str>, Arc<str>)>,
}

#[derive(Clone)]
pub struct Suggestion {
    /// The whole token: `in:general`.
    pub token: String,
    pub group: &'static str,
    pub label: String,
    pub person: Option<Arc<str>>,
    pub does: Does,
}

#[derive(Clone)]
pub enum Does {
    /// Sets a filter, or the sort when there's no key.
    Filter(Option<Key>, Rc<dyn Fn(Filters) -> Filters>),
    /// Only finishes the word: `ty` to `type:`.
    Complete(&'static str),
}

/// Like the matching fold, and spaces and dashes don't matter either.
fn fold(text: &str) -> String {
    matching::fold(text)
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '_' | '-' | '.'))
        .collect()
}

struct Token<'a> {
    start: usize,
    text: &'a str,
    /// Still being typed.
    open: bool,
}

/// Words, with a quoted stretch kept in one.
fn tokens(input: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let (mut start, mut quoted) = (None, false);
    for (at, letter) in input.char_indices() {
        if letter == '"' {
            quoted = !quoted;
        }
        if letter.is_whitespace() && !quoted {
            if let Some(from) = start.take() {
                out.push(Token { start: from, text: &input[from..at], open: false });
            }
        } else if start.is_none() {
            start = Some(at);
        }
    }
    if let Some(from) = start {
        out.push(Token { start: from, text: &input[from..], open: true });
    }
    out
}

/// `in:"Product design"` is In and Product design.
fn read(token: &str) -> Option<(Operator, &str)> {
    let unquote = |value: &'_ str| -> usize { value.strip_prefix('"').map_or(0, |_| 1) };
    let clean = |value: &str, from: usize| -> std::ops::Range<usize> {
        let start = from + unquote(value);
        let end = from + value.len();
        let inner = token.get(start..end).unwrap_or("");
        start..end - usize::from(inner.ends_with('"'))
    };
    if let Some(name) = token.strip_prefix('@') {
        return Some((Operator::By, &token[clean(name, 1)]));
    }
    let colon = token.find(':').filter(|at| *at > 0)?;
    let key = token[..colon].to_lowercase();
    let (_, operator) = NAMES.iter().find(|(name, _)| *name == key)?;
    Some((*operator, &token[clean(&token[colon + 1..], colon + 1)]))
}

fn filter(
    token: impl Into<String>,
    group: &'static str,
    label: impl Into<String>,
    key: Option<Key>,
    apply: impl Fn(Filters) -> Filters + 'static,
) -> Suggestion {
    Suggestion {
        token: token.into(),
        group,
        label: label.into(),
        person: None,
        does: Does::Filter(key, Rc::new(apply)),
    }
}

fn place(
    token: impl Into<String>,
    group: &'static str,
    label: impl Into<String>,
    place: Where,
) -> Suggestion {
    filter(token, group, label, Some(Key::Where), move |filters| Filters {
        place: Some(place.clone()),
        ..filters
    })
}

/// Everything an operator can be, best first, with the words each is found by.
fn values(operator: Operator, ctx: &Context) -> Vec<(Vec<String>, Suggestion)> {
    let words = |list: &[&str]| list.iter().map(ToString::to_string).collect::<Vec<_>>();
    match operator {
        Operator::Type => Kind::ALL
            .into_iter()
            .map(|kind| {
                let also: &[&str] = match kind {
                    Kind::Page => &["page", "pages", "doc", "docs", "document", "documents"],
                    Kind::Row => {
                        &["row", "rows", "entry", "entries", "item", "items", "record", "records"]
                    }
                    Kind::Database => &["database", "databases", "db", "dbs", "table", "tables"],
                    Kind::Base => &["base", "bases"],
                };
                let token = format!("type:{}", kind.name());
                (
                    words(also),
                    filter(token, "Type", kind.label(), Some(Key::Kind), move |filters| Filters {
                        kind: Some(kind),
                        ..filters
                    }),
                )
            })
            .collect(),
        Operator::In => {
            let mut out = Vec::new();
            if let Some((id, title)) = &ctx.here {
                let mut names = words(&["here", "this", "thispage", "page"]);
                names.push(fold(title));
                let shown = if title.is_empty() { "Untitled" } else { title };
                let label = format!("Inside {shown}");
                out.push((names, place("in:here", "In", label, Where::Within(id.clone()))));
            }
            out.push((
                words(&["private", "mine"]),
                place("in:private", "In", "Private", Where::Private),
            ));
            for space in &ctx.spaces {
                let token = if space.name.contains(' ') {
                    format!("in:\"{}\"", space.name)
                } else {
                    format!("in:{}", space.name)
                };
                out.push((
                    vec![fold(&space.name)],
                    place(token, "In", &*space.name, Where::Teamspace(space.id.clone())),
                ));
            }
            out.push((
                words(&["title", "titles"]),
                filter("in:title", "Search in", "Titles only", Some(Key::TitleOnly), |filters| {
                    Filters { title_only: true, ..filters }
                }),
            ));
            out
        }
        Operator::By | Operator::Editor => {
            let me = ctx.people.iter().filter(|person| person.id == ctx.me);
            let others = ctx.people.iter().filter(|person| person.id != ctx.me);
            me.chain(others)
                .map(|person| {
                    let mine = person.id == ctx.me;
                    let mut names = if mine { words(&["me", "myself"]) } else { Vec::new() };
                    names.push(fold(&person.name));
                    names.extend(person.name.split_whitespace().map(fold));
                    names.extend(person.username.as_deref().map(fold));
                    let (prefix, group, key) = if operator == Operator::By {
                        ("by", "Created by", Key::CreatedBy)
                    } else {
                        ("editor", "Last edited by", Key::EditedBy)
                    };
                    let name = person.username.as_ref().unwrap_or(&person.name);
                    let token = format!("{prefix}:{}", if mine { "me" } else { name });
                    let label = if mine {
                        format!("Me ({})", person.name)
                    } else {
                        person.name.to_string()
                    };
                    let id = person.id.clone();
                    let suggestion = filter(token, group, label, Some(key), move |mut filters| {
                        let field = if key == Key::CreatedBy {
                            &mut filters.created_by
                        } else {
                            &mut filters.edited_by
                        };
                        *field = Some(id.clone());
                        filters
                    });
                    (names, Suggestion { person: Some(person.id.clone()), ..suggestion })
                })
                .collect()
        }
        Operator::Edited => Edited::NAMED
            .into_iter()
            .map(|edited| {
                let also: &[&str] = match edited {
                    Edited::Today => &["today", "day", "1d"],
                    Edited::Week => &["week", "w", "7d"],
                    Edited::Month => &["month", "m", "30d"],
                    _ => &["year", "y", "365d"],
                };
                let token = format!("edited:{}", edited.name());
                (words(also), within(token, edited))
            })
            .collect(),
        Operator::Is => vec![
            (
                words(&["favorite", "favourite", "favorites", "favourites", "fav", "starred"]),
                filter("is:favorite", "Is", "Favourites", Some(Key::Favorites), |filters| {
                    Filters { favorites: true, ..filters }
                }),
            ),
            (
                words(&["shared", "sharedwithme"]),
                filter("is:shared", "Is", "Shared with me", Some(Key::Shared), |filters| Filters {
                    shared: true,
                    ..filters
                }),
            ),
            (words(&["private"]), place("is:private", "Is", "Private", Where::Private)),
        ],
        Operator::Sort => Sort::ALL
            .into_iter()
            .map(|sort| {
                let (name, also): (_, &[&str]) = match sort {
                    Sort::Best => ("best", &["best", "bestmatch", "relevance", "match"]),
                    Sort::Edited => ("edited", &["edited", "lastedited", "recent", "updated"]),
                    Sort::Created => ("created", &["created", "new", "newest"]),
                };
                let token = format!("sort:{name}");
                (
                    words(also),
                    filter(token, "Sort", sort.label(), None, move |filters| Filters {
                        sort,
                        ..filters
                    }),
                )
            })
            .collect(),
        Operator::After | Operator::Before => Vec::new(),
    }
}

fn within(token: String, edited: Edited) -> Suggestion {
    filter(token, "Edited", edited.label(), Some(Key::Edited), move |filters| Filters {
        edited: Some(edited),
        ..filters
    })
}

/// `edited:2026-10-01`, `edited:2026-10-01..2026-10-31`, `after:2026-10-01`.
fn dates(operator: Operator, value: &str) -> Option<Suggestion> {
    let day = |text: &str| -> Option<Date> { text.parse().ok().filter(|_| text.len() == 10) };
    let end = |text: &str| -> Option<Option<Date>> {
        if text.is_empty() { Some(None) } else { day(text).map(Some) }
    };
    let (from, to) = match operator {
        Operator::Edited => match value.split_once("..") {
            Some((from, to)) => (end(from)?, end(to)?),
            None => (Some(day(value)?), None),
        },
        Operator::After => (Some(day(value)?), None),
        Operator::Before => (None, day(value)?.yesterday().ok()),
        _ => return None,
    };
    if from.is_none() && to.is_none() {
        return None;
    }
    let written = |day: Option<Date>| day.map(|day| day.to_string()).unwrap_or_default();
    let token = format!("edited:{}..{}", written(from), written(to));
    let mut suggestion = within(token, Edited::Between(from, to));
    // `after:` and `before:` each set one end and keep the other.
    suggestion.does = Does::Filter(
        Some(Key::Edited),
        Rc::new(move |filters| {
            let (had_from, had_to) = match filters.edited {
                Some(Edited::Between(from, to)) => (from, to),
                _ => (None, None),
            };
            let range = match operator {
                Operator::After => Edited::Between(from, had_to),
                Operator::Before => Edited::Between(had_from, to),
                _ => Edited::Between(from, to),
            };
            Filters { edited: Some(range), ..filters }
        }),
    );
    Some(suggestion)
}

/// What an operator could be given what's typed so far, best first.
pub fn suggest(operator: Operator, value: &str, ctx: &Context) -> Vec<Suggestion> {
    if let Some(date) = dates(operator, value) {
        return vec![date];
    }
    let typed = fold(value);
    let found = matching::best(values(operator, ctx), |(words, _)| {
        if typed.is_empty() || words.contains(&typed) {
            Some(0)
        } else if words.iter().any(|word| word.starts_with(&typed)) {
            Some(1)
        } else if typed.chars().count() > 1 && words.iter().any(|word| word.contains(&typed)) {
            Some(2)
        } else {
            None
        }
    });
    found.into_iter().take(8).map(|(_, suggestion)| suggestion).collect()
}

/// The one thing a finished token names: an exact word, or the only thing it starts.
fn resolve(operator: Operator, value: &str, ctx: &Context) -> Option<Suggestion> {
    if let Some(date) = dates(operator, value) {
        return Some(date);
    }
    let typed = fold(value);
    if typed.is_empty() {
        return None;
    }
    let list = values(operator, ctx);
    let only = |test: &dyn Fn(&String) -> bool| {
        let mut found = list.iter().filter(|(words, _)| words.iter().any(test));
        let first = found.next().map(|(_, suggestion)| suggestion.clone());
        (first, found.next().is_some())
    };
    match only(&|word| *word == typed) {
        (Some(exact), false) => Some(exact),
        (Some(_), true) => None,
        (None, _) => match only(&|word| word.starts_with(&typed)) {
            (found, false) => found,
            _ => None,
        },
    }
}

/// Operators that start with the word being typed: `ty` offers `type:`.
pub fn suggest_names(word: &str) -> Vec<Suggestion> {
    let typed = word.to_lowercase();
    if typed.chars().count() < 2 || typed.contains(':') {
        return Vec::new();
    }
    HELP.iter()
        .filter(|help| help.key.starts_with(&typed))
        .map(|help| Suggestion {
            token: help.key.into(),
            group: "Filters",
            label: help.key.into(),
            person: None,
            does: Does::Complete(help.key),
        })
        .collect()
}

/// Takes every finished operator that names exactly one thing out of the text. Anything else
/// stays, so nothing typed is lost. `None` when there was nothing to take.
pub fn apply(
    input: &str,
    filters: &Filters,
    ctx: &Context,
) -> Option<(String, Filters, Vec<Option<Key>>)> {
    if input.starts_with('>') {
        return None;
    }
    let (mut next, mut set, mut keep) = (filters.clone(), Vec::new(), Vec::new());
    for token in tokens(input) {
        let named = (!token.open).then(|| read(token.text)).flatten();
        match named.and_then(|(operator, value)| resolve(operator, value, ctx)) {
            Some(Suggestion { does: Does::Filter(key, apply), .. }) => {
                next = apply(next);
                set.push(key);
            }
            _ => keep.push(token.text),
        }
    }
    if set.is_empty() {
        return None;
    }
    let trailing = !keep.is_empty() && input.ends_with(char::is_whitespace);
    Some((keep.join(" ") + if trailing { " " } else { "" }, next, set))
}

/// The operator being typed at the end, and where it starts.
pub fn open_operator(input: &str) -> Option<(Operator, String, usize)> {
    let last = tokens(input).pop().filter(|token| token.open && !input.starts_with('>'))?;
    let (operator, value) = read(last.text)?;
    Some((operator, value.into(), last.start))
}

/// The word being typed at the end, when it isn't an operator yet.
pub fn open_word(input: &str) -> Option<(&str, usize)> {
    let last = tokens(input).pop().filter(|token| token.open && !input.starts_with('>'))?;
    read(last.text).is_none().then_some((last.text, last.start))
}

/// How a set filter reads on its chip.
pub fn label(filters: &Filters, key: Key, ctx: &Context, page: impl Fn(&str) -> String) -> String {
    let person = |id: &Option<Arc<str>>| match id {
        Some(id) if *id == ctx.me => "me".to_string(),
        Some(id) => ctx
            .people
            .iter()
            .find(|person| person.id == *id)
            .map_or("someone".into(), |person| person.name.to_string()),
        None => String::new(),
    };
    match key {
        Key::Kind => filters.kind.map(Kind::label).unwrap_or_default().into(),
        Key::Where => match &filters.place {
            Some(Where::Teamspace(id)) => ctx
                .spaces
                .iter()
                .find(|space| space.id == *id)
                .map_or("Teamspace".into(), |space| space.name.to_string()),
            Some(Where::Private) => "Private".into(),
            Some(Where::Within(id)) => format!("Inside {}", page(id)),
            None => String::new(),
        },
        Key::CreatedBy => format!("Created by {}", person(&filters.created_by)),
        Key::EditedBy => format!("Edited by {}", person(&filters.edited_by)),
        Key::Edited => match filters.edited {
            Some(Edited::Between(Some(from), None)) => format!("Edited since {from}"),
            Some(Edited::Between(None, Some(to))) => format!("Edited until {to}"),
            Some(edited @ Edited::Between(..)) => format!("Edited {}", edited.label()),
            Some(edited) => format!("Edited: {}", edited.label()),
            None => String::new(),
        },
        Key::TitleOnly => "Titles only".into(),
        Key::Favorites => "Favourites".into(),
        Key::Shared => "Shared with me".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> Context {
        let person =
            |id: &str, name: &str| Person { id: id.into(), name: name.into(), ..Person::default() };
        let space = |id: &str, name: &str| Space { id: id.into(), name: name.into() };
        Context {
            me: "u1".into(),
            people: vec![person("u2", "Sam Rivers"), person("u1", "Ada Moss")],
            spaces: vec![space("t1", "General"), space("t2", "Product design")],
            here: Some(("p1".into(), "Plans".into())),
        }
    }

    #[test]
    fn finished_operators_become_filters() {
        let start = Filters::default();
        let (text, filters, set) =
            apply("road in:gen by:me type:db ", &start, &ctx()).expect("three filters");
        assert_eq!(text, "road ");
        assert_eq!(filters.place, Some(Where::Teamspace("t1".into())));
        assert_eq!(filters.created_by.as_deref(), Some("u1"));
        assert_eq!(filters.kind, Some(Kind::Database));
        assert_eq!(set, [Some(Key::Where), Some(Key::CreatedBy), Some(Key::Kind)]);
        // Still being typed, or naming nothing: left alone.
        assert!(apply("in:gen", &start, &ctx()).is_none());
        assert!(apply("in:nowhere ", &start, &ctx()).is_none());
        assert!(apply("> in:gen ", &start, &ctx()).is_none());
    }

    #[test]
    fn quotes_keep_a_name_together() {
        let (_, filters, _) =
            apply("in:\"Product design\" ", &Filters::default(), &ctx()).expect("a filter");
        assert_eq!(filters.place, Some(Where::Teamspace("t2".into())));
        assert_eq!(open_operator("x in:\"Product d"), Some((Operator::In, "Product d".into(), 2)));
        assert_eq!(open_operator("x @sam"), Some((Operator::By, "sam".into(), 2)));
        assert_eq!(open_operator("in:\""), Some((Operator::In, String::new(), 0)));
    }

    #[test]
    fn offers_what_could_be_meant() {
        let labels = |operator, value: &str| {
            suggest(operator, value, &ctx()).into_iter().map(|s| s.label).collect::<Vec<_>>()
        };
        assert_eq!(labels(Operator::By, ""), ["Me (Ada Moss)", "Sam Rivers"]);
        assert_eq!(labels(Operator::In, "pr"), ["Private", "Product design"]);
        assert_eq!(labels(Operator::Edited, "2026-10-01"), ["Since 2026-10-01"]);
        assert_eq!(suggest_names("ty")[0].token, "type:");
        assert!(suggest_names("t").is_empty());
        assert_eq!(open_word("find ty"), Some(("ty", 5)));
        assert_eq!(open_word("find "), None);
    }

    #[test]
    fn after_and_before_make_one_range() {
        let (_, filters, _) =
            apply("after:2026-10-01 before:2026-11-01 ", &Filters::default(), &ctx()).unwrap();
        let label = label(&filters, Key::Edited, &ctx(), |_| String::new());
        assert_eq!(label, "Edited 2026-10-01 – 2026-10-31");
    }
}
