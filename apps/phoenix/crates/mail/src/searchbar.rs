//! The search box: words search the open view as they're typed, and a person, a label or an
//! operator (`from:`, `to:`, `label:`, `has:`, `is:`) picked from under it becomes a filter chip.

use crate::desk::Desk;
use crate::parts::{face, label_chip};
use crate::search::{Chip, Is, Operator, operator};
use crate::types::{Boot, Contact};
use gpui_kit::base::input::{InputEvent, InputState, Backspace, MoveDown, MoveUp};
use gpui_kit::{
    AnyElement, AppContext, AsyncApp, Context, Entity, EventEmitter, InteractiveElement,
    IntoElement, MouseButton, ParentElement, Render, SharedString, StatefulInteractiveElement,
    Styled, Subscription, Task, Window, deferred, div, prelude::FluentBuilder, px,
};
use phoenix_ui::{ActiveTheme, TextInput, icon};
use serde::Deserialize;
use std::time::Duration;

/// Enter was pressed with nothing to pick: back to the list.
pub struct Done;

#[derive(Clone)]
enum Takes {
    Chip(Chip),
    /// Typed into the box, to be finished.
    Operator(Operator),
}

#[derive(Clone)]
struct Suggestion {
    takes: Takes,
    title: SharedString,
    hint: SharedString,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Found {
    contacts: Vec<Contact>,
}

pub struct SearchBar {
    desk: Entity<Desk>,
    input: Entity<InputState>,
    people: Vec<Contact>,
    asked: Option<String>,
    looking: Task<()>,
    open: bool,
    active: usize,
    /// The arrows have been used, so Enter means the one lit.
    moved: bool,
    _typed: Subscription,
}

impl EventEmitter<Done> for SearchBar {}

impl SearchBar {
    pub fn new(desk: Entity<Desk>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Search mail"));
        let typed = cx.subscribe_in(&input, window, |this, _, event, window, cx| match event {
            InputEvent::Change => this.changed(cx),
            InputEvent::Focus => {
                this.open = true;
                cx.notify();
            }
            InputEvent::Blur => {
                this.open = false;
                cx.notify();
            }
            InputEvent::PressEnter { .. } => this.enter(window, cx),
        });
        Self {
            desk,
            input,
            people: Vec::new(),
            asked: None,
            looking: Task::ready(()),
            open: false,
            active: 0,
            moved: false,
            _typed: typed,
        }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    /// Puts these words in the box and searches for them.
    pub fn set(&mut self, words: SharedString, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| input.set_value(words.clone(), window, cx));
        self.changed(cx);
    }

    fn text(&self, cx: &gpui_kit::App) -> String {
        self.input.read(cx).value().to_string()
    }

    fn changed(&mut self, cx: &mut Context<Self>) {
        let text = self.text(cx);
        (self.active, self.moved, self.open) = (0, false, true);
        let found = operator(&text);
        // An operator half typed isn't something to look for.
        let words = if found.is_some() { "" } else { text.trim() };
        let words: SharedString = words.to_string().into();
        self.desk.update(cx, |desk, cx| desk.search(words, cx));
        let person = match found {
            Some((Operator::From | Operator::To, rest)) => Some(rest.to_string()),
            Some(_) => None,
            None => Some(text.trim().to_string()).filter(|text| !text.is_empty()),
        };
        self.look_up(person, cx);
        cx.notify();
    }

    fn look_up(&mut self, person: Option<String>, cx: &mut Context<Self>) {
        if person == self.asked {
            return;
        }
        self.asked = person.clone();
        let Some(person) = person else {
            self.people.clear();
            self.looking = Task::ready(());
            return;
        };
        let client = self.desk.read(cx).mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        self.looking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(120)).await;
            let asked: String =
                url::form_urlencoded::byte_serialize(person.as_bytes()).collect();
            let found = client.get::<Found>(&format!("/api/mail/contacts?q={asked}")).await;
            let _ = this.update(cx, |this, cx| {
                this.people = found.map(|found| found.contacts).unwrap_or_default();
                this.people.truncate(5);
                cx.notify();
            });
        });
    }

    fn suggestions(&self, cx: &gpui_kit::App) -> Vec<Suggestion> {
        let desk = self.desk.read(cx);
        let boot = desk.boot(cx);
        let text = self.text(cx);
        let mut out = suggestions(&text, &self.people, boot.as_deref());
        out.retain(|one| match &one.takes {
            Takes::Chip(chip) => !desk.chips.iter().any(|have| have.same(chip)),
            Takes::Operator(_) => true,
        });
        out
    }

    fn pick(&mut self, takes: Takes, window: &mut Window, cx: &mut Context<Self>) {
        match takes {
            Takes::Operator(one) => self.set(one.text().into(), window, cx),
            Takes::Chip(chip) => {
                self.desk.update(cx, |desk, cx| {
                    let mut chips = desk.chips.clone();
                    chips.push(chip);
                    desk.set_chips(chips, cx);
                });
                self.set(SharedString::default(), window, cx);
            }
        }
        self.focus(window, cx);
    }

    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        // Plain words are already searched for: Enter takes a suggestion only when asked to.
        let meant = self.moved || operator(&text).is_some();
        let found = if self.open { self.suggestions(cx) } else { Vec::new() };
        match found.get(self.active).filter(|_| meant) {
            Some(one) => {
                let takes = one.takes.clone();
                self.pick(takes, window, cx);
            }
            None => cx.emit(Done),
        }
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let count = self.suggestions(cx).len();
        if count == 0 {
            return;
        }
        // The first press lights the first, which is already where Enter would go.
        self.active = (self.active as isize + by).rem_euclid(count as isize) as usize;
        (self.moved, self.open) = (true, true);
        cx.notify();
    }

    fn list(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let found = self.open.then(|| self.suggestions(cx)).filter(|found| !found.is_empty())?;
        let theme = cx.theme();
        let (back, border, hover, soft, faint) = (
            theme.bg_primary,
            theme.border,
            theme.bg_hover,
            theme.text_secondary,
            theme.text_tertiary,
        );
        let rows: Vec<AnyElement> = found
            .into_iter()
            .enumerate()
            .map(|(ix, one)| {
                let mark: AnyElement = match &one.takes {
                    Takes::Chip(Chip::From { value, label } | Chip::To { value, label }) => {
                        face(label, value, None, px(18.))
                    }
                    takes => {
                        let symbol = match takes {
                            Takes::Chip(Chip::Label { .. }) => "Tag",
                            Takes::Chip(Chip::HasAttachment) => "Paperclip",
                            Takes::Chip(Chip::Is(Is::Starred)) => "Star",
                            Takes::Chip(Chip::Is(_)) => "Mail",
                            _ => "Search",
                        };
                        icon(symbol).size(px(14.)).color(soft).into_any_element()
                    }
                };
                div()
                    .id(("suggestion", ix))
                    .px(px(8.))
                    .py(px(5.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .when(ix == self.active, |this| this.bg(hover))
                    .hover(move |style| style.bg(hover))
                    .child(div().w(px(18.)).flex().justify_center().child(mark))
                    .child(div().flex_1().min_w_0().truncate().child(one.title.clone()))
                    .child(div().flex_none().text_size(px(12.)).text_color(faint).child(one.hint))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, _, window, cx| {
                            // The box keeps the keys.
                            window.prevent_default();
                            cx.stop_propagation();
                            this.pick(one.takes.clone(), window, cx);
                        }),
                    )
                    .into_any_element()
            })
            .collect();
        Some(
            div()
                .absolute()
                .top(px(32.))
                .right_0()
                .w(px(300.))
                .p(px(4.))
                .occlude()
                .bg(back)
                .border_1()
                .border_color(border)
                .rounded(px(8.))
                .shadow_lg()
                .text_size(px(14.))
                .children(rows)
                .into_any_element(),
        )
    }
}

fn suggestions(text: &str, people: &[Contact], boot: Option<&Boot>) -> Vec<Suggestion> {
    let chip = |chip: Chip, title: SharedString, hint: SharedString| Suggestion {
        takes: Takes::Chip(chip),
        title,
        hint,
    };
    let person = |one: &Contact, to: bool| {
        let name = one.name.clone().filter(|name| !name.trim().is_empty());
        let label = name.clone().unwrap_or_else(|| one.address.clone());
        let title = format!("{} {label}", if to { "To" } else { "From" }).into();
        let hint = name.map(|_| SharedString::from(&one.address)).unwrap_or_default();
        let value = one.address.clone();
        let made = if to { Chip::To { value, label } } else { Chip::From { value, label } };
        chip(made, title, hint)
    };
    let labels = |words: &str| {
        let words = words.to_lowercase();
        let all = boot.map(|boot| boot.labels.as_slice()).unwrap_or_default();
        all.iter()
            .filter(|label| label.name.to_lowercase().contains(&words))
            .take(5)
            .map(|label| {
                let made = Chip::Label {
                    id: label.id.clone(),
                    name: label.name.clone(),
                    color: label.color.clone(),
                };
                chip(made, SharedString::from(&label.name), "Label".into())
            })
            .collect::<Vec<_>>()
    };
    let flags = |words: &str, has: bool, is: bool| {
        let words = words.to_lowercase();
        let has = has.then_some((Chip::HasAttachment, "Has attachment"));
        let states = [(Is::Unread, "Unread"), (Is::Read, "Read"), (Is::Starred, "Starred")];
        let states = states.into_iter().filter(|_| is);
        has.into_iter()
            .chain(states.map(|(state, name)| (Chip::Is(state), name)))
            .filter(|(_, name)| name.to_lowercase().starts_with(&words))
            .map(|(made, name)| chip(made, name.into(), SharedString::default()))
            .collect::<Vec<_>>()
    };
    match operator(text) {
        Some((which @ (Operator::From | Operator::To), rest)) => {
            let to = which == Operator::To;
            let mut out: Vec<_> = people.iter().map(|one| person(one, to)).collect();
            // Part of a name or a domain will do as well.
            if !rest.is_empty() && !people.iter().any(|one| &*one.address == rest) {
                let (value, label): (std::sync::Arc<str>, std::sync::Arc<str>) =
                    (rest.into(), rest.into());
                let title = format!("{} “{rest}”", if to { "To" } else { "From" }).into();
                let made = if to { Chip::To { value, label } } else { Chip::From { value, label } };
                out.push(chip(made, title, SharedString::default()));
            }
            out
        }
        Some((Operator::Label, rest)) => labels(rest),
        Some((Operator::Has, _)) => flags("", true, false),
        Some((Operator::Is, rest)) => flags(rest, false, true),
        None => {
            let words = text.trim();
            if words.is_empty() {
                return Operator::ALL
                    .into_iter()
                    .map(|one| Suggestion {
                        takes: Takes::Operator(one),
                        title: one.text().into(),
                        hint: one.hint().into(),
                    })
                    .collect();
            }
            let mut out: Vec<_> = people.iter().take(3).map(|one| person(one, false)).collect();
            out.extend(labels(words).into_iter().take(2));
            out.extend(flags(words, true, true));
            out
        }
    }
}

/// The chips that are on, each with a way off.
pub fn chips(desk: &Entity<Desk>, cx: &mut gpui_kit::App) -> Option<gpui_kit::Div> {
    let chips = desk.read(cx).chips.clone();
    if chips.is_empty() {
        return None;
    }
    let theme = cx.theme();
    let (border, faint, soft) = (theme.border, theme.text_tertiary, theme.bg_secondary);
    let mut row = div()
        .flex_none()
        .px(px(12.))
        .py(px(6.))
        .flex()
        .flex_wrap()
        .items_center()
        .gap(px(6.))
        .border_b_1()
        .border_color(border);
    for (ix, one) in chips.iter().enumerate() {
        let desk = desk.clone();
        let body: AnyElement = match one {
            Chip::Label { name, color, .. } => {
                label_chip(SharedString::from(name), color, false, 22., 13., cx).into_any_element()
            }
            one => div().text_size(px(13.)).child(one.text()).into_any_element(),
        };
        row = row.child(
            div()
                .id(("chip", ix))
                .h(px(24.))
                .px(px(6.))
                .flex()
                .items_center()
                .gap(px(4.))
                .rounded(px(5.))
                .bg(soft)
                .cursor_pointer()
                .child(body)
                .child(icon("X").size(px(11.)).color(faint))
                .on_click(move |_, _, cx| {
                    desk.update(cx, |desk, cx| {
                        let mut chips = desk.chips.clone();
                        if ix < chips.len() {
                            chips.remove(ix);
                        }
                        desk.set_chips(chips, cx);
                    });
                }),
        );
    }
    Some(row)
}

impl Render for SearchBar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let list = self.list(cx);
        div()
            .relative()
            .w_full()
            .capture_action(cx.listener(|this, _: &MoveDown, _, cx| {
                cx.stop_propagation();
                this.step(1, cx);
            }))
            .capture_action(cx.listener(|this, _: &MoveUp, _, cx| {
                cx.stop_propagation();
                this.step(-1, cx);
            }))
            .capture_action(cx.listener(|this, _: &Backspace, _, cx| {
                if this.text(cx).is_empty() && !this.desk.read(cx).chips.is_empty() {
                    cx.stop_propagation();
                    this.desk.update(cx, |desk, cx| {
                        let mut chips = desk.chips.clone();
                        chips.pop();
                        desk.set_chips(chips, cx);
                    });
                }
            }))
            .child(TextInput::new(&self.input).icon("Search").clearable().height(px(28.)))
            .children(list.map(|list| deferred(list).with_priority(1)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(text: &str) -> Vec<String> {
        suggestions(text, &[], None).into_iter().map(|one| one.title.to_string()).collect()
    }

    #[test]
    fn an_empty_box_offers_the_operators() {
        assert_eq!(titles(""), ["from:", "to:", "label:", "has:", "is:"]);
    }

    #[test]
    fn what_follows_an_operator_narrows_what_it_offers() {
        assert_eq!(titles("is:st"), ["Starred"]);
        assert_eq!(titles("has:"), ["Has attachment"]);
        assert_eq!(titles("from:ada"), ["From “ada”"]);
        assert!(titles("zzz").is_empty());
    }
}
