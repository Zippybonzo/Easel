//! Your account: what the profile card says, password sign-in, and how dates are written.

use crate::{list, remote};
use gpui_kit::base::input::{InputState, TextareaState};
use gpui_kit::{
    AnyElement, App, AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled,
    Window, div, px,
};
use phoenix_client::Method;
use phoenix_core::{Route, open_in_browser};
use phoenix_ui::{Button, ButtonKind, Choice, Confirm, Select, TextArea, TextInput, setting};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Profile {
    base: Layer,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Layer {
    bio: Option<String>,
    pronouns: Option<String>,
}

#[derive(Deserialize)]
struct Credentials {
    credential: Option<Credential>,
}

#[derive(Deserialize)]
struct Credential {
    login: String,
}

#[derive(Deserialize)]
struct Prefs {
    format: Format,
}

/// A part left out is Automatic.
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Format {
    time_zone: Option<String>,
    week_start: Option<u8>,
    clock: Option<String>,
    date_order: Option<String>,
}

pub struct Account {
    bio: Entity<TextareaState>,
    pronouns: Entity<InputState>,
    login: Entity<InputState>,
    current: Entity<InputState>,
    new: Entity<InputState>,
    again: Entity<InputState>,
    zone: Entity<InputState>,
    /// What the server has for each, once it has said.
    profile: bool,
    credential: Option<Option<String>>,
    format: Option<Format>,
    failed: bool,
}

impl Account {
    pub fn new(window: &mut Window, cx: &mut App) -> Entity<Self> {
        let mut field = |placeholder: &'static str, masked: bool| {
            cx.new(|cx| InputState::new(window, cx).placeholder(placeholder).masked(masked))
        };
        let pronouns = field("they/them", false);
        let login = field("Username", false);
        let current = field("Current password", true);
        let new = field("New password", true);
        let again = field("New password again", true);
        let zone = field("Automatic, or something like Europe/London", false);
        let bio = cx.new(|cx| TextareaState::new(window, cx).auto_grow(2, 6));
        cx.new(|_| Self {
            bio,
            pronouns,
            login,
            current,
            new,
            again,
            zone,
            profile: false,
            credential: None,
            format: None,
            failed: false,
        })
    }

    /// Asks again. What someone is halfway through typing stays.
    pub fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.failed = false;
        if !self.profile {
            let handle = window.window_handle();
            remote::get::<Self, Profile>("/api/me/profile", cx, move |this, answer, cx| {
                let Ok(profile) = answer else {
                    this.failed = true;
                    return;
                };
                this.profile = true;
                let (bio, pronouns) = (this.bio.clone(), this.pronouns.clone());
                let _ = handle.update(cx, |_, window, cx| {
                    let text = profile.base.bio.unwrap_or_default();
                    bio.update(cx, |state, cx| state.set_value(text, window, cx));
                    let text = profile.base.pronouns.unwrap_or_default();
                    pronouns.update(cx, |state, cx| state.set_value(text, window, cx));
                });
            });
        }
        remote::get::<Self, Credentials>("/api/me/password", cx, {
            let handle = window.window_handle();
            move |this, answer, cx| {
                let Ok(found) = answer else {
                    this.failed = true;
                    return;
                };
                let login = found.credential.map(|credential| credential.login);
                if this.credential.as_ref() != Some(&login) {
                    let field = this.login.clone();
                    let text = login.clone().unwrap_or_default();
                    let _ = handle.update(cx, |_, window, cx| {
                        field.update(cx, |state, cx| state.set_value(text, window, cx));
                    });
                }
                this.credential = Some(login);
            }
        });
        let handle = window.window_handle();
        remote::get::<Self, Prefs>("/api/me/prefs", cx, move |this, answer, cx| {
            let Ok(prefs) = answer else {
                this.failed = true;
                return;
            };
            if this.format.is_none() {
                let field = this.zone.clone();
                let text = prefs.format.time_zone.clone().unwrap_or_default();
                let _ = handle.update(cx, |_, window, cx| {
                    field.update(cx, |state, cx| state.set_value(text, window, cx));
                });
            }
            this.format = Some(prefs.format);
        });
    }

    fn save_profile(&mut self, cx: &mut Context<Self>) {
        let body = json!({
            "scope": "base",
            "bio": self.bio.read(cx).value().trim(),
            "pronouns": self.pronouns.read(cx).value().trim(),
        });
        remote::send(Method::PATCH, "/api/me/profile", body, cx, |_, done, cx| {
            if done.is_some() {
                remote::saved("Profile saved", cx);
            }
        });
    }

    fn save_password(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let login = self.login.read(cx).value().trim().to_string();
        let new = self.new.read(cx).value().to_string();
        if login.is_empty() || new.is_empty() {
            phoenix_ui::Toast::new("Fill in a username and a new password").error().show(cx);
            return;
        }
        if new != self.again.read(cx).value().as_ref() {
            phoenix_ui::Toast::new("The new passwords don’t match").error().show(cx);
            return;
        }
        let mut body = json!({ "login": login, "password": new });
        if matches!(self.credential, Some(Some(_))) {
            body["currentPassword"] = Value::from(self.current.read(cx).value().to_string());
        }
        let handle = window.window_handle();
        remote::send(Method::PUT, "/api/me/password", body, cx, move |this, done, cx| {
            if done.is_some() {
                remote::saved("Password saved", cx);
                this.credential = Some(Some(login));
                this.forget_passwords(handle, cx);
            }
        });
    }

    fn remove_password(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let current = self.current.read(cx).value().to_string();
        if current.is_empty() {
            phoenix_ui::Toast::new("Enter your current password first").error().show(cx);
            return;
        }
        let this = cx.weak_entity();
        let handle = window.window_handle();
        Confirm::new("Remove password sign-in?")
            .detail("Make sure you have another way to sign in.")
            .action("Remove")
            .ask(window, cx, move |_, cx| {
                let _ = this.update(cx, |_, cx| {
                    let body = json!({ "currentPassword": current });
                    remote::send(
                        Method::DELETE,
                        "/api/me/password",
                        body,
                        cx,
                        move |this, done, cx| {
                            if done.is_some() {
                                remote::saved("Password removed", cx);
                                this.credential = Some(None);
                                this.forget_passwords(handle, cx);
                            }
                        },
                    );
                });
            });
    }

    fn forget_passwords(&self, handle: gpui_kit::AnyWindowHandle, cx: &mut Context<Self>) {
        let fields = [self.current.clone(), self.new.clone(), self.again.clone()];
        let _ = handle.update(cx, |_, window, cx| {
            for field in fields {
                field.update(cx, |state, cx| state.set_value("", window, cx));
            }
        });
    }

    /// The server takes all four together.
    fn save_format(&mut self, cx: &mut Context<Self>) {
        let Some(format) = &self.format else { return };
        let body = json!({ "format": {
            "timeZone": format.time_zone,
            "weekStart": format.week_start,
            "clock": format.clock,
            "dateOrder": format.date_order,
        }});
        remote::send(Method::PATCH, "/api/me/prefs", body, cx, |_, done, cx| {
            if done.is_some() {
                remote::saved("Saved", cx);
            }
        });
        cx.notify();
    }

    fn choose(
        &self,
        id: &'static str,
        label: &'static str,
        value: String,
        choices: &[(&'static str, &'static str)],
        set: fn(&mut Format, Option<String>),
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let this = cx.weak_entity();
        let choices = choices.iter().map(|(value, label)| Choice::new(*value, *label));
        let select =
            Select::new(id, label, value, choices).boxed().on_change(move |value, _, cx| {
                let _ = this.update(cx, |this, cx| {
                    if let Some(format) = &mut this.format {
                        let value = (value.as_ref() != "auto").then(|| value.to_string());
                        set(format, value);
                    }
                    this.save_format(cx);
                });
            });
        setting(label, None, div().w(px(240.)).child(select), cx).into_any_element()
    }

    fn profile_rows(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let save = Button::new("save-profile", "Save profile")
            .kind(ButtonKind::Primary)
            .on_click(cx.listener(|this, _, _, cx| this.save_profile(cx)));
        vec![
            list::heading("Profile", cx),
            list::field("About you", TextArea::new(&self.bio), cx),
            list::field("Pronouns", TextInput::new(&self.pronouns), cx),
            list::actions(vec![save.into_any_element()]),
        ]
    }

    fn password_rows(&self, has: bool, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let mut rows = vec![
            list::heading("Password sign-in", cx),
            list::field("Username", TextInput::new(&self.login), cx),
        ];
        if has {
            rows.push(list::field("Current password", TextInput::new(&self.current), cx));
        }
        rows.push(list::field("New password", TextInput::new(&self.new), cx));
        rows.push(list::field("Again", TextInput::new(&self.again), cx));
        let mut buttons = vec![
            Button::new("save-password", if has { "Change password" } else { "Set password" })
                .kind(ButtonKind::Primary)
                .on_click(cx.listener(|this, _, window, cx| this.save_password(window, cx)))
                .into_any_element(),
        ];
        if has {
            buttons.push(
                Button::new("remove-password", "Remove")
                    .kind(ButtonKind::Danger)
                    .on_click(cx.listener(|this, _, window, cx| this.remove_password(window, cx)))
                    .into_any_element(),
            );
        }
        rows.push(list::actions(buttons));
        rows
    }

    fn format_rows(&self, format: &Format, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let auto = || "auto".to_string();
        let week = format.week_start.map_or_else(auto, |day| day.to_string());
        let zone = Button::new("save-zone", "Save").on_click(cx.listener(|this, _, _, cx| {
            let zone = this.zone.read(cx).value().trim().to_string();
            if let Some(format) = &mut this.format {
                format.time_zone = (!zone.is_empty()).then_some(zone);
            }
            this.save_format(cx);
        }));
        vec![
            list::heading("Date and time", cx),
            list::field(
                "Time zone",
                div()
                    .flex()
                    .gap(px(8.))
                    .child(div().flex_1().child(TextInput::new(&self.zone)))
                    .child(zone),
                cx,
            ),
            self.choose(
                "week",
                "Start of week",
                week,
                &[("auto", "Automatic"), ("0", "Sunday"), ("1", "Monday")],
                |format, day| format.week_start = day.and_then(|day| day.parse().ok()),
                cx,
            ),
            self.choose(
                "clock",
                "Clock",
                format.clock.clone().unwrap_or_else(auto),
                &[("auto", "Automatic"), ("12", "12-hour"), ("24", "24-hour")],
                |format, clock| format.clock = clock,
                cx,
            ),
            self.choose(
                "order",
                "Date order",
                format.date_order.clone().unwrap_or_else(auto),
                &[
                    ("auto", "Automatic"),
                    ("dmy", "Day, month, year"),
                    ("mdy", "Month, day, year"),
                    ("ymd", "Year, month, day"),
                ],
                |format, order| format.date_order = order,
                cx,
            ),
        ]
    }
}

impl Render for Account {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ready = self.profile && self.format.is_some();
        let Some(credential) = self.credential.clone().filter(|_| ready) else {
            let waiting = remote::waiting(self.failed, cx, Self::load);
            return remote::column(vec![waiting]);
        };
        let mut rows = self.profile_rows(cx);
        rows.extend(self.password_rows(credential.is_some(), cx));
        if let Some(format) = self.format.take() {
            rows.extend(self.format_rows(&format, cx));
            self.format = Some(format);
        }
        let web = Button::new("web-account", "Open in browser")
            .trailing("ExternalLink")
            .on_click(|_, _, cx| open_in_browser(&Route::Settings, cx));
        rows.push(list::heading("Elsewhere", cx));
        rows.push(
            setting(
                "Name, picture, sidebar, connections and the rest",
                Some("These are still changed on the web".into()),
                web,
                cx,
            )
            .into_any_element(),
        );
        remote::column(rows)
    }
}
