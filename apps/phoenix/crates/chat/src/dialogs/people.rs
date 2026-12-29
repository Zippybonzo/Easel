//! Finding people by name and picking some of them.

use crate::bits::person_avatar;
use crate::rooms::rooms;
use gpui_kit::base::input::{Input, InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable, InteractiveElement,
    IntoElement, KeyDownEvent, ParentElement, Render, Role, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_model::ChatPerson;
use phoenix_ui::{ActiveTheme, icon, motion, scrollbar};
use std::collections::HashSet;
use std::sync::Arc;

/// More than anyone scrolls: past this, typing finds them sooner.
const SHOWN: usize = 50;

/// Someone was picked, or let go.
pub(super) struct Picked;

pub(super) struct PeoplePicker {
    pub picked: Vec<ChatPerson>,
    exclude: HashSet<Arc<str>>,
    most: usize,
    input: Entity<InputState>,
    scroll: ScrollHandle,
}

impl EventEmitter<Picked> for PeoplePicker {}

impl Focusable for PeoplePicker {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.input.focus_handle(cx)
    }
}

impl PeoplePicker {
    pub fn new(
        exclude: HashSet<Arc<str>>,
        most: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder("Find people by name"));
        cx.subscribe_in(&input, window, |this, input, event, window, cx| match event {
            InputEvent::Change => {
                this.scroll.set_offset(Default::default());
                cx.notify();
            }
            InputEvent::PressEnter { .. } if !input.read(cx).is_composing() => {
                if let Some(first) = this.found(cx).first().cloned() {
                    this.toggle(first, window, cx);
                }
            }
            _ => {}
        })
        .detach();
        let rooms = rooms(cx);
        rooms.update(cx, |rooms, cx| rooms.load_everyone(cx));
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        Self { picked: Vec::new(), exclude, most, input, scroll: ScrollHandle::new() }
    }

    pub fn exclude(&mut self, ids: HashSet<Arc<str>>, cx: &mut Context<Self>) {
        self.picked.retain(|person| !ids.contains(&person.id));
        self.exclude = ids;
        cx.notify();
    }

    /// Those whose name has a word starting with what's typed.
    fn found(&self, cx: &mut Context<Self>) -> Vec<ChatPerson> {
        let words = self.input.read(cx).value().trim().to_lowercase();
        let rooms = rooms(cx);
        let Some(everyone) = rooms.read(cx).everyone() else {
            return Vec::new();
        };
        everyone
            .filter(|person| !self.exclude.contains(&person.id))
            .filter(|person| {
                let name = person.name.to_lowercase();
                name.starts_with(&words)
                    || name.split_whitespace().any(|word| word.starts_with(&words))
            })
            .take(SHOWN)
            .cloned()
            .collect()
    }

    fn toggle(&mut self, person: ChatPerson, window: &mut Window, cx: &mut Context<Self>) {
        match self.picked.iter().position(|one| one.id == person.id) {
            Some(at) => drop(self.picked.remove(at)),
            None if self.picked.len() < self.most => self.picked.push(person),
            None => return,
        }
        self.input.update(cx, |input, cx| input.set_value("", window, cx));
        let hint = if self.picked.is_empty() { "Find people by name" } else { "" };
        self.input.update(cx, |input, cx| {
            input.set_placeholder(hint, window, cx);
            input.focus(window, cx);
        });
        cx.emit(Picked);
        cx.notify();
    }

    /// Backspace in an empty box takes the last one out.
    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if event.keystroke.key == "backspace"
            && self.input.read(cx).value().is_empty()
            && let Some(last) = self.picked.last().cloned()
        {
            self.toggle(last, window, cx);
            cx.stop_propagation();
        }
    }
}

impl Render for PeoplePicker {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let focused = self.input.focus_handle(cx).is_focused(window);
        let tokens: Vec<_> = self
            .picked
            .iter()
            .map(|person| {
                let (one, lit) = (person.clone(), theme.accent_bg_hover);
                let token = div()
                    .h(px(24.))
                    .pl(px(3.))
                    .pr(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(5.))
                    .rounded_full()
                    .bg(theme.accent_bg)
                    .text_color(theme.accent_text)
                    .text_size(px(13.))
                    .child(person_avatar(Some(person), px(16.)))
                    .child(person.name.to_string())
                    .child(
                        div()
                            .id(SharedString::from(format!("drop-{}", person.id)))
                            .role(Role::Button)
                            .aria_label(format!("Remove {}", person.name))
                            .size(px(16.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .cursor_pointer()
                            .hover(move |s| s.bg(lit))
                            .child(icon("X").size(px(11.)))
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.toggle(one.clone(), window, cx);
                            })),
                    );
                motion::fade_in(token, SharedString::from(format!("token-{}", person.id)), cx)
            })
            .collect();
        let picked: HashSet<_> = self.picked.iter().map(|person| person.id.clone()).collect();
        let loading = rooms(cx).read(cx).everyone().is_none();
        let found = self.found(cx);
        let typed = !self.input.read(cx).value().trim().is_empty();
        let list = if loading {
            vec![note("Loading people…", cx).into_any_element()]
        } else if found.is_empty() {
            let words = if typed { "Nobody by that name." } else { "Everyone’s already in here." };
            vec![note(words, cx).into_any_element()]
        } else {
            let rows = found.into_iter().map(|person| {
                let (on, wash) = (picked.contains(&person.id), theme.bg_hover);
                let one = person.clone();
                pick_row()
                    .id(SharedString::from(format!("pick-{}", person.id)))
                    .role(Role::Button)
                    .aria_label(person.name.to_string())
                    .cursor_pointer()
                    .hover(move |s| s.bg(wash))
                    .child(person_avatar(Some(&person), px(24.)))
                    .child(div().flex_1().min_w_0().truncate().child(person.name.to_string()))
                    .when(on, |row| {
                        row.child(icon("Check").size(px(14.)).color(theme.accent_text))
                    })
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.toggle(one.clone(), window, cx);
                    }))
                    .into_any_element()
            });
            rows.collect()
        };
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                phoenix_ui::field(focused, cx)
                    .id("people")
                    .h_auto()
                    .min_h(px(36.))
                    .px(px(8.))
                    .py(px(4.))
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(4.))
                    .rounded(px(8.))
                    .cursor_text()
                    .capture_key_down(cx.listener(Self::key))
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.input.update(cx, |input, cx| input.focus(window, cx));
                    }))
                    .children(tokens)
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(120.))
                            .text_size(px(14.))
                            .line_height(px(20.))
                            .child(Input::new(&self.input)),
                    ),
            )
            .child(
                div()
                    .relative()
                    .mx(px(-4.))
                    .child(
                        div()
                            .id("found")
                            .track_scroll(&self.scroll)
                            .max_h(px(300.))
                            .overflow_y_scroll()
                            .children(list),
                    )
                    .child(scrollbar("found-bar", &self.scroll)),
            )
    }
}

pub(super) fn note(words: impl Into<SharedString>, cx: &App) -> gpui_kit::Div {
    div()
        .p(px(12.))
        .text_size(px(13.))
        .text_color(cx.theme().text_tertiary)
        .child(words.into())
}

pub(super) fn pick_row() -> gpui_kit::Div {
    div()
        .min_h(px(40.))
        .px(px(8.))
        .py(px(4.))
        .flex()
        .items_center()
        .gap(px(10.))
        .rounded(px(6.))
        .text_size(px(14.))
}
