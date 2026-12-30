//! What belongs to this computer rather than to anyone's account, and what the system shows for
//! Easel while its window is out of sight.

use crate::{Config, Route, go_in_new_tab};
use gpui_kit::{App, AppContext, Global, SharedString, SystemNotification};
use phoenix_desktop::Preferences;
use std::collections::BTreeMap;

struct Computer(Preferences);

impl Global for Computer {}

/// Observe the change with `cx.observe_global::<…>` by way of [`on_preferences`].
pub fn preferences(cx: &App) -> Preferences {
    cx.try_global::<Computer>().map(|computer| computer.0.clone()).unwrap_or_default()
}

/// Puts `preferences` in place, without writing them down.
pub fn use_preferences(preferences: Preferences, cx: &mut App) {
    cx.set_global(Computer(preferences));
}

pub fn change_preferences(change: impl FnOnce(&mut Preferences), cx: &mut App) {
    let mut preferences = preferences(cx);
    change(&mut preferences);
    let data = cx.global::<Config>().data.clone();
    let saved = preferences.clone();
    use_preferences(preferences, cx);
    show_unread(cx);
    cx.background_spawn(async move { saved.save(&data) }).detach();
}

/// Something worth saying while Easel isn't in front.
#[derive(Clone, Debug)]
pub struct Notice {
    /// A new one with the same tag takes the old one's place, so a busy conversation has one.
    pub tag: SharedString,
    pub title: SharedString,
    pub body: SharedString,
    /// Where clicking it goes.
    pub route: Route,
}

#[derive(Default)]
struct Notices(BTreeMap<SharedString, Route>);

impl Global for Notices {}

/// Shows `notice`, unless Easel's window is in front or the person has turned these off.
pub fn notify(notice: Notice, cx: &mut App) {
    if !preferences(cx).notifications || cx.active_window().is_some() {
        return;
    }
    let Notice { tag, title, body, route } = notice;
    cx.default_global::<Notices>().0.insert(tag.clone(), route);
    cx.show_system_notification(SystemNotification { tag, title, body, actions: Vec::new() });
}

/// What it was about has been read somewhere.
pub fn withdraw_notice(tag: &str, cx: &mut App) {
    if cx.default_global::<Notices>().0.remove(tag).is_some() {
        cx.dismiss_system_notification(tag).detach();
    }
}

/// The person clicked one.
pub fn open_notice(tag: &str, cx: &mut App) {
    if let Some(route) = cx.default_global::<Notices>().0.remove(tag) {
        go_in_new_tab(route, true, cx);
    }
}

#[derive(Default)]
struct Unread {
    counts: BTreeMap<&'static str, u32>,
    shown: u32,
}

impl Global for Unread {}

/// How many things are waiting in one part of Easel. The dock or taskbar icon shows them added up.
pub fn set_unread(part: &'static str, count: u32, cx: &mut App) {
    let unread = cx.default_global::<Unread>();
    if unread.counts.insert(part, count) != Some(count) {
        show_unread(cx);
    }
}

fn show_unread(cx: &mut App) {
    let wanted = preferences(cx).unread_badge;
    let unread = cx.default_global::<Unread>();
    let total = if wanted { unread.counts.values().sum() } else { 0 };
    if std::mem::replace(&mut unread.shown, total) != total {
        phoenix_desktop::show_unread(total);
    }
}
