//! The headings channels sit under, for the whole workspace: adding, renaming, ordering.

use super::{answer, field, text};
use crate::bits::plural;
use crate::rooms::rooms;
use gpui_kit::base::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::{
    App, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, MouseButton, MouseDownEvent, MouseMoveEvent,
    ParentElement, Pixels, Render, SharedString, Styled, Window,
    div, prelude::FluentBuilder, px,
};
use phoenix_core::store;
use phoenix_model::ChatCategory;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Confirm, DialogFrame, IconButton, TextInput, icon,
};
use std::collections::HashMap;
use std::sync::Arc;

const NAME_MAX: usize = 40;
const ROW: f32 = 38.;
const GAP: f32 = 4.;

/// The row being moved: where it was picked up, and how far it's come.
struct Moving {
    id: Arc<str>,
    from: Pixels,
    by: Pixels,
}

pub(super) struct Categories {
    name: Entity<InputState>,
    /// One field for each, made as they turn up.
    names: HashMap<Arc<str>, Entity<InputState>>,
    counts: Option<HashMap<Arc<str>, u64>>,
    moving: Option<Moving>,
    busy: bool,
}

impl EventEmitter<DismissEvent> for Categories {}

impl Focusable for Categories {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.focus_handle(cx)
    }
}

fn tidy(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl Categories {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let name = field("New category, e.g. Projects", "", NAME_MAX, window, cx);
        cx.subscribe_in(&name, window, |this, name, event, window, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) && !name.read(cx).is_composing() {
                this.add(window, cx);
            }
        })
        .detach();
        let rooms = rooms(cx);
        cx.observe(&rooms, |_, _, cx| cx.notify()).detach();
        // Every channel there is, not only those this person joined.
        let all = store(cx).read(cx).client.browse_channels();
        cx.spawn(async move |this, cx: &mut gpui_kit::AsyncApp| {
            let Ok(all) = all.await else { return };
            let mut counts = HashMap::new();
            for id in all.into_iter().filter_map(|room| room.category_id) {
                *counts.entry(id).or_default() += 1;
            }
            let _ = this.update(cx, |this: &mut Self, cx| {
                this.counts = Some(counts);
                cx.notify();
            });
        })
        .detach();
        Self {
            name,
            names: HashMap::new(),
            counts: None,
            moving: None,
            busy: false,
        }
    }

    fn sorted(&self, cx: &mut Context<Self>) -> Vec<ChatCategory> {
        let mut list = rooms(cx).read(cx).categories().to_vec();
        list.sort_by_key(|category| category.position);
        list
    }

    fn put(&self, list: Vec<ChatCategory>, cx: &mut Context<Self>) {
        rooms(cx).update(cx, |rooms, cx| rooms.set_categories(list, cx));
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = tidy(&text(&self.name, cx));
        if name.is_empty() || self.busy {
            return;
        }
        self.busy = true;
        let reply = store(cx).read(cx).client.add_category(&name);
        self.name.update(cx, |input, cx| input.set_value("", window, cx));
        answer(reply, cx, |this, made, cx| {
            this.busy = false;
            if let Some(made) = made {
                let mut list = this.sorted(cx);
                list.push(made);
                this.put(list, cx);
            }
        });
    }

    fn rename(&mut self, id: &Arc<str>, window: &mut Window, cx: &mut Context<Self>) {
        let before = self.sorted(cx);
        let Some(input) = self.names.get(id).cloned() else { return };
        let Some(was) = before.iter().find(|one| one.id == *id).map(|one| one.name.clone()) else {
            return;
        };
        let name = tidy(&text(&input, cx));
        if name.is_empty() || name == was.as_ref() {
            return input.update(cx, |input, cx| input.set_value(was.to_string(), window, cx));
        }
        let mut list = before.clone();
        for one in list.iter_mut().filter(|one| one.id == *id) {
            one.name = name.as_str().into();
        }
        self.put(list, cx);
        let reply = store(cx).read(cx).client.rename_category(id, &name);
        answer(reply, cx, move |this, done, cx| {
            if done.is_none() {
                this.put(before, cx);
                this.names.clear();
            }
        });
    }

    fn remove(&mut self, one: ChatCategory, window: &mut Window, cx: &mut Context<Self>) {
        let used = self.count(&one.id, cx) > 0;
        let detail = match used {
            true => "Its channels stay, without a category.",
            false => "Nothing is in it, so nothing else changes.",
        };
        let this = cx.weak_entity();
        let ask = Confirm::new(format!("Delete {}?", one.name)).detail(detail);
        ask.action("Delete category").ask(window, cx, move |_, cx| {
            let _ = this.update(cx, |this, cx| {
                let before = this.sorted(cx);
                this.put(before.iter().filter(|c| c.id != one.id).cloned().collect(), cx);
                let reply = store(cx).read(cx).client.delete_category(&one.id);
                answer(reply, cx, move |this, done, cx| match done {
                    Some(_) => rooms(cx).update(cx, |rooms, cx| rooms.refresh(cx)),
                    None => this.put(before, cx),
                });
            });
        });
    }

    fn count(&self, id: &Arc<str>, cx: &mut Context<Self>) -> u64 {
        match &self.counts {
            Some(counts) => counts.get(id).copied().unwrap_or(0),
            None => {
                let rooms = rooms(cx);
                let list = rooms.read(cx).list().iter();
                list.filter(|room| room.category_id.as_ref() == Some(id)).count() as u64
            }
        }
    }

    /// Where the moving row would land.
    fn landing(&self, from: usize, count: usize) -> usize {
        let by = self.moving.as_ref().map_or(0., |moving| f32::from(moving.by));
        let to = from as f32 + by / (ROW + GAP);
        (to.round().max(0.) as usize).min(count - 1)
    }

    fn dropped(&mut self, cx: &mut Context<Self>) {
        let before = self.sorted(cx);
        let Some(moving) = &self.moving else { return };
        let from = before.iter().position(|one| one.id == moving.id);
        let to = from.map(|from| self.landing(from, before.len()));
        self.moving = None;
        cx.notify();
        let (Some(from), Some(to)) = (from, to) else { return };
        if from == to {
            return;
        }
        let mut list = before.clone();
        let one = list.remove(from);
        list.insert(to, one);
        for (at, one) in list.iter_mut().enumerate() {
            one.position = at as i64;
        }
        let ids: Vec<_> = list.iter().map(|one| one.id.clone()).collect();
        self.put(list, cx);
        let reply = store(cx).read(cx).client.order_categories(&ids);
        answer(reply, cx, move |this, done, cx| {
            if done.is_none() {
                this.put(before, cx);
            }
        });
    }

    fn input(
        &mut self,
        one: &ChatCategory,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<InputState> {
        if let Some(input) = self.names.get(&one.id) {
            return input.clone();
        }
        let input = field("", &one.name, NAME_MAX, window, cx);
        let id = one.id.clone();
        cx.subscribe_in(&input, window, move |this, input, event, window, cx| match event {
            InputEvent::PressEnter { .. } if !input.read(cx).is_composing() => window.blur(cx),
            InputEvent::Blur => this.rename(&id, window, cx),
            _ => {}
        })
        .detach();
        self.names.insert(one.id.clone(), input.clone());
        input
    }

    fn row(
        &mut self,
        at: usize,
        one: &ChatCategory,
        shift: Pixels,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let theme = cx.theme().clone();
        let input = self.input(one, window, cx);
        let focused = input.focus_handle(cx).is_focused(window);
        let lifted = self.moving.as_ref().is_some_and(|moving| moving.id == one.id);
        let (count, wash, faint) = (self.count(&one.id, cx), theme.bg_hover, theme.text_tertiary);
        let (id, back, was) = (one.id.clone(), input.clone(), one.name.to_string());
        let gone = one.clone();
        div()
            .id(SharedString::from(format!("category-{}", one.id)))
            .absolute()
            .left_0()
            .right_0()
            .top(px(at as f32 * (ROW + GAP)) + shift)
            .h(px(ROW))
            .px(px(4.))
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .border_1()
            .border_color(theme.border)
            .when(lifted, |row| row.shadow(theme.shadow_popover.clone()))
            .child(
                div()
                    .id("grip")
                    .w(px(20.))
                    .h(px(28.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .cursor_grab()
                    .child(icon("GripVertical").size(px(14.)).color(faint))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                            window.prevent_default();
                            this.moving = Some(Moving {
                                id: id.clone(),
                                from: event.position.y,
                                by: px(0.),
                            });
                            cx.notify();
                        }),
                    ),
            )
            .child(
                div()
                    .id("name")
                    .flex_1()
                    .min_w_0()
                    .h(px(28.))
                    .px(px(6.))
                    .flex()
                    .items_center()
                    .rounded(px(6.))
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .font_weight(FontWeight::MEDIUM)
                    .map(|name| match focused {
                        true => name.bg(theme.bg_input).shadow(theme.shadow_focus.clone()),
                        false => name.hover(move |s| s.bg(wash)),
                    })
                    .capture_action(move |_: &Escape, window, cx| {
                        cx.stop_propagation();
                        back.update(cx, |input, cx| input.set_value(was.clone(), window, cx));
                        window.blur(cx);
                    })
                    .child(Input::new(&input)),
            )
            .child(
                div()
                    .flex_none()
                    .text_size(px(12.))
                    .text_color(faint)
                    .child(plural(count, "channel", "channels")),
            )
            .child(
                IconButton::new("delete", "Trash2", "Delete category")
                    .size(px(28.), px(14.))
                    .hover_color(theme.danger_text)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.remove(gone.clone(), window, cx);
                    })),
            )
    }
}

impl Render for Categories {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let list = self.sorted(cx);
        let count = list.len();
        let from = self
            .moving
            .as_ref()
            .and_then(|moving| list.iter().position(|one| one.id == moving.id));
        let to = from.map(|from| self.landing(from, count));
        let tall = px(count as f32 * (ROW + GAP) - GAP);
        let mut rows = Vec::new();
        for (at, one) in list.iter().enumerate() {
            let step = px(ROW + GAP);
            let shift = match (from, to) {
                (Some(from), _) if from == at => {
                    let by = self.moving.as_ref().map_or(px(0.), |moving| moving.by);
                    let top = step * at as f32;
                    by.clamp(-top, tall - px(ROW) - top)
                }
                (Some(from), Some(to)) if from < at && at <= to => -step,
                (Some(from), Some(to)) if to <= at && at < from => step,
                _ => px(0.),
            };
            rows.push((from == Some(at), self.row(at, one, shift, window, cx).into_any_element()));
        }
        // The one being moved goes over the rest.
        rows.sort_by_key(|(lifted, _)| *lifted);
        let body = if rows.is_empty() {
            div()
                .px(px(12.))
                .py(px(16.))
                .rounded(px(8.))
                .bg(theme.bg_secondary)
                .text_center()
                .text_size(px(13.))
                .line_height(px(19.5))
                .text_color(theme.text_secondary)
                .child(
                    "No categories yet. Add one, then move channels into it from a channel’s \
                     settings or its right-click menu.",
                )
        } else {
            div()
                .relative()
                .h(tall)
                .children(rows.into_iter().map(|(_, row)| row))
        };
        let ready = !text(&self.name, cx).is_empty();
        div()
            .flex()
            .flex_col()
            .min_h_0()
            .max_h_full()
            .when(self.moving.is_some(), |this| {
                this.cursor_grabbing()
                    .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                        if event.pressed_button != Some(MouseButton::Left) {
                            return this.dropped(cx);
                        }
                        if let Some(moving) = &mut this.moving {
                            moving.by = event.position.y - moving.from;
                            cx.notify();
                        }
                    }))
                    .on_mouse_up(MouseButton::Left, cx.listener(|this, _, _, cx| this.dropped(cx)))
                    .on_mouse_up_out(
                        MouseButton::Left,
                        cx.listener(|this, _, _, cx| this.dropped(cx)),
                    )
            })
            .child(
                DialogFrame::new("Channel categories")
                    .description(
                        "Group the workspace’s channels under headings, for everyone. Channels \
                         without one sit at the top.",
                    )
                    .child(
                        div().flex().flex_col().gap(px(12.)).child(body).child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(div().flex_1().child(TextInput::new(&self.name)))
                                .child(
                                    Button::new("add", "Add")
                                        .icon("Plus")
                                        .disabled(!ready)
                                        .busy(self.busy)
                                        .on_click(cx.listener(|this, _, window, cx| {
                                            this.add(window, cx);
                                        })),
                                ),
                        ),
                    )
                    .footer(
                        Button::new("done", "Done")
                            .kind(ButtonKind::Primary)
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
                    ),
            )
    }
}
