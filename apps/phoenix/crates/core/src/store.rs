use crate::presence::Presence;
use crate::{Route, Saved};
use futures::StreamExt;
use gpui_kit::{
    App, AppContext, AsyncApp, Context, Entity, EventEmitter, Global, Modifiers, SharedString, Task,
};
use phoenix_client::{Client, Error, Socket, SocketEvent};
use phoenix_model::{
    DocumentSnapshot, Me, OpenPage, PageIcon, Sidebar, SidebarNode, Trail, User, Workspace,
};
use phoenix_ui::Toast;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

const SIDEBAR: &str = "sidebar";
const ME: &str = "me";
/// Changes come in bursts (a paste, an import); look once they've settled.
const SETTLE: Duration = Duration::from_millis(300);
const SAVE_TITLE_AFTER: Duration = Duration::from_millis(500);
/// Pages fetched on hover are only worth so much.
const KEEP_WARM: usize = 60;

pub enum StoreEvent {
    /// Someone asked to go somewhere.
    Go(Route),
    /// Or to go there in a tab of its own.
    Open {
        route: Route,
        show: bool,
    },
    SidebarChanged,
    /// A page's title, icon, cover or settings.
    PageChanged(Arc<str>),
    /// Someone came online, left, or arrived where this window is.
    PresenceChanged,
    /// Someone asked for a block of this page: see [`go_to_block`].
    Jump(Arc<str>),
    /// A page that was moved, made or put back is where it belongs in the sidebar.
    Landed(Arc<str>),
    /// Something was made inside this page or teamspace, so it should show in the sidebar.
    Unfold(Arc<str>),
    /// The server no longer knows this session.
    SignedOut,
}

/// The pages under one in the sidebar.
#[derive(Clone, Debug, PartialEq)]
pub enum Children {
    Loading,
    Ready(Vec<SidebarNode>),
}

/// The signed-in person's workspace. There is one while someone is signed in, and no screens
/// exist when there isn't.
pub struct Store {
    pub client: Client,
    pub cache: phoenix_client::Cache,
    pub user: User,
    pub workspace: Workspace,
    pub workspaces: Vec<Workspace>,
    pub unread: u32,
    pub sidebar: Sidebar,
    /// The sidebar hasn't arrived even once.
    pub loading: bool,
    /// Couldn't reach the server last time it was tried.
    pub offline: bool,
    pub children: HashMap<Arc<str>, Children>,
    /// What the tab in front shows.
    pub here: Route,
    pages: HashMap<Arc<str>, OpenPage>,
    trails: HashMap<Arc<str>, Trail>,
    warm: HashMap<Arc<str>, Warm>,
    renames: HashMap<Arc<str>, (Arc<str>, Task<()>)>,
    pub(crate) presence: Presence,
    workspace_socket: Option<(Socket, Task<()>)>,
    pub(crate) refresh: Task<()>,
    /// Changes on their way to the server: see `begin_change`.
    pub(crate) changing: usize,
    pub(crate) save_prefs: Task<()>,
    /// Pages opened since the app started, the latest last.
    pub(crate) visits: Vec<Arc<str>>,
    jump: Option<(Arc<str>, Arc<str>)>,
    names: HashMap<Route, SharedString>,
}

enum Warm {
    Loading,
    Ready(Box<WarmPage>),
}

/// A page got ready before it was opened.
#[derive(Clone)]
pub struct WarmPage {
    pub page: OpenPage,
    pub document: Arc<DocumentSnapshot>,
}

impl EventEmitter<StoreEvent> for Store {}

struct Current(Entity<Store>);
impl Global for Current {}

/// The workspace on screen. Only call it from a screen.
pub fn store(cx: &App) -> Entity<Store> {
    cx.global::<Current>().0.clone()
}

pub fn try_store(cx: &App) -> Option<Entity<Store>> {
    cx.try_global::<Current>().map(|current| current.0.clone())
}

pub fn go(route: Route, cx: &mut App) {
    if let Some(store) = try_store(cx) {
        store.update(cx, |_, cx| cx.emit(StoreEvent::Go(route)));
    }
}

pub fn go_in_new_tab(route: Route, show: bool, cx: &mut App) {
    if let Some(store) = try_store(cx) {
        store.update(cx, |_, cx| cx.emit(StoreEvent::Open { route, show }));
    }
}

/// Opens a page at one of its blocks. The page's screen takes it with [`Store::take_jump`] once the
/// page is drawn, or on [`StoreEvent::Jump`] when it already was.
pub fn go_to_block(page: &Arc<str>, block: Arc<str>, cx: &mut App) {
    if let Some(store) = try_store(cx) {
        store.update(cx, |store, cx| {
            store.jump = Some((page.clone(), block));
            cx.emit(StoreEvent::Jump(page.clone()));
        });
    }
}

/// What clicking a link does: ⌘ (Ctrl) opens it in a tab behind this one, ⌘⇧ in one that shows.
pub fn follow(route: Route, held: Modifiers, cx: &mut App) {
    if held.secondary(cx) {
        go_in_new_tab(route, held.shift, cx);
    } else {
        go(route, cx);
    }
}

impl Store {
    /// Starts from what was kept last time, if it was this person. `None` when there's nothing.
    pub fn from_cache(
        client: &Client,
        root: &std::path::Path,
        saved: &Saved,
        cx: &mut App,
    ) -> Option<Entity<Self>> {
        let cache =
            phoenix_client::Cache::new(root, saved.user.as_ref()?, saved.workspace.as_ref()?);
        let me: Me = cache.read_json(ME)?;
        let sidebar = cache.read_json(SIDEBAR);
        Self::open(client.clone(), root, me, sidebar, cx)
    }

    /// Makes `me` the current workspace. `None` if they're not in one.
    pub fn open(
        client: Client,
        root: &std::path::Path,
        me: Me,
        sidebar: Option<Sidebar>,
        cx: &mut App,
    ) -> Option<Entity<Self>> {
        let (user, workspace) = (me.user.clone()?, me.workspace.clone()?);
        client.set_workspace(Some(&workspace.id));
        let cache = phoenix_client::Cache::new(root, &user.id, &workspace.id);
        cache.write_json(ME, &me);
        let store = cx.new(|_| Self {
            client,
            cache,
            user,
            workspace,
            workspaces: me.workspaces,
            unread: me.unread,
            loading: sidebar.is_none(),
            sidebar: sidebar.unwrap_or_default(),
            offline: false,
            children: HashMap::new(),
            here: Route::Home,
            pages: HashMap::new(),
            trails: HashMap::new(),
            warm: HashMap::new(),
            renames: HashMap::new(),
            presence: Presence::default(),
            workspace_socket: None,
            refresh: Task::ready(()),
            changing: 0,
            save_prefs: Task::ready(()),
            visits: Vec::new(),
            jump: None,
            names: HashMap::new(),
        });
        cx.set_global(Current(store.clone()));
        Some(store)
    }

    pub fn close(cx: &mut App) {
        if cx.has_global::<Current>() {
            cx.remove_global::<Current>();
        }
    }

    /// Goes to the server: once there's a session, and again whenever things may have moved on.
    pub fn connect(&mut self, cx: &mut Context<Self>) {
        self.refresh_sidebar(cx);
        self.refresh_me(cx);
        self.watch(cx);
    }

    /// The person's back at the window.
    pub fn woke(&mut self, cx: &mut Context<Self>) {
        if self.client.session().is_none() {
            return;
        }
        if let Some((socket, _)) = &self.workspace_socket {
            socket.retry_now();
        }
        self.refresh_me(cx);
        if self.offline {
            self.refresh_sidebar(cx);
        }
    }

    fn failed(&mut self, error: &Error, cx: &mut Context<Self>) {
        tracing::debug!(?error, "request failed");
        if *error == Error::SignedOut {
            cx.emit(StoreEvent::SignedOut);
        } else if matches!(error, Error::Offline(_)) && !self.offline {
            self.offline = true;
            cx.notify();
        }
    }

    fn refresh_me(&mut self, cx: &mut Context<Self>) {
        let reply = self.client.me();
        cx.spawn(async move |this, cx| {
            let me = reply.await;
            let _ = this.update(cx, |this, cx| match me {
                Ok(me) if me.user.is_none() => cx.emit(StoreEvent::SignedOut),
                Ok(me) => {
                    this.cache.write_json(ME, &me);
                    this.user = me.user.unwrap_or_else(|| this.user.clone());
                    this.workspaces = me.workspaces;
                    this.unread = me.unread;
                    cx.emit(StoreEvent::SidebarChanged);
                    cx.notify();
                }
                Err(error) => this.failed(&error, cx),
            });
        })
        .detach();
    }

    pub fn refresh_sidebar(&mut self, cx: &mut Context<Self>) {
        let reply = self.client.sidebar();
        let unfolded: Vec<_> = self.children.keys().cloned().collect();
        self.refresh = cx.spawn(async move |this, cx| {
            let sidebar = reply.await;
            let _ = this.update(cx, |this, cx| match sidebar {
                Ok(_) if this.changing > 0 => this.offline = false,
                Ok(mut sidebar) => {
                    this.offline = false;
                    // A layout changed here a moment ago may not have reached the server.
                    let own = this.sidebar.prefs.take_if(|own| {
                        let theirs = sidebar.prefs.as_ref().map_or(0., |prefs| prefs.updated_at);
                        own.updated_at > theirs
                    });
                    if own.is_some() {
                        sidebar.prefs = own;
                    }
                    let changed = this.sidebar != sidebar || this.loading;
                    this.loading = false;
                    if changed {
                        let (cache, copy) = (this.cache.clone(), sidebar.clone());
                        this.sidebar = sidebar;
                        this.lead_with_visits();
                        this.keep_own_titles();
                        cx.background_spawn(async move { cache.write_json(SIDEBAR, &copy) })
                            .detach();
                        cx.emit(StoreEvent::SidebarChanged);
                        cx.notify();
                    }
                    for id in unfolded {
                        this.fetch_children(id, cx);
                    }
                }
                Err(error) => this.failed(&error, cx),
            });
        });
    }

    /// The pages under `id`, fetching them if this is the first time anyone asked.
    pub fn load_children(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        if !self.children.contains_key(id) {
            self.children.insert(id.clone(), Children::Loading);
            self.fetch_children(id.clone(), cx);
        }
    }

    pub(crate) fn fetch_children(&mut self, id: Arc<str>, cx: &mut Context<Self>) {
        let reply = self.client.page_children(&id);
        cx.spawn(async move |this, cx| {
            let children = reply.await;
            let _ = this.update(cx, |this, cx| match children {
                Ok(_) if this.changing > 0 => {}
                Ok(children) => {
                    let next = Children::Ready(children);
                    if this.children.get(&id) != Some(&next) {
                        this.children.insert(id, next);
                        this.keep_own_titles();
                        cx.emit(StoreEvent::SidebarChanged);
                    }
                }
                Err(error) => {
                    if this.children.get(&id) == Some(&Children::Loading) {
                        this.children.remove(&id);
                        cx.emit(StoreEvent::SidebarChanged);
                    }
                    this.failed(&error, cx);
                }
            });
        })
        .detach();
    }

    /// Listens for pages changing anywhere in the workspace.
    fn watch(&mut self, cx: &mut Context<Self>) {
        if self.user.role.as_ref() == "guest" {
            return;
        }
        let (socket, mut events) =
            self.client.socket(&format!("/ws/presence?ws={}", self.workspace.id));
        let listen = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let mut connected = false;
            while let Some(event) = events.next().await {
                let mut pages = HashSet::new();
                let mut all = false;
                match event {
                    // What changed while it was down is only found by looking again.
                    SocketEvent::Open => all = std::mem::replace(&mut connected, true),
                    SocketEvent::Text(text) => {
                        collect(&text, &mut pages, &mut all);
                        let _ = this.update(cx, |this, cx| this.hear_presence(&text, cx));
                    }
                    SocketEvent::Lost | SocketEvent::Closed(_) => {
                        let _ = this.update(cx, |this, cx| this.lose_presence(cx));
                    }
                    SocketEvent::Binary(_) => {}
                }
                if pages.is_empty() && !all {
                    continue;
                }
                cx.background_executor().timer(SETTLE).await;
                while let Ok(event) = events.try_recv() {
                    let _ = this.update(cx, |this, cx| match event {
                        SocketEvent::Text(text) => {
                            collect(&text, &mut pages, &mut all);
                            this.hear_presence(&text, cx);
                        }
                        SocketEvent::Lost | SocketEvent::Closed(_) => this.lose_presence(cx),
                        _ => {}
                    });
                }
                let alive = this.update(cx, |this, cx| {
                    this.refresh_sidebar(cx);
                    let known: Vec<_> = this
                        .pages
                        .keys()
                        .filter(|id| all || pages.contains(*id))
                        .cloned()
                        .collect();
                    this.warm.retain(|id, _| !all && !pages.contains(id));
                    for id in known {
                        this.refresh_page(&id, cx).detach();
                    }
                });
                if alive.is_err() {
                    break;
                }
            }
        });
        self.workspace_socket = Some((socket, listen));
    }

    pub fn page(&self, id: &str) -> Option<&OpenPage> {
        self.pages.get(id)
    }

    pub fn trail(&self, id: &str) -> Option<&Trail> {
        self.trails.get(id)
    }

    /// A page's details from last time, for drawing it before the server answers.
    pub fn recall_page(&mut self, id: &Arc<str>) {
        if self.pages.contains_key(id) {
            return;
        }
        if let Some((page, trail)) =
            self.cache.read_json::<(OpenPage, Trail)>(&format!("page-{id}"))
        {
            self.pages.insert(id.clone(), page);
            self.trails.insert(id.clone(), trail);
        }
    }

    pub fn refresh_page(
        &mut self,
        id: &Arc<str>,
        cx: &mut Context<Self>,
    ) -> Task<Result<(), Error>> {
        let (page, trail) = (self.client.page(id), self.client.page_trail(id));
        let id = id.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let (page, trail) = futures::join!(page, trail);
            this.update(cx, |this, cx| {
                let page = page.inspect_err(|error| this.failed(error, cx))?;
                this.offline = false;
                this.put_page(&id, page, trail.ok(), cx);
                Ok(())
            })
            .unwrap_or(Ok(()))
        })
    }

    fn put_page(
        &mut self,
        id: &Arc<str>,
        mut page: OpenPage,
        trail: Option<Trail>,
        cx: &mut Context<Self>,
    ) {
        if let Some((title, _)) = self.renames.get(id) {
            page.page.title = title.clone();
        }
        let changed = self.pages.get(id) != Some(&page)
            || trail.is_some() && self.trails.get(id) != trail.as_ref();
        if !changed {
            return;
        }
        self.pages.insert(id.clone(), page.clone());
        if let Some(trail) = trail {
            self.trails.insert(id.clone(), trail);
        }
        let trail = self.trails.get(id).cloned().unwrap_or_default();
        let (cache, name) = (self.cache.clone(), format!("page-{id}"));
        cx.background_spawn(async move { cache.write_json(&name, &(page, trail)) }).detach();
        cx.emit(StoreEvent::PageChanged(id.clone()));
        cx.notify();
    }

    pub fn forget_page(&mut self, id: &Arc<str>) {
        self.pages.remove(id);
        self.trails.remove(id);
        self.cache.remove(&format!("page-{id}"));
        self.cache.remove(&format!("doc-{id}"));
    }

    /// Fetches a page the pointer is resting on, so clicking it draws at once.
    pub fn warm_page(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        if self.warm.contains_key(id) || self.client.session().is_none() {
            return;
        }
        if self.warm.len() >= KEEP_WARM {
            self.warm.clear();
        }
        self.warm.insert(id.clone(), Warm::Loading);
        let (page, document) = (self.client.page(id), self.client.page_document(id));
        let id = id.clone();
        cx.spawn(async move |this, cx| {
            let (page, document) = futures::join!(page, document);
            let _ = this.update(cx, |this, _| match (page, document) {
                (Ok(page), Ok(document)) => {
                    let ready = WarmPage { page, document: Arc::new(document) };
                    this.warm.insert(id, Warm::Ready(Box::new(ready)));
                }
                _ => {
                    this.warm.remove(&id);
                }
            });
        })
        .detach();
    }

    pub fn take_warm(&mut self, id: &str) -> Option<WarmPage> {
        match self.warm.get(id)? {
            Warm::Ready(_) => match self.warm.remove(id) {
                Some(Warm::Ready(page)) => {
                    self.pages.entry(id.into()).or_insert_with(|| page.page.clone());
                    Some(*page)
                }
                _ => None,
            },
            Warm::Loading => None,
        }
    }

    /// Changes a title everywhere it shows, now, and on the server once typing pauses.
    pub fn rename_page(&mut self, id: &Arc<str>, title: &SharedString, cx: &mut Context<Self>) {
        let title: Arc<str> = Arc::from(title.as_ref());
        if let Some(open) = self.pages.get_mut(id) {
            open.page.title = title.clone();
        }
        let save = cx.spawn({
            let (id, title) = (id.clone(), title.clone());
            async move |this, cx: &mut AsyncApp| {
                cx.background_executor().timer(SAVE_TITLE_AFTER).await;
                let mut wait = Duration::from_secs(2);
                loop {
                    let Ok(reply) = this.update(cx, |this, _| this.client.rename_page(&id, &title))
                    else {
                        return;
                    };
                    match reply.await {
                        Err(Error::Offline(_)) => {
                            cx.background_executor().timer(wait).await;
                            wait = (wait * 2).min(Duration::from_secs(60));
                        }
                        Err(error) => {
                            let _ = this.update(cx, |this, cx| this.not_renamed(&id, &error, cx));
                            return;
                        }
                        Ok(_) => break,
                    }
                }
                let _ = this.update(cx, |this, _| this.renames.remove(&id));
            }
        });
        self.renames.insert(id.clone(), (title, save));
        self.keep_own_titles();
        cx.emit(StoreEvent::SidebarChanged);
        cx.emit(StoreEvent::PageChanged(id.clone()));
        cx.notify();
    }

    /// Puts back what the server has.
    fn not_renamed(&mut self, id: &Arc<str>, error: &Error, cx: &mut Context<Self>) {
        tracing::warn!(?error, "couldn't rename the page");
        self.renames.remove(id);
        let why = match error {
            // It says how to unlock it.
            Error::Refused { message, .. } if message.to_lowercase().contains("locked") => {
                message.clone()
            }
            _ => "Couldn’t rename the page".to_string(),
        };
        Toast::new(why).error().show(cx);
        self.refresh_sidebar(cx);
        self.refresh_page(id, cx).detach();
    }

    /// Titles still being typed win over what the server last said.
    fn keep_own_titles(&mut self) {
        if self.renames.is_empty() {
            return;
        }
        let renames = &self.renames;
        for node in nodes_mut(&mut self.sidebar, &mut self.children) {
            if let Some((title, _)) = renames.get(&node.id) {
                node.title = title.clone();
            }
        }
        for trail in self.trails.values_mut() {
            for step in &mut trail.ancestors {
                if let Some((title, _)) = renames.get(&step.id) {
                    step.title = title.clone();
                }
            }
        }
    }

    /// What a screen calls itself in its tab, such as a conversation by its room's name. Pages
    /// are named from their titles and don't need this.
    pub fn name_screen(&mut self, route: Route, name: SharedString, cx: &mut Context<Self>) {
        if self.names.get(&route) != Some(&name) {
            self.names.insert(route, name);
            cx.emit(StoreEvent::SidebarChanged);
        }
    }

    pub fn screen_name(&self, route: &Route) -> Option<SharedString> {
        self.names.get(route).cloned()
    }

    /// The block to scroll to on a page that has just opened, once.
    pub fn take_jump(&mut self, page: &str) -> Option<Arc<str>> {
        self.jump.take_if(|(to, _)| **to == *page).map(|(_, block)| block)
    }

    /// What's known about a page without asking: enough to draw a link to it.
    pub fn known(&self, id: &str) -> Option<(SharedString, Option<PageIcon>)> {
        if let Some(open) = self.pages.get(id) {
            return Some((open.page.title.clone().into(), open.page.icon_json.clone()));
        }
        nodes(&self.sidebar, &self.children)
            .find(|node| node.id.as_ref() == id)
            .map(|node| (node.name().0.into(), node.icon.clone()))
    }
}

/// `{"type":"pages","ids":[…],"parents":[…],"all":bool}`; everything else on the socket is who's
/// where (presence.rs).
fn collect(text: &str, pages: &mut HashSet<Arc<str>>, all: &mut bool) {
    let Ok(message) = serde_json::from_str::<serde_json::Value>(text) else {
        return;
    };
    if message["type"] != "pages" {
        return;
    }
    *all |= message["all"] == true;
    let mut found = false;
    for list in ["ids", "parents"] {
        for id in message[list].as_array().into_iter().flatten().filter_map(|id| id.as_str()) {
            found = true;
            pages.insert(id.into());
        }
    }
    // Something changed, even if it didn't say what.
    *all |= !found;
}

pub(crate) fn nodes<'a>(
    sidebar: &'a Sidebar,
    children: &'a HashMap<Arc<str>, Children>,
) -> impl Iterator<Item = &'a SidebarNode> {
    let nested = children.values().flat_map(|children| match children {
        Children::Ready(list) => list.as_slice(),
        Children::Loading => &[],
    });
    sidebar
        .favorites
        .iter()
        .chain(&sidebar.private)
        .chain(&sidebar.shared)
        .chain(&sidebar.recents)
        .chain(sidebar.teamspaces.iter().flat_map(|space| &space.pages))
        .chain(nested)
}

pub(crate) fn nodes_mut<'a>(
    sidebar: &'a mut Sidebar,
    children: &'a mut HashMap<Arc<str>, Children>,
) -> impl Iterator<Item = &'a mut SidebarNode> {
    let nested = children.values_mut().flat_map(|children| match children {
        Children::Ready(list) => list.as_mut_slice(),
        Children::Loading => &mut [],
    });
    sidebar
        .favorites
        .iter_mut()
        .chain(&mut sidebar.private)
        .chain(&mut sidebar.shared)
        .chain(&mut sidebar.recents)
        .chain(sidebar.teamspaces.iter_mut().flat_map(|space| &mut space.pages))
        .chain(nested)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_page_signals() {
        let read = |text: &str| {
            let (mut pages, mut all) = (HashSet::new(), false);
            collect(text, &mut pages, &mut all);
            (pages.len(), all)
        };
        assert_eq!(read(r#"{"type":"pages","ids":["a"],"parents":["b"]}"#), (2, false));
        assert_eq!(read(r#"{"type":"pages","all":true}"#), (0, true));
        assert_eq!(read(r#"{"type":"presence","users":[]}"#), (0, false));
        assert_eq!(read("pong"), (0, false));
    }
}
