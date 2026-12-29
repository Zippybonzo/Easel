//! Changing the sidebar's tree: at once on screen, then on the server.

use crate::store::{Children, Store, StoreEvent, nodes, nodes_mut};
use gpui_kit::{AppContext as _, AsyncApp, Context, Task};
use phoenix_model::{Sidebar, SidebarNode, SidebarPrefs};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

/// Settings are saved once dragging or typing has paused.
const SAVE_PREFS_AFTER: Duration = Duration::from_millis(400);
const MOST_RECENTS: usize = 10;

/// What a page is directly inside.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Parent {
    Teamspace(Arc<str>),
    Page(Arc<str>),
    Database(Arc<str>),
    Private,
}

impl Parent {
    /// `None` for something the sidebar doesn't list, such as an agent.
    pub fn read(kind: &str, id: Option<&Arc<str>>) -> Option<Self> {
        Some(match (kind, id) {
            ("workspace_private", _) => Self::Private,
            ("teamspace", Some(id)) => Self::Teamspace(id.clone()),
            ("page", Some(id)) => Self::Page(id.clone()),
            ("database", Some(id)) => Self::Database(id.clone()),
            _ => return None,
        })
    }

    pub fn of(node: &SidebarNode) -> Option<Self> {
        Self::read(&node.parent_type, node.parent_id.as_ref())
    }

    /// The inside of a page or a database.
    pub fn inside(node: &SidebarNode) -> Self {
        let id = node.id.clone();
        if &*node.kind == "database" { Self::Database(id) } else { Self::Page(id) }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            Self::Teamspace(_) => "teamspace",
            Self::Page(_) => "page",
            Self::Database(_) => "database",
            Self::Private => "workspace_private",
        }
    }

    pub fn id(&self) -> Option<&Arc<str>> {
        match self {
            Self::Teamspace(id) | Self::Page(id) | Self::Database(id) => Some(id),
            Self::Private => None,
        }
    }

    /// `parentType` and `parentId`, as every route that makes or moves something takes them.
    pub fn json(&self) -> Value {
        json!({ "parentType": self.kind(), "parentId": self.id() })
    }
}

/// From [`Store::tree`].
pub struct Tree(Sidebar, HashMap<Arc<str>, Children>);

/// A ULID, which is what the server makes ids of.
pub fn new_id() -> String {
    const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let millis = jiff::Timestamp::now().as_millisecond() as u128;
    let random = rand::random::<u128>() >> 48;
    let bits = (millis << 80) | random;
    (0..26).rev().map(|ix| ALPHABET[(bits >> (ix * 5)) as usize & 31] as char).collect()
}

impl Store {
    pub fn prefs(&self) -> &SidebarPrefs {
        static USUAL: LazyLock<SidebarPrefs> = LazyLock::new(SidebarPrefs::default);
        self.sidebar.prefs.as_ref().unwrap_or(&USUAL)
    }

    pub fn change_prefs(
        &mut self,
        change: impl FnOnce(&mut SidebarPrefs),
        cx: &mut Context<Self>,
    ) {
        let prefs = self.sidebar.prefs.get_or_insert_default();
        change(prefs);
        prefs.updated_at = jiff::Timestamp::now().as_millisecond() as f64;
        self.keep_sidebar(cx);
        let workspace = self.workspace.id.clone();
        self.save_prefs = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SAVE_PREFS_AFTER).await;
            let sent = this.update(cx, |this, _| {
                let body = json!({ "sidebar": this.prefs(), "workspaceId": workspace });
                this.client.send::<Value>(phoenix_client::Method::PATCH, "/api/me/prefs", &body)
            });
            if let Ok(reply) = sent
                && let Err(error) = reply.await
            {
                tracing::warn!(?error, "couldn't save the sidebar's layout");
            }
        });
    }

    pub(crate) fn keep_sidebar(&mut self, cx: &mut Context<Self>) {
        let (cache, copy) = (self.cache.clone(), self.sidebar.clone());
        cx.background_spawn(async move { cache.write_json("sidebar", &copy) }).detach();
        cx.emit(StoreEvent::SidebarChanged);
        cx.notify();
    }

    pub fn node(&self, id: &str) -> Option<&SidebarNode> {
        // Its row in the tree knows where it is; Recents and Favourites may not.
        let mut found = nodes(&self.sidebar, &self.children).filter(|node| &*node.id == id);
        let first = found.next()?;
        if first.parent_type.is_empty() {
            return found.find(|node| !node.parent_type.is_empty()).or(Some(first));
        }
        Some(first)
    }

    pub fn is_favorite(&self, id: &str) -> bool {
        self.sidebar.favorites.iter().any(|node| &*node.id == id)
    }

    /// The pages directly inside, if they've been looked at.
    pub fn inside(&self, parent: &Parent) -> Option<&[SidebarNode]> {
        match parent {
            Parent::Private => Some(&self.sidebar.private),
            Parent::Teamspace(id) => {
                let space = self.sidebar.teamspaces.iter().find(|space| space.id == *id)?;
                Some(&space.pages)
            }
            Parent::Page(id) | Parent::Database(id) => match self.children.get(id)? {
                Children::Ready(nodes) => Some(nodes),
                Children::Loading => None,
            },
        }
    }

    fn inside_mut(&mut self, parent: &Parent) -> Option<&mut Vec<SidebarNode>> {
        match parent {
            Parent::Private => Some(&mut self.sidebar.private),
            Parent::Teamspace(id) => {
                let space = self.sidebar.teamspaces.iter_mut().find(|space| space.id == *id)?;
                Some(&mut space.pages)
            }
            Parent::Page(id) | Parent::Database(id) => match self.children.get_mut(id)? {
                Children::Ready(nodes) => Some(nodes),
                Children::Loading => None,
            },
        }
    }

    /// From here until `end_change`, answers about the tree are out of date and ignored, so what
    /// was just done never flickers back.
    pub fn begin_change(&mut self) {
        self.changing += 1;
        self.refresh = Task::ready(());
    }

    pub fn end_change(&mut self, cx: &mut Context<Self>) {
        self.changing = self.changing.saturating_sub(1);
        if self.changing == 0 {
            self.refresh_sidebar(cx);
        }
    }

    /// Puts a page in the tree on screen. Taking it out of wherever it was comes first.
    pub fn put_node(
        &mut self,
        mut node: SidebarNode,
        parent: &Parent,
        index: usize,
        cx: &mut Context<Self>,
    ) {
        node.parent_type = parent.kind().into();
        node.parent_id = parent.id().cloned();
        if let Some(list) = self.inside_mut(parent) {
            list.insert(index.min(list.len()), node);
        }
        if let Parent::Page(id) | Parent::Database(id) = parent {
            for above in nodes_mut(&mut self.sidebar, &mut self.children) {
                above.has_children |= above.id == *id;
            }
        }
        self.keep_sidebar(cx);
    }

    /// Takes a page off the screen, from its place in the tree and, with `everywhere`, from
    /// Recents and Favourites too.
    pub fn take_node(
        &mut self,
        id: &str,
        everywhere: bool,
        cx: &mut Context<Self>,
    ) -> Option<SidebarNode> {
        let mut taken = None;
        let mut take = |list: &mut Vec<SidebarNode>| {
            if let Some(at) = list.iter().position(|node| &*node.id == id) {
                taken = Some(list.remove(at));
            }
        };
        if everywhere {
            take(&mut self.sidebar.recents);
            take(&mut self.sidebar.favorites);
            take(&mut self.sidebar.shared);
        }
        take(&mut self.sidebar.private);
        self.sidebar.teamspaces.iter_mut().for_each(|space| take(&mut space.pages));
        let mut emptied = None;
        for (above, children) in &mut self.children {
            if let Children::Ready(list) = children
                && !list.is_empty()
            {
                take(list);
                if list.is_empty() {
                    emptied = Some(above.clone());
                }
            }
        }
        if let Some(above) = emptied {
            nodes_mut(&mut self.sidebar, &mut self.children)
                .filter(|node| node.id == above)
                .for_each(|node| node.has_children = false);
        }
        self.keep_sidebar(cx);
        taken
    }

    /// The tree as it is, for putting back if a change to it turns out not to be allowed.
    pub fn tree(&self) -> Tree {
        Tree(self.sidebar.clone(), self.children.clone())
    }

    pub fn put_back(&mut self, tree: Tree, cx: &mut Context<Self>) {
        let prefs = self.sidebar.prefs.take();
        self.sidebar = Sidebar { prefs, ..tree.0 };
        self.children = tree.1;
        self.keep_sidebar(cx);
    }

    pub fn show_favorite(&mut self, node: SidebarNode, on: bool, cx: &mut Context<Self>) {
        self.sidebar.favorites.retain(|have| have.id != node.id);
        if on {
            self.sidebar.favorites.push(node);
        }
        self.keep_sidebar(cx);
    }

    /// Looks again at the pages inside one, if they've been looked at before.
    pub fn refresh_children(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        if self.children.contains_key(id) {
            self.fetch_children(id.clone(), cx);
        }
    }

    /// Lights a row up for a moment, so the eye finds what just arrived there.
    pub fn land(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        cx.emit(StoreEvent::Landed(id.clone()));
    }

    /// Opens a page or teamspace in the sidebar.
    pub fn unfold(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        cx.emit(StoreEvent::Unfold(id.clone()));
    }

    /// The person opened this page, so it leads Recents.
    pub fn visited(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        if self.visits.last() == Some(id) {
            return;
        }
        self.visits.retain(|have| have != id);
        self.visits.push(id.clone());
        let before = self.sidebar.recents.first().map(|node| node.id.clone());
        self.lead_with_visits();
        if self.sidebar.recents.first().map(|node| &node.id) != before.as_ref() {
            self.keep_sidebar(cx);
        }
    }

    /// The server hears about a visit a little later than the person made it.
    pub(crate) fn lead_with_visits(&mut self) {
        let start = self.visits.len().saturating_sub(MOST_RECENTS);
        for ix in start..self.visits.len() {
            let id = self.visits[ix].clone();
            if self.sidebar.recents.first().is_some_and(|node| node.id == id) {
                continue;
            }
            let known = self.node(&id).cloned().or_else(|| {
                let open = self.page(&id)?;
                Some(SidebarNode {
                    id: id.clone(),
                    title: open.page.title.clone(),
                    icon: open.page.icon_json.clone(),
                    kind: open.page.kind.clone(),
                    ..SidebarNode::default()
                })
            });
            if let Some(node) = known {
                self.sidebar.recents.retain(|have| have.id != id);
                self.sidebar.recents.insert(0, node);
                self.sidebar.recents.truncate(MOST_RECENTS);
            }
        }
    }

    /// How many of each page's ancestors are known, nearest last: for opening the way to it.
    pub fn way_to(&self, id: &str) -> Vec<Arc<str>> {
        let known: HashMap<_, _> = nodes(&self.sidebar, &self.children)
            .filter(|node| matches!(&*node.parent_type, "page" | "database"))
            .filter_map(|node| Some((node.id.clone(), node.parent_id.clone()?)))
            .collect();
        if let Some(trail) = self.trail(id) {
            return trail.ancestors.iter().map(|step| step.id.clone()).collect();
        }
        let mut way = Vec::new();
        let mut at = known.get(id);
        while let Some(above) = at.filter(|above| !way.contains(*above)) {
            way.insert(0, above.clone());
            at = known.get(above);
        }
        way
    }
}
