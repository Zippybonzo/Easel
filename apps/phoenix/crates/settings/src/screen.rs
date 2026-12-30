//! Settings: what belongs to this computer, and Phoenix itself. Everything about the account and
//! the workspace is one click away in the browser.

use crate::list;
use gpui_kit::{
    AnyElement, App, AppContext, Context, IntoElement, ParentElement, Render, SharedString, Styled,
    Window, div, px,
};
use phoenix_core::{
    Route, Screen, Update, change_preferences, open_in_browser, preferences, store, updates,
};
use phoenix_desktop::{Preferences, update::VERSION};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Mode, Segments, Switch, Theme, Toast, setting,
};

const THEMES: [(Mode, &str); 4] = [
    (Mode::System, "System"),
    (Mode::Light, "Light"),
    (Mode::Dark, "Dark"),
    (Mode::Amoled, "Black"),
];

pub fn open(_: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|cx| {
        cx.observe(&updates(cx), |_, _, cx| cx.notify()).detach();
        Settings { opens_at_login: phoenix_desktop::opens_at_login() }
    });
    Screen::new(view)
}

struct Settings {
    opens_at_login: bool,
}

impl Settings {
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

    fn account(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let store = store(cx).read(cx);
        let who = SharedString::from(format!("{} in {}", store.user.name, store.workspace.name));
        let web = Button::new("web-settings", "Open in browser")
            .trailing("ExternalLink")
            .on_click(|_, _, cx| open_in_browser(&Route::Settings, cx));
        vec![
            list::heading("Account and workspace", cx),
            setting(
                who,
                Some("Your profile, members, plan and the rest are changed on the web".into()),
                web,
                cx,
            )
            .into_any_element(),
        ]
    }

    fn phoenix(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let version = SharedString::from(format!("Phoenix {VERSION}"));
        let check = |busy: bool| {
            Button::new("check", "Check for updates")
                .busy(busy)
                .on_click(|_, _, cx| updates(cx).update(cx, |updates, cx| updates.check(cx)))
        };
        let (said, control): (SharedString, _) = match updates(cx).read(cx).state.clone() {
            Update::Ready(version) => (
                format!("Phoenix {version} is ready. Restart to use it.").into(),
                Button::new("restart", "Restart")
                    .kind(ButtonKind::Primary)
                    .on_click(|_, _, cx| cx.restart()),
            ),
            Update::Downloading(version) => {
                (format!("Downloading Phoenix {version}…").into(), check(true))
            }
            Update::ByHand(release) => (
                format!("Phoenix {} is out", release.version).into(),
                Button::new("download", "Download")
                    .kind(ButtonKind::Primary)
                    .on_click(move |_, _, cx| cx.open_url(release.url.as_str())),
            ),
            Update::Unasked => ("Updates install themselves".into(), check(false)),
            Update::Checking => ("Looking…".into(), check(true)),
            Update::Latest => ("This is the newest".into(), check(false)),
            Update::Failed => ("Couldn’t update. Try again later.".into(), check(false)),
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
        let mut body = self.computer(cx);
        body.extend(self.account(cx));
        body.extend(self.phoenix(cx));
        list::page("Settings", "Settings", "How Easel behaves on this computer.", body, cx)
    }
}
