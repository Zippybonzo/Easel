//! How numbers are written, as the web app writes them (properties/number.ts).

/// The formats there are, as the menu lists them.
pub const FORMATS: [(&str, &str); 10] = [
    ("number", "Number"),
    ("number_with_commas", "Number with commas"),
    ("percent", "Percent"),
    ("currency_gbp", "Pound (GBP)"),
    ("currency_usd", "Dollar (USD)"),
    ("currency_eur", "Euro (EUR)"),
    ("currency_jpy", "Yen (JPY)"),
    ("currency_cad", "Canadian dollar (CAD)"),
    ("currency_aud", "Australian dollar (AUD)"),
    ("ratio", "Ratio"),
];

/// A format in a word, for "Number as pounds".
pub fn format_name(format: &str) -> &'static str {
    match format {
        "percent" => "percent",
        "currency_gbp" => "pounds",
        "currency_usd" => "dollars",
        "currency_eur" => "euros",
        "currency_jpy" => "yen",
        "currency_cad" => "Canadian dollars",
        "currency_aud" => "Australian dollars",
        _ => "a number",
    }
}

/// The money of wherever the reader is; pounds, as the templates use, when that isn't one of these.
pub fn own_currency() -> &'static str {
    const EURO: &str = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK";
    let locale = sys_locale::get_locale().unwrap_or_default();
    let region = locale
        .split(['-', '_', '.'])
        .find(|part| part.len() == 2 && part.chars().all(|letter| letter.is_ascii_uppercase()));
    match region {
        Some("US") => "currency_usd",
        Some("JP") => "currency_jpy",
        Some(region) if EURO.split(' ').any(|other| other == region) => "currency_eur",
        _ => "currency_gbp",
    }
}

/// `1234567.5` as `1,234,567.5`, with at least `min` and at most `max` decimals.
pub fn grouped(value: f64, min: usize, max: usize) -> String {
    let text = rounded(value, max);
    let (sign, digits) = text.strip_prefix('-').map_or(("", text.as_str()), |rest| ("-", rest));
    let (whole, decimals) = digits.split_once('.').unwrap_or((digits, ""));
    let mut decimals = decimals.trim_end_matches('0').to_string();
    while decimals.len() < min {
        decimals.push('0');
    }
    let mut out = String::with_capacity(text.len() + whole.len() / 3);
    out.push_str(sign);
    for (ix, digit) in whole.chars().enumerate() {
        if ix > 0 && (whole.len() - ix).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    if !decimals.is_empty() {
        out.push('.');
        out.push_str(&decimals);
    }
    out
}

/// Halves go away from zero, as people round, where `format!` rounds the exact binary value.
fn rounded(value: f64, decimals: usize) -> String {
    let plain = plain(value);
    let places = plain.split_once('.').map_or(0, |(_, d)| d.len());
    if places <= decimals || plain.contains('e') {
        return if plain.contains('e') { format!("{value:.decimals$}") } else { plain };
    }
    // One unit past the last place kept, nudged so that a written 5 rounds up.
    let nudge = 10f64.powi(-(places as i32) - 2) * value.signum();
    let text = format!("{:.decimals$}", value + nudge);
    if text.trim_start_matches(['-', '0', '.']).is_empty() {
        text.trim_start_matches('-').to_string()
    } else {
        text
    }
}

/// A number the way JavaScript's `String()` writes it, for the sizes people type.
pub fn plain(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    if value.abs() >= 1e21 || value.abs() < 1e-6 {
        let text = format!("{value:e}");
        return match text.split_once('e') {
            Some((digits, power)) if !power.starts_with('-') => format!("{digits}e+{power}"),
            _ => text,
        };
    }
    format!("{value}")
}

pub fn format(value: f64, format: &str, precision: Option<usize>) -> String {
    match format {
        "number_with_commas" => grouped(value, precision.unwrap_or(0), precision.unwrap_or(6)),
        "percent" => format!("{}%", grouped(value * 100.0, 0, precision.unwrap_or(2))),
        "ratio" => format!("{} : 1", grouped(value, 0, 3)),
        "currency_gbp" => money(value, "£", 2, precision),
        "currency_usd" => money(value, "US$", 2, precision),
        "currency_eur" => money(value, "€", 2, precision),
        "currency_jpy" => money(value, "JP¥", 0, precision),
        "currency_cad" => money(value, "CA$", 2, precision),
        "currency_aud" => money(value, "A$", 2, precision),
        _ => match precision {
            Some(places) => rounded_to(value, places),
            None => plain(value),
        },
    }
}

fn rounded_to(value: f64, places: usize) -> String {
    let text = rounded(value, places);
    let have = text.split_once('.').map_or(0, |(_, d)| d.len());
    let dot = if have == 0 && places > 0 { "." } else { "" };
    format!("{text}{dot}{}", "0".repeat(places - have.min(places)))
}

fn money(value: f64, symbol: &str, usual: usize, precision: Option<usize>) -> String {
    let most = precision.unwrap_or(2);
    let digits = grouped(value.abs(), usual.min(most), most.max(usual.min(most)));
    let sign = if value < 0.0 { "-" } else { "" };
    format!("{sign}{symbol}{digits}")
}

/// What someone typed. `Ok(None)` clears the cell; `Err` isn't a number.
pub fn parse(input: &str) -> Result<Option<f64>, ()> {
    let mut text = input.trim();
    // Accounting negatives: "(4)" and "($1,200)".
    let accounting = text.len() > 1 && text.starts_with('(') && text.ends_with(')');
    if accounting {
        text = &text[1..text.len() - 1];
    }
    let percent = text.trim_end().ends_with('%');
    let bare: String =
        text.chars().filter(|c| !c.is_whitespace() && !"£$€¥".contains(*c)).collect();
    let bare = bare.strip_suffix('%').unwrap_or(&bare);
    let cleaned = if european(bare) {
        bare.replace('.', "").replace(',', ".")
    } else {
        bare.replace(',', "")
    };
    if cleaned.is_empty() {
        return Ok(None);
    }
    // Plain decimals only: `parse` alone would take "inf" and "nan".
    if !cleaned.bytes().all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b)) {
        return Err(());
    }
    let value: f64 = cleaned.parse().map_err(|_| ())?;
    if !value.is_finite() {
        return Err(());
    }
    let value = if percent { value / 100.0 } else { value };
    Ok(Some(if accounting { -value } else { value }))
}

/// "3,50" and "1.234,56" are European decimals; "1,234" stays a thousand.
fn european(text: &str) -> bool {
    let text = text.strip_prefix(['-', '+']).unwrap_or(text);
    let Some((whole, decimals)) = text.split_once(',') else {
        return false;
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(decimals) {
        return false;
    }
    if digits(whole) {
        return decimals.len() <= 2;
    }
    let mut parts = whole.split('.');
    let first = parts.next().unwrap_or("");
    digits(first) && first.len() <= 3 && parts.all(|part| digits(part) && part.len() == 3)
}

/// The format a column takes from the first thing typed into it: "45%" makes it percent.
pub fn typed_format(text: &str) -> Option<&'static str> {
    let text = text.trim();
    match () {
        _ if text.ends_with('%') => Some("percent"),
        _ if text.contains('£') => Some("currency_gbp"),
        _ if text.contains('$') => Some("currency_usd"),
        _ if text.contains('€') => Some("currency_eur"),
        _ if text.contains('¥') => Some("currency_jpy"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_every_format() {
        let show = |v, f| format(v, f, None);
        assert_eq!(show(1234567.5, "number"), "1234567.5");
        assert_eq!(show(1234567.5, "number_with_commas"), "1,234,567.5");
        assert_eq!(show(-1234.0, "number_with_commas"), "-1,234");
        assert_eq!(show(0.456, "percent"), "45.6%");
        assert_eq!(show(12.5, "currency_gbp"), "£12.50");
        assert_eq!(show(-1200.0, "currency_usd"), "-US$1,200.00");
        assert_eq!(show(3.0, "ratio"), "3 : 1");
        assert_eq!(format(2.0, "number", Some(2)), "2.00");
        assert_eq!(format(1.005, "number", Some(2)), "1.01");
        assert_eq!(format(12.5, "currency_gbp", Some(0)), "£13");
        assert_eq!(show(0.1 + 0.2, "number"), "0.30000000000000004");
    }

    #[test]
    fn reads_what_people_type() {
        for (typed, value) in [
            ("1,234", 1234.0),
            ("3,50", 3.5),
            ("1.234,56", 1234.56),
            ("45%", 0.45),
            ("($1,200)", -1200.0),
            ("£ 12.50", 12.5),
            ("1e3", 1000.0),
        ] {
            assert_eq!(parse(typed), Ok(Some(value)), "{typed}");
        }
        assert_eq!(parse("  "), Ok(None));
        assert_eq!(parse("inf"), Err(()));
        assert_eq!(parse("0x10"), Err(()));
        assert_eq!(parse("ten"), Err(()));
    }
}
