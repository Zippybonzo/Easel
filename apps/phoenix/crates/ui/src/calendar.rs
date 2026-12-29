//! Picking a day: a month to click in, and the popover with typed dates, a range and times.

use crate::dates::{self, Date, DateStyle, DateTime, MONTHS, Time, WEEKDAYS};
use crate::{ActiveTheme, Choice, IconButton, Segments, Switch, TextInput};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement, Render,
    RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled, Subscription, Toggled,
    Window, div, prelude::FluentBuilder, px,
};
use std::rc::Rc;

type OnDay = Rc<dyn Fn(Date, &mut Window, &mut App)>;

/// One month, with a day or a run of days filled in.
#[derive(IntoElement)]
pub struct Calendar {
    month: Date,
    start: Option<Date>,
    end: Option<Date>,
    week_start: i8,
    on_month: OnDay,
    on_pick: OnDay,
}

impl Calendar {
    /// `month` is any day in the month to show; `on_month` asks for another.
    pub fn new(
        month: Date,
        on_month: impl Fn(Date, &mut Window, &mut App) + 'static,
        on_pick: impl Fn(Date, &mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            month,
            start: None,
            end: None,
            week_start: 1,
            on_month: Rc::new(on_month),
            on_pick: Rc::new(on_pick),
        }
    }

    pub fn selected(mut self, start: Option<Date>, end: Option<Date>) -> Self {
        (self.start, self.end) = (start, end);
        self
    }

    pub fn week_start(mut self, day: i8) -> Self {
        self.week_start = day;
        self
    }
}

impl RenderOnce for Calendar {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let today = dates::today();
        let turn = |name, icon, by| {
            let (to, on_month) = (dates::month_away(self.month, by), self.on_month.clone());
            IconButton::new(name, icon, name)
                .size(px(24.), px(14.))
                .color(cx.theme().text_tertiary)
                .on_click(move |_, window, cx| on_month(to, window, cx))
        };
        let end = self.end.filter(|end| self.start.is_some_and(|start| *end > start));
        let days = dates::weeks(self.month, self.week_start).enumerate().map(|(ix, day)| {
            let on_pick = self.on_pick.clone();
            let first = self.start == Some(day);
            let last = end == Some(day);
            let between =
                end.is_some_and(|end| self.start.is_some_and(|start| day > start && day < end));
            let (wash, press) = match (first || last, between) {
                (true, _) => (theme.accent_fill_hover, theme.accent_fill_hover),
                (_, true) => (theme.accent_ring, theme.accent_ring),
                _ => (theme.bg_hover, theme.bg_active),
            };
            div()
                .id(ix)
                .role(Role::Button)
                .aria_label(format!(
                    "{} {} {}",
                    day.day(),
                    MONTHS[day.month() as usize - 1],
                    day.year()
                ))
                .aria_toggled(if first || last { Toggled::True } else { Toggled::False })
                .h(px(32.))
                .flex()
                .items_center()
                .justify_center()
                .text_size(px(13.))
                .cursor_pointer()
                .when(day.month() != self.month.month(), |this| {
                    this.text_color(theme.text_tertiary)
                })
                .when(day == today && !first && !last, |this| {
                    this.font_weight(FontWeight::SEMIBOLD).text_color(theme.accent)
                })
                .when(!between, |this| this.rounded(px(6.)))
                .when(between, |this| this.bg(theme.accent_bg))
                .when(first || last, |this| {
                    this.bg(theme.accent_fill)
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(Hsla::white())
                })
                // The two ends of a range butt up against the tint between them.
                .when(first && end.is_some(), |this| this.rounded_r(px(0.)))
                .when(last, |this| this.rounded_l(px(0.)))
                .hover(move |style| style.bg(wash))
                .active(move |style| style.bg(press))
                .child(SharedString::from(day.day().to_string()))
                .on_click(move |_, window, cx| on_pick(day, window, cx))
        });
        div()
            .id("calendar")
            .child(
                div()
                    .mb(px(4.))
                    .h(px(28.))
                    .pl(px(6.))
                    .flex()
                    .items_center()
                    .child(div().flex_1().text_size(px(14.)).font_weight(FontWeight::MEDIUM).child(
                        format!(
                            "{} {}",
                            MONTHS[self.month.month() as usize - 1],
                            self.month.year()
                        ),
                    ))
                    .child(turn("Previous month", "ChevronLeft", -1))
                    .child(turn("Next month", "ChevronRight", 1)),
            )
            .child(div().grid().grid_cols(7).children((0..7).map(|ix| {
                let name = WEEKDAYS[(ix + self.week_start as usize) % 7];
                div()
                    .h(px(24.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_tertiary)
                    .child(&name[..1])
            })))
            .child(div().grid().grid_cols(7).children(days))
    }
}

/// A day, or the days from one to another, each with a time or without.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Dates {
    pub start: Option<DateTime>,
    pub end: Option<DateTime>,
    pub with_time: bool,
}

impl Dates {
    pub fn on(day: Date) -> Self {
        Self { start: Some(day.to_datetime(Time::midnight())), ..Default::default() }
    }

    fn has_range(&self) -> bool {
        self.start.is_some() && self.end.is_some()
    }

    /// Moves the start, and the end by as many days, so the range keeps its length.
    fn set_start(&mut self, day: Date) {
        let was = self.start;
        let time = was.map_or(Time::midnight(), |was| was.time());
        self.start = Some(day.to_datetime(time));
        if let (Some(was), Some(end)) = (was, self.end) {
            let moved = dates::days_between(was.date(), day);
            self.end = Some(dates::days_after(end.date(), moved).to_datetime(end.time()));
        }
    }

    /// An end before the start isn't a range: it lands on the start.
    fn set_end(&mut self, day: Date) {
        let time = self.end.or(self.start).map_or(Time::midnight(), |was| was.time());
        let end = day.to_datetime(time);
        match self.start {
            Some(start) if day < start.date() || (self.with_time && end < start) => {
                self.end = Some(start);
            }
            Some(_) => self.end = Some(end),
            None => (self.start, self.end) = (Some(end), Some(end)),
        }
    }

    fn set_range(&mut self, on: bool) {
        let start = *self.start.get_or_insert(dates::today().to_datetime(Time::midnight()));
        self.end = on.then(|| dates::days_after(start.date(), 1).to_datetime(start.time()));
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Part {
    StartDay,
    StartTime,
    EndDay,
    EndTime,
}

const PARTS: [(Part, &str); 4] = [
    (Part::StartDay, "Start date"),
    (Part::StartTime, "Start time"),
    (Part::EndDay, "End date"),
    (Part::EndTime, "End time"),
];

struct Typed {
    state: Entity<InputState>,
    wrong: bool,
    /// The day that what's typed so far means.
    means: Option<SharedString>,
}

/// The popover behind every date: open it with [`open_popover`](crate::open_popover). It says what
/// was picked as it's picked, through `on_change`.
pub struct DatePicker {
    value: Dates,
    style: DateStyle,
    month: Date,
    editing_end: bool,
    only_day: bool,
    typed: [Typed; 4],
    on_change: Rc<dyn Fn(Dates, &mut Window, &mut App)>,
    more: Option<Rc<dyn Fn(&Dates, &mut Window, &mut App) -> AnyElement>>,
    _typing: Vec<Subscription>,
}

impl EventEmitter<DismissEvent> for DatePicker {}

impl Focusable for DatePicker {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.typed[0].state.focus_handle(cx)
    }
}

impl DatePicker {
    pub fn new(
        value: Dates,
        style: DateStyle,
        on_change: impl Fn(Dates, &mut Window, &mut App) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut typing = Vec::new();
        let typed = PARTS.map(|(part, _)| {
            let hint = match part {
                Part::StartDay | Part::EndDay => style.date_hint(),
                Part::StartTime | Part::EndTime => style.time_hint(),
            };
            let state = cx.new(|cx| InputState::new(window, cx).placeholder(hint));
            typing.push(cx.subscribe_in(&state, window, move |this, _, event, window, cx| {
                match event {
                    InputEvent::Change => this.read(part, window, cx),
                    InputEvent::PressEnter { .. } => {
                        if this.commit(part, window, cx) {
                            cx.emit(DismissEvent);
                        }
                    }
                    InputEvent::Blur => {
                        this.commit(part, window, cx);
                    }
                    InputEvent::Focus => {}
                }
            }));
            Typed { state, wrong: false, means: None }
        });
        let mut this = Self {
            value,
            style,
            month: value.start.map_or_else(dates::today, |start| start.date()),
            editing_end: false,
            only_day: false,
            typed,
            on_change: Rc::new(on_change),
            more: None,
            _typing: typing,
        };
        this.write(window, cx);
        this
    }

    /// Just one day: no range and no time. Picking one closes it.
    pub fn only_day(mut self) -> Self {
        self.only_day = true;
        self
    }

    /// Rows of the caller's own under the switches, such as a reminder.
    pub fn more<E: IntoElement>(
        mut self,
        draw: impl Fn(&Dates, &mut Window, &mut App) -> E + 'static,
    ) -> Self {
        self.more =
            Some(Rc::new(move |value, window, cx| draw(value, window, cx).into_any_element()));
        self
    }

    pub fn value(&self) -> Dates {
        self.value
    }

    fn text(&self, part: Part) -> String {
        let (at, day) = match part {
            Part::StartDay => (self.value.start, true),
            Part::StartTime => (self.value.start, false),
            Part::EndDay => (self.value.end, true),
            Part::EndTime => (self.value.end, false),
        };
        at.map_or_else(String::new, |at| {
            if day { self.style.date(at.date()) } else { self.style.time(at.time()) }
        })
    }

    /// Puts what's picked into the fields.
    fn write(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for (part, _) in PARTS {
            let text = self.text(part);
            let typed = &mut self.typed[part as usize];
            (typed.wrong, typed.means) = (false, None);
            typed.state.update(cx, |state, cx| {
                if state.value() != text.as_str() {
                    state.set_value(text, window, cx);
                }
            });
        }
    }

    fn change(&mut self, value: Dates, window: &mut Window, cx: &mut Context<Self>) {
        if value != self.value {
            self.value = value;
            let on_change = self.on_change.clone();
            window.defer(cx, move |window, cx| on_change(value, window, cx));
        }
        self.write(window, cx);
        cx.notify();
    }

    fn day_typed(&self, part: Part, text: &str) -> Option<Date> {
        let start = self.value.start.filter(|_| part == Part::EndDay).map(|start| start.date());
        dates::parse_day_after(text, self.style.order, start, dates::today())
    }

    /// Says which day the text means while it's typed, so Enter is never a surprise.
    fn read(&mut self, part: Part, _: &mut Window, cx: &mut Context<Self>) {
        let text = self.typed[part as usize].state.read(cx).value();
        let same = text.trim() == self.text(part);
        let day = matches!(part, Part::StartDay | Part::EndDay) && !same;
        let means = day
            .then(|| self.day_typed(part, &text))
            .flatten()
            .map(|day| self.style.describe(day, dates::today()).into());
        let typed = &mut self.typed[part as usize];
        (typed.wrong, typed.means) = (false, means);
        cx.notify();
    }

    /// Takes what's typed, and says whether it made sense.
    fn commit(&mut self, part: Part, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let text = self.typed[part as usize].state.read(cx).value();
        if text.trim() == self.text(part) {
            return true;
        }
        let mut value = self.value;
        let understood = match part {
            Part::StartDay if text.trim().is_empty() => {
                value = Dates::default();
                true
            }
            Part::EndDay if text.trim().is_empty() => {
                value.end = None;
                self.editing_end = false;
                true
            }
            Part::StartDay => self
                .day_typed(part, &text)
                .map(|day| (value.set_start(day), self.month = day))
                .is_some(),
            Part::EndDay => self
                .day_typed(part, &text)
                .map(|day| (value.set_end(day), self.month = day))
                .is_some(),
            Part::StartTime | Part::EndTime => {
                let at = if part == Part::StartTime { &mut value.start } else { &mut value.end };
                match (at, dates::parse_time(&text)) {
                    (Some(at), Some(time)) => {
                        *at = at.date().to_datetime(time);
                        true
                    }
                    _ => false,
                }
            }
        };
        if understood {
            self.change(value, window, cx);
        } else {
            let typed = &mut self.typed[part as usize];
            (typed.wrong, typed.means) = (true, None);
            cx.notify();
        }
        understood
    }

    fn pick(&mut self, day: Date, window: &mut Window, cx: &mut Context<Self>) {
        let mut value = self.value;
        if value.has_range() && self.editing_end {
            value.set_end(day);
        } else {
            value.set_start(day);
        }
        self.month = day;
        self.change(value, window, cx);
        if self.only_day {
            cx.emit(DismissEvent);
        }
    }

    fn field(&self, part: Part, cx: &Context<Self>) -> impl IntoElement + use<> {
        let typed = &self.typed[part as usize];
        let theme = cx.theme();
        let hint = match part {
            Part::StartDay | Part::EndDay => self.style.date_hint(),
            Part::StartTime | Part::EndTime => self.style.time_hint(),
        };
        let note = if typed.wrong {
            Some((SharedString::from(format!("Use {hint}")), theme.danger))
        } else {
            typed.means.clone().map(|means| (means, theme.text_secondary))
        };
        div()
            .map(|this| match part {
                Part::StartDay | Part::EndDay => this.flex_1().min_w_0(),
                Part::StartTime | Part::EndTime => this.w(px(86.)).flex_none(),
            })
            .child(TextInput::new(&typed.state).invalid(typed.wrong))
            .children(note.map(|(text, color)| {
                div()
                    .mt(px(4.))
                    .px(px(2.))
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(color)
                    .child(text)
            }))
    }
}

impl Render for DatePicker {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let value = self.value;
        let range = value.has_range();
        let times = value.with_time && value.start.is_some();
        let this = cx.entity().downgrade();
        let on_month = {
            let this = this.clone();
            move |month: Date, _: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| {
                    this.month = month;
                    cx.notify();
                });
            }
        };
        let on_pick = {
            let this = this.clone();
            move |day: Date, window: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| this.pick(day, window, cx));
            }
        };
        let change = move |set: fn(&mut Dates, bool)| {
            let this = this.clone();
            move |on: bool, window: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, cx| {
                    let mut value = this.value;
                    set(&mut value, on);
                    this.editing_end &= value.end.is_some();
                    this.change(value, window, cx);
                });
            }
        };
        let row = |label: &'static str, control: Switch| {
            div()
                .min_h(px(28.))
                .flex()
                .items_center()
                .justify_between()
                .gap(px(12.))
                .child(label)
                .child(control)
        };
        let more = self.more.clone().map(|draw| draw(&value, window, cx));
        let theme = cx.theme();
        let (border, wash, faint, ink) =
            (theme.border, theme.bg_hover, theme.text_secondary, theme.text_primary);
        div()
            .id("dates")
            .w(px(290.))
            .p(px(12.))
            .text_size(px(14.))
            .child(
                div()
                    .flex()
                    .gap(px(6.))
                    .child(self.field(Part::StartDay, cx))
                    .when(times, |this| this.child(self.field(Part::StartTime, cx))),
            )
            .when(range, |this| {
                this.child(
                    div()
                        .mt(px(6.))
                        .flex()
                        .gap(px(6.))
                        .child(self.field(Part::EndDay, cx))
                        .when(times, |this| this.child(self.field(Part::EndTime, cx))),
                )
                .child(
                    div().mt(px(8.)).child(
                        Segments::new(
                            "which",
                            if self.editing_end { "end" } else { "start" },
                            [Choice::new("start", "Start"), Choice::new("end", "End")],
                        )
                        .on_change({
                            let this = cx.entity().downgrade();
                            move |which, _, cx| {
                                let _ = this.update(cx, |this, cx| {
                                    this.editing_end = which == "end";
                                    let at = if this.editing_end {
                                        this.value.end
                                    } else {
                                        this.value.start
                                    };
                                    this.month = at.map_or(this.month, |at| at.date());
                                    cx.notify();
                                });
                            }
                        }),
                    ),
                )
            })
            .child(
                div().mt(px(8.)).child(
                    Calendar::new(self.month, on_month, on_pick)
                        .week_start(self.style.week_start)
                        .selected(value.start.map(|at| at.date()), value.end.map(|at| at.date())),
                ),
            )
            .child(
                div()
                    .mt(px(8.))
                    .pt(px(6.))
                    .flex()
                    .flex_col()
                    .border_t_1()
                    .border_color(border)
                    .when(!self.only_day, |this| {
                        this.child(row(
                            "End date",
                            Switch::new("end-date", "End date", range)
                                .on_change(change(Dates::set_range)),
                        ))
                        .child(row(
                            "Include time",
                            Switch::new("with-time", "Include time", value.with_time)
                                // There has to be a date for a time to go with.
                                .disabled(value.start.is_none())
                                .on_change(change(|value, on| value.with_time = on)),
                        ))
                    })
                    .children(more)
                    .when(value.start.is_some(), |this| {
                        this.child(
                            div()
                                .id("clear")
                                .role(Role::Button)
                                .aria_label("Clear")
                                .mx(px(-4.))
                                .mt(px(4.))
                                .h(px(28.))
                                .flex()
                                .items_center()
                                .justify_center()
                                .rounded(px(6.))
                                .cursor_pointer()
                                .text_color(faint)
                                .hover(move |style| style.bg(wash).text_color(ink))
                                .child("Clear")
                                .on_click(cx.listener(|this, _, window, cx| {
                                    this.change(Dates::default(), window, cx);
                                    cx.emit(DismissEvent);
                                })),
                        )
                    }),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    fn from_to(start: Date, end: Date) -> Dates {
        let mut dates = Dates::on(start);
        dates.set_end(end);
        dates
    }

    #[test]
    fn moving_the_start_keeps_the_length() {
        let mut dates = from_to(date(2026, 1, 30), date(2026, 2, 2));
        dates.set_start(date(2026, 2, 27));
        assert_eq!(dates.end.map(|end| end.date()), Some(date(2026, 3, 2)));
        dates.set_start(date(2025, 12, 31));
        assert_eq!(dates.end.map(|end| end.date()), Some(date(2026, 1, 3)));
    }

    #[test]
    fn a_range_never_runs_backwards() {
        let mut dates = from_to(date(2026, 5, 10), date(2026, 5, 1));
        assert_eq!(dates.end, dates.start);
        dates.with_time = true;
        dates.start = Some(date(2026, 5, 10).at(15, 0, 0, 0));
        dates.end = Some(date(2026, 5, 12).at(9, 0, 0, 0));
        dates.set_end(date(2026, 5, 10));
        assert_eq!(dates.end, dates.start);
    }

    #[test]
    fn turning_the_range_on_ends_it_the_day_after() {
        let mut dates = Dates::on(date(2026, 12, 31));
        dates.set_range(true);
        assert_eq!(dates.end.map(|end| end.date()), Some(date(2027, 1, 1)));
        dates.set_range(false);
        assert_eq!(dates.end, None);
    }
}
