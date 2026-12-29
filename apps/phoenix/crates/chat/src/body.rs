//! What someone wrote, taken apart for drawing: Markdown the way Discord and Slack write it, and
//! Easel's own tokens for mentions, emoji and pictures (apps/web/src/lib/chat/format.ts and
//! src/ui/chat/body.tsx, which this has to agree with).

use serde::{Deserialize, Serialize};
use std::ops::Range;
use std::sync::Arc;
use unicode_segmentation::UnicodeSegmentation;
use url::Url;

/// Someone or something named in a message.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Mention {
    Person(Arc<str>),
    Agent(Arc<str>),
    Page(Arc<str>),
    Room(Arc<str>),
    /// `@here`, or everyone in the room.
    Here,
    Channel,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Marks {
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
}

/// A piece of a line.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Part {
    Text(String, Marks),
    Code(String),
    Link { label: Vec<Part>, to: Arc<str> },
    Mention(Mention, Marks),
    Emoji { name: Arc<str>, file: Arc<str> },
    Icon { name: Arc<str>, color: Option<Arc<str>> },
    Spoiler(Vec<Part>),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Block {
    Text(Vec<Part>),
    Quote(Vec<Part>),
    Small(Vec<Part>),
    Heading(u8, Vec<Part>),
    /// Its number if the list is numbered, and how far it's nested.
    Item {
        number: Option<usize>,
        depth: usize,
        parts: Vec<Part>,
    },
    Code(Arc<str>),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Picture {
    pub width: f32,
    pub height: f32,
    /// An uploaded file's id, or a GIF's address.
    pub source: Arc<str>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Body {
    pub blocks: Vec<Block>,
    /// Only a few emoji, so they're drawn large.
    pub jumbo: bool,
    pub sticker: Option<Arc<str>>,
    pub images: Vec<Picture>,
    pub gifs: Vec<Picture>,
    /// The whole message is a game of chess.
    pub chess: Option<Arc<str>>,
}

/// A token between angle brackets.
#[derive(Clone, Debug, PartialEq)]
enum Token {
    Mention(Mention),
    Emoji { name: Arc<str>, file: Arc<str> },
    Icon { name: Arc<str>, color: Option<Arc<str>> },
    Gif(Picture),
    Image(Picture),
    Sticker(Arc<str>),
}

fn is_id(text: &str, lengths: Range<usize>) -> bool {
    lengths.contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn picture(text: &str) -> Option<Picture> {
    let (size, source) = text.split_once(':')?;
    let (width, height) = size.split_once('x')?;
    let side = |text: &str| {
        (text.len() <= 5 && !text.is_empty()).then(|| text.parse::<u32>().ok()).flatten()
    };
    Some(Picture {
        width: side(width)?.clamp(1, 2000) as f32,
        height: side(height)?.clamp(1, 2000) as f32,
        source: source.into(),
    })
}

/// GIFs only ever come from these, whatever a message says.
fn gif_host(address: &str) -> bool {
    let Ok(url) = Url::parse(address) else {
        return false;
    };
    let known = matches!(
        url.host_str(),
        Some(
            "media.giphy.com"
                | "media0.giphy.com"
                | "media1.giphy.com"
                | "media2.giphy.com"
                | "media3.giphy.com"
                | "media4.giphy.com"
                | "i.giphy.com"
                | "media.tenor.com"
                | "c.tenor.com"
        )
    );
    known && url.scheme() == "https" && url.username().is_empty() && url.port().is_none()
}

/// The token `text` starts with, and how long it is.
fn token(text: &str) -> Option<(Token, usize)> {
    let inside = text.strip_prefix('<')?;
    let end = inside.bytes().take(520).position(|b| matches!(b, b'>' | b'<' | b'\n' | b' '))?;
    if inside.as_bytes()[end] != b'>' {
        return None;
    }
    let inside = &inside[..end];
    let mention = |id: &str, make: fn(Arc<str>) -> Mention| {
        is_id(id, 1..41).then(|| Token::Mention(make(id.into())))
    };
    let found = if let Some(id) = inside.strip_prefix("@agent:") {
        mention(id, Mention::Agent)
    } else if let Some(id) = inside.strip_prefix("@page:") {
        mention(id, Mention::Page)
    } else if let Some(id) = inside.strip_prefix('@') {
        mention(id, Mention::Person)
    } else if let Some(id) = inside.strip_prefix('#') {
        mention(id, Mention::Room)
    } else if let Some(who) = inside.strip_prefix('!') {
        match who {
            "here" => Some(Token::Mention(Mention::Here)),
            "channel" | "everyone" => Some(Token::Mention(Mention::Channel)),
            _ => None,
        }
    } else if let Some(emoji) = inside.strip_prefix(':') {
        let (name, file) = emoji.split_once(':')?;
        let named = (1..=32).contains(&name.len())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b));
        (named && is_id(file, 8..41)).then(|| Token::Emoji { name: name.into(), file: file.into() })
    } else if let Some(icon) = inside.strip_prefix("icon:") {
        let (name, color) = icon.split_once(':').map_or((icon, None), |(n, c)| (n, Some(c)));
        let fine = (1..=48).contains(&name.len())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        fine.then(|| Token::Icon { name: name.into(), color: color.map(Into::into) })
    } else if let Some(gif) = inside.strip_prefix("gif:") {
        picture(gif).filter(|gif| gif.source.starts_with("https://")).map(Token::Gif)
    } else if let Some(image) = inside.strip_prefix("img:") {
        picture(image).filter(|image| is_id(&image.source, 8..41)).map(Token::Image)
    } else if let Some(id) = inside.strip_prefix("sticker:") {
        is_id(id, 8..41).then(|| Token::Sticker(id.into()))
    } else {
        None
    };
    Some((found?, end + 2))
}

/// The game a message is the card for. The server makes these; it's the whole message.
fn chess(body: &str) -> Option<Arc<str>> {
    let id = body.trim().strip_prefix("<activity:chess:")?.strip_suffix('>')?;
    is_id(id, 1..41).then(|| id.into())
}

impl Body {
    pub fn parse(body: &str) -> Self {
        if let Some(game) = chess(body) {
            return Self { chess: Some(game), ..Self::default() };
        }
        let mut out = Self::default();
        let mut words = String::with_capacity(body.len());
        let mut rest = body;
        while let Some(at) = rest.find('<') {
            words.push_str(&rest[..at]);
            rest = &rest[at..];
            let taken = match token(rest) {
                Some((Token::Gif(gif), len)) => {
                    if gif_host(&gif.source) {
                        out.gifs.push(gif);
                    }
                    len
                }
                Some((Token::Image(image), len)) => {
                    out.images.push(image);
                    len
                }
                Some((Token::Sticker(file), len)) => {
                    out.sticker.get_or_insert(file);
                    len
                }
                Some((_, len)) => {
                    words.push_str(&rest[..len]);
                    len
                }
                None => {
                    words.push('<');
                    1
                }
            };
            rest = &rest[taken..];
        }
        words.push_str(rest);
        if words.trim().is_empty() {
            return out;
        }
        out.jumbo = is_jumbo(&words);
        out.blocks = if out.jumbo {
            vec![Block::Text(inline(words.trim(), Marks::default()))]
        } else {
            blocks(&words)
        };
        out
    }
}

fn is_emoji(grapheme: &str) -> bool {
    let mut chars = grapheme.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let code = first as u32;
    let pictured = matches!(code,
        0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0x2B00..=0x2BFF | 0x2190..=0x21FF
        | 0x2300..=0x23FF | 0x25A0..=0x25FF | 0x2934..=0x2935 | 0x3030 | 0x303D
        | 0x3297 | 0x3299 | 0x203C | 0x2049 | 0x2122 | 0x2139);
    // Digits only turn into emoji with a keycap after them.
    pictured || chars.any(|c| c == '\u{20E3}')
}

/// Up to six emoji and nothing else.
fn is_jumbo(text: &str) -> bool {
    let text = text.trim();
    if text.is_empty() || text.len() > 400 {
        return false;
    }
    let (mut count, mut rest) = (0, text);
    while !rest.is_empty() {
        if let Some((Token::Emoji { .. } | Token::Icon { .. }, len)) = token(rest) {
            count += 1;
            rest = &rest[len..];
            continue;
        }
        let Some(next) = rest.graphemes(true).next() else {
            break;
        };
        if is_emoji(next) {
            count += 1;
        } else if !next.trim().is_empty() {
            return false;
        }
        rest = &rest[next.len()..];
    }
    (1..=6).contains(&count)
}

enum Line<'a> {
    Text(&'a str),
    Quote(&'a str),
    Small(&'a str),
    Heading(u8, &'a str),
    Item { number: Option<usize>, depth: usize, text: &'a str },
}

/// `text` after at least one space, if there's anything there.
fn after_space(text: &str) -> Option<&str> {
    let trimmed = text.trim_start();
    (trimmed.len() < text.len() && !trimmed.is_empty()).then_some(trimmed)
}

fn classify(line: &str) -> Line<'_> {
    let level = line.bytes().take_while(|b| *b == b'#').count();
    if (1..=3).contains(&level)
        && let Some(text) = after_space(&line[level..])
    {
        return Line::Heading(level as u8, text);
    }
    if let Some(text) = line.strip_prefix("-#").and_then(after_space) {
        return Line::Small(text);
    }
    if let Some(text) = line.strip_prefix('>') {
        return Line::Quote(text.strip_prefix(char::is_whitespace).unwrap_or(text));
    }
    let item = line.trim_start();
    let depth = ((line.len() - item.len()) / 2).min(3);
    let spaced = |text: &'_ str| text.starts_with(char::is_whitespace);
    for bullet in ['-', '*', '•'] {
        if let Some(text) = item.strip_prefix(bullet)
            && spaced(text)
        {
            return Line::Item { number: None, depth, text: text.trim_start() };
        }
    }
    let digits = item.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=3).contains(&digits)
        && let Some(text) = item[digits..].strip_prefix(['.', ')'])
        && spaced(text)
    {
        return Line::Item { number: item[..digits].parse().ok(), depth, text: text.trim_start() };
    }
    Line::Text(line)
}

fn blocks(body: &str) -> Vec<Block> {
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(open) = rest.find("```") {
        let Some(len) = rest[open + 3..].find("```") else {
            break;
        };
        prose(rest[..open].trim_matches('\n'), &mut out);
        let code = &rest[open + 3..open + 3 + len];
        // A language after the fence is a hint, not part of the code.
        let language =
            code.bytes().take_while(|b| b.is_ascii_alphanumeric() || b"_+#.-".contains(b)).count();
        let code = match code[language..].strip_prefix('\n') {
            Some(code) => code,
            None => code,
        };
        out.push(Block::Code(code.strip_suffix('\n').unwrap_or(code).into()));
        rest = &rest[open + 3 + len + 3..];
    }
    prose(rest.trim_matches('\n'), &mut out);
    out
}

fn prose(text: &str, out: &mut Vec<Block>) {
    if text.is_empty() {
        return;
    }
    // Three quote marks quote everything after them.
    let quoted =
        if text.starts_with(">>>") { Some(0) } else { text.find("\n>>>").map(|at| at + 1) };
    let (before, after) = match quoted {
        Some(at) => (text[..at].strip_suffix('\n').unwrap_or(&text[..at]), Some(&text[at + 3..])),
        None => (text, None),
    };
    let plain = Marks::default();
    /// Lines of the same kind that read as one block.
    enum Run {
        Text,
        Quote,
        Small,
    }
    let mut run: Option<(Run, String)> = None;
    let flush = |run: &mut Option<(Run, String)>, out: &mut Vec<Block>| {
        if let Some((kind, text)) = run.take() {
            let parts = inline(&text, plain);
            out.push(match kind {
                Run::Text => Block::Text(parts),
                Run::Quote => Block::Quote(parts),
                Run::Small => Block::Small(parts),
            });
        }
    };
    // The number a list started from, so the rest count up whatever was typed.
    let mut counting: Option<usize> = None;
    if !(before.is_empty() && after.is_some()) {
        for line in before.split('\n') {
            let (kind, text) = match classify(line) {
                Line::Text(text) => (Run::Text, text),
                Line::Quote(text) => (Run::Quote, text),
                Line::Small(text) => (Run::Small, text),
                Line::Heading(level, text) => {
                    flush(&mut run, out);
                    counting = None;
                    out.push(Block::Heading(level, inline(text, plain)));
                    continue;
                }
                Line::Item { number, depth, text } => {
                    flush(&mut run, out);
                    let number = number.map(|typed| counting.map_or(typed, |last| last + 1));
                    counting = number;
                    out.push(Block::Item { number, depth, parts: inline(text, plain) });
                    continue;
                }
            };
            counting = None;
            match &mut run {
                Some((last, joined))
                    if std::mem::discriminant(last) == std::mem::discriminant(&kind) =>
                {
                    joined.push('\n');
                    joined.push_str(text);
                }
                _ => {
                    flush(&mut run, out);
                    run = Some((kind, text.to_string()));
                }
            }
        }
        flush(&mut run, out);
    }
    if let Some(after) = after {
        let after = after.strip_prefix(char::is_whitespace).unwrap_or(after);
        out.push(Block::Quote(inline(after, plain)));
    }
}

fn push_text(out: &mut Vec<Part>, text: &str, marks: Marks) {
    if text.is_empty() {
        return;
    }
    if let Some(Part::Text(last, of)) = out.last_mut()
        && *of == marks
    {
        last.push_str(text);
        return;
    }
    out.push(Part::Text(text.to_string(), marks));
}

/// What's between `mark` at the start of `text` and the next one, if it holds something and
/// doesn't have a space against either mark.
fn between<'a>(text: &'a str, mark: &str, one_line: bool) -> Option<&'a str> {
    let inside = text.strip_prefix(mark)?;
    if inside.starts_with(char::is_whitespace) {
        return None;
    }
    let mut from = 0;
    loop {
        let at = from + inside[from..].find(mark)?;
        let found = &inside[..at];
        if one_line && found.contains('\n') {
            return None;
        }
        if !found.is_empty() && !found.ends_with(char::is_whitespace) {
            return Some(found);
        }
        from = at + mark.len();
    }
}

/// Only what a click may safely open.
pub(crate) fn safe_link(address: &str) -> Option<Arc<str>> {
    if address.starts_with('/') && !address.starts_with("//") && !address.contains('\\') {
        return Some(address.into());
    }
    let url = Url::parse(address).ok()?;
    matches!(url.scheme(), "http" | "https" | "mailto").then(|| url.as_str().into())
}

/// The address `text` starts with, without the full stop or bracket that follows it.
fn bare_link(text: &str) -> Option<&str> {
    if !text.starts_with("https://") && !text.starts_with("http://") {
        return None;
    }
    let end = text
        .find(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | ')' | ']'))
        .unwrap_or(text.len());
    let link = text[..end].trim_end_matches(['.', ',', ';', ':', '!', '?', '\'', '"']);
    (link.len() > "https://".len()).then_some(link)
}

/// `[label](address)`, and how long it is.
fn named_link(text: &str) -> Option<(&str, &str, usize)> {
    let inside = text.strip_prefix('[')?;
    let close = inside.find([']', '\n'])?;
    let (label, rest) = inside.split_at(close);
    let rest = rest.strip_prefix("](")?;
    let end = rest.find(|c: char| c == ')' || c.is_whitespace())?;
    (rest.as_bytes()[end] == b')' && end > 0 && !label.is_empty())
        .then(|| (label, &rest[..end], label.len() + end + 4))
}

fn inline(text: &str, marks: Marks) -> Vec<Part> {
    let mut out = Vec::new();
    parse_inline(text, marks, true, &mut out);
    out
}

fn parse_inline(text: &str, marks: Marks, links: bool, out: &mut Vec<Part>) {
    let (mut at, mut plain) = (0, 0);
    let mut before = None;
    while let Some(next) = text[at..].chars().next() {
        let rest = &text[at..];
        // What starts here, if it's anything, and how much of the text it is.
        let mut found = Vec::new();
        let taken = match next {
            '`' => {
                let ticks = rest.bytes().take_while(|b| *b == b'`').count();
                let mark = &rest[..ticks];
                rest[ticks..].find(mark).filter(|len| *len > 0).map(|len| {
                    found.push(Part::Code(rest[ticks..ticks + len].replace('\n', " ")));
                    ticks * 2 + len
                })
            }
            '<' => token(rest).and_then(|(token, len)| {
                found.push(match token {
                    Token::Mention(mention) => Part::Mention(mention, marks),
                    Token::Emoji { name, file } => Part::Emoji { name, file },
                    Token::Icon { name, color } => Part::Icon { name, color },
                    _ => return None,
                });
                Some(len)
            }),
            '|' => rest.strip_prefix("||").and_then(|inside| {
                let len = inside.find('|').filter(|len| *len > 0)?;
                inside[len..].starts_with("||").then(|| {
                    found.push(Part::Spoiler(inline(&inside[..len], marks)));
                    len + 4
                })
            }),
            '*' | '_' | '~' => {
                let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
                let styled = |mark: &str, one_line, set: fn(&mut Marks)| {
                    let inside = between(rest, mark, one_line)?;
                    let mut marks = marks;
                    set(&mut marks);
                    Some((inside, marks, inside.len() + mark.len() * 2))
                };
                let hit = match next {
                    '*' => styled("**", false, |m| m.bold = true)
                        .or_else(|| styled("*", true, |m| m.italic = true)),
                    '_' => styled("__", false, |m| m.underline = true).or_else(|| {
                        styled("_", true, |m| m.italic = true)
                            .filter(|(.., len)| !word(before) && !word(rest[*len..].chars().next()))
                    }),
                    _ => styled("~~", false, |m| m.strike = true),
                };
                hit.map(|(inside, marks, len)| {
                    parse_inline(inside, marks, links, &mut found);
                    len
                })
            }
            '[' if links => named_link(rest).and_then(|(label, address, len)| {
                let to = safe_link(address)?;
                let mut parts = Vec::new();
                parse_inline(label, marks, false, &mut parts);
                found.push(Part::Link { label: parts, to });
                Some(len)
            }),
            'h' if links => bare_link(rest).and_then(|link| {
                let to = safe_link(link)?;
                let shown = link.trim_start_matches("https://").trim_start_matches("http://");
                let shown = shown.trim_start_matches("www.");
                let shown = shown.strip_suffix('/').unwrap_or(shown);
                let label = vec![Part::Text(shown.to_string(), marks)];
                found.push(Part::Link { label, to });
                Some(link.len())
            }),
            _ => None,
        };
        match taken {
            Some(len) => {
                push_text(out, &text[plain..at], marks);
                for part in found {
                    match part {
                        Part::Text(text, marks) => push_text(out, &text, marks),
                        part => out.push(part),
                    }
                }
                at += len;
                plain = at;
                before = text[..at].chars().next_back();
            }
            None => {
                at += next.len_utf8();
                before = Some(next);
            }
        }
    }
    push_text(out, &text[plain..], marks);
}

/// What things named in messages are called, for turning them into words.
pub(crate) trait Names {
    fn person(&self, id: &str) -> Option<Arc<str>>;
    fn agent(&self, id: &str) -> Option<Arc<str>>;
    fn room(&self, id: &str) -> Option<Arc<str>>;
    fn page(&self, id: &str) -> Option<Arc<str>>;
}

/// How a mention reads: `@Ada Lovelace`, `#general`.
pub(crate) fn mention_label(mention: &Mention, names: &dyn Names) -> String {
    match mention {
        Mention::Person(id) => format!("@{}", names.person(id).as_deref().unwrap_or("someone")),
        Mention::Agent(id) => {
            let unknown = if id.as_ref() == "easel" { "Easel Agent" } else { "agent" };
            format!("@{}", names.agent(id).as_deref().unwrap_or(unknown))
        }
        Mention::Page(id) => names.page(id).map_or_else(|| "a page".into(), |t| t.to_string()),
        Mention::Room(id) => format!("#{}", names.room(id).as_deref().unwrap_or("private-channel")),
        Mention::Here => "@here".into(),
        Mention::Channel => "@channel".into(),
    }
}

fn plain_parts(parts: &[Part], names: &dyn Names, out: &mut String) {
    for part in parts {
        match part {
            Part::Text(text, _) | Part::Code(text) => out.push_str(text),
            Part::Link { label, .. } => plain_parts(label, names, out),
            Part::Mention(mention, _) => out.push_str(&mention_label(mention, names)),
            Part::Emoji { name, .. } => {
                out.push(':');
                out.push_str(name);
                out.push(':');
            }
            Part::Icon { .. } => {}
            Part::Spoiler(_) => out.push_str("(spoiler)"),
        }
    }
}

/// One line of plain words, for a preview.
pub(crate) fn excerpt(body: &str, most: usize, names: &dyn Names) -> String {
    let body = Body::parse(body);
    if body.chess.is_some() {
        return "Chess".into();
    }
    let mut out = String::new();
    for block in &body.blocks {
        out.push(' ');
        match block {
            Block::Text(parts)
            | Block::Quote(parts)
            | Block::Small(parts)
            | Block::Heading(_, parts)
            | Block::Item { parts, .. } => plain_parts(parts, names, &mut out),
            Block::Code(code) => out.push_str(code),
        }
    }
    let extras = [
        (body.sticker.is_some() as usize, " Sticker"),
        (body.images.len(), " Image"),
        (body.gifs.len(), " GIF"),
    ];
    for (count, word) in extras {
        out.push_str(&word.repeat(count));
    }
    let words = out.split_whitespace().collect::<Vec<_>>().join(" ");
    match words.char_indices().nth(most.saturating_sub(1)) {
        Some((at, _)) if words.chars().count() > most => format!("{}…", words[..at].trim_end()),
        _ => words,
    }
}

/// A label standing for a token while a message is being written.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Pair {
    pub label: String,
    pub token: String,
}

/// A sent message as text to edit or paste: names where the tokens were, and how to put the
/// tokens back.
pub(crate) fn to_display(body: &str, names: &dyn Names) -> (String, Vec<Pair>) {
    let (mut out, mut pairs) = (String::with_capacity(body.len()), Vec::new());
    let mut rest = body;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let (label, len, paired) = match token(rest) {
            Some((Token::Mention(mention @ (Mention::Here | Mention::Channel)), len)) => {
                (mention_label(&mention, names), len, false)
            }
            Some((Token::Mention(Mention::Page(id)), len)) => {
                let title = names.page(&id);
                (format!("@{}", title.as_deref().unwrap_or("page")), len, true)
            }
            Some((Token::Mention(mention), len)) => (mention_label(&mention, names), len, true),
            Some((Token::Emoji { name, .. } | Token::Icon { name, .. }, len)) => {
                (format!(":{name}:"), len, true)
            }
            _ => ("<".into(), 1, false),
        };
        if paired {
            pairs.push(Pair { label: label.clone(), token: rest[..len].to_string() });
        }
        out.push_str(&label);
        rest = &rest[len..];
    }
    out.push_str(rest);
    (out, pairs)
}

/// The other way: what was typed, as it's sent.
pub(crate) fn to_tokens(text: &str, pairs: &[Pair]) -> String {
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
    // Longest first, so "@Ada Lovelace" wins over "@Ada".
    let mut pairs: Vec<_> = pairs.iter().filter(|pair| !pair.label.is_empty()).collect();
    pairs.sort_by_key(|pair| std::cmp::Reverse(pair.label.len()));
    let mut out = String::with_capacity(text.len());
    let (mut rest, mut before): (&str, Option<char>) = (text, None);
    while let Some(next) = rest.chars().next() {
        let ends = |len: usize| !rest[len..].chars().next().is_some_and(word);
        let pair = pairs.iter().find(|p| rest.starts_with(&p.label) && ends(p.label.len()));
        let broadcast = || {
            let opens = before.is_none_or(|c| c.is_whitespace() || c == '(');
            ["@here", "@channel", "@everyone"]
                .into_iter()
                .find(|wide| opens && rest.starts_with(wide) && ends(wide.len()))
        };
        let len = if let Some(pair) = pair {
            out.push_str(&pair.token);
            pair.label.len()
        } else if let Some(wide) = broadcast() {
            out.push_str(&format!("<!{}>", &wide[1..]));
            wide.len()
        } else {
            out.push(next);
            next.len_utf8()
        };
        before = rest[..len].chars().next_back();
        rest = &rest[len..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Known;
    impl Names for Known {
        fn person(&self, id: &str) -> Option<Arc<str>> {
            (id == "ada").then(|| "Ada Lovelace".into())
        }
        fn agent(&self, _: &str) -> Option<Arc<str>> {
            None
        }
        fn room(&self, id: &str) -> Option<Arc<str>> {
            (id == "r1").then(|| "general".into())
        }
        fn page(&self, _: &str) -> Option<Arc<str>> {
            None
        }
    }

    fn text(value: &str) -> Part {
        Part::Text(value.into(), Marks::default())
    }

    fn only(body: &str) -> Vec<Part> {
        match Body::parse(body).blocks.as_slice() {
            [Block::Text(parts)] => parts.clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn reads_marks() {
        let bold = Marks { bold: true, ..Marks::default() };
        assert_eq!(
            only("a **b _c_** d"),
            [
                text("a "),
                Part::Text("b ".into(), bold),
                Part::Text("c".into(), Marks { italic: true, ..bold }),
                text(" d"),
            ]
        );
        assert_eq!(only("snake_case_name 2 * 3 * 4"), [text("snake_case_name 2 * 3 * 4")]);
        assert_eq!(only("`**x**`"), [Part::Code("**x**".into())]);
        let under = Marks { underline: true, ..Marks::default() };
        assert_eq!(only("__u__"), [Part::Text("u".into(), under)]);
        assert_eq!(only("||x **y**||").len(), 1);
    }

    #[test]
    fn links_only_go_where_they_may() {
        let to = |parts: &[Part]| match parts {
            [Part::Link { to, .. }, ..] => to.to_string(),
            other => panic!("{other:?}"),
        };
        assert_eq!(to(&only("https://www.a.com/b/.")), "https://www.a.com/b/");
        assert_eq!(to(&only("[here](/w/easel)")), "/w/easel");
        assert_eq!(only("[x](javascript:alert(1))"), [text("[x](javascript:alert(1))")]);
        assert!(safe_link("//evil.com").is_none());
    }

    #[test]
    fn splits_blocks() {
        let body = Body::parse(
            "# Hi\none\ntwo\n> q\n> r\n- a\n  - b\n3. c\n9. d\n```rs\nlet x;\n```\nend",
        );
        let kinds: Vec<_> = body.blocks.iter().map(std::mem::discriminant).collect();
        assert_eq!(kinds.len(), 9);
        assert!(matches!(&body.blocks[0], Block::Heading(1, _)));
        assert_eq!(body.blocks[1], Block::Text(vec![text("one\ntwo")]));
        assert_eq!(body.blocks[2], Block::Quote(vec![text("q\nr")]));
        assert!(matches!(&body.blocks[4], Block::Item { number: None, depth: 1, .. }));
        assert!(matches!(&body.blocks[6], Block::Item { number: Some(4), .. }));
        assert_eq!(body.blocks[7], Block::Code("let x;".into()));
        let rest = Body::parse("a\n>>> b\nc");
        assert_eq!(rest.blocks[1], Block::Quote(vec![text("b\nc")]));
    }

    #[test]
    fn pictures_and_emoji() {
        let gif = Body::parse("look <gif:480x270:https://media.giphy.com/a.gif>");
        assert_eq!(gif.gifs.len(), 1);
        assert!(Body::parse("<gif:1x1:https://evil.com/a.gif>").gifs.is_empty());
        assert_eq!(Body::parse("<img:9999x10:01HXABCDEF>").images[0].width, 2000.);
        assert!(Body::parse("👍 🎉").jumbo && Body::parse("👨‍👩‍👧 <:party:01HXABCDEF>").jumbo);
        assert!(!Body::parse("👍 ok").jumbo && !Body::parse("12").jumbo);
        assert_eq!(Body::parse("<activity:chess:G1>").chess.as_deref(), Some("G1"));
        assert_eq!(Body::parse("<sticker:01HXABCDEF>").blocks, []);
    }

    #[test]
    fn names_go_there_and_back() {
        let sent = "hi <@ada>, see <#r1> <!here>";
        let (shown, pairs) = to_display(sent, &Known);
        assert_eq!(shown, "hi @Ada Lovelace, see #general @here");
        assert_eq!(to_tokens(&shown, &pairs), sent);
        assert_eq!(to_tokens("mail me@here.com", &[]), "mail me@here.com");
        assert_eq!(excerpt("**hi** <@ada>\n||no||", 100, &Known), "hi @Ada Lovelace (spoiler)");
        assert_eq!(excerpt("abcdef", 4, &Known), "abc…");
    }
}
