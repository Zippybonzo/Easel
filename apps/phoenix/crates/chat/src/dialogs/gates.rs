//! Who can find a channel, see it and post in it: the same fields for a new one and for its
//! settings.

use super::{ChatDialog, label, named, open_dialog, small};
use crate::rooms::rooms;
use gpui_kit::{
    AnyElement, App, FontWeight, InteractiveElement, IntoElement, ParentElement, Role,
    SharedString, StatefulInteractiveElement, Styled, Toggled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_core::store;
use phoenix_model::Room;
use phoenix_ui::{ActiveTheme, Choice, IconName, Select, Switch, icon, motion, setting};
use serde_json::{Value, json};
use std::rc::Rc;
use std::sync::Arc;

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Gates {
    pub private: bool,
    pub admins: bool,
    pub teamspace: Option<Arc<str>>,
    /// How much access to the teamspace it takes.
    pub level: Option<Arc<str>>,
    pub announcements: bool,
    pub category: Option<Arc<str>>,
}

type Change = Rc<dyn Fn(Gates, &mut Window, &mut App)>;

impl Gates {
    pub fn of(room: &Room) -> Self {
        Self {
            private: room.is_private(),
            admins: room.min_role.as_ref() == "admin",
            teamspace: room.teamspace_id.clone(),
            level: room.teamspace_level.clone(),
            announcements: room.post_policy.as_ref() == "admins",
            category: room.category_id.clone(),
        }
    }

    pub fn write(&self, to: &mut Value) {
        to["visibility"] = json!(if self.private { "private" } else { "public" });
        to["minRole"] = json!(if self.admins { "admin" } else { "member" });
        to["teamspaceId"] = json!(self.teamspace);
        let level = self.teamspace.as_ref().map(|_| self.level.as_deref().unwrap_or("view"));
        to["teamspaceLevel"] = json!(level);
        to["postPolicy"] = json!(if self.announcements { "admins" } else { "everyone" });
        to["categoryId"] = json!(self.category);
    }

    /// The category and the rules. `change` is given the whole of what's wanted.
    pub fn draw(&self, change: Change, cx: &mut App) -> Vec<AnyElement> {
        let theme = cx.theme().clone();
        let mut out: Vec<_> = self.category_field(&change, cx).into_iter().collect();
        let card = |private: bool, mark: IconName, title: &'static str, text: &'static str| {
            let (on, now, change) = (self.private == private, self.clone(), change.clone());
            let wash = theme.bg_hover;
            div()
                .id(title)
                .role(Role::RadioButton)
                .aria_label(title)
                .aria_toggled(if on { Toggled::True } else { Toggled::False })
                .flex_1()
                .flex_basis(px(0.))
                .px(px(12.))
                .py(px(10.))
                .rounded(px(8.))
                .border_1()
                .cursor_pointer()
                .map(|card| match on {
                    true => card.border_color(theme.accent).bg(theme.accent_bg),
                    false => {
                        card.border_color(theme.border_strong).hover(move |s| s.bg(wash))
                    }
                })
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .text_size(px(14.))
                        .line_height(px(21.))
                        .font_weight(FontWeight::MEDIUM)
                        .child(icon(mark).size(px(16.)))
                        .child(div().flex_1().child(title))
                        .when(on, |row| {
                            row.child(icon("Check").size(px(14.)).color(theme.accent_text))
                        }),
                )
                .child(
                    div()
                        .mt(px(4.))
                        .text_size(px(12.))
                        .line_height(px(16.))
                        .text_color(theme.text_secondary)
                        .child(text),
                )
                .on_click(move |_, window, cx| {
                    change(Gates { private, ..now.clone() }, window, cx);
                })
        };
        out.push(
            div()
                .flex()
                .gap(px(8.))
                .child(card(
                    false,
                    "Hash",
                    "Public",
                    "Anyone who passes the rules below can find and join it.",
                ))
                .child(card(
                    true,
                    "Lock",
                    "Private",
                    "Only people who are added can see it.",
                ))
                .into_any_element(),
        );
        out.push(self.rules(&change, cx));
        out
    }

    fn rules(&self, change: &Change, cx: &mut App) -> AnyElement {
        let border = cx.theme().border;
        let from = store(cx);
        let from = from.read(cx);
        let runs_it = matches!(from.user.role.as_ref(), "owner" | "admin");
        let spaces: Vec<_> = from
            .sidebar
            .teamspaces
            .iter()
            .map(|space| Choice::new(space.id.to_string(), space.name.to_string()))
            .collect();
        let first: Option<Arc<str>> = spaces.first().map(|space| space.value.as_ref().into());
        let switch = |name: &'static str, on: bool, set: Rc<dyn Fn(&mut Gates, bool)>| {
            let (now, change) = (self.clone(), change.clone());
            Switch::new(name, name, on).on_change(move |on, window, cx| {
                let mut next = now.clone();
                set(&mut next, on);
                change(next, window, cx);
            })
        };
        let says = |text: &'static str| Some(SharedString::from(text));
        let none = spaces.is_empty();
        let inside = switch(
            "Teamspace members only",
            self.teamspace.is_some(),
            Rc::new(move |gates, on| gates.teamspace = first.clone().filter(|_| on)),
        );
        let mut card = div()
            .px(px(12.))
            .py(px(4.))
            .rounded(px(8.))
            .border_1()
            .border_color(border)
            .child(setting(
                "Teamspace members only",
                says(
                    "People need access to a teamspace to see this channel. Lose it, lose the \
                     channel.",
                ),
                inside.disabled(none),
                cx,
            ));
        if let Some(space) = &self.teamspace {
            let (now, inner) = (self.clone(), change.clone());
            let which = Select::new("teamspace", "Teamspace", space.to_string(), spaces)
                .boxed()
                .on_change(move |id, window, cx| {
                    let teamspace = Some(id.as_ref().into());
                    inner(Gates { teamspace, ..now.clone() }, window, cx);
                });
            let (now, inner) = (self.clone(), change.clone());
            let levels = [
                ("view", "Can view"),
                ("comment", "Can comment"),
                ("edit", "Can edit"),
                ("full", "Full access"),
            ];
            let level = self.level.as_deref().unwrap_or("view").to_string();
            let level = Select::new(
                "level",
                "Access level needed",
                level,
                levels.map(|(value, label)| Choice::new(value, label)),
            )
            .boxed()
            .on_change(move |level, window, cx| {
                let level = Some(level.as_ref().into());
                inner(Gates { level, ..now.clone() }, window, cx);
            });
            let row = div()
                .pb(px(10.))
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().flex_1().min_w_0().child(which))
                .child(div().w(px(150.)).flex_none().child(level));
            card = card.child(motion::fade_in(row, "teamspace-row", cx));
        }
        if runs_it {
            card = card.child(setting(
                "Admins only",
                says("Only workspace owners and admins can see it."),
                switch("Admins only", self.admins, Rc::new(|gates, on| gates.admins = on)),
                cx,
            ));
        }
        card.child(setting(
            "Announcements",
            says("Only admins and the channel’s owners can post."),
            switch(
                "Announcements",
                self.announcements,
                Rc::new(|gates, on| gates.announcements = on),
            ),
            cx,
        ))
        .into_any_element()
    }

    /// Nothing, until the workspace has categories or this person could make some.
    fn category_field(&self, change: &Change, cx: &mut App) -> Option<AnyElement> {
        let rooms = rooms(cx);
        let rooms = rooms.read(cx);
        let categories = rooms.categories();
        let manages = rooms.can_manage_categories();
        if categories.is_empty() && !manages {
            return None;
        }
        let theme = cx.theme();
        let (wash, ink) = (theme.bg_hover, theme.text_secondary);
        let head = div()
            .flex()
            .items_center()
            .justify_between()
            .child(label("Category", false, cx))
            .when(manages, |row| {
                row.child(
                    div()
                        .id("manage")
                        .role(Role::Button)
                        .aria_label("Manage categories")
                        .px(px(6.))
                        .py(px(2.))
                        .rounded(px(5.))
                        .cursor_pointer()
                        .text_size(px(12.))
                        .text_color(ink)
                        .hover(move |s| s.bg(wash))
                        .child("Manage categories")
                        .on_click(|_, window, cx| {
                            open_dialog(ChatDialog::Categories, window, cx);
                        }),
                )
            });
        if categories.is_empty() {
            let hint = "No categories yet. Make some to group channels for everyone.";
            return Some(named(head, small(hint, cx)).into_any_element());
        }
        let choices = std::iter::once(Choice::new("", "No category")).chain(
            categories.iter().map(|one| Choice::new(one.id.to_string(), one.name.to_string())),
        );
        let known = self.category.as_ref().filter(|id| categories.iter().any(|c| c.id == **id));
        let value = known.map(|id| id.to_string()).unwrap_or_default();
        let (now, change) = (self.clone(), change.clone());
        let select = Select::new("category", "Category", value, choices).boxed().on_change(
            move |id, window, cx| {
                let category = (!id.is_empty()).then(|| id.as_ref().into());
                change(Gates { category, ..now.clone() }, window, cx);
            },
        );
        Some(named(head, select).into_any_element())
    }
}

/// What a channel would be called: small letters, numbers and single dashes.
pub(super) fn slug(name: &str) -> String {
    let mut out = String::new();
    for letter in name.trim_start().trim_start_matches('#').to_lowercase().chars() {
        if letter.is_whitespace() || letter == '_' || letter == '-' {
            if !out.is_empty() && !out.ends_with('-') {
                out.push('-');
            }
        } else if letter.is_alphanumeric() {
            out.push(letter);
        }
    }
    let out: String = out.chars().take(60).collect();
    out.trim_end_matches('-').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_channels() {
        assert_eq!(slug("  #Launch Plans!! "), "launch-plans");
        assert_eq!(slug("a__b - c"), "a-b-c");
        assert_eq!(slug("Été 2026"), "été-2026");
        assert_eq!(slug("--"), "");
    }

    #[test]
    fn writes_what_the_server_reads() {
        let mut body = json!({});
        Gates { level: Some("edit".into()), ..Default::default() }.write(&mut body);
        // A level means nothing without its teamspace.
        assert_eq!(body["teamspaceLevel"], Value::Null);
        Gates { private: true, teamspace: Some("t".into()), ..Default::default() }.write(&mut body);
        assert_eq!((&body["visibility"], &body["teamspaceLevel"]), (&json!("private"), &json!("view")));
    }
}
