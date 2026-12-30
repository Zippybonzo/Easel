//! The workspace's plan and how much of it is used. For owners and admins.

use crate::{list, remote};
use gpui_kit::{
    AnyElement, App, AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString,
    Styled, Window, div, px,
};
use phoenix_client::Method;
use phoenix_ui::{ActiveTheme, Button, ButtonKind, setting};
use serde::Deserialize;
use serde_json::json;

#[derive(Clone, Deserialize)]
struct Overview {
    plan: Plan,
    plans: Vec<Plan>,
    limits: Limits,
    usage: Usage,
    pending: Option<Pending>,
}

#[derive(Clone, Deserialize)]
struct Plan {
    id: String,
    name: String,
    #[serde(default)]
    tagline: Option<String>,
}

/// No number means no limit.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Limits {
    storage_bytes: Option<f64>,
    max_pages: Option<f64>,
    max_members: Option<f64>,
    max_guests: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    pages: f64,
    storage_bytes: f64,
    members: f64,
    guests: f64,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pending {
    to_plan_id: String,
}

pub struct Plans {
    overview: Option<Overview>,
    failed: bool,
}

fn count(n: f64) -> String {
    format!("{n:.0}")
}

fn size(bytes: f64) -> String {
    let (mut n, mut unit) = (bytes, "B");
    for next in ["KB", "MB", "GB", "TB"] {
        if n < 1024. {
            break;
        }
        (n, unit) = (n / 1024., next);
    }
    if n >= 10. || n.fract() == 0. { format!("{n:.0} {unit}") } else { format!("{n:.1} {unit}") }
}

fn meter(
    name: &'static str,
    used: f64,
    limit: Option<f64>,
    write: fn(f64) -> String,
    cx: &App,
) -> AnyElement {
    let theme = cx.theme();
    let said = match limit {
        Some(limit) => format!("{} of {}", write(used), write(limit)),
        None => format!("{}, no limit", write(used)),
    };
    let mut rows = div().pt(px(10.)).flex().flex_col().gap(px(4.)).child(
        div()
            .flex()
            .justify_between()
            .child(name)
            .child(div().text_color(theme.text_secondary).child(SharedString::from(said))),
    );
    if let Some(limit) = limit {
        let part = if limit > 0. { (used / limit).clamp(0., 1.) as f32 } else { 1. };
        rows =
            rows.child(
                div().h(px(6.)).w_full().rounded_full().bg(theme.bg_hover).child(
                    div().h_full().w(gpui_kit::relative(part)).rounded_full().bg(theme.accent),
                ),
            );
    }
    rows.into_any_element()
}

impl Plans {
    pub fn new(cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self { overview: None, failed: false })
    }

    pub fn load(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.failed = false;
        self.fetch(cx);
    }

    fn fetch(&mut self, cx: &mut Context<Self>) {
        remote::get::<Self, Overview>("/api/workspace/plan", cx, |this, answer, _| match answer {
            Ok(overview) => this.overview = Some(overview),
            Err(error) => {
                tracing::debug!(?error, "couldn't read the plan");
                this.failed = this.overview.is_none();
            }
        });
    }

    fn rows(&self, overview: &Overview, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let Overview { plan, plans, limits, usage, pending } = overview;
        let mut rows = vec![
            list::heading(format!("{} plan", plan.name), cx),
            meter("Members", usage.members, limits.max_members, count, cx),
            meter("Pages", usage.pages, limits.max_pages, count, cx),
            meter("Storage", usage.storage_bytes, limits.storage_bytes, size, cx),
            meter("Guests", usage.guests, limits.max_guests, count, cx),
        ];
        rows.push(list::heading("Other plans", cx));
        for (ix, other) in plans.iter().filter(|p| p.id != plan.id).enumerate() {
            let asked = pending.as_ref().is_some_and(|p| p.to_plan_id == other.id);
            let id = other.id.clone();
            let button = if asked {
                Button::new(("withdraw", ix), "Withdraw request").on_click(cx.listener(
                    |_, _, _, cx| {
                        let path = "/api/workspace/plan";
                        remote::send(Method::DELETE, path, json!({}), cx, |this, _, cx| {
                            this.fetch(cx)
                        });
                    },
                ))
            } else {
                Button::new(("ask", ix), "Ask for this plan")
                    .kind(ButtonKind::Primary)
                    .disabled(pending.is_some())
                    .on_click(cx.listener(move |_, _, _, cx| {
                        let body = json!({ "toPlanId": id });
                        let path = "/api/workspace/plan";
                        remote::send(Method::POST, path, body, cx, |this, done, cx| {
                            if done.is_some() {
                                remote::saved("Asked. We’ll move you over by hand.", cx);
                            }
                            this.fetch(cx);
                        });
                    }))
            };
            let name = SharedString::from(other.name.clone());
            let about = other.tagline.clone().map(SharedString::from);
            rows.push(setting(name, about, button, cx).into_any_element());
        }
        rows
    }
}

impl Render for Plans {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = match self.overview.clone() {
            Some(overview) => self.rows(&overview, cx),
            None => vec![remote::waiting(self.failed, cx, Self::load)],
        };
        remote::column(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::size;

    #[test]
    fn sizes_read_like_the_web() {
        assert_eq!(size(512.), "512 B");
        assert_eq!(size(1536.), "1.5 KB");
        assert_eq!(size(5. * 1024. * 1024. * 1024.), "5 GB");
    }
}
