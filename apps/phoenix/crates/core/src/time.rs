//! Dates as the server writes them, and how people read them (lib/time.ts in the web app).

use std::time::{SystemTime, UNIX_EPOCH};

/// Seconds since 1970 for `2026-12-29T13:15:03Z`, with or without fractions, or with a space.
pub fn parse_time(text: &str) -> Option<i64> {
    let number = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    // Days since 1970 in the civil calendar, counting years from March.
    let shifted = if month <= 2 { year - 1 } else { year };
    let era = shifted.div_euclid(400);
    let of_era = shifted - era * 400;
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    Some(days * 86_400 + hour * 3600 + minute * 60 + second)
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs() as i64)
}

/// "just now", "5 minutes ago", "2 weeks ago".
pub fn relative_time(then: i64, now: i64) -> String {
    const HOUR: i64 = 3600;
    const DAY: i64 = 24 * HOUR;
    let gap = (now - then).max(0);
    let (size, unit) = match gap {
        ..45 => return "just now".into(),
        45..HOUR => (60, "minute"),
        HOUR..DAY => (HOUR, "hour"),
        _ if gap < 7 * DAY => (DAY, "day"),
        _ if gap < 30 * DAY => (7 * DAY, "week"),
        _ if gap < 365 * DAY => (30 * DAY, "month"),
        _ => (365 * DAY, "year"),
    };
    let count = (gap + size / 2) / size;
    format!("{count} {unit}{} ago", if count == 1 { "" } else { "s" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_tells_time() {
        assert_eq!(parse_time("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_time("2024-02-29T12:30:15.123Z"), Some(1_709_209_815));
        assert_eq!(parse_time("2026-12-29 13:15:03"), Some(1_798_550_103));
        assert_eq!(parse_time("yesterday"), None);
        assert_eq!(relative_time(100, 110), "just now");
        assert_eq!(relative_time(0, 60), "1 minute ago");
        assert_eq!(relative_time(0, 3 * 86_400), "3 days ago");
        assert_eq!(relative_time(0, 400 * 86_400), "1 year ago");
    }
}
