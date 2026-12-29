//! A calendar: rows laid on the days of their date property, by month or week.

use crate::data::{Data, Dates, Edit};
use crate::date::{self, Habits, MONTHS};
use crate::parts::{Ghost, quiet_button};
use crate::surface::Surface;
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, FontWeight, InteractiveElement, IntoElement, MouseButton,
    MouseDownEvent, ParentElement, Pixels, Point, Role, SharedString, StatefulInteractiveElement,
    Styled, Window, div, prelude::FluentBuilder, px,
};
use jiff::SignedDuration;
use jiff::civil::Date;
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, Property, Row};
use phoenix_ui::{ActiveTheme, EmptyState, Menu, Place, icon, page_icon};
use serde_json::{Map, Value, json};
use std::cell::Cell;
use std::rc::Rc;

const DAY_LABELS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/// The height of one event's line.
const LANE: f32 = 24.;
/// The height of a day's number.
const HEAD: f32 = 28.;
/// Events on one day before the rest are behind "+2 more".
const LANES: usize = 3;

/// An event being carried to another day.
#[derive(Clone)]
struct Carried {
    row: Id,
    title: SharedString,
    /// The first day of the piece that was picked up.
    first: Date,
    /// How many days along that piece it was held.
    held: Rc<Cell<i32>>,
}

/// An event's part of one week.
struct Segment {
    row: Id,
    title: SharedString,
    icon: Option<PageIcon>,
    column: usize,
    across: usize,
    lane: usize,
    before: bool,
    after: bool,
}

struct Event {
    row: Id,
    title: SharedString,
    icon: Option<PageIcon>,
    start: Date,
    end: Date,
}

/// The day a date value starts or ends on.
fn day_in(value: &Value, end: bool) -> Option<Date> {
    if let Some(text) = value.as_str() {
        return date::day_of(text, !date::is_all_day(text));
    }
    let text =
        if end { value["end"].as_str() } else { None }.or_else(|| value["start"].as_str())?;
    let timed = value["hasTime"].as_bool().unwrap_or_else(|| !date::is_all_day(text));
    date::day_of(text, timed)
}

fn span(row: &Row, start: &Property, end: Option<&Property>) -> Option<(Date, Date)> {
    let value = row.values.get(&start.id)?;
    let first = day_in(value, false)?;
    let last = match end {
        Some(end) => row.values.get(&end.id).and_then(|value| day_in(value, true)),
        None => day_in(value, true),
    };
    Some((first, last.unwrap_or(first).max(first)))
}

/// The same date value, some days later.
fn shifted(value: &Value, days: i32) -> Value {
    let later = |text: &str| {
        let by = SignedDuration::from_hours(24 * i64::from(days));
        date::parse_iso(text).and_then(|at| at.checked_add(by).ok()).map(date::iso)
    };
    let mut out = value.clone();
    for key in ["start", "end"] {
        if let Some(text) = value[key].as_str().and_then(later) {
            out[key] = json!(text);
        }
    }
    out
}

/// Lays the events that fall in `days` out in lanes, longest first among those starting together.
fn week(days: &[Date], events: &[Event]) -> Vec<Segment> {
    let (Some(&first), Some(&last)) = (days.first(), days.last()) else {
        return Vec::new();
    };
    let mut seen: Vec<&Event> =
        events.iter().filter(|e| e.start <= last && e.end >= first).collect();
    seen.sort_by_key(|e| (e.start, -date::days_between(e.start, e.end)));
    let mut ends: Vec<usize> = Vec::new();
    let mut out = Vec::new();
    for event in seen {
        let from = days.iter().position(|day| *day >= event.start);
        let to = days.iter().rposition(|day| *day <= event.end);
        // It can fall wholly on a weekend that isn't shown.
        let (Some(from), Some(to)) = (from, to) else {
            continue;
        };
        if to < from {
            continue;
        }
        let lane = ends.iter().position(|end| *end < from).unwrap_or(ends.len());
        if lane == ends.len() {
            ends.push(to);
        } else {
            ends[lane] = to;
        }
        out.push(Segment {
            row: event.row.clone(),
            title: event.title.clone(),
            icon: event.icon.clone(),
            column: from,
            across: to - from + 1,
            lane,
            before: event.start < days[from],
            after: event.end > days[to],
        });
    }
    out
}

fn move_by(data: &mut Data, row: &str, days: i32, cx: &mut Context<Data>) {
    let Some(view) = data.view() else {
        return;
    };
    let start = view.text("dateProperty").map(str::to_string);
    let end = view.text("endDateProperty").map(str::to_string);
    let start = start.or_else(|| {
        data.properties().iter().find(|p| &*p.kind == "date").map(|p| p.id.to_string())
    });
    let mut edits = Vec::new();
    for property in [start.clone(), end.filter(|end| Some(end) != start.as_ref())] {
        let Some(property) = property else {
            continue;
        };
        let value = data.value_of(row, &property);
        if days != 0 && !value.is_null() {
            let value = shifted(&value, days);
            edits.push(Edit { row: row.into(), property: property.as_str().into(), value });
        }
    }
    data.edit(edits, cx);
}

impl Surface {
    pub fn calendar(
        &mut self,
        width: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let data = self.data.read(cx);
        let Some(view) = data.view() else {
            return div().into_any_element();
        };
        let picked = |key: &str| {
            view.text(key).and_then(|id| data.properties().iter().find(|p| &*p.id == id))
        };
        let Some(start) = picked("dateProperty")
            .or_else(|| data.properties().iter().find(|p| &*p.kind == "date"))
            .cloned()
        else {
            return EmptyState::new("No date property")
                .icon("CalendarDays")
                .description("Add a date property to lay these pages out on a calendar.")
                .into_any_element();
        };
        let end = picked("endDateProperty").cloned();
        let monthly = view.text("mode") != Some("week");
        let weekends = view.options.get("showWeekends").and_then(Value::as_bool) != Some(false);
        let starts = view
            .options
            .get("startWeekOn")
            .and_then(Value::as_i64)
            .map_or(Habits::current().week_start, |day| day as i8);
        let today = date::today();
        let at = self.calendar_at.unwrap_or(today);
        let first = if monthly { at.first_of_month() } else { at };
        let grid = date::week_start(first, starts);
        let count = if monthly { 42 } else { 7 };
        let wanted = Dates {
            property: start.id.clone(),
            end: end.as_ref().map(|p| p.id.clone()),
            from: date::iso_day(date::add_days(grid, -1)),
            to: date::iso_day(date::add_days(grid, count + 1)),
        };
        if data.dates.as_ref() != Some(&wanted) {
            let data = self.data.clone();
            window.defer(cx, move |_, cx| data.update(cx, |data, cx| data.set_dates(wanted, cx)));
        }

        let data = self.data.read(cx);
        let can_edit = data.can_edit();
        let movable = can_edit && &*start.kind == "date";
        let events: Vec<Event> = data
            .rows
            .iter()
            .flat_map(|rows| rows.each())
            .filter_map(|row| {
                let (from, to) = span(row, &start, end.as_ref())?;
                Some(Event {
                    row: row.id.clone(),
                    title: data.title(row),
                    icon: row.icon.clone(),
                    start: from,
                    end: to,
                })
            })
            .collect();
        let weeks: Vec<Vec<Date>> = (0..count / 7)
            .map(|week| {
                (0..7)
                    .map(|day| date::add_days(grid, week * 7 + day))
                    .filter(|day| weekends || day.weekday().to_sunday_zero_offset() % 6 != 0)
                    .collect()
            })
            .collect();
        let columns = weeks.first().map_or(7, Vec::len);
        let across = width / columns as f32;
        let laid: Vec<(Vec<Date>, Vec<Segment>)> = weeks
            .into_iter()
            .map(|days| {
                let segments = week(&days, &events);
                (days, segments)
            })
            .collect();
        let tallest = |segments: &[Segment]| {
            segments.iter().map(|s| s.lane + 1).max().unwrap_or(0).min(LANES)
        };
        // Every week of a month is as tall as its busiest, so rows never jump.
        let month_lanes = laid.iter().map(|(_, s)| tallest(s)).max().unwrap_or(0).max(2);
        let date_property = SharedString::from(start.id.to_string());
        let making = (&*start.kind == "date").then(|| start.id.to_string());

        let labels = laid.first().map(|(days, _)| days.clone()).unwrap_or_default();
        let head = self.calendar_head(at, monthly, weekends, date_property, cx);
        let theme = cx.theme();
        let (dim, ink, edge) = (theme.text_secondary, theme.text_primary, theme.border);
        let weekdays = div().flex().children(labels.iter().map(|day| {
            div()
                .w(px(across))
                .px(px(8.))
                .pb(px(6.))
                .flex()
                .justify_end()
                .text_size(px(12.))
                .text_color(dim)
                .child(DAY_LABELS[day.weekday().to_sunday_zero_offset() as usize])
        }));

        let mut rows = Vec::new();
        for (days, segments) in &laid {
            let lanes = if monthly { month_lanes } else { tallest(segments) };
            let height = HEAD + lanes as f32 * LANE + 28.;
            let mut cells = Vec::new();
            for (column, &day) in days.iter().enumerate() {
                let covers = |s: &&Segment| column >= s.column && column < s.column + s.across;
                let hidden = segments.iter().filter(covers).filter(|s| s.lane >= LANES).count();
                let all: Vec<(Id, SharedString)> = if hidden > 0 {
                    segments
                        .iter()
                        .filter(covers)
                        .map(|s| (s.row.clone(), s.title.clone()))
                        .collect()
                } else {
                    Vec::new()
                };
                cells.push(self.calendar_day(
                    day,
                    &Cellular {
                        width: across,
                        height,
                        faint: monthly && day.month() != first.month(),
                        today: day == today,
                        can_edit,
                        making: making.clone(),
                    },
                    all,
                    hidden,
                    cx,
                ));
            }
            let pieces: Vec<AnyElement> = segments
                .iter()
                .filter(|s| s.lane < LANES)
                .map(|s| self.calendar_event(s, days[s.column], across, movable, cx))
                .collect();
            rows.push(
                div().relative().h(px(height)).child(div().flex().children(cells)).children(pieces),
            );
        }

        div()
            .id("calendar")
            .w(px(width))
            .flex()
            .flex_col()
            .text_color(ink)
            .child(head)
            .child(weekdays)
            .child(div().border_t_1().border_color(edge).children(rows))
            .into_any_element()
    }

    /// The month's name, the arrows and the options.
    fn calendar_head(
        &self,
        at: Date,
        monthly: bool,
        weekends: bool,
        date_property: SharedString,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let title = format!("{} {}", MONTHS[at.month() as usize - 1], at.year());
        let step = move |by: i32| {
            if !monthly {
                return date::add_days(at, by * 7);
            }
            let first = at.first_of_month();
            let next = if by > 0 { date::add_days(first, 32) } else { date::add_days(first, -1) };
            next.first_of_month()
        };
        let theme = cx.theme();
        let (dim, hover) = (theme.text_secondary, theme.bg_hover);
        let word = |id: &'static str| {
            div()
                .id(id)
                .role(Role::Button)
                .h(px(28.))
                .flex()
                .items_center()
                .gap(px(4.))
                .px(px(8.))
                .rounded(px(6.))
                .cursor_pointer()
                .text_color(dim)
                .hover(move |s| s.bg(hover))
        };
        let go = |to: Option<Date>| {
            cx.listener(move |this: &mut Self, _: &ClickEvent, _, cx| {
                this.calendar_at = to;
                cx.notify();
            })
        };
        div()
            .flex()
            .items_center()
            .gap(px(2.))
            .mb(px(12.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(16.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(SharedString::from(title)),
            )
            .child(
                quiet_button("earlier", "ChevronLeft", "Previous", 28., cx)
                    .on_click(go(Some(step(-1)))),
            )
            .child(word("today").child("Today").on_click(go(None)))
            .child(
                quiet_button("later", "ChevronRight", "Next", 28., cx).on_click(go(Some(step(1)))),
            )
            .child(
                word("calendar-options")
                    .child(if monthly { "Month" } else { "Week" })
                    .child(icon("ChevronDown").size(px(14.)).color(dim))
                    .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                        let at = event.position();
                        this.calendar_menu(at, monthly, weekends, &date_property, window, cx);
                    })),
            )
    }

    fn calendar_menu(
        &mut self,
        at: Point<Pixels>,
        monthly: bool,
        weekends: bool,
        current: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let data = self.data.read(cx);
        let end = data.view().and_then(|v| v.text("endDateProperty")).map(str::to_string);
        let of = |kinds: &[&str]| -> Vec<(Id, SharedString)> {
            data.properties()
                .iter()
                .filter(|p| kinds.contains(&&*p.kind))
                .map(|p| (p.id.clone(), SharedString::from(p.name.clone())))
                .collect()
        };
        let starts = of(&["date", "created_time", "last_edited_time"]);
        let ends: Vec<_> = of(&["date"]).into_iter().filter(|(id, _)| &**id != current).collect();
        let (current, data) = (current.to_string(), self.data.clone());
        let set = move |key: &'static str, value: Value| {
            let data = data.clone();
            move |_: &mut Window, cx: &mut App| {
                data.update(cx, |data, cx| data.set_option(key, value.clone(), cx));
            }
        };
        Menu::show(Place::at(at), window, cx, move |menu| {
            let weekend = set.clone();
            let menu = menu
                .plain("Month", set("mode", json!("month")))
                .checked(monthly)
                .plain("Week", set("mode", json!("week")))
                .checked(!monthly)
                .rule()
                .toggle("Show weekends", weekends, move |on, window, cx| {
                    weekend("showWeekends", json!(on))(window, cx);
                })
                .rule()
                .label("Date property");
            let menu = starts.iter().fold(menu, |menu, (id, name)| {
                menu.plain(name.clone(), set("dateProperty", json!(id))).checked(**id == *current)
            });
            let menu = menu
                .label("End date property")
                .plain("None", set("endDateProperty", Value::Null))
                .checked(end.is_none());
            ends.iter().fold(menu, |menu, (id, name)| {
                let on = end.as_deref() == Some(&**id);
                menu.plain(name.clone(), set("endDateProperty", json!(id))).checked(on)
            })
        });
    }

    fn calendar_day(
        &mut self,
        day: Date,
        cell: &Cellular,
        all: Vec<(Id, SharedString)>,
        hidden: usize,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (ink, dim, faint) = (theme.text_primary, theme.text_secondary, theme.text_tertiary);
        let (edge, hover, today) = (theme.border, theme.bg_hover, theme.danger);
        let wash = theme.bg_sidebar.opacity(0.5);
        let weekend = day.weekday().to_sunday_zero_offset() % 6 == 0;
        let name = SharedString::from(format!("day-{day}"));
        let making = cell.making.clone();
        let new = move |this: &mut Self, window: &mut Window, cx: &mut Context<Self>| {
            let mut values = Map::new();
            if let Some(property) = &making {
                values.insert(property.clone(), json!({ "start": date::iso_day(day) }));
            }
            this.new_row_at(None, None, values, window, cx);
        };
        let pressed = new.clone();
        let surface = cx.entity();
        div()
            .id(name.clone())
            .group(name.clone())
            .relative()
            .w(px(cell.width))
            .h(px(cell.height))
            .p(px(4.))
            .border_b_1()
            .border_r_1()
            .border_color(edge)
            .when(weekend, |this| this.bg(wash))
            .drag_over::<Carried>(move |style, _, _, _| style.bg(hover))
            .on_drop(cx.listener(move |this, carried: &Carried, _, cx| {
                let grabbed = date::add_days(carried.first, carried.held.get());
                let days = date::days_between(grabbed, day);
                this.data.update(cx, |data, cx| move_by(data, &carried.row, days, cx));
            }))
            .when(cell.can_edit, |this| {
                this.on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                    if event.click_count() == 2 {
                        pressed(this, window, cx);
                    }
                }))
            })
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(4.))
                    .child(div().size(px(20.)).when(cell.can_edit, |this| {
                        this.opacity(0.).group_hover(name.clone(), |s| s.opacity(1.)).child(
                            quiet_button("new-on", "Plus", "New page on this day", 20., cx)
                                .on_click(cx.listener(move |this, _, window, cx| {
                                    cx.stop_propagation();
                                    new(this, window, cx);
                                })),
                        )
                    }))
                    .child(
                        div()
                            .h(px(20.))
                            .min_w(px(20.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .text_size(px(13.))
                            .text_color(if cell.faint { dim } else { ink })
                            .when(cell.today, |this| {
                                this.px(px(4.))
                                    .bg(today)
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(gpui_kit::white())
                            })
                            .child(SharedString::from(day.day().to_string())),
                    ),
            )
            .when(hidden > 0, |this| {
                this.child(
                    div()
                        .id("more")
                        .absolute()
                        .left(px(4.))
                        .top(px(HEAD + LANES as f32 * LANE))
                        .px(px(6.))
                        .rounded(px(4.))
                        .cursor_pointer()
                        .text_size(px(12.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(faint)
                        .hover(move |s| s.bg(hover))
                        .child(SharedString::from(format!("+{hidden} more")))
                        .on_click(move |event: &ClickEvent, window, cx| {
                            cx.stop_propagation();
                            let (surface, all) = (surface.clone(), all.clone());
                            Menu::show(Place::at(event.position()), window, cx, move |menu| {
                                all.iter().fold(menu, |menu, (id, title)| {
                                    let (surface, id) = (surface.clone(), id.clone());
                                    let words = if title.is_empty() {
                                        "Untitled".into()
                                    } else {
                                        title.clone()
                                    };
                                    menu.item("FileText", words, move |_, cx| {
                                        surface.update(cx, |this, cx| this.open_row(&id, cx));
                                    })
                                })
                            });
                        }),
                )
            })
            .into_any_element()
    }

    fn calendar_event(
        &mut self,
        segment: &Segment,
        first: Date,
        across: f32,
        movable: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (paper, ink, hover) = (theme.bg_primary, theme.text_primary, theme.bg_hover);
        let shadow = theme.shadow_card.clone();
        let (left, right) =
            (if segment.before { 0. } else { 4. }, if segment.after { 0. } else { 4. });
        let title: SharedString =
            if segment.title.is_empty() { "Untitled".into() } else { segment.title.clone() };
        let carried =
            Carried { row: segment.row.clone(), title: title.clone(), first, held: Rc::default() };
        let (open, menu) = (segment.row.clone(), segment.row.clone());
        let days = segment.across as i32;
        div()
            .id(SharedString::from(format!("event-{}-{first}", segment.row)))
            .role(Role::Button)
            .absolute()
            .top(px(HEAD + segment.lane as f32 * LANE))
            .left(px(segment.column as f32 * across + left))
            .w(px(segment.across as f32 * across - left - right))
            .h(px(22.))
            .flex()
            .items_center()
            .gap(px(4.))
            .px(px(6.))
            .bg(paper)
            .shadow(shadow)
            .when(!segment.before, |this| this.rounded_l(px(4.)))
            .when(!segment.after, |this| this.rounded_r(px(4.)))
            .text_size(px(13.))
            .text_color(ink)
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .when_some(segment.icon.as_ref(), |this, icon| {
                this.child(page_icon(Some(icon), "FileText", px(14.)))
            })
            .child(div().min_w_0().truncate().child(title))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _, _, cx| {
                cx.stop_propagation();
                this.open_row(&open, cx);
            }))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.row_menu(&menu, event.position, window, cx);
                }),
            )
            .when(movable, |this| {
                this.on_drag(carried, move |carried, at, _, cx| {
                    let day = (f32::from(at.x) / across).floor() as i32;
                    carried.held.set(day.clamp(0, days - 1));
                    Ghost::new(carried.title.clone(), at, cx)
                })
            })
            .into_any_element()
    }
}

/// What a day's cell needs to know.
struct Cellular {
    width: f32,
    height: f32,
    /// In the month before or after.
    faint: bool,
    today: bool,
    can_edit: bool,
    /// The date property a page made here gets.
    making: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    fn event(id: &str, start: i8, end: i8) -> Event {
        let (start, end) = (date(2027, 1, start), date(2027, 1, end));
        Event { row: id.into(), title: SharedString::default(), icon: None, start, end }
    }

    #[test]
    fn lanes_a_week_and_moves_dates() {
        let days: Vec<Date> = (4..11).map(|day| date(2027, 1, day)).collect();
        let events = [event("a", 1, 5), event("b", 5, 6), event("c", 6, 20), event("d", 12, 12)];
        let laid = week(&days, &events);
        let at: Vec<_> =
            laid.iter().map(|s| (&*s.row, s.column, s.across, s.lane, s.before, s.after)).collect();
        assert_eq!(
            at,
            [
                ("a", 0, 2, 0, true, false),
                ("b", 1, 2, 1, false, false),
                ("c", 2, 5, 0, false, true)
            ]
        );
        let value = json!({ "start": "2027-01-04T00:00:00.000Z", "end": "2027-01-05T09:30:00.000Z",
            "hasTime": true });
        let later = shifted(&value, 7);
        assert_eq!(later["start"], "2027-01-11T00:00:00.000Z");
        assert_eq!(later["end"], "2027-01-12T09:30:00.000Z");
        assert_eq!(later["hasTime"], true);
    }
}
