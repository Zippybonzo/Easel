//! How mentions and equations read within a line. The document only holds what one was called when
//! it was made, so this keeps what everything is called now.

use crate::dates;
use crate::math::{LARGER, Math};
use jiff::civil::Date;
use phoenix_doc::{Atom, FILL, Label, Props, plain_label};
use phoenix_ui::PageIcon;
use std::collections::HashMap;
use std::sync::RwLock;

/// What a page is called, and its icon.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Called {
    pub title: String,
    pub icon: Option<PageIcon>,
}

struct Known {
    /// Pages this person can see, by id.
    pages: Option<HashMap<String, Called>>,
    today: Option<Date>,
    /// How wide a [`FILL`] is, in ems.
    fill: f32,
}

static KNOWN: RwLock<Known> = RwLock::new(Known { pages: None, today: None, fill: 0.27 });

fn known<R>(read: impl FnOnce(&Known) -> R) -> R {
    read(&KNOWN.read().unwrap_or_else(|broken| broken.into_inner()))
}

fn learn<R>(change: impl FnOnce(&mut Known) -> R) -> R {
    change(&mut KNOWN.write().unwrap_or_else(|broken| broken.into_inner()))
}

pub(crate) fn install(fill: f32) {
    learn(|known| known.fill = fill.clamp(0.05, 1.));
    phoenix_doc::set_labeller(label);
}

pub(crate) fn page(id: &str) -> Option<Called> {
    known(|known| known.pages.as_ref()?.get(id).cloned())
}

/// True if that's news.
pub(crate) fn learn_page(id: &str, called: Called) -> bool {
    learn(|known| {
        let pages = known.pages.get_or_insert_default();
        if pages.get(id) == Some(&called) {
            return false;
        }
        pages.insert(id.to_string(), called);
        true
    })
}

/// True if the day has changed, and with it which one is "Tomorrow".
pub(crate) fn learn_today(today: Date) -> bool {
    known(|known| known.today != Some(today)) && learn(|known| known.today.replace(today)).is_some()
}

/// How many [`FILL`]s hold `ems` of room.
fn room(ems: f32) -> usize {
    (ems / known(|known| known.fill)).ceil() as usize
}

/// An emoji page icon goes in the text itself.
pub(crate) fn emoji_of(called: &Called) -> Option<&str> {
    match &called.icon {
        Some(PageIcon::Emoji { emoji }) => Some(emoji),
        _ => None,
    }
}

fn label(name: &str, props: &Props) -> Label {
    if name == "inlineEquation" {
        let latex = props.str("latex");
        return match Math::cached(latex, false) {
            Ok(math) if math.ems() > 0. => {
                Label { room: room(math.ems() * LARGER + 0.25), ..Default::default() }
            }
            _ => Label { text: latex.replace('\n', " "), ..Default::default() },
        };
    }
    if name != "mention" {
        return plain_label(name, props);
    }
    let icon = 1.375;
    match props.str("kind") {
        "page" => {
            let called = page(props.str("id")).unwrap_or_default();
            let title = match called.title.trim() {
                "" => props.str_or("label", "Untitled"),
                title => title,
            };
            let title = title.replace('\n', " ");
            match emoji_of(&called) {
                Some(emoji) => Label { text: format!("{emoji} {title}"), ..Default::default() },
                None => Label { room: room(icon), text: title, ..Default::default() },
            }
        }
        "link" => {
            let (url, title) = (props.str("url"), props.str("label"));
            let host = crate::embed::link_host(url);
            let text = match title {
                "" => host,
                title if title == url => host,
                title => format!("{host} {}", title.replace('\n', " ")),
            };
            Label { room: room(icon), text, ..Default::default() }
        }
        "date" => {
            let today = known(|known| known.today).unwrap_or_else(dates::today);
            let day = match props.str("date") {
                "" => "date".into(),
                day => dates::short(day, today),
            };
            match dates::reminder_time(props.str("reminder")) {
                Some(time) => {
                    Label { text: format!("@{day} {time}"), tail: room(1.25), room: 0 }
                }
                None => Label { text: format!("@{day}"), ..Default::default() },
            }
        }
        "agent" => plain_label(name, props),
        _ => {
            let name = props.str_or("label", "someone").trim_start_matches('@');
            Label { text: format!("@{}", name.replace('\n', " ")), ..Default::default() }
        }
    }
}

/// How much of a page or link mention's start isn't its title.
pub(crate) fn before_title(atom: &Atom, text: &str) -> usize {
    let kind = atom.props.str("kind");
    let own = &text[atom.range.clone()];
    match kind {
        "page" if atom.room == 0 => own.find(' ').map_or(0, |at| at + 1),
        "link" => {
            let host = crate::embed::link_host(atom.props.str("url")).len();
            // The host is all there is when the link has no title of its own.
            let end = atom.room + host;
            if end + 1 < own.len() { end + 1 } else { atom.room }
        }
        _ => atom.room,
    }
}

const _: () = assert!(FILL.len_utf8() == 1);

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn props(of: serde_json::Value) -> Props {
        Props(serde_json::from_value(of).unwrap())
    }

    #[test]
    fn mentions_say_what_things_are_called_now() {
        let page = props(json!({ "kind": "page", "id": "roadmap", "label": "Old name" }));
        let before = label("mention", &page);
        assert!(before.text == "Old name" && before.room > 0);
        let called = Called {
            title: "Roadmap".into(),
            icon: Some(PageIcon::Emoji { emoji: "🗺️".into() }),
        };
        assert!(learn_page("roadmap", called.clone()));
        assert!(!learn_page("roadmap", called));
        assert_eq!(label("mention", &page).text, "🗺️ Roadmap");

        learn_today(jiff::civil::date(2026, 12, 29));
        let date = props(json!({ "kind": "date", "date": "2026-12-30", "label": "x" }));
        assert_eq!(label("mention", &date).text, "@Tomorrow");
        let person = props(json!({ "kind": "user", "label": "Ada" }));
        assert_eq!(label("mention", &person).text, "@Ada");
        let link = props(json!({ "kind": "link", "url": "https://www.a.com/b", "label": "A page" }));
        assert_eq!(label("mention", &link).text, "a.com A page");
    }

    #[test]
    fn equations_keep_room_for_themselves() {
        let short = label("inlineEquation", &props(json!({ "latex": "x" })));
        let long = label("inlineEquation", &props(json!({ "latex": "x + y + z = 10" })));
        assert!(short.text.is_empty() && long.room > short.room * 3);
        assert_eq!(label("inlineEquation", &props(json!({ "latex": "\\frac{" }))).text, "\\frac{");
    }
}
