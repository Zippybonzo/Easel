//! An email's body as the document that goes in the webview. The sender's HTML is cleaned here
//! and the document carries a policy that lets nothing run or load that shouldn't, so a miss in
//! either isn't enough (sanitize.ts and message-body.tsx in the web app).

use crate::types::Message;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

const CSS: &str = "html,body{margin:0;padding:0}\
body{font:14px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;color:#37352f;overflow-wrap:anywhere}\
img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}a{color:#2383e2}\
blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #e3e2e0;color:#6b6b6b}";

const HIDE_QUOTES: &str = ".gmail_quote,blockquote[type=cite],.yahoo_quoted,#divRplyFwdMsg,\
.easel-quote{display:none}";

/// The whole message inverted, with pictures turned back, as mail apps do dark mode.
const DARK: &str = "html{background:#e6e6e6;filter:invert(1) hue-rotate(180deg)}\
img,video,picture,svg,[style*='background-image'],[background]{filter:invert(1) hue-rotate(180deg)}";

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Look {
    pub images: bool,
    pub quotes: bool,
    pub dark: bool,
}

pub struct Prepared {
    pub document: String,
    /// It asks for pictures from elsewhere, and they were kept out.
    pub blocked: bool,
    pub has_quote: bool,
}

/// `inline` maps an attached picture's Content-ID to a `data:` address.
pub fn prepare(message: &Message, inline: &HashMap<String, String>, look: Look) -> Prepared {
    let blocked = AtomicBool::new(false);
    let body = match message.html.as_deref() {
        Some(html) => clean(html, inline, look.images, &blocked),
        None => from_text(message.text.as_deref().unwrap_or(&message.snippet)),
    };
    let has_quote =
        ["gmail_quote", "yahoo_quoted", "divRplyFwdMsg", "easel-quote", "type=\"cite\""]
            .iter()
            .any(|mark| body.contains(mark));
    let remote = if look.images { " https: http:" } else { "" };
    let quotes = if look.quotes { "" } else { HIDE_QUOTES };
    let dark = if look.dark { DARK } else { "" };
    let document = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\">\
         <meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; \
         img-src data:{remote}; style-src 'unsafe-inline'; font-src data:\">\
         <style>{CSS}{quotes}{dark}</style></head><body>{body}</body></html>"
    );
    Prepared { document, blocked: !look.images && blocked.into_inner(), has_quote }
}

fn is_remote(address: &str) -> bool {
    let address = address.trim().to_ascii_lowercase();
    ["http:", "https:", "//"].iter().any(|start| address.starts_with(start))
}

fn clean(
    html: &str,
    inline: &HashMap<String, String>,
    images: bool,
    blocked: &AtomicBool,
) -> String {
    let (inline, hit) = (inline.clone(), Arc::new(AtomicBool::new(false)));
    let seen = hit.clone();
    let filter = move |element: &str, attribute: &str, value: &str| -> Option<String> {
        if element == "img" && attribute == "src" {
            if let Some(id) = value.strip_prefix("cid:") {
                return inline.get(id.trim_matches(['<', '>'])).cloned();
            }
            if is_remote(value) && !images {
                seen.store(true, Ordering::Relaxed);
                return None;
            }
        } else if attribute == "background" || (attribute == "style" && value.contains("url(")) {
            // The policy is what stops it loading; this is only so it can be said.
            if !images {
                seen.store(true, Ordering::Relaxed);
            }
        }
        Some(value.to_string())
    };
    let cleaned = ammonia::Builder::default()
        .add_tags(["style", "font", "center"])
        .rm_clean_content_tags(["style"])
        .add_generic_attributes([
            "style",
            "class",
            "id",
            "align",
            "valign",
            "width",
            "height",
            "bgcolor",
            "background",
            "color",
            "face",
            "size",
            "border",
            "cellpadding",
            "cellspacing",
            "dir",
        ])
        .add_tag_attributes("blockquote", ["type"])
        .url_schemes(HashSet::from(["http", "https", "mailto", "tel", "cid", "data"]))
        .link_rel(Some("noopener noreferrer nofollow"))
        .attribute_filter(move |e, a, v| filter(e, a, v).map(Cow::from))
        .clean(html)
        .to_string();
    blocked.store(hit.load(Ordering::Relaxed), Ordering::Relaxed);
    cleaned
}

pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Plain text with its links made clickable and the mail it quotes marked.
fn from_text(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let linked = |lines: &[&str]| {
        let line = |line: &&str| {
            let words = line.split(' ').map(|word| {
                let safe = escape(word);
                if word.starts_with("https://") || word.starts_with("http://") {
                    format!("<a href=\"{safe}\">{safe}</a>")
                } else {
                    safe
                }
            });
            words.collect::<Vec<_>>().join(" ")
        };
        lines.iter().map(line).collect::<Vec<_>>().join("<br>")
    };
    match quote_start(&lines) {
        Some(at) => {
            let shown = linked(&lines[..at]);
            let shown = shown.trim_end_matches("<br>");
            format!("{shown}<div class=\"easel-quote\">{}</div>", linked(&lines[at..]))
        }
        None => linked(&lines),
    }
}

/// Where a plain-text reply starts repeating what it answers, when that runs to the end.
fn quote_start(lines: &[&str]) -> Option<usize> {
    let mut start = lines.len();
    for (at, line) in lines.iter().enumerate().rev() {
        let line = line.trim();
        if line.starts_with('>') {
            start = at;
        } else if !line.is_empty() {
            break;
        }
    }
    if start == lines.len() {
        return None;
    }
    if let Some(above) = lines[..start].iter().rposition(|line| !line.trim().is_empty())
        && lines[above].trim().ends_with("wrote:")
    {
        start = above;
    }
    lines[..start].iter().any(|line| !line.trim().is_empty()).then_some(start)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(html: &str) -> Message {
        Message { html: Some(html.into()), ..Message::default() }
    }

    #[test]
    fn nothing_runs_and_pictures_wait() {
        let mail = message(
            "<script>x()</script><p onclick=\"x()\">Hi</p><a href=\"javascript:x()\">a</a>\
             <img src=\"https://track.example/p.gif\"><img src=\"cid:logo\">",
        );
        let inline = HashMap::from([("logo".to_string(), "data:image/png;base64,AA".to_string())]);
        let out = prepare(&mail, &inline, Look::default());
        assert!(!out.document.contains("x()"));
        assert!(!out.document.contains("track.example"));
        assert!(out.document.contains("data:image/png;base64,AA"));
        assert!(out.blocked);
        let shown = prepare(&mail, &inline, Look { images: true, ..Look::default() });
        assert!(shown.document.contains("track.example") && !shown.blocked);
    }

    #[test]
    fn quoted_text_is_folded() {
        let mail = Message {
            text: Some("Yes.\n\nOn Tue, Ada wrote:\n> Lunch?".into()),
            ..Message::default()
        };
        let out = prepare(&mail, &HashMap::new(), Look::default());
        assert!(out.has_quote);
        assert!(out.document.contains("Yes.<div class=\"easel-quote\">"));
    }
}
