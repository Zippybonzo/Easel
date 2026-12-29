//! What quick find lists, in order (quick-find/sections.tsx). Each page is listed once, in the
//! first group that has it.

use crate::data::{Hit, HomeItem, Person, Start};
use crate::filters::{Filters, Sort, Where};
use crate::matching::{self, day_heading, rank, rank_command, short_time};
use crate::syntax::{self, Context, Operator, Suggestion};
use gpui_kit::SharedString;
use jiff::ZonedDateTime;
use phoenix_model::PageIcon;
use phoenix_ui::IconName;
use std::collections::HashSet;
use std::ops::Range;
use std::sync::Arc;

pub struct Command {
    pub id: &'static str,
    pub title: &'static str,
    /// Other words it's found by: "dark" finds the theme switch.
    pub words: &'static [&'static str],
    pub icon: IconName,
    pub keys: Option<&'static str>,
}

/// A page, ready to draw.
#[derive(Clone)]
pub struct PageRow {
    pub id: Arc<str>,
    pub title: SharedString,
    /// Untitled: either its first line stands in, or it says so. Both are muted.
    pub muted: bool,
    pub bold: Vec<Range<usize>>,
    pub icon: Option<PageIcon>,
    pub kind: Arc<str>,
    pub crumb: SharedString,
    pub time: SharedString,
    /// Only when the title isn't what matched.
    pub snippet: Option<(SharedString, Vec<Range<usize>>)>,
    /// It was already here, so it won't be replaced by what's coming.
    pub local: bool,
}

#[derive(Clone)]
pub struct Simple {
    pub icon: IconName,
    pub title: SharedString,
    pub bold: Vec<Range<usize>>,
    pub detail: SharedString,
    pub keys: Option<&'static str>,
}

#[derive(Clone)]
pub enum Entry {
    Page(PageRow),
    Command(&'static str, Simple),
    Suggestion(Suggestion, Option<Person>),
    Saved(SharedString),
    AllCommands,
    Create(SharedString, SharedString),
    SeeAll,
}

impl Entry {
    /// The same thing keeps its name as the list around it changes.
    pub fn key(&self) -> String {
        match self {
            Self::Page(page) => format!("page:{}", page.id),
            Self::Command(id, _) => format!("command:{id}"),
            Self::Suggestion(suggestion, _) => format!("suggestion:{}", suggestion.token),
            Self::Saved(text) => format!("saved:{text}"),
            Self::AllCommands => "action:commands".into(),
            Self::Create(..) => "action:create".into(),
            Self::SeeAll => "action:all".into(),
        }
    }
}

pub struct Section {
    pub heading: Option<SharedString>,
    pub entries: Vec<Entry>,
    /// Answers to the last search, while the next is on its way.
    pub old: bool,
}

/// What it knows and what's been typed.
pub struct State<'a> {
    pub input: &'a str,
    pub filters: &'a Filters,
    pub ctx: &'a Context,
    pub start: Option<&'a Start>,
    pub searches: &'a [String],
    pub hits: &'a [Hit],
    /// `hits` answer what's typed now.
    pub current: bool,
    pub commands: &'a [Command],
    pub now: &'a ZonedDateTime,
}

/// The words to search for, with any operator still being typed taken off.
pub fn words(input: &str) -> &str {
    if input.starts_with('>') {
        return "";
    }
    syntax::open_operator(input).map_or(input, |(_, _, start)| &input[..start]).trim()
}

struct Pages<'a> {
    state: &'a State<'a>,
    seen: HashSet<Arc<str>>,
}

impl Pages<'_> {
    fn take<'h>(
        &mut self,
        hits: impl IntoIterator<Item = &'h Hit>,
        query: &str,
        local: bool,
    ) -> Vec<Entry> {
        hits.into_iter()
            .filter(|hit| self.seen.insert(hit.page_id.clone()))
            .map(|hit| Entry::Page(row(hit, query, local, self.state)))
            .collect()
    }
}

fn row(hit: &Hit, query: &str, local: bool, state: &State) -> PageRow {
    let first = hit.first_line.as_deref().filter(|_| hit.title.is_empty());
    let title: SharedString = match first {
        Some(line) => line.to_string().into(),
        None if hit.title.is_empty() => "Untitled".into(),
        None => hit.title.clone().into(),
    };
    let bold = if first.is_some() { Vec::new() } else { matching::matches(&title, query) };
    let snippet = hit
        .snippet
        .as_deref()
        .filter(|text| !text.is_empty() && !query.is_empty() && bold.is_empty())
        .map(matching::snippet)
        .map(|(text, marks)| (text.into(), marks));
    let at = hit.last_edited_at.as_deref().or(hit.created_at.as_deref());
    PageRow {
        id: hit.page_id.clone(),
        title,
        muted: hit.title.is_empty(),
        bold,
        icon: hit.icon.clone(),
        kind: hit.kind.clone(),
        crumb: crumb(hit, state.ctx).into(),
        time: short_time(at, state.now).into(),
        snippet,
        local,
    }
}

/// Teamspace / first page above / … / parent.
pub fn crumb(hit: &Hit, ctx: &Context) -> String {
    let space = hit.teamspace_id.as_ref();
    let space = space.and_then(|id| ctx.spaces.iter().find(|space| space.id == *id));
    let names: Vec<&str> = hit
        .path
        .iter()
        .map(|step| step.first_line.as_deref().unwrap_or(&step.title))
        .map(|name| if name.is_empty() { "Untitled" } else { name })
        .collect();
    let mut out: Vec<&str> = space.map(|space| &*space.name).into_iter().collect();
    match names.as_slice() {
        [first, .., last] if names.len() > 2 => out.extend([*first, "…", *last]),
        names => out.extend(names),
    }
    out.join(" / ")
}

fn commands(state: &State, query: &str, most: usize) -> Vec<Entry> {
    let found =
        matching::best(state.commands, |command| rank_command(command.title, command.words, query));
    let entry = |command: &Command| {
        let simple = Simple {
            icon: command.icon,
            title: command.title.into(),
            bold: matching::matches(command.title, query),
            detail: SharedString::default(),
            keys: command.keys,
        };
        Entry::Command(command.id, simple)
    };
    found.into_iter().take(most).map(entry).collect()
}

fn suggestions(list: Vec<Suggestion>, ctx: &Context) -> Vec<Entry> {
    list.into_iter()
        .map(|suggestion| {
            let person = suggestion.person.as_ref();
            let person = person.and_then(|id| ctx.people.iter().find(|have| have.id == *id));
            Entry::Suggestion(suggestion, person.cloned())
        })
        .collect()
}

/// Where a new page goes: the teamspace being looked in, or Private.
pub fn new_page_place(
    filters: &Filters,
    ctx: &Context,
) -> (&'static str, Option<Arc<str>>, String) {
    match &filters.place {
        Some(Where::Teamspace(id)) => {
            let space = ctx.spaces.iter().find(|space| space.id == *id);
            let name = space.map_or("this teamspace", |space| &*space.name);
            ("teamspace", Some(id.clone()), name.into())
        }
        Some(Where::Within(id)) => {
            let title = ctx.here.as_ref().filter(|(here, _)| here == id).map(|(_, title)| title);
            let title = title.filter(|title| !title.is_empty());
            ("page", Some(id.clone()), title.map_or("this page".into(), ToString::to_string))
        }
        _ => ("workspace_private", None, "Private".into()),
    }
}

pub fn build(state: &State) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut add = |heading: Option<SharedString>, entries: Vec<Entry>, old: bool| {
        if !entries.is_empty() {
            out.push(Section { heading, entries, old });
        }
    };
    if let Some(typed) = state.input.strip_prefix('>') {
        add(Some("Commands".into()), commands(state, typed.trim(), usize::MAX), false);
        return out;
    }
    if let Some((operator, value, _)) = syntax::open_operator(state.input) {
        let found = syntax::suggest(operator, &value, state.ctx);
        let heading = found.first().map(|first| first.group.into());
        add(heading, suggestions(found, state.ctx), false);
        return out;
    }
    let mut pages = Pages { state, seen: HashSet::new() };
    let text = words(state.input);
    let filtering = state.filters.count() > 0;
    let old = !state.current;
    let here = state.ctx.here.as_ref().map(|(id, _)| id);

    if text.is_empty() && !filtering {
        if let Some(start) = state.start {
            // The page you just left is first, so ⌘K ↵ goes back to it.
            let elsewhere = |item: &&HomeItem| Some(&item.hit.page_id) != here;
            let recent: Vec<_> = start.recent.iter().filter(elsewhere).take(8).collect();
            for heading in ["Today", "Yesterday", "Past week", "Earlier"] {
                let that_day = recent.iter().filter(|item| {
                    let at = item.visited_at.as_deref().or(item.hit.last_edited_at.as_deref());
                    day_heading(at, state.now) == heading
                });
                let entries = pages.take(that_day.map(|item| &item.hit), "", false);
                add(Some(heading.into()), entries, false);
            }
            let favorites = start.favorites.iter().filter(elsewhere).map(|item| &item.hit);
            let mut favorites = pages.take(favorites, "", false);
            favorites.truncate(6);
            add(Some("Favourites".into()), favorites, false);
        }
        let saved = state.searches.iter().take(3).map(|text| Entry::Saved(text.clone().into()));
        add(Some("Recent searches".into()), saved.collect(), false);
        let few = ["new-page", "theme", "settings"];
        let mut entries: Vec<_> = commands(state, "", usize::MAX)
            .into_iter()
            .filter(|entry| matches!(entry, Entry::Command(id, _) if few.contains(id)))
            .collect();
        entries.push(Entry::AllCommands);
        add(Some("Commands".into()), entries, false);
        return out;
    }

    let here_already = state.start.map(Start::all).unwrap_or_default();
    let mut here_already: Vec<_> = here_already
        .into_iter()
        .filter(|item| state.filters.lets_through(item, state.now))
        .collect();

    if text.is_empty() {
        let mut some = false;
        if state.filters.sort == Sort::Best {
            here_already.retain(|item| item.visited_at.is_some());
            let recent = pages.take(here_already.iter().take(5).map(|item| &item.hit), "", true);
            some = !recent.is_empty();
            add(Some("Recent".into()), recent, false);
        }
        let heading = match state.filters.sort {
            Sort::Created => "Newest first",
            _ if some => "More matches",
            _ => "Recently edited",
        };
        add(Some(heading.into()), pages.take(state.hits, "", false), old);
        return out;
    }

    let exact = || state.hits.iter().filter(|hit| !hit.similar);
    let found = if filtering { Vec::new() } else { commands(state, text, 3) };
    if state.filters.sort == Sort::Best {
        let near = matching::best(&here_already, |item| {
            let title = if item.hit.title.is_empty() { "Untitled" } else { &item.hit.title };
            rank(title, text)
        });
        let mut best = pages.take(near.iter().take(5).map(|item| &item.hit), text, true);
        let quick = !best.is_empty();
        best.extend(pages.take(
            exact().filter(|hit| rank(&hit.title, text).is_some()),
            text,
            false,
        ));
        let some = !best.is_empty();
        add(Some("Best matches".into()), best, old && !quick);
        add(Some("Commands".into()), found, false);
        let heading = if some { "In page content" } else { "Pages" };
        add(Some(heading.into()), pages.take(exact(), text, false), old);
    } else {
        let edited = state.filters.sort == Sort::Edited;
        let heading = if edited { "Last edited first" } else { "Newest first" };
        add(Some(heading.into()), pages.take(exact(), text, false), old);
        add(Some("Commands".into()), found, false);
    }
    let similar = pages.take(state.hits.iter().filter(|hit| hit.similar), "", false);
    add(Some("Similar titles".into()), similar, old);
    if let Some((word, _)) = syntax::open_word(state.input) {
        let names = suggestions(syntax::suggest_names(word), state.ctx);
        add(Some("Filters".into()), names, false);
    }
    let place = new_page_place(state.filters, state.ctx).2;
    let mut last = vec![Entry::Create(text.to_string().into(), format!("in {place}").into())];
    if !state.hits.is_empty() {
        last.push(Entry::SeeAll);
    }
    add(None, last, false);
    out
}

/// What the operator list says about one of them.
pub fn suggestion_row(suggestion: &Suggestion) -> Simple {
    let help = syntax::HELP.iter().find(|help| help.key == suggestion.token);
    let operator = matches!(suggestion.does, syntax::Does::Complete(_));
    Simple {
        icon: if operator { "Filter" } else { "CornerDownRight" },
        title: suggestion.label.clone().into(),
        bold: Vec::new(),
        detail: match help.filter(|_| operator) {
            Some(help) => help.means.into(),
            None => suggestion.token.clone().into(),
        },
        keys: None,
    }
}

/// So the list knows whether an operator is open without asking what it is.
pub fn open_operator(input: &str) -> Option<(Operator, String, usize)> {
    syntax::open_operator(input)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(id: &str, title: &str) -> Hit {
        Hit { page_id: id.into(), title: title.into(), ..Hit::default() }
    }

    fn visited(id: &str, title: &str, at: &str) -> HomeItem {
        HomeItem { hit: hit(id, title), visited_at: Some(at.into()), ..HomeItem::default() }
    }

    const COMMANDS: [Command; 2] = [
        Command { id: "new-page", title: "New page", words: &["create"], icon: "Plus", keys: None },
        Command { id: "home", title: "Go to Home", words: &["start"], icon: "Home", keys: None },
    ];

    fn listed(input: &str, hits: &[Hit], filters: Filters) -> Vec<(String, Vec<String>)> {
        let start = Start {
            recent: vec![
                visited("here", "Roadmap", "2026-12-29T10:00:00Z"),
                visited("a", "Road trip", "2026-12-29T09:00:00Z"),
                visited("b", "Budget", "2026-12-28T09:00:00Z"),
            ],
            favorites: vec![HomeItem { hit: hit("b", "Budget"), ..HomeItem::default() }],
        };
        let state = State {
            input,
            filters: &filters,
            ctx: &Context { here: Some(("here".into(), "Roadmap".into())), ..Context::default() },
            start: Some(&start),
            searches: &["plans".into()],
            hits,
            current: true,
            commands: &COMMANDS,
            now: &"2026-12-29T15:00:00[UTC]".parse().unwrap(),
        };
        build(&state)
            .into_iter()
            .map(|section| {
                let heading = section.heading.map(|text| text.to_string()).unwrap_or_default();
                (heading, section.entries.iter().map(Entry::key).collect())
            })
            .collect()
    }

    fn is(section: &(String, Vec<String>), heading: &str, keys: &[&str]) {
        assert_eq!(section.0, heading);
        assert_eq!(section.1, keys);
    }

    #[test]
    fn opens_on_where_you_were() {
        let list = listed("", &[], Filters::default());
        is(&list[0], "Today", &["page:a"]);
        is(&list[1], "Yesterday", &["page:b"]);
        is(&list[2], "Recent searches", &["saved:plans"]);
        is(&list[3], "Commands", &["command:new-page", "action:commands"]);
    }

    #[test]
    fn lists_each_page_once_and_the_best_first() {
        let mut close = hit("c", "Rode");
        close.similar = true;
        let hits = [hit("a", "Road trip"), hit("d", "Notes"), hit("e", "The road"), close];
        let list = listed("road", &hits, Filters::default());
        is(&list[0], "Best matches", &["page:here", "page:a", "page:e"]);
        is(&list[1], "In page content", &["page:d"]);
        is(&list[2], "Similar titles", &["page:c"]);
        is(&list[3], "", &["action:create", "action:all"]);
    }

    #[test]
    fn prefixes_change_what_it_lists() {
        is(&listed(">home", &[], Filters::default())[0], "Commands", &["command:home"]);
        is(&listed("x is:fav", &[], Filters::default())[0], "Is", &["suggestion:is:favorite"]);
        assert_eq!(words("plans in:gen"), "plans");
        assert_eq!(words("> home"), "");
    }

    #[test]
    fn filters_alone_browse() {
        let filters = Filters { title_only: true, ..Filters::default() };
        let list = listed("", &[hit("z", "Zoo")], filters);
        is(&list[0], "Recent", &["page:here", "page:a", "page:b"]);
        is(&list[1], "More matches", &["page:z"]);
    }
}
