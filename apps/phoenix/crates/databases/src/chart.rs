//! A chart of a view's rows: bars, lines, a donut or one big number. The server does the sums.

use crate::kind::aggregation_label;
use crate::number;
use crate::surface::Surface;
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, FontWeight, Hsla, InteractiveElement, IntoElement,
    ParentElement, PathBuilder, Pixels, Point, Role, SharedString, StatefulInteractiveElement,
    Styled, Window, canvas, div, point, prelude::FluentBuilder, px, relative,
};
use phoenix_model::database::ChartData;
use phoenix_ui::{ActiveTheme, EmptyState, Menu, Place, icon, tooltip};
use serde_json::{Map, Value, json};
use std::f32::consts::TAU;

/// The width of the value axis.
const AXIS: f32 = 48.;
/// Room above the tallest bar for its label.
const ROOM: f32 = 18.;

fn hex(text: Option<&str>) -> Option<Hsla> {
    let digits = text?.strip_prefix('#').filter(|digits| digits.len() == 6)?;
    u32::from_str_radix(digits, 16).ok().map(|rgb| gpui_kit::rgb(rgb).into())
}

fn figure(value: f64) -> SharedString {
    number::grouped(value, 0, 2).into()
}

/// Round numbers from at or below `low` to at or above `high`, about five of them.
fn ticks(low: f64, high: f64, whole: bool) -> Vec<f64> {
    let span = (high - low).max(if whole { 1. } else { 1e-9 });
    let rough = span / 4.;
    let power = 10f64.powf(rough.log10().floor());
    let mut step = [1., 2., 2.5, 5., 10.]
        .into_iter()
        .map(|nice| nice * power)
        .find(|step| *step >= rough)
        .unwrap_or(10. * power);
    if whole {
        step = step.max(1.).ceil();
    }
    let mut at = (low / step).floor() * step;
    let mut out = vec![at];
    while at < high - step * 1e-6 || out.len() < 2 {
        at += step;
        out.push(at);
    }
    out
}

/// What a chart draws, worked out once from what the server sent.
struct Plot {
    categories: Vec<SharedString>,
    /// Each series' name, colour and value per category.
    series: Vec<(SharedString, Hsla, Vec<f64>)>,
    colors: Vec<Hsla>,
    /// One series of few categories takes its colours from them.
    by_category: bool,
    stacked: bool,
    labels: bool,
    grid: bool,
}

impl Plot {
    fn of(data: &ChartData, options: &Map<String, Value>, accent: Hsla) -> Self {
        let series: Vec<(SharedString, Hsla, Vec<f64>)> = data
            .series
            .iter()
            .map(|series| {
                let color = hex(series.color.as_deref()).unwrap_or(accent);
                let values = series.points.iter().map(|p| p.y.unwrap_or(0.)).collect();
                (SharedString::from(series.label.clone()), color, values)
            })
            .collect();
        let flag = |key: &str| options.get(key).and_then(Value::as_bool);
        Self {
            categories: data.categories.iter().map(|c| c.clone().into()).collect(),
            colors: (0..data.categories.len())
                .map(|i| {
                    let named = data.category_colors.get(i).and_then(|c| c.as_deref());
                    hex(named).unwrap_or(accent)
                })
                .collect(),
            by_category: series.len() == 1 && data.categories.len() <= 12,
            stacked: series.len() > 1
                && options.get("groupBy").is_some_and(|g| g["stacked"] == json!(true)),
            labels: flag("showDataLabels") == Some(true),
            grid: flag("gridLines") != Some(false),
            series,
        }
    }

    fn color(&self, series: usize, category: usize) -> Hsla {
        if self.by_category { self.colors[category] } else { self.series[series].1 }
    }

    fn value(&self, series: usize, category: usize) -> f64 {
        self.series[series].2.get(category).copied().unwrap_or(0.)
    }

    fn total(&self, category: usize) -> f64 {
        (0..self.series.len()).map(|s| self.value(s, category)).sum()
    }

    fn ticks(&self) -> Vec<f64> {
        let all = (0..self.categories.len()).flat_map(|c| {
            let each: Vec<f64> = if self.stacked {
                vec![self.total(c)]
            } else {
                (0..self.series.len()).map(|s| self.value(s, c)).collect()
            };
            each
        });
        let (mut low, mut high, mut whole) = (0f64, 0f64, true);
        for value in all {
            (low, high) = (low.min(value), high.max(value));
            whole &= value.fract() == 0.;
        }
        ticks(low, high, whole)
    }

    /// The words a category says when pointed at.
    fn about(&self, category: usize) -> SharedString {
        let name = &self.categories[category];
        let values: Vec<String> = (0..self.series.len())
            .map(|s| match self.series.len() {
                1 => figure(self.value(s, category)).to_string(),
                _ => format!("{} {}", self.series[s].0, figure(self.value(s, category))),
            })
            .collect();
        format!("{name}: {}", values.join(", ")).into()
    }
}

/// Values up the side, categories along the bottom, as bars or as lines.
fn upright(plot: Plot, lines: bool, width: f32, height: f32, cx: &App) -> AnyElement {
    let theme = cx.theme();
    let (dim, edge, paper) = (theme.text_secondary, theme.border, theme.bg_primary);
    let ticks = plot.ticks();
    let (low, high) = (ticks[0], ticks[ticks.len() - 1]);
    let tall = height - 30. - ROOM;
    let y = move |value: f64| ROOM + tall * ((high - value) / (high - low).max(1e-9)) as f32;
    let wide = width - AXIS;
    let slot = wide / plot.categories.len().max(1) as f32;
    let side_by_side = if plot.stacked || lines { 1 } else { plot.series.len() };
    let bar = (slot * 0.7 / side_by_side as f32).clamp(1., 64.);

    let axis =
        div().w(px(AXIS)).h(px(ROOM + tall)).relative().children(ticks.iter().map(|&tick| {
            div()
                .absolute()
                .top(px(y(tick) - 9.))
                .right(px(8.))
                .text_size(px(12.))
                .line_height(px(18.))
                .text_color(dim)
                .child(figure(tick))
        }));

    let mut area = div().w(px(wide)).h(px(ROOM + tall)).relative();
    for &tick in &ticks {
        if plot.grid || tick == 0. {
            let line = div().absolute().left_0().w(px(wide)).h(px(1.)).top(px(y(tick)));
            area = area.child(line.bg(edge));
        }
    }
    if lines {
        let paths: Vec<(Hsla, Vec<(f32, f32)>)> = (0..plot.series.len())
            .map(|s| {
                let points = (0..plot.categories.len())
                    .map(|c| ((c as f32 + 0.5) * slot, y(plot.value(s, c))))
                    .collect();
                (plot.series[s].1, points)
            })
            .collect();
        area = area.child(
            canvas(
                |_, _, _| {},
                move |bounds, (), window, _| {
                    for (color, points) in &paths {
                        let at = |&(x, y): &(f32, f32)| bounds.origin + point(px(x), px(y));
                        let mut path = PathBuilder::stroke(px(2.));
                        for (i, spot) in points.iter().enumerate() {
                            if i == 0 { path.move_to(at(spot)) } else { path.line_to(at(spot)) }
                        }
                        if let Ok(path) = path.build() {
                            window.paint_path(path, *color);
                        }
                    }
                },
            )
            .absolute()
            .size_full(),
        );
        for s in 0..plot.series.len() {
            for c in 0..plot.categories.len() {
                let (x, at) = ((c as f32 + 0.5) * slot, y(plot.value(s, c)));
                area = area.child(
                    div()
                        .absolute()
                        .left(px(x - 3.5))
                        .top(px(at - 3.5))
                        .size(px(7.))
                        .rounded_full()
                        .bg(plot.series[s].1)
                        .border_1()
                        .border_color(paper),
                );
            }
        }
    }
    for c in 0..plot.categories.len() {
        let mut column = div()
            .id(("category", c))
            .absolute()
            .top_0()
            .left(px(c as f32 * slot))
            .w(px(slot))
            .h(px(ROOM + tall))
            .tooltip(tooltip(plot.about(c)));
        if !lines {
            // Stacked bars sit on the ones before them; the rest stand on zero, side by side.
            let (mut above, mut below) = (0., 0.);
            let start = (slot - bar * side_by_side as f32) / 2.;
            for s in 0..plot.series.len() {
                let value = plot.value(s, c);
                let base = if !plot.stacked {
                    0.
                } else if value >= 0. {
                    above
                } else {
                    below
                };
                if value >= 0. {
                    above += value;
                } else {
                    below += value;
                }
                let (top, bottom) = (y(base.max(base + value)), y(base.min(base + value)));
                let x = start + if plot.stacked { 0. } else { s as f32 * bar };
                column = column.child(
                    div()
                        .absolute()
                        .left(px(x + 1.))
                        .top(px(top))
                        .w(px((bar - 2.).max(1.)))
                        .h(px(bottom - top))
                        .rounded_t(px(3.))
                        .bg(plot.color(s, c)),
                );
                if plot.labels && !plot.stacked && value != 0. {
                    column = column.child(
                        div()
                            .absolute()
                            .left(px(x))
                            .w(px(bar))
                            .top(px(top - ROOM))
                            .flex()
                            .justify_center()
                            .text_size(px(11.))
                            .text_color(dim)
                            .child(figure(value)),
                    );
                }
            }
            if plot.labels && plot.stacked {
                column = column.child(
                    div()
                        .absolute()
                        .w_full()
                        .top(px(y(above) - ROOM))
                        .flex()
                        .justify_center()
                        .text_size(px(11.))
                        .text_color(dim)
                        .child(figure(plot.total(c))),
                );
            }
        }
        area = area.child(column);
    }

    let names = div().flex().pl(px(AXIS)).h(px(30.)).children(plot.categories.iter().map(|name| {
        div()
            .w(px(slot))
            .px(px(2.))
            .pt(px(6.))
            .flex()
            .justify_center()
            .overflow_hidden()
            .text_size(px(12.))
            .text_color(dim)
            .child(div().min_w_0().truncate().child(name.clone()))
    }));
    div().child(div().flex().child(axis).child(area)).child(names).into_any_element()
}

/// One row per category, its bars running across.
fn across(plot: Plot, width: f32, cx: &App) -> AnyElement {
    let theme = cx.theme();
    let dim = theme.text_secondary;
    let ticks = plot.ticks();
    let high = ticks[ticks.len() - 1].max(1e-9);
    let room = (width - 150. - 70.).max(40.);
    let rows = (0..plot.categories.len()).map(|c| {
        let bars = (0..plot.series.len()).map(|s| {
            let length = room * (plot.value(s, c).max(0.) / high) as f32;
            div().h(px(if plot.stacked { 18. } else { 14. })).w(px(length)).bg(plot.color(s, c))
        });
        let bars: Vec<_> = bars.collect();
        div()
            .id(("row", c))
            .flex()
            .items_center()
            .min_h(px(28.))
            .py(px(3.))
            .tooltip(tooltip(plot.about(c)))
            .child(
                div()
                    .w(px(150.))
                    .pr(px(10.))
                    .truncate()
                    .text_size(px(12.))
                    .text_color(dim)
                    .child(plot.categories[c].clone()),
            )
            .child(
                div().flex().when(!plot.stacked, |this| this.flex_col().gap(px(2.))).children(bars),
            )
            .when(plot.labels, |this| {
                this.child(
                    div()
                        .pl(px(6.))
                        .text_size(px(11.))
                        .text_color(dim)
                        .child(figure(plot.total(c))),
                )
            })
    });
    div().children(rows).into_any_element()
}

fn donut(plot: &Plot, size: f32) -> AnyElement {
    let values: Vec<f64> = (0..plot.categories.len()).map(|c| plot.total(c).max(0.)).collect();
    let whole: f64 = values.iter().sum::<f64>().max(1e-9);
    let slices: Vec<(Hsla, f32)> = values
        .iter()
        .zip(&plot.colors)
        .map(|(value, color)| (*color, (value / whole) as f32))
        .collect();
    canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            let (center, radius) = (bounds.center(), size * 0.35);
            let at = |turn: f32| -> Point<Pixels> {
                center + point(px(radius * turn.sin()), px(-radius * turn.cos()))
            };
            let mut from = 0.;
            for &(color, part) in &slices {
                if part <= 0. {
                    continue;
                }
                let steps = (part * 120.).ceil().max(2.) as usize;
                let mut path = PathBuilder::stroke(px(size * 0.12));
                path.move_to(at(from * TAU));
                for step in 1..=steps {
                    path.line_to(at((from + part * step as f32 / steps as f32) * TAU));
                }
                if let Ok(path) = path.build() {
                    window.paint_path(path, color);
                }
                from += part;
            }
        },
    )
    .w_full()
    .h(px(size))
    .into_any_element()
}

/// What the colours stand for. A donut's also says how much each slice is.
fn legend(plot: &Plot, donut: bool, cx: &App) -> impl IntoElement + use<> {
    let dim = cx.theme().text_secondary;
    let whole: f64 = (0..plot.categories.len()).map(|c| plot.total(c)).sum::<f64>().max(1e-9);
    let entries: Vec<(Hsla, SharedString)> = if donut || plot.by_category {
        (0..plot.categories.len())
            .map(|c| {
                let name = plot.categories[c].clone();
                if !donut {
                    return (plot.colors[c], name);
                }
                let value = plot.total(c);
                let percent = (value / whole * 100.).round();
                let words = if plot.labels {
                    format!("{name} · {} ({percent}%)", figure(value))
                } else {
                    format!("{name} · {}", figure(value))
                };
                (plot.colors[c], words.into())
            })
            .collect()
    } else {
        plot.series.iter().map(|(name, color, _)| (*color, name.clone())).collect()
    };
    div().flex().flex_wrap().justify_center().gap_x(px(14.)).gap_y(px(4.)).pt(px(8.)).children(
        entries.into_iter().map(move |(color, words)| {
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .text_size(px(12.))
                .text_color(dim)
                .child(div().size(px(10.)).rounded(px(2.)).bg(color))
                .child(words)
        }),
    )
}

impl Surface {
    pub fn chart(&mut self, width: f32, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let data = self.data.read(cx);
        let Some(view) = data.view() else {
            return div().into_any_element();
        };
        let options = view.options.clone();
        let text = |key: &str| options.get(key).and_then(Value::as_str).unwrap_or("");
        let kind = match text("chartType") {
            "" => "bar",
            other => other,
        };
        let height = match text("height") {
            "small" => 220.,
            "large" => 460.,
            _ => 320.,
        };
        let measure = options.get("yAxis").and_then(|y| y["aggregation"].as_str());
        let measure = aggregation_label(measure.unwrap_or("count_all"));
        let theme = cx.theme();
        let (dim, ink, hover) = (theme.text_secondary, theme.text_primary, theme.bg_hover);
        let accent = theme.accent;
        let chart = data.chart.as_ref().filter(|chart| !chart.categories.is_empty());
        let total = data.chart.as_ref().map(|chart| chart.total);
        let body = match chart {
            None => div()
                .h(px(height))
                .flex()
                .items_center()
                .justify_center()
                .child(
                    EmptyState::new("Nothing to chart yet")
                        .icon("BarChart3")
                        .description("Add some rows, or pick a property in chart settings."),
                )
                .into_any_element(),
            Some(chart) if kind == "number" => div()
                .py(px(32.))
                .child(
                    div()
                        .text_size(px(52.))
                        .line_height(px(56.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(figure(chart.total)),
                )
                .child(div().pt(px(8.)).text_size(px(13.)).text_color(dim).child(measure))
                .into_any_element(),
            Some(chart) => {
                let plot = Plot::of(chart, &options, accent);
                let key = (options.get("showLegend") != Some(&json!(false)))
                    .then(|| legend(&plot, kind == "donut", cx).into_any_element());
                let drawn = match kind {
                    "donut" => donut(&plot, height),
                    "line" => upright(plot, true, width, height, cx),
                    _ if text("orientation") == "horizontal" => across(plot, width, cx),
                    _ => upright(plot, false, width, height, cx),
                };
                div().child(drawn).children(key).into_any_element()
            }
        };
        let settings = div()
            .id("chart-settings")
            .role(Role::Button)
            .h(px(28.))
            .flex()
            .items_center()
            .gap(px(6.))
            .px(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(dim)
            .hover(move |s| s.bg(hover))
            .child(icon("Settings2").size(px(14.)).color(dim))
            .child("Chart settings")
            .on_click(cx.listener(|this, event: &ClickEvent, window, cx| {
                this.chart_menu(event.position(), window, cx);
            }));
        div()
            .w(px(width))
            .child(
                div().flex().items_center().justify_between().mb(px(12.)).child(settings).children(
                    total.map(|total| {
                        div()
                            .flex()
                            .gap(px(4.))
                            .text_size(px(12.))
                            .text_color(dim)
                            .child(measure)
                            .child(
                                div()
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(ink)
                                    .child(figure(total)),
                            )
                    }),
                ),
            )
            .child(div().w(relative(1.)).child(body))
            .into_any_element()
    }

    fn chart_menu(&mut self, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(view) = data.view() else {
            return;
        };
        let options = view.options.clone();
        let fields: Vec<(String, SharedString, String)> = data
            .properties()
            .iter()
            .map(|p| {
                let name = SharedString::from(p.name.clone());
                (p.id.to_string(), name, p.kind.to_string())
            })
            .collect();
        let data = self.data.clone();
        let set = move |key: &'static str, value: Value| {
            let data = data.clone();
            move |_: &mut Window, cx: &mut App| {
                data.update(cx, |data, cx| data.set_option(key, value.clone(), cx));
            }
        };
        let get = |key: &str| options.get(key).cloned().unwrap_or(Value::Null);
        let (x, y, group) = (get("xAxis"), get("yAxis"), get("groupBy"));
        let kind = get("chartType").as_str().unwrap_or("bar").to_string();
        let flat = get("orientation") == json!("horizontal");
        let labels = get("showDataLabels") == json!(true);
        let key = get("showLegend") != json!(false);
        let grid = get("gridLines") != json!(false);
        let height = get("height").as_str().unwrap_or("medium").to_string();
        Menu::show(Place::at(at), window, cx, move |menu| {
            let types =
                [("bar", "Bar"), ("line", "Line"), ("donut", "Donut"), ("number", "Number")];
            let menu = types.into_iter().fold(menu, |menu, (id, name)| {
                menu.plain(name, set("chartType", json!(id))).checked(kind == id)
            });
            let (of, to, now) = (fields.clone(), set.clone(), x.clone());
            let menu = menu.rule().submenu("ArrowRight", "X axis", move |menu| {
                of.iter().fold(menu, |menu, (id, name, _)| {
                    // A date's bucket belonged to the property it was picked for.
                    let mut next = now.clone();
                    next["propertyId"] = json!(id);
                    if let Some(next) = next.as_object_mut() {
                        next.remove("bucket");
                    }
                    let on = now["propertyId"] == json!(id);
                    menu.plain(name.clone(), to("xAxis", next)).checked(on)
                })
            });
            let (of, to, now) = (fields.clone(), set.clone(), y.clone());
            let menu = menu.submenu("Sigma", "Measure", move |menu| {
                let count = now["aggregation"].as_str().is_none_or(|a| a == "count_all");
                let menu = menu
                    .plain("Count all", to("yAxis", json!({ "aggregation": "count_all" })))
                    .checked(count);
                of.iter().filter(|f| f.2 == "number").fold(menu, |menu, (id, name, _)| {
                    ["sum", "average", "min", "max"].into_iter().fold(menu, |menu, how| {
                        let next = json!({ "aggregation": how, "propertyId": id });
                        let on = now == next;
                        let words = format!("{} of {name}", aggregation_label(how));
                        menu.plain(words, to("yAxis", next)).checked(on)
                    })
                })
            });
            let (of, to, now) = (fields.clone(), set.clone(), group.clone());
            let menu = menu.submenu("Layers", "Group by", move |menu| {
                let menu = menu.plain("None", to("groupBy", Value::Null)).checked(now.is_null());
                let grouped = ["select", "status", "multi_select", "person", "checkbox"];
                of.iter().filter(|f| grouped.contains(&f.2.as_str())).fold(
                    menu,
                    |menu, (id, name, _)| {
                        let next = json!({ "propertyId": id, "stacked": now["stacked"] });
                        let on = now["propertyId"] == json!(id);
                        menu.plain(name.clone(), to("groupBy", next)).checked(on)
                    },
                )
            });
            let (to, now) = (set.clone(), x.clone());
            let menu = menu.submenu("ArrowDownUp", "Sort", move |menu| {
                let choices = [
                    ("xAxis", "asc", "Category, ascending"),
                    ("xAxis", "desc", "Category, descending"),
                    ("yAxis", "asc", "Value, ascending"),
                    ("yAxis", "desc", "Value, descending"),
                ];
                choices.into_iter().fold(menu, |menu, (by, direction, words)| {
                    let mut next = now.clone();
                    next["sortBy"] = json!(by);
                    next["direction"] = json!(direction);
                    let on = now == next;
                    menu.plain(words, to("xAxis", next)).checked(on)
                })
            });
            let to = set.clone();
            let menu = menu.submenu("ArrowDownUp", "Height", move |menu| {
                [("small", "Small"), ("medium", "Medium"), ("large", "Large")].into_iter().fold(
                    menu,
                    |menu, (id, name)| {
                        menu.plain(name, to("height", json!(id))).checked(height == id)
                    },
                )
            });
            let toggle = |key: &'static str, on: Value, off: Value| {
                let set = set.clone();
                move |now: bool, window: &mut Window, cx: &mut App| {
                    set(key, if now { on.clone() } else { off.clone() })(window, cx);
                }
            };
            let menu = menu.rule();
            let menu = menu.when(kind == "bar", |menu| {
                let menu = menu.toggle(
                    "Horizontal",
                    flat,
                    toggle("orientation", json!("horizontal"), json!("vertical")),
                );
                if group["propertyId"].is_null() {
                    return menu;
                }
                let (mut on, mut off) = (group.clone(), group.clone());
                (on["stacked"], off["stacked"]) = (json!(true), json!(false));
                menu.toggle("Stacked", group["stacked"] == json!(true), toggle("groupBy", on, off))
            });
            let yes_no = |key| toggle(key, json!(true), json!(false));
            menu.toggle("Data labels", labels, yes_no("showDataLabels"))
                .toggle("Legend", key, yes_no("showLegend"))
                .toggle("Grid lines", grid, yes_no("gridLines"))
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_the_axis() {
        assert_eq!(ticks(0., 35., true), [0., 10., 20., 30., 40.]);
        assert_eq!(ticks(0., 2., true), [0., 1., 2.]);
        assert_eq!(ticks(0., 0., true), [0., 1.]);
        assert_eq!(ticks(0., 0.9, false), [0., 0.25, 0.5, 0.75, 1.]);
    }
}
