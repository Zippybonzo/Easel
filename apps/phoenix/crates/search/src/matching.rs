//! Finding things by name while the server's still looking (quick-find-match.ts).

use crate::filters::moment;
use jiff::ZonedDateTime;
use jiff::civil::Date;
use std::ops::Range;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Case and accents don't matter: "cafe" finds "Café".
pub fn fold(text: &str) -> String {
    text.nfd().filter(|c| !is_combining_mark(*c)).flat_map(char::to_lowercase).collect()
}

/// 0 when the title starts with the query, 1 when every word of it starts one in the title, 2
/// when they're all in there somewhere, and `None` when they aren't.
pub fn rank(title: &str, query: &str) -> Option<u8> {
    let (title, query) = (fold(title), fold(query.trim()));
    let mut words = query.split_whitespace().peekable();
    words.peek()?;
    if !words.clone().all(|word| title.contains(word)) {
        return None;
    }
    if title.starts_with(&query) {
        return Some(0);
    }
    let starts = |word: &str| {
        title.match_indices(word).any(|(at, _)| {
            title[..at].chars().next_back().is_none_or(|before| !before.is_alphanumeric())
        })
    };
    Some(if words.all(starts) { 1 } else { 2 })
}

/// The best first, keeping the order of equals.
pub fn best<T>(items: impl IntoIterator<Item = T>, rank: impl Fn(&T) -> Option<u8>) -> Vec<T> {
    let mut ranked: Vec<_> =
        items.into_iter().filter_map(|item| Some((rank(&item)?, item))).collect();
    ranked.sort_by_key(|(rank, _)| *rank);
    ranked.into_iter().map(|(_, item)| item).collect()
}

/// A name found beats one of its other words found.
pub fn rank_command(title: &str, words: &[&str], query: &str) -> Option<u8> {
    if query.trim().is_empty() {
        return Some(0);
    }
    rank(title, query)
        .or_else(|| rank(&format!("{title} {}", words.join(" ")), query).map(|rank| rank + 3))
}

/// Where the query's words are in `text`, for making them bold.
pub fn matches(text: &str, query: &str) -> Vec<Range<usize>> {
    let mut words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    words.sort_by_key(|word| std::cmp::Reverse(word.len()));
    words.dedup();
    let mut found = Vec::new();
    let mut at = 0;
    while at < text.len() {
        let rest = &text[at..];
        match words.iter().find_map(|word| starts_with(rest, word)) {
            Some(length) => {
                found.push(at..at + length);
                at += length;
            }
            None => at += rest.chars().next().map_or(1, char::len_utf8),
        }
    }
    found
}

/// How many bytes of `text` spell `word`, ignoring case.
fn starts_with(text: &str, word: &str) -> Option<usize> {
    let mut left = word;
    for (at, letter) in text.char_indices() {
        if left.is_empty() {
            return Some(at);
        }
        for small in letter.to_lowercase() {
            left = left.strip_prefix(small)?;
        }
    }
    left.is_empty().then_some(text.len())
}

/// A snippet's words, and where its `<mark>`s were.
pub fn snippet(html: &str) -> (String, Vec<Range<usize>>) {
    let (mut text, mut marks) = (String::new(), Vec::new());
    let mut from = None;
    let mut rest = html;
    while let Some(next) = rest.chars().next() {
        let tokens = [
            ("<mark>", ""),
            ("</mark>", ""),
            ("&amp;", "&"),
            ("&lt;", "<"),
            ("&gt;", ">"),
            ("&quot;", "\""),
            ("&#39;", "'"),
        ];
        if let Some((token, means)) = tokens.iter().find(|(token, _)| rest.starts_with(token)) {
            match *token {
                "<mark>" => from = Some(text.len()),
                "</mark>" => marks.extend(from.take().map(|from| from..text.len())),
                _ => text.push_str(means),
            }
            rest = &rest[token.len()..];
        } else {
            text.push(if next == '\n' { ' ' } else { next });
            rest = &rest[next.len_utf8()..];
        }
    }
    (text, marks)
}

const MONTHS: [&str; 12] =
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// When, in as few letters as it takes: now, 5m, 3h, 2d, then the date.
pub fn short_time(iso: Option<&str>, now: &ZonedDateTime) -> String {
    let Some(then) = iso.and_then(moment) else {
        return String::new();
    };
    let gap = now.timestamp().as_second() - then.as_second();
    let day = then.to_zoned_datetime(now.time_zone().clone()).date();
    match gap {
        ..60 => "now".into(),
        60..3600 => format!("{}m", gap / 60),
        3600..86_400 => format!("{}h", gap / 3600),
        _ if gap < 7 * 86_400 => format!("{}d", gap / 86_400),
        _ => {
            let short = format!("{} {}", MONTHS[day.month() as usize - 1], day.day());
            if day.year() == now.year() { short } else { format!("{short}, {}", day.year()) }
        }
    }
}

/// Which heading something from then goes under.
pub fn day_heading(iso: Option<&str>, now: &ZonedDateTime) -> &'static str {
    let then = iso.and_then(moment);
    let day = then.map_or(Date::MIN, |then| then.to_zoned_datetime(now.time_zone().clone()).date());
    match (now.date() - day).get_days() {
        ..=0 => "Today",
        1 => "Yesterday",
        2..=6 => "Past week",
        _ => "Earlier",
    }
}

/// Searches worth offering again: newest first, each once.
pub fn remember(list: &[String], text: &str) -> Vec<String> {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return list.to_vec();
    }
    let key = fold(&clean);
    let others = list.iter().filter(|have| fold(have) != key).cloned();
    std::iter::once(clean).chain(others).take(5).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_the_way_people_type() {
        assert_eq!(rank("Café plans", "cafe"), Some(0));
        assert_eq!(rank("Q4 road map", "map ro"), Some(1));
        assert_eq!(rank("Roadmap", "map"), Some(2));
        assert_eq!(rank("Roadmap", "budget"), None);
        assert_eq!(rank("Roadmap", " "), None);
        let found = best(["Roadmap", "Map of teams", "Notes"], |title| rank(title, "map"));
        assert_eq!(found, ["Map of teams", "Roadmap"]);
        assert_eq!(rank_command("Settings", &["preferences"], "pref"), Some(4));
    }

    #[test]
    fn finds_what_to_make_bold() {
        assert_eq!(matches("Road map ROAD", "road"), [0..4, 9..13]);
        assert_eq!(matches("Été", "été").first(), Some(&(0..5)));
        assert!(matches("Notes", "").is_empty());
        let (text, marks) = snippet("a &lt;b&gt; <mark>c</mark> d");
        assert_eq!((text.as_str(), marks.as_slice()), ("a <b> c d", std::slice::from_ref(&(6..7))));
    }

    #[test]
    fn says_when_briefly() {
        let now: ZonedDateTime = "2026-12-29T15:00:00[UTC]".parse().unwrap();
        let short = |iso| short_time(Some(iso), &now);
        assert_eq!(short("2026-12-29T14:59:30Z"), "now");
        assert_eq!(short("2026-12-29 12:00:00"), "3h");
        assert_eq!(short("2026-12-01T12:00:00Z"), "Dec 1");
        assert_eq!(short("2025-10-04T12:00:00Z"), "Oct 4, 2025");
        assert_eq!(day_heading(Some("2026-12-28T23:00:00Z"), &now), "Yesterday");
        assert_eq!(day_heading(Some("2026-11-28T23:00:00Z"), &now), "Earlier");
        assert_eq!(day_heading(None, &now), "Earlier");
    }

    #[test]
    fn remembers_each_search_once() {
        let list = remember(&["Budget".into(), "Roadmap".into()], " roadmap ");
        assert_eq!(list, ["roadmap", "Budget"]);
    }
}
