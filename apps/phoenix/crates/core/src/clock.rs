//! Moments as this computer's owner reads them: its time zone, and 12 or 24 hours by its region.

use crate::now;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ZonedDateTime};
use std::sync::LazyLock;

static ZONE: LazyLock<TimeZone> = LazyLock::new(TimeZone::system);
/// Places that write 1:05 PM.
static TWELVE: LazyLock<bool> = LazyLock::new(|| {
    let locale = sys_locale::get_locale().unwrap_or_default().replace('_', "-");
    let region = locale.split('-').skip(1).find(|part| part.len() == 2).unwrap_or("US");
    let twelve = ["US", "CA", "AU", "NZ", "IN", "PH", "PK", "BD", "EG", "SA", "MY", "CO", "MX"];
    let language = locale.split('-').next().unwrap_or("en");
    twelve.contains(&region) && !matches!(language, "fr")
});

fn zoned(at: i64) -> ZonedDateTime {
    Timestamp::from_second(at).unwrap_or_default().to_zoned_datetime(ZONE.clone())
}

/// `1:05 PM` or `13:05`.
pub fn time_label(at: i64) -> String {
    clock_of(&zoned(at), *TWELVE)
}

fn clock_of(at: &ZonedDateTime, twelve: bool) -> String {
    let (hour, minute) = (at.hour(), at.minute());
    if twelve {
        let half = if hour < 12 { "AM" } else { "PM" };
        format!("{}:{minute:02} {half}", (hour + 11) % 12 + 1)
    } else {
        format!("{hour:02}:{minute:02}")
    }
}

/// The day and time in full, for a tooltip.
pub fn full_time_label(at: i64) -> String {
    let when = zoned(at);
    format!("{} at {}", when.strftime("%A, %-d %B %Y"), clock_of(&when, *TWELVE))
}

/// `Dec 14`, for lists.
pub fn date_label(at: i64) -> String {
    zoned(at).strftime("%b %-d").to_string()
}

/// Two moments on the same day have the same number.
pub fn day_number(at: i64) -> i32 {
    let date = zoned(at).date();
    i32::from(date.year()) * 400 + i32::from(date.day_of_year())
}

/// "Today", "Yesterday", "Monday, December 14" or "March 2, 2025".
pub fn day_label(at: i64) -> String {
    label_of(&zoned(at), &zoned(now()))
}

fn label_of(at: &ZonedDateTime, today: &ZonedDateTime) -> String {
    let gap = at.date().until(today.date()).map_or(0, |span| span.get_days());
    match gap {
        0 => "Today".into(),
        1 => "Yesterday".into(),
        _ if at.year() != today.year() => at.strftime("%B %-d, %Y").to_string(),
        2..7 => at.strftime("%A, %B %-d").to_string(),
        _ => at.strftime("%B %-d").to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_times_and_days() {
        let at = |text: &str| text.parse::<ZonedDateTime>().unwrap();
        let noon = at("2026-12-29T12:05:00+00:00[UTC]");
        assert_eq!(clock_of(&noon, true), "12:05 PM");
        assert_eq!(clock_of(&at("2026-12-29T00:05:00+00:00[UTC]"), true), "12:05 AM");
        assert_eq!(clock_of(&noon, false), "12:05");
        assert_eq!(label_of(&noon, &noon), "Today");
        assert_eq!(label_of(&at("2026-12-28T23:59:00+00:00[UTC]"), &noon), "Yesterday");
        assert_eq!(label_of(&at("2026-12-25T01:00:00+00:00[UTC]"), &noon), "Friday, December 25");
        assert_eq!(label_of(&at("2026-03-02T01:00:00+00:00[UTC]"), &noon), "March 2");
        assert_eq!(label_of(&at("2025-12-28T01:00:00+00:00[UTC]"), &noon), "December 28, 2025");
    }
}
