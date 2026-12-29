//! The open tabs and where each has been. Only the bookkeeping: the title bar draws them and the
//! window shows their screens.

use gpui_kit::SharedString;
use phoenix_core::{Route, SavedTab};
use phoenix_ui::PageIcon;
use std::collections::VecDeque;

/// How many closed tabs can be brought back.
const REMEMBER: usize = 20;

pub type TabId = u64;

#[derive(Clone, Debug)]
pub struct Tab {
    pub id: TabId,
    history: Vec<Route>,
    at: usize,
    /// What it was last called, for before the page has arrived.
    pub title: SharedString,
    pub icon: Option<PageIcon>,
}

impl Tab {
    pub fn route(&self) -> &Route {
        &self.history[self.at]
    }

    pub fn can_step(&self, back: bool) -> bool {
        if back { self.at > 0 } else { self.at + 1 < self.history.len() }
    }

    fn go(&mut self, route: Route) -> bool {
        if *self.route() == route {
            return false;
        }
        self.at += 1;
        self.history.truncate(self.at);
        self.history.push(route);
        true
    }
}

pub struct Tabs {
    tabs: Vec<Tab>,
    active: usize,
    closed: VecDeque<(usize, Tab)>,
    next: TabId,
}

impl Tabs {
    pub fn new(route: Route) -> Self {
        let mut tabs = Self { tabs: Vec::new(), active: 0, closed: VecDeque::new(), next: 0 };
        let tab = tabs.make(route);
        tabs.tabs.push(tab);
        tabs
    }

    /// The tabs from last time. `None` when none of them lead anywhere any more.
    pub fn restore(saved: &[SavedTab], active: usize) -> Option<Self> {
        let mut tabs = Self::new(Route::Home);
        tabs.tabs.clear();
        for (ix, tab) in saved.iter().enumerate() {
            let Some(route) = Route::parse(&tab.path) else {
                continue;
            };
            if ix <= active {
                tabs.active = tabs.tabs.len();
            }
            let mut made = tabs.make(route);
            made.title = tab.title.clone().into();
            made.icon = tab.icon.clone();
            tabs.tabs.push(made);
        }
        (!tabs.tabs.is_empty()).then_some(tabs)
    }

    pub fn save(&self, workspace: &str) -> Vec<SavedTab> {
        let save = |tab: &Tab| SavedTab {
            path: tab.route().path(workspace),
            title: tab.title.to_string(),
            icon: tab.icon.clone(),
        };
        self.tabs.iter().map(save).collect()
    }

    fn make(&mut self, route: Route) -> Tab {
        self.next += 1;
        Tab { id: self.next, title: route.name().into(), icon: None, history: vec![route], at: 0 }
    }

    pub fn iter(&self) -> impl ExactSizeIterator<Item = &Tab> {
        self.tabs.iter()
    }

    pub fn iter_mut(&mut self) -> impl Iterator<Item = &mut Tab> {
        self.tabs.iter_mut()
    }

    pub fn len(&self) -> usize {
        self.tabs.len()
    }

    pub fn active(&self) -> &Tab {
        &self.tabs[self.active]
    }

    pub fn active_index(&self) -> usize {
        self.active
    }

    pub fn has_closed(&self) -> bool {
        !self.closed.is_empty()
    }

    pub fn index(&self, id: TabId) -> Option<usize> {
        self.tabs.iter().position(|tab| tab.id == id)
    }

    /// Goes somewhere in the tab on screen. Whether that's anywhere new.
    pub fn go(&mut self, route: Route) -> bool {
        self.tabs[self.active].go(route)
    }

    pub fn step(&mut self, back: bool) -> bool {
        let tab = &mut self.tabs[self.active];
        let can = tab.can_step(back);
        if can {
            tab.at = if back { tab.at - 1 } else { tab.at + 1 };
        }
        can
    }

    /// A tab at the end, or beside the one on screen.
    pub fn open(&mut self, route: Route, beside: bool, show: bool) {
        let tab = self.make(route);
        let at = if beside { self.active + 1 } else { self.tabs.len() };
        self.put(at, tab, show);
    }

    pub fn duplicate(&mut self, id: TabId) {
        if let Some(ix) = self.index(id) {
            self.next += 1;
            let tab = Tab { id: self.next, ..self.tabs[ix].clone() };
            self.put(ix + 1, tab, true);
        }
    }

    fn put(&mut self, at: usize, tab: Tab, show: bool) {
        let at = at.min(self.tabs.len());
        self.tabs.insert(at, tab);
        if show {
            self.active = at;
        } else if at <= self.active {
            self.active += 1;
        }
    }

    pub fn select(&mut self, id: TabId) -> bool {
        match self.index(id) {
            Some(ix) if ix != self.active => {
                self.active = ix;
                true
            }
            _ => false,
        }
    }

    /// The nth from the left, or the last one there is.
    pub fn select_nth(&mut self, nth: usize) -> bool {
        let ix = nth.min(self.tabs.len() - 1);
        std::mem::replace(&mut self.active, ix) != ix
    }

    pub fn cycle(&mut self, back: bool) -> bool {
        let count = self.tabs.len();
        let step = if back { count - 1 } else { 1 };
        self.active = (self.active + step) % count;
        count > 1
    }

    /// The last tab goes home rather than leaving an empty window.
    pub fn close(&mut self, id: TabId) {
        let Some(ix) = self.index(id) else {
            return;
        };
        if self.tabs.len() == 1 {
            self.tabs[0].go(Route::Home);
            return;
        }
        let tab = self.tabs.remove(ix);
        self.closed.push_front((ix, tab));
        self.closed.truncate(REMEMBER);
        // The one that slides into its place, or the new last one.
        if ix < self.active || self.active == self.tabs.len() {
            self.active -= 1;
        }
    }

    pub fn close_where(&mut self, keep: TabId, close: impl Fn(usize, usize) -> bool) {
        let Some(at) = self.index(keep) else {
            return;
        };
        let gone: Vec<_> = (0..self.tabs.len()).filter(|ix| *ix != at && close(*ix, at)).collect();
        let showing = self.active().id;
        // From the right, so bringing them back one by one puts each where it was.
        for ix in gone.into_iter().rev() {
            self.closed.push_front((ix, self.tabs.remove(ix)));
        }
        self.closed.truncate(REMEMBER);
        self.active = self.index(showing).or(self.index(keep)).unwrap_or(0);
    }

    pub fn reopen(&mut self) -> bool {
        let Some((ix, tab)) = self.closed.pop_front() else {
            return false;
        };
        self.put(ix, tab, true);
        true
    }

    pub fn move_to(&mut self, id: TabId, to: usize) {
        let showing = self.active().id;
        if let Some(from) = self.index(id) {
            let tab = self.tabs.remove(from);
            self.tabs.insert(to.min(self.tabs.len()), tab);
            self.active = self.index(showing).unwrap_or(0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tabs(routes: &[Route]) -> Tabs {
        let mut tabs = Tabs::new(routes[0].clone());
        for route in &routes[1..] {
            tabs.open(route.clone(), false, true);
        }
        tabs
    }

    fn routes(tabs: &Tabs) -> Vec<Route> {
        tabs.iter().map(|tab| tab.route().clone()).collect()
    }

    #[test]
    fn each_tab_has_its_own_way_back() {
        let mut tabs = tabs(&[Route::Home, Route::Mail]);
        assert!(tabs.go(Route::Inbox));
        assert!(!tabs.go(Route::Inbox));
        assert!(tabs.cycle(false));
        assert!(!tabs.step(true));
        assert!(tabs.cycle(false));
        assert!(tabs.step(true));
        assert_eq!(*tabs.active().route(), Route::Mail);
        assert!(tabs.go(Route::Trash));
        assert!(!tabs.active().can_step(false));
    }

    #[test]
    fn closing_shows_a_neighbour_and_reopening_puts_it_back() {
        let mut tabs = tabs(&[Route::Home, Route::Mail, Route::Inbox]);
        tabs.select_nth(1);
        tabs.close(tabs.active().id);
        assert_eq!(*tabs.active().route(), Route::Inbox);
        assert!(tabs.reopen());
        assert_eq!(routes(&tabs), [Route::Home, Route::Mail, Route::Inbox]);
        assert_eq!(*tabs.active().route(), Route::Mail);
        tabs.select_nth(8);
        tabs.close(tabs.active().id);
        assert_eq!(*tabs.active().route(), Route::Mail);
        // One to the left of the one on screen.
        let first = tabs.iter().next().unwrap().id;
        tabs.close(first);
        assert_eq!(*tabs.active().route(), Route::Mail);
        tabs.close(tabs.active().id);
        assert_eq!(routes(&tabs), [Route::Home]);
    }

    #[test]
    fn closes_the_others_and_brings_them_back_in_place() {
        let all = [Route::Home, Route::Mail, Route::Inbox, Route::Trash];
        let mut tabs = tabs(&all);
        let keep = tabs.iter().nth(1).unwrap().id;
        tabs.close_where(keep, |_, _| true);
        assert_eq!(routes(&tabs), [Route::Mail]);
        assert_eq!(tabs.active().id, keep);
        while tabs.reopen() {}
        assert_eq!(routes(&tabs), all);
    }

    #[test]
    fn moving_keeps_the_same_tab_on_screen() {
        let mut tabs = tabs(&[Route::Home, Route::Mail, Route::Inbox]);
        let first = tabs.iter().next().unwrap().id;
        tabs.move_to(first, 2);
        assert_eq!(routes(&tabs), [Route::Mail, Route::Inbox, Route::Home]);
        assert_eq!(*tabs.active().route(), Route::Inbox);
    }

    #[test]
    fn survives_a_restart() {
        let mut tabs = tabs(&[Route::Home, Route::Mail, Route::Inbox]);
        tabs.select_nth(1);
        let mut saved = tabs.save("easel");
        saved[0].path = "/login".into();
        let back = Tabs::restore(&saved, tabs.active_index()).unwrap();
        assert_eq!(routes(&back), [Route::Mail, Route::Inbox]);
        assert_eq!(*back.active().route(), Route::Mail);
        assert!(Tabs::restore(&[], 0).is_none());
    }
}
