//! What Phoenix was started for: a link, or carrying on from Easel Desktop. Other copies started
//! later, and links the system hands over, end up here too.

use crate::shell;
use futures::StreamExt;
use futures::channel::mpsc;
use gpui_kit::{AnyWindowHandle, App, Application, AsyncApp, Global, Task, Window};
use phoenix_core::{
    Config, Route, Saved, change_preferences, load_session, open_notice, preferences, save_session,
    set_unread, try_store, use_preferences,
};
use phoenix_desktop::{Claim, Launch, Link, Preferences, Tray, TrayPick};
use raw_window_handle::HasWindowHandle;

pub struct Started {
    claim: Claim,
    launch: Launch,
    preferences: Preferences,
    send: mpsc::UnboundedSender<Launch>,
    heard: mpsc::UnboundedReceiver<Launch>,
}

/// What's waiting for the window, or for someone to be signed in.
#[derive(Default)]
struct Waiting {
    window: Option<AnyWindowHandle>,
    /// A workspace is on screen.
    ready: bool,
    session: Option<String>,
    links: Vec<String>,
    /// There's an icon to come back from once the window is gone.
    tray: bool,
}

impl Global for Waiting {}

/// `None` when Phoenix is already running, and that copy has taken it from here.
pub fn begin(config: &mut Config) -> anyhow::Result<Option<Started>> {
    let launch = Launch::from_args(std::env::args().skip(1));
    let Some(mut claim) = phoenix_desktop::claim(&config.data, &launch)? else {
        return Ok(None);
    };
    let mut preferences = Preferences::load(&config.data);
    if let Some(handover) = &launch.handover {
        preferences.take_over(handover);
        preferences.save(&config.data);
    }
    // What's asked for in development wins.
    if std::env::var_os("EASEL_PHOENIX_SERVER").is_none()
        && let Some(server) = &preferences.server
    {
        config.server = server.clone();
    }
    let (send, heard) = mpsc::unbounded();
    let later = send.clone();
    claim.listen(move |launch| drop(later.unbounded_send(launch)));
    Ok(Some(Started { claim, launch, preferences, send, heard }))
}

impl Started {
    /// Before anything else, since a Mac says which link it opened the app for straight away.
    pub fn hear(&self, app: &Application) {
        let send = self.send.clone();
        app.on_open_urls(move |urls| {
            for link in urls {
                let _ = send.unbounded_send(Launch { link: Some(link), handover: None });
            }
        });
        app.on_reopen(come_forward);
    }

    pub fn install(self, saved: &mut Saved, cx: &mut App) {
        let Self { claim, launch, preferences, mut heard, .. } = self;
        cx.set_app_identity(phoenix_desktop::APP_ID, phoenix_desktop::NAME);
        use_preferences(preferences, cx);
        let mut waiting =
            Waiting { links: launch.link.into_iter().collect(), ..Waiting::default() };
        if let Some(handover) = launch.handover {
            // Someone else's workspace isn't drawn while finding out who this is.
            if saved.user.as_deref() != handover.user.as_deref() {
                (saved.user, saved.workspace) = (None, None);
            }
            waiting.session = Some(handover.session);
            waiting.links.extend(handover.path.map(own_link));
            open_at_login(handover.open_at_login, cx);
        }
        cx.set_global(waiting);

        cx.spawn(async move |cx: &mut AsyncApp| {
            // Phoenix stays the only copy for as long as it runs.
            let _claim = claim;
            while let Some(launch) = heard.next().await {
                cx.update(|cx| arrived(launch, cx));
            }
        })
        .detach();
        show_tray(cx);
        cx.on_system_notification_response(|response, cx| {
            open_notice(&response.tag, cx);
            come_forward(cx);
        });
        // A second copy with its own data is someone trying something out.
        if std::env::var_os("EASEL_PHOENIX_DATA").is_none() && !cfg!(debug_assertions) {
            register_links(cx);
        }
    }
}

fn show_tray(cx: &mut App) {
    let (send, mut picks) = mpsc::unbounded();
    let tray = match Tray::new(move |pick| drop(send.unbounded_send(pick))) {
        Ok(tray) => tray,
        Err(error) => return tracing::info!(%error, "there's no tray to be in"),
    };
    cx.default_global::<Waiting>().tray = true;
    cx.spawn(async move |cx: &mut AsyncApp| {
        let _tray = tray;
        while let Some(pick) = picks.next().await {
            cx.update(|cx| match pick {
                TrayPick::Open => come_forward(cx),
                TrayPick::NewPage => {
                    cx.default_global::<Waiting>().links.push("easel://new-page".into());
                    come_forward(cx);
                    in_window(cx, carry_on);
                }
                TrayPick::Quit => cx.quit(),
            });
        }
    })
    .detach();
}

fn register_links(cx: &mut App) {
    let asked = cfg!(target_os = "macos").then(|| cx.register_url_scheme("easel"));
    cx.background_executor()
        .spawn(async move {
            let done = match asked {
                Some(asked) => asked.await,
                None => phoenix_desktop::register_links(),
            };
            if let Err(error) = done {
                tracing::warn!(%error, "easel: links won't open here");
            }
        })
        .detach();
}

fn open_at_login(on: bool, cx: &App) {
    cx.background_executor()
        .spawn(async move {
            if let Err(error) = phoenix_desktop::open_at_login(on) {
                tracing::warn!(%error, "couldn't change what starts at login");
            }
        })
        .detach();
}

/// Another copy was started, or the system had a link for this one.
fn arrived(launch: Launch, cx: &mut App) {
    if let Some(handover) = launch.handover {
        open_at_login(handover.open_at_login, cx);
        change_preferences(|preferences| preferences.take_over(&handover), cx);
        let same_server = cx.global::<Config>().server == handover.server;
        let user = try_store(cx).map(|store| store.read(cx).user.id.to_string());
        if !same_server || user.is_none() || user != handover.user {
            // As a different person: from the top, since everything on screen is someone else's.
            let kept = save_session(Some(&handover.session), cx);
            cx.spawn(async move |cx: &mut AsyncApp| {
                kept.await;
                cx.update(|cx| cx.restart());
            })
            .detach();
            return;
        }
        cx.default_global::<Waiting>().links.extend(handover.path.map(own_link));
    }
    cx.default_global::<Waiting>().links.extend(launch.link);
    come_forward(cx);
    in_window(cx, carry_on);
}

/// The session handed over, or the one from last time.
pub fn session(cx: &mut App) -> Task<Option<String>> {
    match cx.default_global::<Waiting>().session.take() {
        Some(session) => {
            save_session(Some(&session), cx).detach();
            Task::ready(Some(session))
        }
        None => load_session(cx),
    }
}

pub fn window_opened(window: &mut Window, cx: &mut App) {
    cx.default_global::<Waiting>().window = Some(Window::window_handle(window));
    if let Ok(handle) = HasWindowHandle::window_handle(window) {
        phoenix_desktop::use_window(handle.as_raw());
    }
    window.on_window_should_close(cx, |window, cx| !stay(window, cx));
}

/// What the window's own close button does.
pub fn close(window: &mut Window, cx: &mut App) {
    if !stay(window, cx) {
        window.remove_window();
    }
}

/// Puts the window out of sight in place of closing it, so that messages still arrive. `false`
/// when it should close after all.
fn stay(window: &mut Window, cx: &mut App) -> bool {
    if cfg!(target_os = "macos") {
        // As with any Mac app: it's in the dock until it's quit.
        cx.hide();
        return true;
    }
    if !preferences(cx).run_in_background || !cx.default_global::<Waiting>().tray {
        return false;
    }
    if !phoenix_desktop::hide_window() {
        window.minimize_window();
    }
    true
}

/// Someone's workspace has come on screen.
pub fn entered(window: &mut Window, cx: &mut App) {
    cx.default_global::<Waiting>().ready = true;
    if let Some(store) = try_store(cx) {
        set_unread("inbox", store.read(cx).unread, cx);
        cx.observe(&store, |store, cx| set_unread("inbox", store.read(cx).unread, cx)).detach();
    }
    // Once it's drawn, so that there's something to rise over.
    window.on_next_frame(|window, _| window.on_next_frame(carry_on));
}

fn carry_on(window: &mut Window, cx: &mut App) {
    let waiting = cx.default_global::<Waiting>();
    if !waiting.ready {
        return;
    }
    for link in std::mem::take(&mut waiting.links) {
        open(&link, window, cx);
    }
    if preferences(cx).welcome {
        change_preferences(|preferences| preferences.welcome = false, cx);
        phoenix_settings::rise(window, cx);
    }
}

fn open(link: &str, window: &mut Window, cx: &mut App) {
    let server = cx.global::<Config>().server.clone();
    let slug = try_store(cx).map(|store| store.read(cx).workspace.slug.clone()).unwrap_or_default();
    let in_browser = |path: &str, cx: &App| {
        if let Ok(url) = server.join(path) {
            cx.open_url(url.as_str());
        }
    };
    match Link::parse(link, &server) {
        Link::Open(path) => match Route::parse(&path) {
            Some(route) if !elsewhere(&path, &slug) => phoenix_core::go_in_new_tab(route, true, cx),
            _ if path.split(['?', '#']).next() == Some("/mail") => {
                phoenix_core::go_in_new_tab(Route::Mail, true, cx)
            }
            _ if path == "/" => {}
            _ => in_browser(&path, cx),
        },
        Link::NewPage => window.dispatch_action(Box::new(shell::NewPage), cx),
        Link::Search => window.dispatch_action(Box::new(shell::Find), cx),
        Link::Agent(None) => in_browser(&format!("/w/{slug}/ai"), cx),
        Link::Agent(Some(thread)) => in_browser(&format!("/w/{slug}/ai/chat/{thread}"), cx),
        Link::Show => {}
    }
}

/// Whether a path is in a workspace other than the one on screen.
fn elsewhere(path: &str, slug: &str) -> bool {
    path.strip_prefix("/w/")
        .and_then(|rest| rest.split(['/', '?', '#']).next())
        .is_some_and(|theirs| theirs != slug)
}

fn own_link(path: String) -> String {
    format!(
        "easel://open?{}",
        url::form_urlencoded::Serializer::new(String::new()).append_pair("path", &path).finish()
    )
}

pub fn come_forward(cx: &mut App) {
    phoenix_desktop::unhide_window();
    cx.activate(true);
    in_window(cx, |window, _| window.activate_window());
}

fn in_window(cx: &mut App, act: impl FnOnce(&mut Window, &mut App)) {
    if let Some(window) = cx.default_global::<Waiting>().window {
        let _ = window.update(cx, |_, window, cx| act(window, cx));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_another_workspace_by_its_address() {
        assert!(!elsewhere("/w/team/chat", "team"));
        assert!(elsewhere("/w/other?x", "team"));
        assert!(!elsewhere("/01MB108NGMP9V2G63KTC5PREMS", "team"));
    }

    #[test]
    fn a_path_survives_being_made_a_link() {
        let server = url::Url::parse("https://easel.example").unwrap();
        let path = "/w/team/calendar?day=2026-12-29&x=a b#c";
        let link = own_link(path.into());
        assert_eq!(Link::parse(&link, &server), Link::Open(path.into()));
    }
}
