//! The menus that follow what's being typed: `/` for blocks, `@` for people, pages and dates,
//! `[[` for pages and `:` for emoji.

use crate::act::Act;
use crate::catalog;
use crate::dates;
use crate::editor::{Editor, TITLE};
use crate::float::Place;
use crate::host::{PageHit, People, Person};
use crate::popup::{Badge, Entry, Menu};
use gpui_kit::{AsyncApp, Context, SharedString, Task};
use phoenix_doc::{BlockId, Props};
use phoenix_ui::every_emoji;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

/// How many characters to go on for with nothing found before taking the hint.
const MISSES: usize = 3;
/// How long to trust the list of people.
const FRESH: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Trigger {
    Slash,
    At,
    Pages,
    Emoji,
}

impl Trigger {
    pub fn text(self) -> &'static str {
        match self {
            Self::Slash => "/",
            Self::At => "@",
            Self::Pages => "[[",
            Self::Emoji => ":",
        }
    }
}

/// The open menu's place in the text.
pub(crate) struct Suggest {
    pub trigger: Trigger,
    pub block: BlockId,
    /// Where the trigger starts.
    pub start: usize,
    /// Asked for from the slash menu, so it shows before anything's typed.
    asked: bool,
    query: String,
    /// The last query with anything to show for it.
    found: usize,
    pages: Option<(String, Vec<PageHit>)>,
    looking: Task<()>,
}

#[derive(Default)]
pub(crate) struct Around {
    pub people: Option<(Instant, Rc<People>)>,
    /// Picked most recently, latest first.
    pub picked: Vec<Arc<str>>,
}

impl Editor {
    /// Opens a menu if what was just typed calls for one.
    pub(crate) fn maybe_suggest(&mut self, typed: &str, cx: &mut Context<Self>) {
        let Some(caret) = self.caret().filter(|caret| caret.block.as_ref() != TITLE) else {
            return;
        };
        let Some(block) = self.block(&caret.block).filter(|b| !b.kind.is_code()) else {
            return;
        };
        let before = &block.text.text[..caret.offset];
        let trigger = match typed {
            "/" => Trigger::Slash,
            "@" => Trigger::At,
            "[" if before.ends_with("[[") => Trigger::Pages,
            ":" if starts_emoji(before.strip_suffix(':').unwrap_or("")) => Trigger::Emoji,
            _ => return,
        };
        // A small editor isn't part of the workspace, so there's nothing to mention or link.
        if self.setup.compact.is_some() && !matches!(trigger, Trigger::Slash | Trigger::Emoji) {
            return;
        }
        let start = caret.offset - trigger.text().len();
        self.start_suggest(trigger, caret.block, start, false, cx);
    }

    pub(crate) fn start_suggest(
        &mut self,
        trigger: Trigger,
        block: BlockId,
        start: usize,
        asked: bool,
        cx: &mut Context<Self>,
    ) {
        self.close_popups(cx);
        self.suggest = Some(Suggest {
            trigger,
            block,
            start,
            asked,
            query: String::new(),
            found: 0,
            pages: None,
            looking: Task::ready(()),
        });
        if trigger == Trigger::At {
            self.fetch_people(cx);
        }
        self.look_up(cx);
        self.follow_suggest(cx);
    }

    /// Keeps the menu with what's typed, or closes it once the caret has moved on.
    pub(crate) fn follow_suggest(&mut self, cx: &mut Context<Self>) {
        let Some(suggest) = &self.suggest else {
            // The one that offers what a pasted link could be goes once the caret does.
            if self.menu.take().is_some() {
                cx.notify();
            }
            return;
        };
        let caret = self.caret().filter(|caret| caret.block == suggest.block && !self.has_range());
        let text = self.text_of(&suggest.block).unwrap_or_default().text;
        let from = suggest.start + suggest.trigger.text().len();
        let still = text.get(suggest.start..from) == Some(suggest.trigger.text());
        let query = caret.and_then(|caret| text.get(from..caret.offset));
        let Some(query) = query.filter(|query| still && !query.contains('\n')).map(str::to_string)
        else {
            return self.close_popups(cx);
        };
        let suggest = self.suggest.as_mut().unwrap();
        let place = Place::Text(suggest.block.clone(), suggest.start..suggest.start);
        let (trigger, asked) = (suggest.trigger, suggest.asked);
        if suggest.query != query {
            suggest.query = query.clone();
            self.look_up(cx);
        }
        let entries = self.suggestions(trigger, &query, cx);
        let suggest = self.suggest.as_mut().unwrap();
        let loading = suggest.trigger != Trigger::Slash
            && suggest.trigger != Trigger::Emoji
            && suggest.pages.is_none();
        if !entries.is_empty() || loading {
            suggest.found = query.len();
        } else if trigger == Trigger::Emoji || query.len() >= suggest.found + MISSES {
            return self.close_popups(cx);
        }
        // A colon is usually just a colon.
        if trigger == Trigger::Emoji && !asked && query.len() < 2 {
            self.menu = None;
            return;
        }
        let menu = self.menu.get_or_insert_with(|| {
            let (name, width, height) = match trigger {
                Trigger::Slash => ("Blocks", 324., 380.),
                Trigger::At | Trigger::Pages => ("Mention", 320., 300.),
                Trigger::Emoji => ("Emoji", 260., 264.),
            };
            let mut menu = Menu::new(name, place, width, height);
            menu.footer = trigger == Trigger::Slash;
            menu
        });
        menu.loading = loading;
        menu.refill(entries);
        cx.notify();
    }

    fn suggestions(&self, trigger: Trigger, query: &str, cx: &Context<Self>) -> Vec<Entry> {
        let pages = self.suggest.as_ref().and_then(|suggest| suggest.pages.as_ref());
        // What was found for the last query stands in until this one's back.
        let pages = pages.map_or(&[][..], |(_, pages)| pages);
        match trigger {
            Trigger::Slash => {
                let only = self.setup.compact.as_ref().map_or(&[][..], |compact| compact.blocks);
                catalog::find_among(query, only)
            }
            Trigger::Emoji => emoji(query),
            Trigger::Pages => {
                let group = if query.trim().is_empty() { "Recent" } else { "Pages" };
                let mut out: Vec<Entry> =
                    pages.iter().take(8).map(|hit| page_entry(hit).group(group)).collect();
                let title = query.trim();
                if !title.is_empty() {
                    let make = Act::NewPage(title.to_string().into());
                    out.push(
                        Entry::new(Badge::Icon("Plus"), format!("New “{title}” sub-page"), make)
                            .group("New"),
                    );
                }
                out
            }
            Trigger::At => self.at_entries(query, pages, cx),
        }
    }

    fn at_entries(&self, query: &str, pages: &[PageHit], cx: &Context<Self>) -> Vec<Entry> {
        let me = self.host.me(cx).unwrap_or_default();
        let nobody = Rc::new(People::default());
        let people = self.around.people.as_ref().map_or(&nobody, |(_, people)| people);
        let present = self.present_people();
        let mentioned = self.people_mentioned();
        let boost = |id: &Arc<str>| {
            let picked = self.around.picked.iter().position(|picked| picked == id);
            u32::from(present.contains(id)) * 16
                + u32::from(people.involved.contains(id) || mentioned.contains(id)) * 12
                + u32::from(people.shared_with.contains(id)) * 8
                + picked.map_or(0, |at| 10_u32.saturating_sub(at as u32 * 2))
        };
        let ranked = rank(&people.all, query, &me.id, boost);
        let by_word = ranked.iter().any(|(_, fit)| *fit == Fit::Word);
        let shown: Vec<&Person> = ranked.iter().take(6).map(|(person, _)| *person).collect();
        let people = shown.iter().map(|person| {
            let name = if person.name.trim().is_empty() { &person.username } else { &person.name };
            let twins =
                shown.iter().filter(|other| fold(&other.name) == fold(&person.name)).count();
            let twins = twins > 1 && !person.username.is_empty();
            let props = json!({ "kind": "user", "id": *person.id, "label": name.as_ref() });
            Entry::new(
                Badge::Person(name.clone(), person.picture.clone()),
                name.clone(),
                Act::mention(props, Some(person.id.clone()).filter(|id| *id != me.id)),
            )
            .hint(if twins { format!("@{}", person.username) } else { String::new() })
            .group("People")
        });
        let days = dates::suggestions(query, dates::today()).into_iter().map(|found| {
            let remind = !found.reminder.is_empty();
            let long = dates::long(found.date);
            let props = json!({
                "kind": "date",
                "date": dates::iso(found.date),
                "reminder": found.reminder,
                "remindUser": if remind { me.id.as_ref() } else { "" },
                "label": long,
            });
            let badge = Badge::Icon(if remind { "AlarmClock" } else { "CalendarDays" });
            Entry::new(badge, found.title.clone(), Act::mention(props, None))
                .hint(if found.title == long { String::new() } else { long })
                .group("Date")
        });
        let most = if query.trim().is_empty() { 3 } else { 6 };
        let links = pages.iter().take(most).map(|hit| page_entry(hit).group("Link to page"));
        // "@tomorrow" means the day, unless there's someone called that.
        let is_date = dates::parse(query, dates::today()).is_some() || dates::wants_day(query);
        let out: Vec<Entry> = if is_date && !by_word {
            days.chain(people).chain(links).collect()
        } else {
            people.chain(links).chain(days).collect()
        };
        if out.is_empty() && dates::wants_day(query) {
            let note = Entry::new(Badge::Nothing, dates::REMINDER_HINT, Act::Nothing);
            return vec![Entry { note: true, ..note }];
        }
        out
    }

    /// Finds pages for the query, a moment after the typing pauses.
    fn look_up(&mut self, cx: &mut Context<Self>) {
        let Some(suggest) = &mut self.suggest else {
            return;
        };
        if !matches!(suggest.trigger, Trigger::At | Trigger::Pages) {
            return;
        }
        let query = suggest.query.trim().to_string();
        let first = suggest.pages.is_none();
        suggest.looking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            if !first {
                cx.background_executor().timer(Duration::from_millis(60)).await;
            }
            let pages = this.update(cx, |this, cx| this.host.clone().find_pages(&query, 8, cx));
            let Ok(pages) = pages else {
                return;
            };
            let pages = pages.await;
            let _ = this.update(cx, |this, cx| {
                if let Some(suggest) = &mut this.suggest {
                    suggest.pages = Some((query, pages));
                    this.follow_suggest(cx);
                }
            });
        });
    }

    fn fetch_people(&mut self, cx: &mut Context<Self>) {
        if self.around.people.as_ref().is_some_and(|(at, _)| at.elapsed() < FRESH) {
            return;
        }
        let people = self.host.clone().people(cx);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let people = people.await;
            let _ = this.update(cx, |this, cx| {
                this.around.people = Some((Instant::now(), Rc::new(people)));
                this.follow_suggest(cx);
            });
        })
        .detach();
    }

    fn people_mentioned(&self) -> HashSet<Arc<str>> {
        let mut out = HashSet::new();
        self.each_atom(&mut |atom| {
            if atom.props.str("kind") == "user" {
                out.insert(atom.props.str("id").into());
            }
        });
        out
    }
}

pub(crate) fn page_entry(hit: &PageHit) -> Entry {
    let title: SharedString =
        if hit.title.trim().is_empty() { "Untitled".into() } else { hit.title.clone() };
    let props = json!({ "kind": "page", "id": *hit.id, "label": title.as_ref() });
    let badge = Badge::Page(hit.icon.clone(), if hit.database { "Table2" } else { "FileText" });
    Entry::new(badge, title, Act::mention(props, None))
}

/// A mention's props, with those it doesn't use left blank as the web app does.
pub(crate) fn mention_props(own: Value) -> Props {
    let mut props = Props::default();
    for name in ["id", "label", "date", "reminder", "remindUser", "url"] {
        props.0.insert(name.into(), json!(""));
    }
    if let Value::Object(own) = own {
        props.0.extend(own);
    }
    props
}

fn starts_emoji(before: &str) -> bool {
    before.chars().next_back().is_none_or(|c| c.is_whitespace() || "([{\"'".contains(c))
}

const POPULAR: [&str; 16] = [
    "+1",
    "heart",
    "smile",
    "joy",
    "tada",
    "fire",
    "rocket",
    "eyes",
    "white_check_mark",
    "sparkles",
    "bulb",
    "warning",
    "pushpin",
    "memo",
    "calendar",
    "star",
];

fn emoji(query: &str) -> Vec<Entry> {
    let query = query.to_lowercase();
    let id_of = |words: &'static str| words.split(' ').next().unwrap_or(words);
    let entry = |(emoji, words): (&'static str, &'static str)| {
        let label = format!(":{}:", id_of(words));
        Entry::new(Badge::Emoji(emoji.into()), label, Act::Text(emoji.into())).group("Emoji")
    };
    if query.is_empty() {
        let find = |id: &&str| every_emoji().find(|(_, words)| id_of(words) == *id);
        let popular = POPULAR.iter().filter_map(find);
        return popular.map(entry).collect();
    }
    if !query.bytes().all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b)) {
        return Vec::new();
    }
    let mut found: Vec<_> = every_emoji()
        .filter_map(|emoji| {
            let id = id_of(emoji.1);
            let words = || emoji.1.split([' ', '-', '_']);
            let score = if id == query {
                0
            } else if id.starts_with(&query) {
                1
            } else if words().any(|word| word == query) {
                2
            } else if words().any(|word| word.starts_with(&query)) {
                3
            } else if id.contains(&query) {
                4
            } else {
                return None;
            };
            Some((score, emoji))
        })
        .collect();
    found.sort_by_key(|(score, _)| *score);
    found.into_iter().take(40).map(|(_, emoji)| entry(emoji)).collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Fit {
    Word,
    Within,
}

/// Without accents or capitals: "Zoë" is found by "zoe".
fn fold(text: &str) -> String {
    let marks = |c: &char| !unicode_normalization::char::is_combining_mark(*c);
    text.nfd().filter(marks).collect::<String>().to_lowercase()
}

fn fit(person: &Person, query: &str) -> Option<Fit> {
    let query = fold(query.trim().trim_start_matches('@'));
    if query.is_empty() {
        return Some(Fit::Word);
    }
    let split = |text: &str| -> Vec<String> {
        text.split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .map(str::to_string)
            .collect()
    };
    let (name, username) = (fold(&person.name), fold(&person.username));
    let own = [split(&name), split(&username)].concat();
    let typed = split(&query);
    if !typed.is_empty() && typed.iter().all(|t| own.iter().any(|word| word.starts_with(t))) {
        return Some(Fit::Word);
    }
    (name.contains(&query) || username.contains(&query)).then_some(Fit::Within)
}

/// Who's likeliest meant, best first. See apps/web/src/lib/rank-people.ts.
fn rank<'a>(
    people: &'a [Person],
    query: &str,
    me: &str,
    boost: impl Fn(&Arc<str>) -> u32,
) -> Vec<(&'a Person, Fit)> {
    let mut found: Vec<_> =
        people.iter().filter_map(|person| Some((person, fit(person, query)?))).collect();
    found.sort_by_key(|(person, fit)| {
        (person.id.as_ref() == me, *fit, std::cmp::Reverse(boost(&person.id)))
    });
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(id: &str, name: &str) -> Person {
        Person { id: id.into(), name: name.to_string().into(), ..Default::default() }
    }

    #[test]
    fn ranks_people_by_who_is_meant() {
        let people =
            [person("me", "Kim"), person("n", "Nikita"), person("k", "Kit"), person("z", "Zoë Ki")];
        let ids = |query: &str, near: &str| -> Vec<String> {
            let boost = |id: &Arc<str>| if id.as_ref() == near { 16 } else { 0 };
            rank(&people, query, "me", boost).iter().map(|(p, _)| p.id.to_string()).collect()
        };
        assert_eq!(ids("ki", ""), ["k", "z", "n", "me"]);
        assert_eq!(ids("ki", "z"), ["z", "k", "n", "me"]);
        assert_eq!(ids("zoe k", ""), ["z"]);
        assert!(ids("bob", "").is_empty());
    }

    #[test]
    fn finds_emoji() {
        assert_eq!(emoji("tada")[0].label, ":tada:");
        assert_eq!(emoji("").len(), POPULAR.len());
        assert!(emoji("congrat").iter().any(|entry| entry.label == ":tada:"));
        assert!(emoji("no way").is_empty());
        assert!(starts_emoji("") && starts_emoji("a (") && !starts_emoji("10"));
    }
}
