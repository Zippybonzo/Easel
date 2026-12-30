//! Who's in the workspace, and the links that let more in. For owners and admins.

use crate::{list, remote};
use gpui_kit::{
    AnyElement, App, AppContext, ClipboardItem, Context, Entity, InteractiveElement, IntoElement,
    ParentElement, Render, SharedString, Styled, Window, div, px,
};
use phoenix_client::Method;
use phoenix_core::store;
use phoenix_ui::{
    ActiveTheme, Avatar, Button, ButtonKind, Choice, Confirm, Select, Toast, setting,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
struct Members {
    users: Vec<Member>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Member {
    id: String,
    name: String,
    username: String,
    avatar_url: Option<String>,
    role: String,
    #[serde(default)]
    status: String,
}

#[derive(Deserialize)]
struct Links {
    links: Vec<Link>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    id: String,
    path: String,
    uses: u32,
    max_uses: Option<u32>,
    expires_at: Option<String>,
}

pub struct People {
    members: Option<Vec<Member>>,
    links: Vec<Link>,
    failed: bool,
}

/// What's said under an invite link.
fn about(link: &Link) -> String {
    let used = match link.max_uses {
        Some(most) => format!("Used {} of {most} times", link.uses),
        None => format!("Used {} times", link.uses),
    };
    match link.expires_at.as_deref().and_then(|at| at.get(..10)) {
        Some(day) => format!("{used}, stops working {day}"),
        None => used,
    }
}

impl People {
    pub fn new(cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self { members: None, links: Vec::new(), failed: false })
    }

    pub fn load(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.failed = false;
        self.fetch(cx);
    }

    fn fetch(&mut self, cx: &mut Context<Self>) {
        remote::get::<Self, Members>("/api/members?all=1", cx, |this, answer, _| match answer {
            Ok(answer) => {
                // Guests are managed with the pages they're invited to, on the web.
                let members = answer.users.into_iter().filter(|m| m.role != "guest");
                this.members = Some(members.collect());
            }
            Err(_) => this.failed = this.members.is_none(),
        });
        remote::get::<Self, Links>("/api/workspace/join-links", cx, |this, answer, _| {
            if let Ok(answer) = answer {
                this.links = answer.links;
            }
        });
    }

    fn change(&mut self, id: String, body: serde_json::Value, cx: &mut Context<Self>) {
        let path = format!("/api/members/{id}");
        remote::send(Method::PATCH, &path, body, cx, |this, _, cx| this.fetch(cx));
    }

    fn invite(&mut self, cx: &mut Context<Self>) {
        let body = json!({ "expiresInDays": 7 });
        let path = "/api/workspace/join-links";
        remote::send(Method::POST, path, body, cx, |this, done, cx| {
            let Some(done) = done else { return };
            if let Some(path) = done["link"]["path"].as_str() {
                copy(path, cx);
            }
            this.fetch(cx);
        });
    }

    fn member(&self, ix: usize, member: &Member, cx: &mut Context<Self>) -> AnyElement {
        let me = store(cx).read(cx).user.clone();
        let owner = me.role.as_ref() == "owner";
        let mine = member.id == me.id.as_ref();
        let paused = member.status != "active" && !member.status.is_empty();
        let secondary = cx.theme().text_secondary;
        let mut row = div()
            .id(("member", ix))
            .flex()
            .items_center()
            .gap(px(10.))
            .py(px(6.))
            .child(
                Avatar::new(member.name.clone(), px(28.))
                    .picture(member.avatar_url.clone().map(SharedString::from)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().child(SharedString::from(member.name.clone())))
                    .child(div().truncate().text_size(px(12.)).text_color(secondary).child(
                        SharedString::from(if paused {
                            format!("@{}, paused", member.username)
                        } else {
                            format!("@{}", member.username)
                        }),
                    )),
            );
        // Only an owner changes an owner; the server has the last word on the rest.
        let locked = mine || (member.role == "owner" && !owner);
        let mut roles = vec![Choice::new("admin", "Admin"), Choice::new("member", "Member")];
        if owner || member.role == "owner" {
            roles.insert(0, Choice::new("owner", "Owner"));
        }
        let this = cx.weak_entity();
        let id = member.id.clone();
        let select = Select::new(("role", ix), "Role", member.role.clone(), roles)
            .boxed()
            .disabled(locked)
            .on_change(move |role, _, cx| {
                let body = json!({ "role": role.as_ref() });
                let _ = this.update(cx, |this, cx| this.change(id.clone(), body, cx));
            });
        row = row.child(div().w(px(130.)).child(select));
        let this = cx.weak_entity();
        let (id, name) = (member.id.clone(), member.name.clone());
        let button = if paused {
            Button::new(("restore", ix), "Restore").on_click(move |_, _, cx| {
                let body = json!({ "disabled": false });
                let _ = this.update(cx, |this, cx| this.change(id.clone(), body, cx));
            })
        } else {
            Button::new(("pause", ix), "Pause").on_click(move |_, window, cx| {
                let (this, id) = (this.clone(), id.clone());
                Confirm::new(format!("Pause {name}?"))
                    .detail("They can’t open the workspace until you restore them.")
                    .action("Pause")
                    .ask(window, cx, move |_, cx| {
                        let body = json!({ "disabled": true });
                        let _ = this.update(cx, |this, cx| this.change(id, body, cx));
                    });
            })
        };
        row.child(button.small().disabled(locked)).into_any_element()
    }

    fn link(&self, ix: usize, link: &Link, cx: &mut Context<Self>) -> AnyElement {
        let path = link.path.clone();
        let copy_button = Button::new(("copy", ix), "Copy")
            .small()
            .icon("Copy")
            .on_click(move |_, _, cx| copy(&path, cx));
        let this = cx.weak_entity();
        let id = link.id.clone();
        let off = Button::new(("off", ix), "Turn off").small().kind(ButtonKind::Danger).on_click(
            move |_, window, cx| {
                let (this, id) = (this.clone(), id.clone());
                Confirm::new("Turn off this invite link?")
                    .detail("Nobody can join with it any more. People who already did stay.")
                    .action("Turn off")
                    .ask(window, cx, move |_, cx| {
                        let _ = this.update(cx, |_, cx| {
                            let path = format!("/api/workspace/join-links/{id}");
                            let body = json!({});
                            remote::send(Method::DELETE, &path, body, cx, |this, _, cx| {
                                this.fetch(cx)
                            });
                        });
                    });
            },
        );
        let buttons = div().flex().gap(px(8.)).child(copy_button).child(off);
        setting(
            SharedString::from(format!("Invite link {}", ix + 1)),
            Some(about(link).into()),
            buttons,
            cx,
        )
        .into_any_element()
    }

    fn rows(&self, members: &[Member], cx: &mut Context<Self>) -> Vec<AnyElement> {
        let new = Button::new("invite", "New invite link")
            .kind(ButtonKind::Primary)
            .on_click(cx.listener(|this, _, _, cx| this.invite(cx)));
        let mut rows = vec![list::heading("Invite links", cx)];
        for (ix, link) in self.links.iter().enumerate() {
            rows.push(self.link(ix, link, cx));
        }
        rows.push(list::actions(vec![new.into_any_element()]));
        rows.push(list::heading(format!("People ({})", members.len()), cx));
        for (ix, member) in members.iter().enumerate() {
            rows.push(self.member(ix, member, cx));
        }
        rows
    }
}

/// An invite link is a path on the server this app talks to.
fn copy(path: &str, cx: &mut App) {
    let url = store(cx).read(cx).client.url(path);
    cx.write_to_clipboard(ClipboardItem::new_string(url.to_string()));
    Toast::new("Invite link copied").success().show(cx);
}

impl Render for People {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = match self.members.clone() {
            Some(members) => self.rows(&members, cx),
            None => vec![remote::waiting(self.failed, cx, Self::load)],
        };
        remote::column(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_says_how_much_it_has_left() {
        let mut link: Link =
            serde_json::from_str(r#"{"id":"a","path":"/join/a","uses":2}"#).unwrap();
        assert_eq!(about(&link), "Used 2 times");
        link.max_uses = Some(5);
        link.expires_at = Some("2026-04-01T10:00:00.000Z".into());
        assert_eq!(about(&link), "Used 2 of 5 times, stops working 2026-04-01");
    }
}
