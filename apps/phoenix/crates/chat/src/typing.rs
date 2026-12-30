//! What's being typed: the name after an `@`, and Markdown marks put around words.

use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Mention,
    Room,
    Emoji,
}

/// `@ada`, `#gen` or `:smi` right before the caret.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Trigger {
    pub kind: Kind,
    pub query: String,
    /// Where its `@`, `#` or `:` is.
    pub start: usize,
}

pub(crate) fn trigger(text: &str, caret: usize) -> Option<Trigger> {
    let before = text.get(..caret)?;
    let opens =
        |at: usize| before[..at].chars().next_back().is_none_or(|c| c.is_whitespace() || c == '(');
    let at = before.rfind(['@', '#', ':'])?;
    let query = &before[at + 1..];
    if !opens(at) {
        return None;
    }
    let kind = match before.as_bytes()[at] {
        // Two letters at least, so times and "a:b" stay quiet.
        b':' => {
            let word = |c: char| c.is_ascii_alphanumeric() || "_+-".contains(c);
            let fits = (2..=32).contains(&query.len()) && query.chars().all(word);
            return fits.then(|| Trigger { kind: Kind::Emoji, query: query.into(), start: at });
        }
        b'@' => Kind::Mention,
        _ => Kind::Room,
    };
    // One space at most, after a first word: a surname.
    let mut words = query.split(' ');
    let (first, second, more) = (words.next()?, words.next(), words.next());
    let short = first.chars().count() <= 30 && second.is_none_or(|w| w.chars().count() <= 20);
    let fits = short
        && more.is_none()
        && (second.is_none() || !first.is_empty())
        && !query.chars().any(|c| c.is_whitespace() && c != ' ');
    fits.then(|| Trigger { kind, query: query.into(), start: at })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    Wrap(&'static str),
    Quote,
    Link,
}

pub(crate) struct Formatting {
    pub name: &'static str,
    /// Its Lucide name.
    pub icon: &'static str,
    pub keys: &'static str,
    pub format: Format,
}

const fn wrap(
    name: &'static str,
    icon: &'static str,
    keys: &'static str,
    mark: &'static str,
) -> Formatting {
    Formatting { name, icon, keys, format: Format::Wrap(mark) }
}

pub(crate) const FORMATS: [Formatting; 8] = [
    wrap("Bold", "bold", "mod+b", "**"),
    wrap("Italic", "italic", "mod+i", "*"),
    wrap("Underline", "underline", "mod+u", "__"),
    wrap("Strikethrough", "strikethrough", "mod+shift+x", "~~"),
    wrap("Code", "code", "mod+e", "`"),
    wrap("Spoiler", "eye-off", "mod+shift+s", "||"),
    Formatting { name: "Quote", icon: "quote", keys: "mod+shift+.", format: Format::Quote },
    Formatting { name: "Link", icon: "link", keys: "mod+k", format: Format::Link },
];

/// One change to the text, and what's selected after it.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Change {
    pub replace: Range<usize>,
    pub with: String,
    pub select: Range<usize>,
}

/// Puts a mark around the selection, or takes it off if it's already there.
pub(crate) fn apply(text: &str, selected: Range<usize>, format: Format) -> Change {
    let Range { start, end } = selected;
    let inner = &text[start..end];
    match format {
        Format::Wrap(mark) => {
            let wide = mark.len();
            // `*` beside `**` is bold's, not italic's.
            let doubled = |side: &str, end: bool| {
                mark == "*"
                    && if end { side.starts_with("**") } else { side.ends_with("**") }
                    && !(if end { side.starts_with("***") } else { side.ends_with("***") })
            };
            let (before, after) = (&text[..start], &text[end..]);
            if before.ends_with(mark)
                && after.starts_with(mark)
                && !doubled(before, false)
                && !doubled(after, true)
            {
                let from = start - wide;
                return Change {
                    replace: from..end + wide,
                    with: inner.into(),
                    select: from..from + inner.len(),
                };
            }
            Change {
                replace: start..end,
                with: format!("{mark}{inner}{mark}"),
                select: start + wide..end + wide,
            }
        }
        Format::Link => {
            let label = if inner.is_empty() { "link" } else { inner };
            let address = start + label.len() + 3;
            Change {
                replace: start..end,
                with: format!("[{label}](https://)"),
                select: address..address + 8,
            }
        }
        Format::Quote => {
            let from = text[..start].rfind('\n').map_or(0, |at| at + 1);
            let to = if end > start && inner.ends_with('\n') { end - 1 } else { end };
            let lines: Vec<_> = text[from..to].split('\n').collect();
            let quoted = lines.iter().all(|line| line.starts_with("> "));
            let lines = lines.into_iter();
            let with: Vec<_> = if quoted {
                lines.map(|line| line[2..].to_string()).collect()
            } else {
                lines.map(|line| format!("> {line}")).collect()
            };
            let with = with.join("\n");
            Change { replace: from..to, select: from..from + with.len(), with }
        }
    }
}

/// `[words](address)` when an address is pasted over words.
pub(crate) fn linked(words: &str, pasted: &str) -> Option<String> {
    let address = pasted.trim();
    let is_address = (address.starts_with("https://") || address.starts_with("http://"))
        && !address.contains(|c: char| c.is_whitespace() || c == ')');
    let fits = !words.is_empty() && !words.contains(['[', ']', '\n']);
    (is_address && fits).then(|| format!("[{words}]({address})"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(text: &str) -> Option<(Kind, String, usize)> {
        trigger(text, text.len()).map(|t| (t.kind, t.query, t.start))
    }

    #[test]
    fn finds_names_being_typed() {
        assert_eq!(found("hi @ad"), Some((Kind::Mention, "ad".into(), 3)));
        assert_eq!(found("@Ada Lo"), Some((Kind::Mention, "Ada Lo".into(), 0)));
        assert_eq!(found("@Ada Lovelace said"), None);
        assert_eq!(found("a@b"), None);
        assert_eq!(found("(#ge"), Some((Kind::Room, "ge".into(), 1)));
        assert_eq!(found(":s"), None);
        assert_eq!(found("é :smi"), Some((Kind::Emoji, "smi".into(), 3)));
        assert_eq!(found("at 12:30"), None);
        assert_eq!(found("@ada\n"), None);
    }

    fn changed(text: &str, selected: Range<usize>, format: Format) -> (String, String) {
        let change = apply(text, selected, format);
        let mut out = text.to_string();
        out.replace_range(change.replace, &change.with);
        let selected = out[change.select].to_string();
        (out, selected)
    }

    #[test]
    fn marks_come_off_as_they_went_on() {
        let bold = Format::Wrap("**");
        assert_eq!(changed("a word", 2..6, bold), ("a **word**".into(), "word".into()));
        assert_eq!(changed("a **word**", 4..8, bold), ("a word".into(), "word".into()));
        let italic = Format::Wrap("*");
        assert_eq!(changed("**word**", 2..6, italic), ("***word***".into(), "word".into()));
        assert_eq!(changed("***word***", 3..7, italic), ("**word**".into(), "word".into()));
        assert_eq!(changed("a\nb", 0..3, Format::Quote).0, "> a\n> b");
        assert_eq!(changed("> a\n> b", 3..6, Format::Quote).0, "a\nb");
        assert_eq!(changed("see", 0..3, Format::Link).1, "https://");
    }

    #[test]
    fn pastes_a_link_over_words() {
        assert_eq!(linked("docs", " https://a.b/c "), Some("[docs](https://a.b/c)".into()));
        assert_eq!(linked("docs", "not a link"), None);
        assert_eq!(linked("", "https://a.b"), None);
    }
}
