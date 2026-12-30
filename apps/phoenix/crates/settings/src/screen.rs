//! Settings: this computer and Phoenix itself here, the account and the workspace in [`tabs`].

use crate::{list, tabs, update};
use gpui_kit::{
    AnyElement, App, AppContext, Context, IntoElement, ParentElement, Render, SharedString, Styled,
    Task, Window, div, px,
};
use phoenix_core::{Screen, change_preferences, preferences, store};
use phoenix_desktop::Preferences;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Mode, Segments, Switch, Theme, Toast, setting,
};

const THEMES: [(Mode, &str); 4] = [
    (Mode::System, "System"),
    (Mode::Light, "Light"),
    (Mode::Dark, "Dark"),
    (Mode::Amoled, "Black"),
];

pub fn open(window: &mut Window, cx: &mut App) -> Screen {
    let tabs = tabs::Tabs::new(window, cx);
    let view = cx.new(|_| Settings {
        tab: tabs::COMPUTER.into(),
        tabs,
        opens_at_login: phoenix_desktop::opens_at_login(),
        update: Update::Unasked,
        check: Task::ready(()),
    });
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, window, cx| {
        if on {
            let _ = shown.update(cx, |this, cx| this.tabs.load(&this.tab, window, cx));
        }
    })
}

enum Update {
    Unasked,
    Asking,
    Latest,
    Newer(update::Newer),
    Unknown,
}

struct Settings {
    tab: SharedString,
    tabs: tabs::Tabs,
    opens_at_login: bool,
    update: Update,
    check: Task<()>,
}

impl Settings {
    fn check(&mut self, cx: &mut Context<Self>) {
        let server = update::release_server();
        let reply = store(cx).read(cx).client.get::<serde_json::Value>(&update::feed(&server));
        self.update = Update::Asking;
        cx.notify();
        self.check = cx.spawn(async move |this, cx| {
            let answer = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.update = match answer {
                    Ok(feed) => match update::newer(&feed, &server, update::CURRENT) {
                        Some(newer) => Update::Newer(newer),
                        None => Update::Latest,
                    },
                    Err(error) => {
                        tracing::debug!(?error, "couldn't look for a newer Phoenix");
                        Update::Unknown
                    }
                };
                cx.notify();
            });
        });
    }

    fn open_at_login(&mut self, on: bool, cx: &mut Context<Self>) {
        match phoenix_desktop::open_at_login(on) {
            Ok(()) => self.opens_at_login = on,
            Err(error) => {
                tracing::warn!(%error, "couldn't change what starts at login");
                Toast::new("Couldn’t change that on this computer").error().show(cx);
            }
        }
        cx.notify();
    }

    fn computer(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let now = preferences(cx);
        let this = cx.weak_entity();
        let toggle = |id: &'static str,
                      label: &'static str,
                      description: &'static str,
                      on: bool,
                      set: fn(&mut Preferences, bool),
                      cx: &App| {
            let this = this.clone();
            let switch = Switch::new(id, label, on).on_change(move |on, _, cx| {
                change_preferences(|preferences| set(preferences, on), cx);
                let _ = this.update(cx, |_, cx| cx.notify());
            });
            setting(label, Some(description.into()), switch, cx).into_any_element()
        };
        let chosen = cx.theme().mode;
        let choices = THEMES.map(|(mode, label)| Choice::new(mode.name(), label));
        let view = cx.weak_entity();
        let themes =
            Segments::new("theme", chosen.name(), choices).on_change(move |name, _, cx| {
                Theme::set(Mode::from_name(&name), cx);
                let _ = view.update(cx, |_, cx| cx.notify());
            });
        let view = cx.weak_entity();
        let login = Switch::new("login", "Open at login", self.opens_at_login).on_change(
            move |on, _, cx| {
                let _ = view.update(cx, |this, cx| this.open_at_login(on, cx));
            },
        );
        let mut rows = vec![
            list::heading("This computer", cx),
            setting("Theme", None, div().w(px(260.)).child(themes), cx).into_any_element(),
            toggle(
                "notifications",
                "Notifications",
                "Say when something arrives while Easel isn’t in front",
                now.notifications,
                |preferences, on| preferences.notifications = on,
                cx,
            ),
            toggle(
                "badge",
                "Unread badge",
                "Count what’s waiting on the app’s icon",
                now.unread_badge,
                |preferences, on| preferences.unread_badge = on,
                cx,
            ),
        ];
        // A Mac app stays in the dock until it's quit, whatever this says.
        if !cfg!(target_os = "macos") {
            rows.push(toggle(
                "background",
                "Keep running when closed",
                "Closing the window leaves Easel in the tray, so messages still arrive",
                now.run_in_background,
                |preferences, on| preferences.run_in_background = on,
                cx,
            ));
        }
        rows.push(setting("Open at login", None, login, cx).into_any_element());
        rows
    }

    fn phoenix(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let version = SharedString::from(format!("Phoenix {}", update::CURRENT));
        let (said, control) = match &self.update {
            Update::Newer(newer) => {
                let url = newer.url.clone();
                (
                    SharedString::from(format!("Phoenix {} is out", newer.version)),
                    Button::new("download", "Download")
                        .kind(ButtonKind::Primary)
                        .on_click(move |_, _, cx| cx.open_url(url.as_str())),
                )
            }
            other => {
                let said = match other {
                    Update::Latest => "This is the newest",
                    Update::Unknown => "Couldn’t find out. Try again later.",
                    _ => "Look for a newer build",
                };
                let button = Button::new("check", "Check for updates")
                    .busy(matches!(other, Update::Asking))
                    .on_click(cx.listener(|this, _, _, cx| this.check(cx)));
                (said.into(), button)
            }
        };
        let rise =
            Button::new("rise", "Rise again").on_click(|_, window, cx| crate::rise(window, cx));
        let mut rows = vec![
            list::heading("Easel Phoenix", cx),
            setting(version, Some(said), control, cx).into_any_element(),
            setting("Welcome", Some("Watch the phoenix rise".into()), rise, cx).into_any_element(),
        ];
        if preferences(cx).can_switch_back() {
            let back = Button::new("switch-back", "Switch back").on_click(|_, _, cx| {
                match preferences(cx).switch_back() {
                    Ok(()) => cx.quit(),
                    Err(error) => {
                        tracing::warn!(%error, "couldn't start Easel Desktop");
                        Toast::new("Couldn’t open Easel Desktop").error().show(cx);
                    }
                }
            });
            let why = "Closes Phoenix and opens the app you had. You stay signed in.";
            rows.push(setting("Easel Desktop", Some(why.into()), back, cx).into_any_element());
        }
        rows
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.weak_entity();
        let picker = Segments::new("part", self.tab.clone(), tabs::choices(cx)).on_change(
            move |tab, window, cx| {
                let _ = view.update(cx, |this, cx| {
                    this.tab = tab;
                    this.tabs.load(&this.tab, window, cx);
                    cx.notify();
                });
            },
        );
        let mut body = vec![div().child(picker).into_any_element()];
        match self.tabs.view(&self.tab) {
            Some(view) => body.push(view),
            None => {
                body.extend(self.computer(cx));
                body.extend(self.phoenix(cx));
            }
        }
        let about = "Your account, this workspace and this computer.";
        list::page("Settings", "Settings", about, body, cx)
    }
}
