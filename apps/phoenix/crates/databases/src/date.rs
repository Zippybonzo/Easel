//! Dates in cells, as the web app reads and writes them (properties/date.ts).
//!
//! A date without a time is stored as midnight UTC and means that day everywhere. One with a time
//! is a moment, shown in the reader's own time zone.

use jiff::civil::{Date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde_json::Value;
use std::sync::{LazyLock, RwLock};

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

/// The order dates are written in where the reader lives, and their clock.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Habits {
    pub order: Order,
    pub twelve_hour: bool,
    /// 0 for Sunday, 1 for Monday.
    pub week_start: i8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Order {
    Dmy,
    Mdy,
    Ymd,
}

struct Reader {
    habits: Habits,
    zone: TimeZone,
}

static READER: LazyLock<RwLock<Reader>> = LazyLock::new(|| {
    RwLock::new(Reader {
        habits: Habits::of(&sys_locale::get_locale().unwrap_or_default()),
        zone: TimeZone::system(),
    })
});

/// Takes on what the person chose in Settings (`format` in `GET /api/me/prefs`).
pub fn follow(format: &Value) {
    let mut reader = READER.write().unwrap_or_else(|e| e.into_inner());
    match format["dateOrder"].as_str() {
        Some("dmy") => reader.habits.order = Order::Dmy,
        Some("mdy") => reader.habits.order = Order::Mdy,
        Some("ymd") => reader.habits.order = Order::Ymd,
        _ => {}
    }
    if let Some(clock) = format["clock"].as_str() {
        reader.habits.twelve_hour = clock == "12";
    }
    if let Some(day) = format["weekStart"].as_i64() {
        reader.habits.week_start = day as i8;
    }
    if let Some(zone) = format["timeZone"].as_str().and_then(|name| TimeZone::get(name).ok()) {
        reader.zone = zone;
    }
}

impl Habits {
    /// The reader's: what they chose in Settings, else their system's language and region.
    pub fn current() -> Self {
        READER.read().unwrap_or_else(|e| e.into_inner()).habits
    }

    pub fn of(locale: &str) -> Self {
        let mut parts = locale.split(['-', '_', '.']);
        let language = parts.next().unwrap_or("").to_ascii_lowercase();
        let region = parts.find(|p| p.len() == 2).unwrap_or("").to_ascii_uppercase();
        let american = region == "US" || (region.is_empty() && language == "en");
        let order = match (language.as_str(), region.as_str()) {
            _ if american => Order::Mdy,
            ("zh" | "ja" | "ko" | "hu" | "lt", _) | ("sv", _) | ("en", "CA" | "ZA") => Order::Ymd,
            _ => Order::Dmy,
        };
        const TWELVE: [&str; 10] = ["US", "CA", "AU", "NZ", "IN", "PH", "PK", "EG", "SA", "KR"];
        const SUNDAY: [&str; 18] = [
            "US", "CA", "MX", "BR", "JP", "KR", "TW", "HK", "IL", "PH", "IN", "ZA", "AU", "SA",
            "AR", "CO", "PE", "PK",
        ];
        let is = |list: &[&str]| american || list.contains(&region.as_str());
        Self {
            order,
            twelve_hour: is(&TWELVE) && (american || language != "fr"),
            week_start: if is(&SUNDAY) { 0 } else { 1 },
        }
    }
}

/// `2026-11-14T09:30:00.000Z`, or a day by itself.
pub fn parse_iso(text: &str) -> Option<Timestamp> {
    text.parse::<Timestamp>().ok().or_else(|| {
        let day: Date = text.get(..10)?.parse().ok()?;
        Some(day.to_zoned_datetime(TimeZone::UTC).ok()?.timestamp())
    })
}

/// As JavaScript writes one, which is how the server compares them.
pub fn iso(at: Timestamp) -> String {
    let t = at.to_zoned_datetime(TimeZone::UTC).datetime();
    format!(
        "{}T{:02}:{:02}:{:02}.{:03}Z",
        t.date(),
        t.hour(),
        t.minute(),
        t.second(),
        t.millisecond()
    )
}

pub fn iso_day(day: Date) -> String {
    format!("{day}T00:00:00.000Z")
}

pub fn here() -> TimeZone {
    READER.read().unwrap_or_else(|e| e.into_inner()).zone.clone()
}

/// The name to send the server, so its filters agree about what "today" is.
pub fn zone_name() -> String {
    here().iana_name().unwrap_or("UTC").to_string()
}

pub fn today() -> Date {
    Timestamp::now().to_zoned_datetime(here()).date()
}

/// The day a stored date falls on for the reader.
pub fn day_of(text: &str, has_time: bool) -> Option<Date> {
    let zone = if has_time { here() } else { TimeZone::UTC };
    Some(parse_iso(text)?.to_zoned_datetime(zone).date())
}

pub fn is_all_day(text: &str) -> bool {
    text.len() <= 10 || text.ends_with("T00:00:00.000Z")
}

/// `{ start, end, hasTime }` in the property's format. Empty when there's no date.
pub fn value(value: &Value, date_format: &str, time_format: &str, habits: Habits) -> String {
    let Some(start) = value["start"].as_str() else {
        return String::new();
    };
    let has_time = value["hasTime"].as_bool().unwrap_or(false);
    let one = |text: &str| moment(text, has_time, date_format, time_format, habits, today());
    match value["end"].as_str() {
        Some(end) => format!("{} → {}", one(start), one(end)),
        None => one(start),
    }
}

/// A date a formula or rollup made: it has a time unless it's exactly midnight UTC.
pub fn loose(text: &str, date_format: &str, time_format: &str, habits: Habits) -> String {
    moment(text, !is_all_day(text), date_format, time_format, habits, today())
}

pub fn moment(
    text: &str,
    has_time: bool,
    date_format: &str,
    time_format: &str,
    habits: Habits,
    today: Date,
) -> String {
    let Some(at) = parse_iso(text) else {
        return String::new();
    };
    let local = at.to_zoned_datetime(if has_time { here() } else { TimeZone::UTC }).datetime();
    let mut out = day(local.date(), date_format, habits, today);
    if has_time {
        out.push(' ');
        out.push_str(&clock(local, time_format, habits));
    }
    out
}

pub fn clock(at: DateTime, time_format: &str, habits: Habits) -> String {
    let (hour, minute) = (at.hour(), at.minute());
    if time_format == "12" || (time_format != "24" && habits.twelve_hour) {
        let half = if hour < 12 { "AM" } else { "PM" };
        format!("{}:{minute:02} {half}", (hour + 11) % 12 + 1)
    } else {
        format!("{hour:02}:{minute:02}")
    }
}

pub fn day(day: Date, format: &str, habits: Habits, today: Date) -> String {
    let (y, m, d) = (day.year(), day.month(), day.day());
    let month = MONTHS[m as usize - 1];
    match format {
        "month_day_year" => format!("{m:02}/{d:02}/{y}"),
        "day_month_year" => format!("{d:02}/{m:02}/{y}"),
        "year_month_day" => format!("{y}/{m:02}/{d:02}"),
        "full" => format!("{month} {d}, {y}"),
        "relative" => match days_between(today, day) {
            0 => "Today".into(),
            1 => "Tomorrow".into(),
            -1 => "Yesterday".into(),
            _ => format!("{} {d}, {y}", &month[..3]),
        },
        _ => match habits.order {
            Order::Mdy => format!("{} {d}, {y}", &month[..3]),
            Order::Ymd => format!("{y}-{m:02}-{d:02}"),
            // British English writes it with four letters.
            Order::Dmy => format!("{d} {} {y}", if m == 9 { "Sept" } else { &month[..3] }),
        },
    }
}

pub fn days_between(from: Date, to: Date) -> i32 {
    from.until(to).map_or(0, |span| span.get_days())
}

pub fn add_days(day: Date, days: i32) -> Date {
    day.saturating_add(days.days())
}

pub fn add_months(day: Date, months: i32) -> Date {
    day.saturating_add(months.months())
}

/// The first day of the week `day` is in.
pub fn week_start(day: Date, starts_on: i8) -> Date {
    let from_sunday = day.weekday().to_sunday_zero_offset();
    add_days(day, -i32::from((from_sunday - starts_on).rem_euclid(7)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;
    use serde_json::json;

    const UK: Habits = Habits { order: Order::Dmy, twelve_hour: false, week_start: 1 };
    const US: Habits = Habits { order: Order::Mdy, twelve_hour: true, week_start: 0 };

    #[test]
    fn follows_where_people_live() {
        assert_eq!(Habits::of("en-GB"), UK);
        assert_eq!(Habits::of("en_US.UTF-8"), US);
        assert_eq!(Habits::of("de-DE").order, Order::Dmy);
        assert_eq!(Habits::of("ja-JP").order, Order::Ymd);
        assert_eq!(Habits::of("en-AU").week_start, 0);
    }

    #[test]
    fn writes_days_and_ranges() {
        let v = json!({ "start": "2026-11-14T00:00:00.000Z" });
        assert_eq!(value(&v, "default", "default", UK), "14 Nov 2026");
        assert_eq!(value(&v, "default", "default", US), "Nov 14, 2026");
        assert_eq!(value(&v, "day_month_year", "default", US), "14/11/2026");
        assert_eq!(value(&v, "full", "default", UK), "November 14, 2026");
        let range =
            json!({ "start": "2026-09-01T00:00:00.000Z", "end": "2026-09-03T00:00:00.000Z" });
        assert_eq!(value(&range, "default", "default", UK), "1 Sept 2026 → 3 Sept 2026");
        assert_eq!(value(&json!(null), "default", "default", UK), "");
        let today = date(2026, 11, 13);
        assert_eq!(day(date(2026, 11, 14), "relative", UK, today), "Tomorrow");
        assert_eq!(clock(date(2026, 1, 1).at(0, 5, 0, 0), "12", UK), "12:05 AM");
        assert_eq!(clock(date(2026, 1, 1).at(13, 5, 0, 0), "default", UK), "13:05");
    }

    #[test]
    fn weeks_and_iso() {
        assert_eq!(week_start(date(2026, 12, 29), 1), date(2026, 12, 28));
        assert_eq!(week_start(date(2026, 12, 27), 1), date(2026, 12, 21));
        assert_eq!(week_start(date(2026, 12, 29), 0), date(2026, 12, 27));
        assert_eq!(add_months(date(2026, 1, 31), 1), date(2026, 2, 28));
        assert_eq!(days_between(date(2026, 1, 1), date(2027, 1, 1)), 365);
        assert_eq!(iso(parse_iso("2026-11-14").unwrap()), "2026-11-14T00:00:00.000Z");
        assert_eq!(iso(parse_iso("2026-11-14T09:30:00.120Z").unwrap()), "2026-11-14T09:30:00.120Z");
    }
}
