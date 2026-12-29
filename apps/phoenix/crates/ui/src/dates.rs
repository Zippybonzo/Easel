//! Dates as people type and read them. The same rules as the web app's date fields
//! (`database/date-input.ts` and `editor/natural-date.ts`).

pub use jiff::civil::{Date, DateTime, Time};

use jiff::ToSpan;
use jiff::civil::date;

pub const MONTHS: [&str; 12] = [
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
pub const WEEKDAYS: [&str; 7] =
    ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/// The order someone writes the parts of a date in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DateOrder {
    #[default]
    DayFirst,
    MonthFirst,
    YearFirst,
}

/// How someone reads dates: from their settings, or a database property's own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DateStyle {
    pub order: DateOrder,
    pub twelve_hour: bool,
    /// 0 starts weeks on Sunday, 1 on Monday.
    pub week_start: i8,
}

impl Default for DateStyle {
    fn default() -> Self {
        Self { order: DateOrder::DayFirst, twelve_hour: false, week_start: 1 }
    }
}

impl DateStyle {
    /// What a date field asks for.
    pub fn date_hint(self) -> &'static str {
        match self.order {
            DateOrder::DayFirst => "DD/MM/YYYY",
            DateOrder::MonthFirst => "MM/DD/YYYY",
            DateOrder::YearFirst => "YYYY/MM/DD",
        }
    }

    pub fn time_hint(self) -> &'static str {
        if self.twelve_hour { "H:MM AM" } else { "HH:MM" }
    }

    /// The date in numbers, as a date field shows it.
    pub fn date(self, date: Date) -> String {
        let (y, m, d) = (date.year(), date.month(), date.day());
        match self.order {
            DateOrder::DayFirst => format!("{d:02}/{m:02}/{y}"),
            DateOrder::MonthFirst => format!("{m:02}/{d:02}/{y}"),
            DateOrder::YearFirst => format!("{y}/{m:02}/{d:02}"),
        }
    }

    pub fn time(self, time: Time) -> String {
        let (hour, minute) = (time.hour(), time.minute());
        if !self.twelve_hour {
            return format!("{hour:02}:{minute:02}");
        }
        let half = if hour < 12 { "AM" } else { "PM" };
        format!("{}:{minute:02} {half}", (hour + 11) % 12 + 1)
    }

    /// The day in words, with the year only when it isn't this one: "Friday, 20 November".
    pub fn describe(self, date: Date, today: Date) -> String {
        let (weekday, month) = (weekday(date), MONTHS[date.month() as usize - 1]);
        let (day, year) = (date.day(), date.year());
        match (self.order == DateOrder::MonthFirst, year == today.year()) {
            (true, true) => format!("{weekday}, {month} {day}"),
            (true, false) => format!("{weekday}, {month} {day}, {year}"),
            (false, true) => format!("{weekday}, {day} {month}"),
            (false, false) => format!("{weekday}, {day} {month} {year}"),
        }
    }
}

pub fn weekday(date: Date) -> &'static str {
    WEEKDAYS[date.weekday().to_sunday_zero_offset() as usize]
}

/// Today where this computer is.
pub fn today() -> Date {
    jiff::ZonedDateTime::now().date()
}

fn step(date: Date, days: i64) -> Date {
    date.saturating_add(days.days())
}

fn months(date: Date, count: i64) -> Date {
    date.saturating_add(count.months())
}

/// The day that typed text means: a full date in the reader's order, then a day and month, then
/// what people say ("fri", "tomorrow", "in 2 weeks", "dec 3").
pub fn parse_day(text: &str, order: DateOrder, today: Date) -> Option<Date> {
    let text = text.trim().to_lowercase().replace(',', " ");
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.is_empty() {
        return None;
    }
    numeric(&text, order, today).or_else(|| said(&words, today))
}

/// The same for the end of a range: words and yearless dates that would land before the start are
/// read from it, so a range doesn't run backwards by accident. A full date is taken as typed.
pub fn parse_day_after(
    text: &str,
    order: DateOrder,
    start: Option<Date>,
    today: Date,
) -> Option<Date> {
    let day = parse_day(text, order, today)?;
    let Some(start) = start.filter(|start| day < *start) else {
        return Some(day);
    };
    parse_day(text, order, start).filter(|day| *day >= start).or(Some(day))
}

/// Numbers with something between them.
fn numeric(text: &str, order: DateOrder, today: Date) -> Option<Date> {
    let parts: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || matches!(c, '/' | '.' | '-'))
        .filter(|part| !part.is_empty())
        .collect();
    let numbers: Vec<i16> = parts.iter().map(|part| part.parse().ok()).collect::<Option<_>>()?;
    let small = |ix: usize| parts[ix].len() <= 2;
    match *numbers.as_slice() {
        [y, m, d] if parts[0].len() == 4 && small(1) && small(2) => day(y, m, d),
        [a, b, y] if parts[2].len() == 4 && small(0) && small(1) => match order {
            DateOrder::MonthFirst => day(y, a, b),
            _ => day(y, b, a),
        },
        // The year ahead, as "dec 3" is.
        [a, b] if small(0) && small(1) && text.contains(['/', '.', '-']) => {
            let (m, d) = if order == DateOrder::DayFirst { (b, a) } else { (a, b) };
            let this_year = day(today.year(), m, d)?;
            if this_year < today { day(today.year() + 1, m, d) } else { Some(this_year) }
        }
        _ => None,
    }
}

fn day(y: i16, m: i16, d: i16) -> Option<Date> {
    Date::new(y, m.try_into().ok()?, d.try_into().ok()?).ok()
}

fn said(words: &[&str], today: Date) -> Option<Date> {
    match words {
        ["today" | "now" | "tod"] => return Some(today),
        ["tomorrow" | "tmr" | "tom"] => return Some(step(today, 1)),
        ["yesterday"] => return Some(step(today, -1)),
        ["next", "week"] => return Some(in_next_week(today, 1)),
        ["next", "month"] => return Some(months(today.first_of_month(), 1)),
        ["next", "year"] => return Some(date(today.year() + 1, 1, 1)),
        ["in", count, unit] => return away(count.parse().ok()?, unit, today),
        [count, unit, "ago"] => return away(-count.parse::<i64>().ok()?, unit, today),
        ["next", name] => return Some(in_next_week(today, weekday_index(name)?)),
        ["last", name] => {
            let back = (weekday_of(today) - weekday_index(name)?).rem_euclid(7);
            return Some(step(today, -if back == 0 { 7 } else { back }));
        }
        ["this", name] => {
            return Some(step(today, (weekday_index(name)? - weekday_of(today)).rem_euclid(7)));
        }
        [name] => {
            let ahead = (weekday_index(name)? - weekday_of(today)).rem_euclid(7);
            return Some(step(today, if ahead == 0 { 7 } else { ahead }));
        }
        _ => {}
    }
    let (first, second, year) = match words {
        [first, second] => (*first, *second, None),
        [first, second, year] if year.len() == 4 => (*first, *second, Some(year.parse().ok()?)),
        _ => return None,
    };
    let ordinal = |word: &str| -> Option<i16> {
        let digits = word.trim_end_matches(|c: char| c.is_ascii_alphabetic());
        let suffix = &word[digits.len()..];
        matches!(suffix, "" | "st" | "nd" | "rd" | "th").then(|| digits.parse().ok()).flatten()
    };
    let (d, m) = match (ordinal(first), ordinal(second)) {
        (Some(d), None) => (d, month_index(second)?),
        (None, Some(d)) => (d, month_index(first)?),
        _ => return None,
    };
    if let Some(year) = year {
        return day(year, m, d);
    }
    let this_year = day(today.year(), m, d)?;
    if this_year < today { day(today.year() + 1, m, d) } else { Some(this_year) }
}

fn weekday_of(date: Date) -> i64 {
    date.weekday().to_sunday_zero_offset().into()
}

fn in_next_week(today: Date, weekday: i64) -> Date {
    let monday = step(today, -((weekday_of(today) + 6) % 7));
    step(monday, 7 + (weekday + 6) % 7)
}

fn away(count: i64, unit: &str, today: Date) -> Option<Date> {
    if count.abs() > 999 {
        return None;
    }
    Some(match unit.trim_end_matches('s') {
        "day" => step(today, count),
        "week" => step(today, count * 7),
        "month" => months(today, count),
        "year" => months(today, count * 12),
        _ => return None,
    })
}

fn named(names: &[&str], word: &str) -> Option<usize> {
    let word = word.trim_end_matches('.');
    let starts = |name: &&str| name.to_lowercase().starts_with(word);
    (word.len() >= 3).then(|| names.iter().position(starts)).flatten()
}

fn weekday_index(word: &str) -> Option<i64> {
    named(&WEEKDAYS, word).map(|ix| ix as i64)
}

fn month_index(word: &str) -> Option<i16> {
    named(&MONTHS, word).map(|ix| ix as i16 + 1)
}

/// "9", "9:30", "9pm", "21:15".
pub fn parse_time(text: &str) -> Option<Time> {
    let text = text.trim().to_lowercase();
    let digits = text.trim_end_matches(|c: char| c.is_ascii_alphabetic() || c == ' ');
    let half = text[digits.len()..].trim();
    let (hour, minute) = digits.split_once(':').unwrap_or((digits, "00"));
    if hour.is_empty() || hour.len() > 2 || minute.len() != 2 {
        return None;
    }
    let (hour, minute): (i8, i8) = (hour.parse().ok()?, minute.parse().ok()?);
    let hour = match half {
        "" => hour,
        "a" | "am" | "p" | "pm" if !(1..=12).contains(&hour) => return None,
        "a" | "am" => hour % 12,
        "p" | "pm" => hour % 12 + 12,
        _ => return None,
    };
    Time::new(hour, minute, 0, 0).ok()
}

/// The six weeks a month is shown in.
pub(crate) fn weeks(month: Date, week_start: i8) -> impl Iterator<Item = Date> {
    let first = month.first_of_month();
    let lead = (weekday_of(first) - i64::from(week_start)).rem_euclid(7);
    (0..42).map(move |ix| step(first, ix - lead))
}

/// The month `count` away.
pub(crate) fn month_away(month: Date, count: i64) -> Date {
    months(month.first_of_month(), count)
}

pub(crate) fn days_between(from: Date, to: Date) -> i64 {
    from.until(to).map_or(0, |span| span.get_days().into())
}

pub(crate) fn days_after(date: Date, days: i64) -> Date {
    step(date, days)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Tuesday.
    const NOW: Date = date(2026, 12, 29);

    fn read(text: &str) -> Option<Date> {
        parse_day(text, DateOrder::DayFirst, NOW)
    }

    #[test]
    fn full_dates_follow_the_readers_order() {
        assert_eq!(read("3/12/2026"), Some(date(2026, 12, 3)));
        let american = parse_day("3/12/2026", DateOrder::MonthFirst, NOW);
        assert_eq!(american, Some(date(2026, 3, 12)));
        assert_eq!(read("2026-12-03"), Some(date(2026, 12, 3)));
        assert_eq!(read("31 12 2026"), Some(date(2026, 12, 31)));
        assert_eq!(read("31/02/2026"), None);
    }

    #[test]
    fn a_day_and_month_are_in_the_year_ahead() {
        assert_eq!(read("30/12"), Some(date(2026, 12, 30)));
        assert_eq!(read("3/1"), Some(date(2027, 1, 3)));
        assert_eq!(read("dec 3"), Some(date(2027, 12, 3)));
        assert_eq!(read("3rd January"), Some(date(2027, 1, 3)));
        assert_eq!(read("Jan 3, 2025"), Some(date(2025, 1, 3)));
        assert_eq!(read("29/2"), None);
    }

    #[test]
    fn dates_as_people_say_them() {
        assert_eq!(read("Tomorrow"), Some(date(2026, 12, 30)));
        assert_eq!(read("fri"), Some(date(2027, 1, 1)));
        assert_eq!(read("tuesday"), Some(date(2027, 1, 5)));
        assert_eq!(read("this tuesday"), Some(NOW));
        assert_eq!(read("last tue"), Some(date(2026, 12, 22)));
        assert_eq!(read("next monday"), Some(date(2027, 1, 4)));
        assert_eq!(read("next month"), Some(date(2027, 1, 1)));
        assert_eq!(read("in 2 weeks"), Some(date(2027, 1, 12)));
        assert_eq!(read("2 months ago"), Some(date(2026, 10, 29)));
        assert_eq!(read("soon"), None);
        assert_eq!(read(""), None);
    }

    #[test]
    fn an_end_is_read_from_its_start() {
        let start = Some(date(2027, 12, 1));
        let end = |text| parse_day_after(text, DateOrder::DayFirst, start, NOW);
        assert_eq!(end("5 dec"), Some(date(2027, 12, 5)));
        assert_eq!(end("1/1/2026"), Some(date(2026, 1, 1)));
    }

    #[test]
    fn times() {
        let at = |hour, minute| Time::new(hour, minute, 0, 0).ok();
        assert_eq!(parse_time("9"), at(9, 0));
        assert_eq!(parse_time("9:30 pm"), at(21, 30));
        assert_eq!(parse_time("12am"), at(0, 0));
        assert_eq!(parse_time("21:15"), at(21, 15));
        assert_eq!(parse_time("13pm"), None);
        assert_eq!(parse_time("24:00"), None);
        assert_eq!(parse_time("9:5"), None);
        let style = DateStyle { twelve_hour: true, ..Default::default() };
        assert_eq!(style.time(Time::midnight()), "12:00 AM");
    }

    #[test]
    fn a_month_is_six_whole_weeks() {
        let days: Vec<_> = weeks(date(2026, 12, 29), 1).collect();
        assert_eq!((days[0], days[41]), (date(2026, 11, 30), date(2027, 1, 10)));
        assert_eq!(weeks(date(2026, 12, 1), 0).next(), Some(date(2026, 11, 29)));
    }
}
