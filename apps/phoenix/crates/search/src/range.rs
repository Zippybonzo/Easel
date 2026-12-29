//! "Last edited between": two days, typed or picked, either of which can be left open.

use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Render, Styled,
    Subscription, Window, div, px,
};
use jiff::ToSpan;
use jiff::civil::Date;
use phoenix_ui::dates::{DateStyle, parse_day, today};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, Calendar, TextInput};
use std::rc::Rc;

type Apply = Rc<dyn Fn(Option<Date>, Option<Date>, &mut Window, &mut App)>;

pub struct Range {
    fields: [Entity<InputState>; 2],
    days: [Option<Date>; 2],
    month: Date,
    /// The field a day picked in the calendar goes in.
    at: usize,
    style: DateStyle,
    apply: Apply,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<DismissEvent> for Range {}

impl Focusable for Range {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.fields[self.at].focus_handle(cx)
    }
}

impl Range {
    pub fn new(
        days: [Option<Date>; 2],
        apply: Apply,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let style = DateStyle::default();
        let fields = days.map(|day| {
            cx.new(|cx| {
                let mut field = InputState::new(window, cx);
                field.set_placeholder(style.date_hint(), window, cx);
                if let Some(day) = day {
                    field.set_value(style.date(day), window, cx);
                }
                field
            })
        });
        let hear = |ix: usize, window: &mut Window, cx: &mut Context<Self>| {
            cx.subscribe_in(&fields[ix], window, move |this, field, event, _, cx| {
                match event {
                    InputEvent::Focus => this.at = ix,
                    InputEvent::Change => {
                        let text = field.read(cx).value();
                        this.days[ix] = parse_day(&text, this.style.order, today())
                            .map(|day| past(day, &text, today()));
                        this.month = this.days[ix].unwrap_or(this.month);
                    }
                    _ => return,
                }
                cx.notify();
            })
        };
        let subscriptions = [hear(0, window, cx), hear(1, window, cx)];
        let month = days[0].or(days[1]).unwrap_or_else(today);
        Self { fields, days, month, at: 0, style, apply, _subscriptions: subscriptions }
    }

    fn pick(&mut self, day: Date, window: &mut Window, cx: &mut Context<Self>) {
        let at = self.at;
        self.days[at] = Some(day);
        let text = self.style.date(day);
        self.fields[at].update(cx, |field, cx| field.set_value(text, window, cx));
        // The other end next, when it's still empty.
        self.at = if self.days[1 - at].is_none() { 1 - at } else { at };
        self.fields[self.at].update(cx, |field, cx| field.focus(window, cx));
        cx.notify();
    }

    fn done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (from, to) = match self.days {
            // The wrong way round is still clear enough.
            [Some(from), Some(to)] if to < from => (Some(to), Some(from)),
            [from, to] => (from, to),
        };
        if from.is_none() && to.is_none() {
            return;
        }
        cx.emit(DismissEvent);
        (self.apply.clone())(from, to, window, cx);
    }
}

/// "1 Dec" with no year is the last one there was, since nothing was edited in the future.
fn past(day: Date, text: &str, today: Date) -> Date {
    let numbers = text.split(|c: char| !c.is_ascii_digit()).filter(|part| !part.is_empty());
    let (mut any, mut year) = (false, false);
    for part in numbers {
        any = true;
        year |= part.len() > 2;
    }
    if day > today && any && !year { day.saturating_sub(1.year()) } else { day }
}

impl Render for Range {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let dim = cx.theme().text_secondary;
        let row = |ix: usize, name: &'static str| {
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .text_size(px(13.))
                .child(div().w(px(40.)).flex_none().text_color(dim).child(name))
                .child(div().flex_1().min_w_0().child(TextInput::new(&self.fields[ix])))
        };
        let (turn, pick) = (cx.weak_entity(), cx.weak_entity());
        let calendar = Calendar::new(
            self.month,
            move |month, _, cx| {
                let _ = turn.update(cx, |this, cx| {
                    this.month = month;
                    cx.notify();
                });
            },
            move |day, window, cx| {
                let _ = pick.update(cx, |this, cx| this.pick(day, window, cx));
            },
        );
        let calendar =
            calendar.selected(self.days[0].or(self.days[1]), self.days[0].and(self.days[1]));
        let none = self.days == [None, None];
        div()
            .w(px(260.))
            .p(px(12.))
            .flex()
            .flex_col()
            .gap(px(10.))
            .capture_key_down(cx.listener(|this, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key == "enter" {
                    cx.stop_propagation();
                    this.done(window, cx);
                }
            }))
            .child(
                div()
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(dim)
                    .child("Last edited between"),
            )
            .child(row(0, "From"))
            .child(row(1, "To"))
            .child(calendar.week_start(self.style.week_start))
            .child(
                div().flex().justify_end().child(
                    Button::new("apply", "Apply")
                        .small()
                        .kind(ButtonKind::Primary)
                        .disabled(none)
                        .on_click(cx.listener(|this, _, window, cx| this.done(window, cx))),
                ),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    #[test]
    fn a_day_without_a_year_is_in_the_past() {
        let today = date(2026, 12, 29);
        assert_eq!(past(date(2027, 12, 1), "1 dec", today), date(2026, 12, 1));
        assert_eq!(past(date(2027, 12, 1), "1/12/2027", today), date(2027, 12, 1));
        assert_eq!(past(date(2026, 12, 1), "1/12", today), date(2026, 12, 1));
        assert_eq!(past(date(2026, 12, 30), "tomorrow", today), date(2026, 12, 30));
    }
}
