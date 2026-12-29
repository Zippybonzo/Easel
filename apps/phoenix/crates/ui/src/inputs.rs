//! What people fill in: text fields, checkboxes, switches, choices and sliders.

use crate::motion::{FADE, ease_out};
use crate::{ActiveTheme, IconName, Menu, Spot, icon};
use gpui_kit::base::input::{Input, InputState, Textarea, TextareaState};
use gpui_kit::base::{Transition, transition};
use gpui_kit::{
    AnyElement, App, Bounds, ElementId, Entity, Focusable, FontWeight, Hsla, InteractiveElement,
    IntoElement, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, Pixels,
    RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled, Toggled, Window, canvas,
    div, prelude::FluentBuilder, px, relative,
};
use std::cell::Cell;
use std::rc::Rc;

type Change<T> = Rc<dyn Fn(T, &mut Window, &mut App)>;

/// A one-line text field, drawn as the web app's `Input`. The text lives in the `InputState`,
/// which is what to subscribe to.
#[derive(IntoElement)]
pub struct TextInput {
    state: Entity<InputState>,
    leading: Option<IconName>,
    trailing: Option<AnyElement>,
    invalid: bool,
    disabled: bool,
    clearable: bool,
    height: Pixels,
}

impl TextInput {
    pub fn new(state: &Entity<InputState>) -> Self {
        Self {
            state: state.clone(),
            leading: None,
            trailing: None,
            invalid: false,
            disabled: false,
            clearable: false,
            height: px(32.),
        }
    }

    pub fn icon(mut self, icon: IconName) -> Self {
        self.leading = Some(icon);
        self
    }

    pub fn trailing(mut self, element: impl IntoElement) -> Self {
        self.trailing = Some(element.into_any_element());
        self
    }

    /// Edged in red. Say what's wrong underneath.
    pub fn invalid(mut self, invalid: bool) -> Self {
        self.invalid = invalid;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    /// A cross that empties it, for a search or a filter.
    pub fn clearable(mut self) -> Self {
        self.clearable = true;
        self
    }

    pub fn height(mut self, height: Pixels) -> Self {
        self.height = height;
        self
    }
}

/// The edge every field has: a hairline, blue with a soft ring while it has the keyboard.
fn edged<E: Styled>(element: E, focused: bool, invalid: bool, cx: &App) -> E {
    let theme = cx.theme();
    let element = element
        .rounded(px(6.))
        // Solid, or the ring's shadow shows through it.
        .bg(theme.bg_primary.blend(theme.bg_input))
        .border_1()
        .border_color(match (invalid, focused) {
            (true, _) => theme.danger,
            (_, true) => theme.accent,
            _ => theme.border,
        });
    if focused && !invalid { element.shadow(theme.shadow_focus.clone()) } else { element }
}

impl RenderOnce for TextInput {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focused = self.state.focus_handle(cx).is_focused(window);
        let filled = self.clearable && !self.state.read(cx).value().is_empty();
        let theme = cx.theme();
        let (faint, wash) = (theme.text_tertiary, theme.bg_hover);
        let state = self.state.clone();
        // A search page's own field, rather than one in a form.
        let big = self.height >= px(40.);
        let mark = px(if big { 16. } else { 14. });
        edged(div(), focused, self.invalid, cx)
            .h(self.height)
            .w_full()
            .px(px(if big { 9. } else { 7. }))
            .flex()
            .items_center()
            .gap(px(if big { 10. } else { 6. }))
            .text_size(px(if big { 15. } else { 14. }))
            .line_height(px(20.))
            .when(self.disabled, |this| this.opacity(0.5))
            .children(self.leading.map(|name| icon(name).size(mark).color(faint)))
            .child(div().flex_1().min_w_0().child(Input::new(&self.state)))
            .when(filled, |this| {
                this.child(
                    div()
                        .id("clear")
                        .role(Role::Button)
                        .aria_label("Clear")
                        .size(px(20.))
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded_full()
                        .cursor_pointer()
                        .hover(move |style| style.bg(wash))
                        .child(icon("X").size(px(14.)).color(faint))
                        .on_click(move |_, window, cx| {
                            state.update(cx, |state, cx| {
                                state.set_value("", window, cx);
                                state.focus(window, cx);
                            });
                        }),
                )
            })
            .children(self.trailing)
    }
}

/// Several lines. Give the state `auto_grow(least, most)` for how tall it gets.
#[derive(IntoElement)]
pub struct TextArea {
    state: Entity<TextareaState>,
    invalid: bool,
}

impl TextArea {
    pub fn new(state: &Entity<TextareaState>) -> Self {
        Self { state: state.clone(), invalid: false }
    }

    pub fn invalid(mut self, invalid: bool) -> Self {
        self.invalid = invalid;
        self
    }
}

impl RenderOnce for TextArea {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focused = self.state.focus_handle(cx).is_focused(window);
        edged(div(), focused, self.invalid, cx)
            .w_full()
            .px(px(7.))
            .py(px(5.))
            .text_size(px(14.))
            .line_height(px(21.))
            .child(Textarea::new(&self.state))
    }
}

/// 0 when off and 1 when on, and what's between while it changes.
fn along(id: &'static str, on: bool, window: &mut Window, cx: &mut App) -> f32 {
    let to = if on { 1. } else { 0. };
    if cx.reduce_motion() {
        return to;
    }
    transition(id, to, Transition::new(FADE).ease(ease_out), window, cx)
}

#[derive(IntoElement)]
pub struct Checkbox {
    id: ElementId,
    label: SharedString,
    checked: bool,
    disabled: bool,
    on_change: Option<Change<bool>>,
}

impl Checkbox {
    /// `label` is what a screen reader calls it; draw your own words beside it.
    pub fn new(id: impl Into<ElementId>, label: impl Into<SharedString>, checked: bool) -> Self {
        Self { id: id.into(), label: label.into(), checked, disabled: false, on_change: None }
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_change(mut self, change: impl Fn(bool, &mut Window, &mut App) + 'static) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

impl RenderOnce for Checkbox {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let checked = self.checked;
        window.with_id(self.id.clone(), |window| {
            let tick = along("tick", checked, window, cx);
            let theme = cx.theme();
            let (accent, edge, lit) = (theme.accent, theme.border_strong, theme.text_tertiary);
            let focus = theme.focus_ring();
            div()
                .id("checkbox")
                .role(Role::CheckBox)
                .aria_label(self.label)
                .aria_toggled(if checked { Toggled::True } else { Toggled::False })
                .tab_index(0)
                .focus_visible(move |style| style.shadow(focus.clone()))
                .size(px(16.))
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(3.))
                .border_1()
                .map(|this| {
                    if checked {
                        this.bg(accent).border_color(accent)
                    } else {
                        this.border_color(edge).hover(move |style| style.border_color(lit))
                    }
                })
                .child(div().opacity(tick).child(icon("Check").size(px(12.)).color(Hsla::white())))
                .when(self.disabled, |this| this.opacity(0.4))
                .when_some(self.on_change.filter(|_| !self.disabled), |this, change| {
                    this.cursor_pointer().on_click(move |_, window, cx| {
                        cx.stop_propagation();
                        change(!checked, window, cx);
                    })
                })
        })
    }
}

#[derive(IntoElement)]
pub struct Switch {
    id: ElementId,
    label: SharedString,
    on: bool,
    disabled: bool,
    on_change: Option<Change<bool>>,
}

impl Switch {
    pub fn new(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool) -> Self {
        Self { id: id.into(), label: label.into(), on, disabled: false, on_change: None }
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_change(mut self, change: impl Fn(bool, &mut Window, &mut App) + 'static) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

impl RenderOnce for Switch {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let on = self.on;
        window.with_id(self.id.clone(), |window| {
            let along = along("thumb", on, window, cx);
            let theme = cx.theme();
            let focus = theme.focus_ring();
            div()
                .id("switch")
                .role(Role::Switch)
                .aria_label(self.label)
                .aria_toggled(if on { Toggled::True } else { Toggled::False })
                .tab_index(0)
                .focus_visible(move |style| style.shadow(focus.clone()))
                .relative()
                .w(px(26.))
                .h(px(14.))
                .flex_none()
                .rounded_full()
                .bg(theme.text_quaternary)
                .child(div().absolute().inset_0().rounded_full().bg(theme.accent).opacity(along))
                .child(
                    div()
                        .absolute()
                        .top(px(1.))
                        .left(px(1. + 12. * along))
                        .size(px(12.))
                        .rounded_full()
                        .bg(Hsla::white())
                        .shadow_xs(),
                )
                .when(self.disabled, |this| this.opacity(0.4))
                .when_some(self.on_change.filter(|_| !self.disabled), |this, change| {
                    this.cursor_pointer().on_click(move |_, window, cx| {
                        cx.stop_propagation();
                        change(!on, window, cx);
                    })
                })
        })
    }
}

/// One of a [`Select`]'s or [`RadioGroup`]'s choices.
#[derive(Clone)]
pub struct Choice {
    pub value: SharedString,
    pub label: SharedString,
    pub icon: Option<IconName>,
    pub description: Option<SharedString>,
}

impl Choice {
    pub fn new(value: impl Into<SharedString>, label: impl Into<SharedString>) -> Self {
        Self { value: value.into(), label: label.into(), icon: None, description: None }
    }

    pub fn icon(mut self, icon: IconName) -> Self {
        self.icon = Some(icon);
        self
    }

    pub fn description(mut self, text: impl Into<SharedString>) -> Self {
        self.description = Some(text.into());
        self
    }
}

/// A button that says what's picked, and opens the rest. For a long list, or one to search, open a
/// [`PickList`](crate::PickList) instead.
#[derive(IntoElement)]
pub struct Select {
    id: ElementId,
    label: SharedString,
    value: SharedString,
    choices: Vec<Choice>,
    placeholder: SharedString,
    boxed: bool,
    disabled: bool,
    on_change: Option<Change<SharedString>>,
}

impl Select {
    pub fn new(
        id: impl Into<ElementId>,
        label: impl Into<SharedString>,
        value: impl Into<SharedString>,
        choices: impl IntoIterator<Item = Choice>,
    ) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            value: value.into(),
            choices: choices.into_iter().collect(),
            placeholder: "Select…".into(),
            boxed: false,
            disabled: false,
            on_change: None,
        }
    }

    pub fn placeholder(mut self, text: impl Into<SharedString>) -> Self {
        self.placeholder = text.into();
        self
    }

    /// As wide as its container and edged like a field, for a form.
    pub fn boxed(mut self) -> Self {
        self.boxed = true;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_change(
        mut self,
        change: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

impl RenderOnce for Select {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let spot = window.use_keyed_state(
            ElementId::NamedChild(std::sync::Arc::new(self.id.clone()), "spot".into()),
            cx,
            |_, _| Spot::default(),
        );
        let spot = spot.read(cx).clone();
        let theme = cx.theme();
        let (wash, focus) = (theme.bg_hover, theme.focus_ring());
        let picked = self.choices.iter().find(|choice| choice.value == self.value).cloned();
        let open = spot.is_open();
        let (value, choices, change) = (self.value.clone(), self.choices, self.on_change);
        let (at, boxed) = (spot.clone(), self.boxed);
        let show = move |window: &mut Window, cx: &mut App| {
            let width = at.bounds().size.width;
            Menu::show(&at, window, cx, |menu| {
                let menu = if boxed { menu.width(width) } else { menu };
                choices.iter().fold(menu, |menu, choice| {
                    let (change, to) = (change.clone(), choice.value.clone());
                    let pick = move |window: &mut Window, cx: &mut App| {
                        if let Some(change) = &change {
                            change(to.clone(), window, cx);
                        }
                    };
                    let menu = menu.plain(choice.label.clone(), pick);
                    let menu = match choice.icon {
                        Some(name) => menu.icon(name),
                        None => menu,
                    };
                    let menu = match &choice.description {
                        Some(text) => menu.description(text.clone()),
                        None => menu,
                    };
                    menu.checked(choice.value == value)
                })
            });
        };
        div()
            .id(self.id)
            .role(Role::ComboBox)
            .aria_label(self.label)
            .aria_expanded(open)
            .tab_index(0)
            .focus_visible(move |style| style.shadow(focus.clone()))
            .min_w_0()
            .flex()
            .items_center()
            .gap(px(6.))
            .px(px(8.))
            .rounded(px(6.))
            .text_size(px(14.))
            .line_height(px(20.))
            .map(|this| {
                if boxed {
                    this.h(px(32.))
                        .w_full()
                        .bg(theme.bg_primary.blend(theme.bg_input))
                        .border_1()
                        .border_color(if open { theme.accent } else { theme.border })
                } else {
                    this.h(px(28.)).hover(move |style| style.bg(wash)).when(open, |s| s.bg(wash))
                }
            })
            .children(
                picked
                    .as_ref()
                    .and_then(|choice| choice.icon)
                    .map(|name| icon(name).size(px(16.)).color(theme.text_secondary)),
            )
            .child(
                div()
                    .min_w_0()
                    .when(boxed, |this| this.flex_1())
                    .truncate()
                    .when(picked.is_none(), |this| this.text_color(theme.text_tertiary))
                    .child(picked.map_or(self.placeholder, |choice| choice.label)),
            )
            .child(icon("ChevronDown").size(px(14.)).color(theme.text_tertiary))
            .child(spot.mark())
            .when(self.disabled, |this| this.opacity(0.4))
            .when(!self.disabled, |this| {
                this.cursor_pointer().on_click(move |_, window, cx| show(window, cx))
            })
    }
}

/// Every choice at once, one picked.
#[derive(IntoElement)]
pub struct RadioGroup {
    id: ElementId,
    value: SharedString,
    choices: Vec<Choice>,
    on_change: Option<Change<SharedString>>,
}

impl RadioGroup {
    pub fn new(
        id: impl Into<ElementId>,
        value: impl Into<SharedString>,
        choices: impl IntoIterator<Item = Choice>,
    ) -> Self {
        Self {
            id: id.into(),
            value: value.into(),
            choices: choices.into_iter().collect(),
            on_change: None,
        }
    }

    pub fn on_change(
        mut self,
        change: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

impl RenderOnce for RadioGroup {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let rows = self.choices.into_iter().enumerate().map(|(ix, choice)| {
            let on = choice.value == self.value;
            let (value, change) = (choice.value, self.on_change.clone());
            let focus = theme.focus_ring();
            div()
                .id(ix)
                .role(Role::RadioButton)
                .aria_label(choice.label.clone())
                .aria_toggled(if on { Toggled::True } else { Toggled::False })
                .tab_index(0)
                .focus_visible(move |style| style.shadow(focus.clone()))
                .rounded(px(4.))
                .flex()
                .items_start()
                .gap(px(8.))
                .cursor_pointer()
                .child(
                    div()
                        .mt(px(2.5))
                        .size(px(16.))
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded_full()
                        .border_1()
                        .border_color(if on { theme.accent } else { theme.border_strong })
                        .when(on, |this| {
                            this.child(div().size(px(8.)).rounded_full().bg(theme.accent))
                        }),
                )
                .child(div().min_w_0().child(choice.label).children(choice.description.map(
                    |text| {
                        div()
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(theme.text_secondary)
                            .child(text)
                    },
                )))
                .on_click(move |_, window, cx| {
                    if let Some(change) = &change {
                        change(value.clone(), window, cx);
                    }
                })
        });
        div()
            .id(self.id)
            .role(Role::RadioGroup)
            .flex()
            .flex_col()
            .gap(px(8.))
            .children(rows.collect::<Vec<_>>())
    }
}

/// Drag it, press along it, or use the arrow keys. `on_change` hears every step.
#[derive(IntoElement)]
pub struct Slider {
    id: ElementId,
    label: SharedString,
    value: f32,
    from: f32,
    to: f32,
    step: f32,
    on_change: Option<Change<f32>>,
}

impl Slider {
    pub fn new(id: impl Into<ElementId>, label: impl Into<SharedString>, value: f32) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            value,
            from: 0.,
            to: 100.,
            step: 1.,
            on_change: None,
        }
    }

    pub fn range(mut self, from: f32, to: f32, step: f32) -> Self {
        (self.from, self.to, self.step) = (from, to, step);
        self
    }

    pub fn on_change(mut self, change: impl Fn(f32, &mut Window, &mut App) + 'static) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

struct Sliding {
    bounds: Rc<Cell<Bounds<Pixels>>>,
    held: Rc<Cell<bool>>,
}

impl RenderOnce for Slider {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let key = ElementId::NamedChild(std::sync::Arc::new(self.id.clone()), "sliding".into());
        let sliding = window.use_keyed_state(key, cx, |_, _| Sliding {
            bounds: Rc::default(),
            held: Rc::default(),
        });
        let (bounds, held) = {
            let sliding = sliding.read(cx);
            (sliding.bounds.clone(), sliding.held.clone())
        };
        let theme = cx.theme();
        let (from, to, step, value) = (self.from, self.to, self.step, self.value);
        let share = ((value - from) / (to - from)).clamp(0., 1.);
        let change = self.on_change;
        let snap = move |value: f32| {
            (from + ((value - from) / step).round() * step).clamp(from.min(to), from.max(to))
        };
        let slide = {
            let (bounds, change) = (bounds.clone(), change.clone());
            Rc::new(move |x: Pixels, window: &mut Window, cx: &mut App| {
                let track = bounds.get();
                let along = f32::from(x - track.left()) / f32::from(track.size.width).max(1.);
                let next = snap(from + along.clamp(0., 1.) * (to - from));
                if let Some(change) = change.as_ref().filter(|_| next != value) {
                    change(next, window, cx);
                }
            })
        };
        let focus = theme.focus_ring();
        let mark = bounds.clone();
        div()
            .id(self.id)
            .role(Role::Slider)
            .aria_label(self.label)
            .aria_value(value.to_string())
            .tab_index(0)
            .focus_visible(move |style| style.shadow(focus.clone()))
            .rounded(px(4.))
            .relative()
            .h(px(16.))
            .w_full()
            .flex()
            .items_center()
            .cursor_pointer()
            .child(
                div().relative().h(px(3.)).w_full().rounded_full().bg(theme.bg_active).child(
                    div()
                        .absolute()
                        .left_0()
                        .h_full()
                        .w(relative(share))
                        .rounded_full()
                        .bg(theme.accent),
                ),
            )
            .child(
                div()
                    .absolute()
                    .left(relative(share))
                    .ml(px(-7.))
                    .size(px(14.))
                    .rounded_full()
                    .bg(Hsla::white())
                    .shadow(theme.shadow_card.clone()),
            )
            .child(canvas(move |at, _, _| mark.set(at), |_, (), _, _| {}).absolute().inset_0())
            .child({
                // Heard over the whole window, so the drag goes on past the ends of the track.
                let (held, slide) = (held.clone(), slide.clone());
                canvas(
                    |_, _, _| {},
                    move |_, (), window, _| {
                        window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                            if !phase.bubble() || !held.get() {
                                return;
                            }
                            if event.pressed_button == Some(MouseButton::Left) {
                                slide(event.position.x, window, cx);
                            } else {
                                held.set(false);
                            }
                        });
                    },
                )
                .size_0()
            })
            .on_mouse_down(MouseButton::Left, move |event: &MouseDownEvent, window, cx| {
                held.set(true);
                slide(event.position.x, window, cx);
            })
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                let next = match event.keystroke.key.as_str() {
                    "left" | "down" => snap(value - step),
                    "right" | "up" => snap(value + step),
                    "home" => from,
                    "end" => to,
                    _ => return,
                };
                cx.stop_propagation();
                if let Some(change) = change.as_ref().filter(|_| next != value) {
                    change(next, window, cx);
                }
            })
    }
}

/// Two or three choices side by side, one lit: Start and End, Day and Week.
#[derive(IntoElement)]
pub struct Segments {
    id: ElementId,
    value: SharedString,
    choices: Vec<Choice>,
    on_change: Option<Change<SharedString>>,
}

impl Segments {
    pub fn new(
        id: impl Into<ElementId>,
        value: impl Into<SharedString>,
        choices: impl IntoIterator<Item = Choice>,
    ) -> Self {
        Self {
            id: id.into(),
            value: value.into(),
            choices: choices.into_iter().collect(),
            on_change: None,
        }
    }

    pub fn on_change(
        mut self,
        change: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_change = Some(Rc::new(change));
        self
    }
}

impl RenderOnce for Segments {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let parts = self.choices.into_iter().enumerate().map(|(ix, choice)| {
            let on = choice.value == self.value;
            let (value, change, ink) = (choice.value, self.on_change.clone(), theme.text_primary);
            div()
                .id(ix)
                .role(Role::RadioButton)
                .aria_label(choice.label.clone())
                .aria_toggled(if on { Toggled::True } else { Toggled::False })
                .h(px(24.))
                .flex_1()
                .px(px(8.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .cursor_pointer()
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .map(|this| {
                    if on {
                        this.bg(theme.bg_primary).text_color(ink).shadow(theme.shadow_card.clone())
                    } else {
                        this.text_color(theme.text_secondary).hover(move |s| s.text_color(ink))
                    }
                })
                .child(choice.label)
                .on_click(move |_, window, cx| {
                    if let Some(change) = &change {
                        change(value.clone(), window, cx);
                    }
                })
        });
        div()
            .id(self.id)
            .flex()
            .gap(px(4.))
            .p(px(2.))
            .rounded(px(6.))
            .bg(theme.bg_hover)
            .children(parts.collect::<Vec<_>>())
    }
}

/// A setting: its name and what it does on the left, the control on the right.
pub fn setting(
    label: impl Into<SharedString>,
    description: Option<SharedString>,
    control: impl IntoElement,
    cx: &App,
) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .justify_between()
        .gap(px(24.))
        .py(px(10.))
        .child(
            div()
                .min_w_0()
                .child(div().font_weight(FontWeight::MEDIUM).child(label.into()))
                .children(description.map(|text| {
                    div()
                        .mt(px(2.))
                        .text_size(px(12.))
                        .line_height(px(18.))
                        .text_color(cx.theme().text_secondary)
                        .child(text)
                })),
        )
        .child(div().flex_none().child(control))
}

/// A field in a form with its name above, and what's wrong with it below.
pub fn labelled(
    label: impl Into<SharedString>,
    problem: Option<SharedString>,
    control: impl IntoElement,
    cx: &App,
) -> impl IntoElement {
    let theme = cx.theme();
    div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .child(
            div()
                .text_size(px(13.))
                .line_height(px(19.5))
                .font_weight(FontWeight::MEDIUM)
                .text_color(theme.text_secondary)
                .child(label.into()),
        )
        .child(control)
        .children(problem.map(|text| {
            div()
                .id("problem")
                .role(Role::Alert)
                .text_size(px(12.))
                .line_height(px(18.))
                .text_color(theme.danger_text)
                .child(text)
        }))
}
