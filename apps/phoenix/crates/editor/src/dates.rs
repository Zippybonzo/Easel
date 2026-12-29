//! Dates as people type and read them, for mentions: "next friday", "in 3 days", "Tomorrow".
//! Follows apps/web/src/editor/natural-date.ts, so both apps understand the same words.

use jiff::civil::{Date, Weekday, date};
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp, ToSpan, ZonedDateTime};

const WEEKDAYS: [&str; 7] =
    ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const REMINDER_HOUR: i8 = 9;
pub(crate) const REMINDER_HINT: &str = "Add a day, like friday, next week or in 3 days";

pub(crate) fn today() -> Date {
    ZonedDateTime::now().date()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Suggestion {
    pub title: String,
    pub date: Date,
    /// When to remind, as stored: a UTC instant, or nothing.
    pub reminder: String,
}

pub(crate) fn iso(day: Date) -> String {
    day.strftime("%Y-%m-%d").to_string()
}

pub(crate) fn from_iso(value: &str) -> Option<Date> {
    value.get(..10)?.parse().ok()
}

pub(crate) fn long(day: Date) -> String {
    format!("{} {}, {}", MONTHS[day.month() as usize - 1], day.day(), day.year())
}

/// How a mentioned day reads in the page.
pub(crate) fn short(value: &str, today: Date) -> String {
    let Some(day) = from_iso(value) else {
        return "Invalid date".into();
    };
    let month = &MONTHS[day.month() as usize - 1][..3];
    match today.until(day).map_or(i32::MAX, |span| span.get_days()) {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        _ if day.year() == today.year() => format!("{month} {}", day.day()),
        _ => format!("{month} {}, {}", day.day(), day.year()),
    }
}

fn clock(hour: i8, minute: i8) -> String {
    let twelve = if hour % 12 == 0 { 12 } else { hour % 12 };
    format!("{twelve}:{minute:02} {}", if hour >= 12 { "PM" } else { "AM" })
}

pub(crate) fn reminder_time(stored: &str) -> Option<String> {
    let (hour, minute) = reminder_clock(stored)?;
    Some(clock(hour, minute))
}

/// The hour and minute of a reminder, by this computer's clock.
pub(crate) fn reminder_clock(stored: &str) -> Option<(i8, i8)> {
    let at = stored.parse::<Timestamp>().ok()?.to_zoned_datetime(TimeZone::system());
    Some((at.hour(), at.minute()))
}

/// The instant to remind at on a day, in this computer's time zone.
pub(crate) fn reminder_at(day: Date, hour: i8, minute: i8) -> String {
    let at = day.at(hour, minute, 0, 0).to_zoned_datetime(TimeZone::system());
    at.map(|at| at.timestamp().strftime("%Y-%m-%dT%H:%M:%S.000Z").to_string()).unwrap_or_default()
}

pub(crate) fn usual_reminder(day: Date) -> String {
    reminder_at(day, REMINDER_HOUR, 0)
}

fn starting_with(list: &[&str], word: &str) -> Option<i8> {
    let word = word.trim_end_matches('.');
    let fits = |name: &&str| name.to_lowercase().starts_with(word);
    (word.len() >= 3).then(|| list.iter().position(|name| fits(&name)))?.map(|i| i as i8)
}

fn in_next_week(today: Date, weekday: i8) -> Option<Date> {
    let since_monday = today.weekday().to_monday_zero_offset();
    today.checked_add((7 - since_monday + weekday).days()).ok()
}

fn span(amount: &str, unit: &str) -> Option<Span> {
    let amount: i64 = amount.parse().ok().filter(|_| amount.len() <= 3)?;
    Some(match unit.trim_end_matches('s') {
        "day" => amount.days(),
        "week" => amount.weeks(),
        "month" => amount.months(),
        "year" => amount.years(),
        _ => return None,
    })
}

/// "3rd" or "3".
fn day_number(word: &str) -> Option<i8> {
    let digits = word.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let suffix = &word[digits.len()..];
    (digits.len() <= 2 && matches!(suffix, "" | "st" | "nd" | "rd" | "th"))
        .then(|| digits.parse().ok())?
}

pub(crate) fn parse(input: &str, today: Date) -> Option<Date> {
    let text = input.to_lowercase().replace(',', " ");
    let words: Vec<&str> = text.split_whitespace().collect();
    let add = |span: Span| today.checked_add(span).ok();
    match words.as_slice() {
        ["today" | "now" | "tod"] => Some(today),
        ["tomorrow" | "tmr" | "tom"] => add(1.day()),
        ["yesterday"] => add(-1.day()),
        ["next", "week"] => in_next_week(today, 0),
        ["next", "month"] => today.first_of_month().checked_add(1.month()).ok(),
        ["next", "year"] => Some(date(today.year() + 1, 1, 1)),
        ["in", amount, unit] => add(span(amount, unit)?),
        [amount, unit, "ago"] => add(-span(amount, unit)?),
        [which @ ("next" | "this" | "last"), name] => {
            let weekday = starting_with(&WEEKDAYS, name)?;
            let ahead = (weekday - today.weekday().to_monday_zero_offset()).rem_euclid(7);
            match *which {
                "next" => in_next_week(today, weekday),
                "this" => add(ahead.days()),
                _ => add(if ahead == 0 { -7 } else { ahead - 7 }.days()),
            }
        }
        [one] => match starting_with(&WEEKDAYS, one) {
            Some(weekday) => {
                let ahead = (weekday - today.weekday().to_monday_zero_offset()).rem_euclid(7);
                add(if ahead == 0 { 7 } else { ahead }.days())
            }
            None => numeric(one),
        },
        [a, b, rest @ ..] if rest.len() <= 1 => {
            let year = match rest.first() {
                Some(year) if year.len() == 4 => Some(year.parse().ok()?),
                Some(_) => return None,
                None => None,
            };
            let (day, month) = match (day_number(a), day_number(b)) {
                (Some(day), None) => (day, starting_with(&MONTHS, b)? + 1),
                (None, Some(day)) => (day, starting_with(&MONTHS, a)? + 1),
                (Some(day), Some(month)) if year.is_some() => (day, month),
                _ => return None,
            };
            let day = Date::new(year.unwrap_or(today.year()), month, day).ok()?;
            if year.is_none() && day < today {
                return Date::new(today.year() + 1, month, day.day()).ok();
            }
            Some(day)
        }
        _ => None,
    }
}

/// `2026-12-03`, `3/12/2026`, `3.12.2026`.
fn numeric(word: &str) -> Option<Date> {
    let parts: Vec<&str> = word.split(['/', '.', '-']).collect();
    let [a, b, c] = parts.as_slice() else {
        return None;
    };
    let small = |part: &str| part.parse::<i8>().ok().filter(|_| part.len() <= 2);
    if a.len() == 4 {
        return Date::new(a.parse().ok()?, small(b)?, small(c)?).ok();
    }
    (c.len() == 4).then(|| Date::new(c.parse().ok()?, small(b)?, small(a)?).ok())?
}

/// "9", "9:30", "9pm".
fn time(text: &str) -> Option<(i8, i8)> {
    let digits = text.trim_end_matches(|c: char| c.is_ascii_alphabetic() || c == ' ');
    let suffix = text[digits.len()..].trim();
    let (hour, minute) = match digits.split_once(':') {
        Some((hour, minute)) if minute.len() == 2 => (hour, minute.parse().ok()?),
        Some(_) => return None,
        None => (digits, 0),
    };
    let mut hour: i8 = hour.parse().ok()?;
    match suffix {
        "" => {}
        "am" | "pm" | "a" | "p" if (1..=12).contains(&hour) => {
            hour = hour % 12 + if suffix.starts_with('p') { 12 } else { 0 };
        }
        _ => return None,
    }
    ((0..24).contains(&hour) && (0..60).contains(&minute)).then_some((hour, minute))
}

/// "friday at 5pm" as "friday" and the time.
fn split_time(text: &str) -> (&str, Option<(i8, i8)>) {
    let text = text.trim();
    if let Some((rest, at)) = text.rsplit_once(" at ").or(text.strip_prefix("at ").map(|t| ("", t)))
    {
        return time(at).map_or((text, None), |time| (rest.trim(), Some(time)));
    }
    let says_so = |word: &str| word.contains([':', 'a', 'p', 'm']);
    let (rest, last) = text.rsplit_once(' ').unwrap_or(("", text));
    if matches!(last, "am" | "pm") {
        let (rest, hour) = rest.rsplit_once(' ').unwrap_or(("", rest));
        return time(&format!("{hour}{last}")).map_or((text, None), |time| (rest, Some(time)));
    }
    if last.starts_with(|c: char| c.is_ascii_digit())
        && says_so(last)
        && let Some(time) = time(last)
    {
        return (rest, Some(time));
    }
    (text, None)
}

fn remind(query: &str) -> Option<&str> {
    let rest = query.strip_prefix("remind")?;
    let rest = rest.trim_start().strip_prefix("me").unwrap_or(rest);
    (rest.is_empty() || rest.starts_with(' ')).then_some(rest.trim())
}

/// Whether to keep the menu open on a reminder that has no day yet.
pub(crate) fn wants_day(query: &str) -> bool {
    query.trim().to_lowercase().starts_with("remind")
}

pub(crate) fn suggestions(query: &str, today: Date) -> Vec<Suggestion> {
    let text = query.trim().to_lowercase();
    let tomorrow = today.tomorrow().unwrap_or(today);
    let plain = |title: &str, date: Date| Suggestion {
        title: title.into(),
        date,
        reminder: String::new(),
    };
    if let Some(rest) = remind(&text) {
        let (day, time) = split_time(rest);
        let Some(date) = (if day.is_empty() { Some(today) } else { parse(day, today) }) else {
            return Vec::new();
        };
        let (hour, minute) = time.unwrap_or((REMINDER_HOUR, 0));
        let day = if day.is_empty() { "today" } else { day };
        let title = format!("Remind me {day} {}", clock(hour, minute));
        return vec![Suggestion { title, date, reminder: reminder_at(date, hour, minute) }];
    }
    if text.is_empty() {
        let reminder = usual_reminder(tomorrow);
        return vec![
            plain("Today", today),
            plain("Tomorrow", tomorrow),
            Suggestion { reminder, ..plain("Remind me tomorrow 9:00 AM", tomorrow) },
        ];
    }
    let presets = [
        ("Today", Some(today)),
        ("Tomorrow", Some(tomorrow)),
        ("Yesterday", today.yesterday().ok()),
        ("Next Monday", in_next_week(today, Weekday::Monday.to_monday_zero_offset())),
    ];
    let mut out: Vec<Suggestion> = (presets.iter())
        .filter(|(title, _)| text.len() >= 2 && title.to_lowercase().starts_with(&text))
        .filter_map(|(title, date)| Some(plain(title, (*date)?)))
        .collect();
    if let Some(day) = parse(&text, today).filter(|day| out.iter().all(|s| s.date != *day)) {
        out.insert(0, plain(&long(day), day));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // A Tuesday.
    const NOW: Date = date(2026, 12, 29);

    #[test]
    fn understands_the_words_the_web_app_does() {
        for (text, want) in [
            ("today", "2026-12-29"),
            ("tmr", "2026-12-30"),
            ("friday", "2027-01-01"),
            ("tuesday", "2027-01-05"),
            ("this tuesday", "2026-12-29"),
            ("next fri", "2027-01-08"),
            ("last monday", "2026-12-28"),
            ("next week", "2027-01-04"),
            ("next month", "2027-01-01"),
            ("in 3 days", "2027-01-01"),
            ("in 2 months", "2027-02-28"),
            ("1 week ago", "2026-12-22"),
            ("jan 3", "2027-01-03"),
            ("3rd january 2030", "2030-01-03"),
            ("December 30, 2026", "2026-12-30"),
            ("3/12/2026", "2026-12-03"),
            ("2026-02-03", "2026-02-03"),
        ] {
            assert_eq!(parse(text, NOW).map(iso).as_deref(), Some(want), "{text}");
        }
        for text in ["", "fr", "next", "in 3", "feb 30", "hello", "31 31 2026"] {
            assert_eq!(parse(text, NOW), None, "{text}");
        }
    }

    #[test]
    fn suggests_dates_and_reminders() {
        let titles = |query: &str| {
            suggestions(query, NOW).into_iter().map(|s| s.title).collect::<Vec<_>>()
        };
        assert_eq!(titles(""), ["Today", "Tomorrow", "Remind me tomorrow 9:00 AM"]);
        assert_eq!(titles("to"), ["Today", "Tomorrow"]);
        assert_eq!(titles("tom"), ["Tomorrow"]);
        assert_eq!(titles("remind me friday at 5pm"), ["Remind me friday 5:00 PM"]);
        assert_eq!(titles("remind jan 3 10:30"), ["Remind me jan 3 10:30 AM"]);
        assert_eq!(titles("remind me"), ["Remind me today 9:00 AM"]);
        assert!(titles("remind me next").is_empty() && wants_day("remind me next"));
        assert!(titles("ada").is_empty());
    }

    #[test]
    fn reads_the_way_the_web_app_shows_it() {
        for (value, want) in [
            ("2026-12-29", "Today"),
            ("2026-12-30", "Tomorrow"),
            ("2026-12-28", "Yesterday"),
            ("2026-01-05", "Jan 5"),
            ("2027-01-03T00:00", "Jan 3, 2027"),
            ("soon", "Invalid date"),
        ] {
            assert_eq!(short(value, NOW), want);
        }
        assert_eq!(long(NOW), "December 29, 2026");
    }
}
