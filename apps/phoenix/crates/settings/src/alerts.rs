//! What gets to you: do not disturb, the inbox, and Discord messages. Kept by the server, so it's
//! the same on every device. What this computer does about it is under This computer.

use crate::{list, remote};
use gpui_kit::{
    AnyElement, App, AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString,
    Styled, Window, div, px,
};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan, ZonedDateTime, civil::time};
use phoenix_client::Method;
use phoenix_ui::{Button, Choice, Select, Switch, setting};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;

/// "Until I turn it off" (DND_FOREVER on the server).
const FOREVER: &str = "9999-12-31T00:00:00.000Z";

/// The server's kinds, and whether each can also arrive as a Discord message.
const KINDS: [(&str, &str, bool); 13] = [
    ("mention", "Mentions", true),
    ("comment_reply", "Comment replies", true),
    ("assigned", "Assignments", true),
    ("page_shared", "Pages shared with you", true),
    ("access_request", "Access requests", true),
    ("access_granted", "Access granted", true),
    ("form_submission", "Form responses", true),
    ("date_reminder", "Date reminders", true),
    ("teamspace_invite", "Teamspace invites", true),
    ("export_ready", "Exports", true),
    ("workspace_approved", "Workspace requests approved", false),
    ("workspace_declined", "Workspace requests declined", false),
    ("theme_promo", "Seasonal themes", false),
];

#[derive(Deserialize)]
struct Answer {
    prefs: Prefs,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Prefs {
    in_app: HashMap<String, bool>,
    discord_dm: HashMap<String, bool>,
    discord_dm_enabled: bool,
    digest: String,
    digest_hour: u8,
    dnd_until: Option<String>,
}

pub struct Alerts {
    prefs: Option<Prefs>,
    failed: bool,
}

/// When a do not disturb choice ends, as the server writes times.
fn until(choice: &str, now: ZonedDateTime) -> Option<String> {
    let end = match choice {
        "off" => return None,
        "forever" => return Some(FOREVER.into()),
        "tomorrow" => now.tomorrow().ok()?.with().time(time(9, 0, 0, 0)).build().ok()?.timestamp(),
        minutes => now.timestamp().checked_add(minutes.parse::<i64>().ok()?.minutes()).ok()?,
    };
    Some(format!("{end:.3}"))
}

fn says(until: Option<&str>) -> SharedString {
    let Some(end) = until else { return "Off".into() };
    if end == FOREVER {
        return "On until you turn it off".into();
    }
    match end.parse::<Timestamp>() {
        Ok(end) if end > Timestamp::now() => {
            let local = end.to_zoned_datetime(TimeZone::system());
            let day = if local.date() == ZonedDateTime::now().date() {
                String::new()
            } else {
                format!("{} ", local.strftime("%a"))
            };
            format!("On until {day}{}", local.strftime("%H:%M")).into()
        }
        _ => "Off".into(),
    }
}

impl Alerts {
    pub fn new(cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self { prefs: None, failed: false })
    }

    pub fn load(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.failed = false;
        remote::get::<Self, Answer>(
            "/api/notifications/prefs",
            cx,
            |this, answer, _| match answer {
                Ok(answer) => this.prefs = Some(answer.prefs),
                Err(_) => this.failed = this.prefs.is_none(),
            },
        );
    }

    /// Shows the change at once, and asks the server again if it says no.
    fn change(&mut self, body: Value, set: impl FnOnce(&mut Prefs), cx: &mut Context<Self>) {
        if let Some(prefs) = &mut self.prefs {
            set(prefs);
        }
        remote::send(Method::POST, "/api/notifications/prefs", body, cx, |_, done, cx| {
            if done.is_none() {
                remote::get::<Self, Answer>("/api/notifications/prefs", cx, |this, answer, _| {
                    if let Ok(answer) = answer {
                        this.prefs = Some(answer.prefs);
                    }
                });
            }
        });
        cx.notify();
    }

    fn switch(
        &self,
        id: impl Into<SharedString>,
        label: &'static str,
        on: bool,
        flip: impl Fn(&mut Self, bool, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let this = cx.weak_entity();
        let switch = Switch::new(id.into(), label, on).on_change(move |on, _, cx| {
            let _ = this.update(cx, |this, cx| flip(this, on, cx));
        });
        setting(label, None, switch, cx).into_any_element()
    }

    fn select(
        &self,
        id: &'static str,
        label: &'static str,
        said: Option<SharedString>,
        value: String,
        choices: Vec<Choice>,
        pick: impl Fn(&mut Self, SharedString, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let this = cx.weak_entity();
        let select =
            Select::new(id, label, value, choices).boxed().on_change(move |value, _, cx| {
                let _ = this.update(cx, |this, cx| pick(this, value, cx));
            });
        setting(label, said, div().w(px(220.)).child(select), cx).into_any_element()
    }

    fn rows(&self, prefs: &Prefs, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let dnd = [
            ("off", "Off"),
            ("30", "For 30 minutes"),
            ("60", "For 1 hour"),
            ("120", "For 2 hours"),
            ("480", "For 8 hours"),
            ("tomorrow", "Until tomorrow morning"),
            ("forever", "Until I turn it off"),
        ];
        let said = says(prefs.dnd_until.as_deref());
        // A timed one has no choice of its own to show: the line beside it says until when.
        let chosen = match prefs.dnd_until.as_deref() {
            _ if said.as_ref() == "Off" => "off",
            Some(FOREVER) => "forever",
            _ => "",
        };
        let mut rows = vec![
            list::heading("Do not disturb", cx),
            self.select(
                "dnd",
                "Do not disturb",
                Some(said),
                chosen.into(),
                dnd.map(|(value, label)| Choice::new(value, label)).into(),
                |this, choice, cx| {
                    let end = until(&choice, ZonedDateTime::now());
                    this.change(json!({ "dndUntil": end }), |p| p.dnd_until = end.clone(), cx);
                },
                cx,
            ),
            list::heading("In Easel", cx),
        ];
        for (key, label, _) in KINDS {
            let on = prefs.in_app.get(key) != Some(&false);
            rows.push(self.switch(
                format!("app-{key}"),
                label,
                on,
                move |this, on, cx| {
                    let set = |p: &mut Prefs| {
                        p.in_app.insert(key.into(), on);
                    };
                    this.change(json!({ "inApp": { key: on } }), set, cx);
                },
                cx,
            ));
        }
        rows.push(list::heading("Discord", cx));
        rows.push(self.switch(
            "dm",
            "Discord direct messages",
            prefs.discord_dm_enabled,
            |this, on, cx| {
                let set = |p: &mut Prefs| p.discord_dm_enabled = on;
                this.change(json!({ "discordDmEnabled": on }), set, cx);
            },
            cx,
        ));
        if !prefs.discord_dm_enabled {
            return rows;
        }
        for (key, label, dm) in KINDS {
            if !dm {
                continue;
            }
            let on = prefs.discord_dm.get(key) == Some(&true);
            rows.push(self.switch(
                format!("dm-{key}"),
                label,
                on,
                move |this, on, cx| {
                    let set = |p: &mut Prefs| {
                        p.discord_dm.insert(key.into(), on);
                    };
                    this.change(json!({ "discordDm": { key: on } }), set, cx);
                },
                cx,
            ));
        }
        let digests = [("off", "Off"), ("daily", "Daily"), ("weekly", "Weekly")];
        rows.push(self.select(
            "digest",
            "Digest",
            Some("One message with what you haven’t read".into()),
            prefs.digest.clone(),
            digests.map(|(value, label)| Choice::new(value, label)).into(),
            |this, digest, cx| {
                let body = json!({ "digest": digest.as_ref() });
                this.change(body, |p| p.digest = digest.to_string(), cx);
            },
            cx,
        ));
        if prefs.digest != "off" {
            let hours = (0..24).map(|h| Choice::new(h.to_string(), format!("{h:02}:00")));
            rows.push(self.select(
                "hour",
                "Send at",
                None,
                prefs.digest_hour.to_string(),
                hours.collect(),
                |this, hour, cx| {
                    let Ok(hour) = hour.parse::<u8>() else { return };
                    this.change(json!({ "digestHour": hour }), |p| p.digest_hour = hour, cx);
                },
                cx,
            ));
        }
        let test = Button::new("test-dm", "Send a test").on_click(cx.listener(|_, _, _, cx| {
            let path = "/api/notifications/test-dm";
            remote::send(Method::POST, path, json!({}), cx, |_, done, cx| {
                if done.is_some() {
                    remote::saved("Sent. Look in Discord.", cx);
                }
            });
        }));
        rows.push(setting("Test message", None, test, cx).into_any_element());
        rows
    }
}

impl Render for Alerts {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = match self.prefs.clone() {
            Some(prefs) => self.rows(&prefs, cx),
            None => vec![remote::waiting(self.failed, cx, Self::load)],
        };
        remote::column(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn do_not_disturb_ends() {
        let now: ZonedDateTime = "2026-03-04T22:15:00+00:00[UTC]".parse().unwrap();
        assert_eq!(until("off", now.clone()), None);
        assert_eq!(until("forever", now.clone()).as_deref(), Some(FOREVER));
        assert_eq!(until("60", now.clone()).as_deref(), Some("2026-03-04T23:15:00.000Z"));
        assert_eq!(until("tomorrow", now).as_deref(), Some("2026-03-05T09:00:00.000Z"));
    }
}
