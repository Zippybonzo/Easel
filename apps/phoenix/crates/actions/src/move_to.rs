//! "Move page to…": where you last moved things first, so the usual place is one Enter away.

use crate::moves::{move_many, undo};
use crate::why;
use gpui_kit::base::input::{Input, InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Div, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, KeyBinding, MouseMoveEvent, ParentElement, Render,
    Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Subscription, Task,
    Window, actions, div, prelude::FluentBuilder, px,
};
use phoenix_client::Error;
use phoenix_core::{Parent, Route, Store, store};
use phoenix_model::PageIcon;
use phoenix_ui::{
    ActiveTheme, Avatar, Skeleton, Toast, icon, open_dialog_at, page_icon, scrollbar,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

const REMEMBERED: &str = "move-recents";
const KEEP: usize = 3;

actions!(move_to, [Next, Previous]);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Target {
    /// `teamspace`, `private` or `page`.
    kind: Arc<str>,
    id: Option<Arc<str>>,
    title: Arc<str>,
    /// A teamspace's is an emoji or a name; a page's is a page icon.
    #[serde(default)]
    icon: serde_json::Value,
    #[serde(default)]
    path: String,
}

impl Target {
    fn parent(&self) -> Parent {
        match (&*self.kind, &self.id) {
            ("teamspace", Some(id)) => Parent::Teamspace(id.clone()),
            ("page", Some(id)) => Parent::Page(id.clone()),
            _ => Parent::Private,
        }
    }

    fn private() -> Self {
        Self {
            kind: "private".into(),
            id: None,
            title: "Private pages".into(),
            icon: serde_json::Value::Null,
            path: String::new(),
        }
    }

    fn name(&self) -> &str {
        if self.id.is_none() { "Private" } else { &self.title }
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Places {
    context: Vec<Target>,
    frequent: Vec<Target>,
}

#[derive(Deserialize)]
struct Hits {
    #[serde(default)]
    hits: Vec<Hit>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hit {
    page_id: Arc<str>,
    #[serde(default)]
    title: Arc<str>,
    first_line: Option<Arc<str>>,
    #[serde(default)]
    icon: serde_json::Value,
    #[serde(default)]
    path: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    #[serde(default)]
    title: Arc<str>,
    first_line: Option<Arc<str>>,
}

fn named(title: &Arc<str>, first_line: Option<&Arc<str>>) -> Arc<str> {
    if !title.trim().is_empty() {
        return title.clone();
    }
    first_line.filter(|line| !line.trim().is_empty()).cloned().unwrap_or_else(|| "Untitled".into())
}

struct MoveTo {
    ids: Vec<Arc<str>>,
    /// Where the page is now, which isn't somewhere to move it.
    from: Option<Parent>,
    field: Entity<InputState>,
    remembered: Vec<Target>,
    places: Option<Places>,
    hits: Vec<Target>,
    /// What `hits` are for.
    found: SharedString,
    options: Vec<(&'static str, Target)>,
    lit: usize,
    busy: bool,
    scroll: ScrollHandle,
    search: Task<()>,
    moved: Rc<dyn Fn(&mut Window, &mut App)>,
    store: Entity<Store>,
    _typing: Subscription,
    _places: Task<()>,
}

/// `moved` runs when they've gone, and again if that's undone, for screens with their own lists.
pub fn open_move_to(
    ids: Vec<Arc<str>>,
    moved: impl Fn(&mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    if ids.is_empty() {
        return;
    }
    let bound = "MoveTo > Input";
    cx.bind_keys([
        KeyBinding::new("down", Next, Some(bound)),
        KeyBinding::new("up", Previous, Some(bound)),
    ]);
    let view = cx.new(|cx| MoveTo::new(ids, Rc::new(moved), window, cx));
    open_dialog_at(view, px(420.), 0.18, window, cx);
}

impl EventEmitter<DismissEvent> for MoveTo {}

impl Focusable for MoveTo {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.field.focus_handle(cx)
    }
}

impl MoveTo {
    fn new(
        ids: Vec<Arc<str>>,
        moved: Rc<dyn Fn(&mut Window, &mut App)>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let store = store(cx);
        let ask = match ids.len() {
            1 => "Move page to…".to_string(),
            many => format!("Move {many} pages to…"),
        };
        let field = cx.new(|cx| InputState::new(window, cx).placeholder(ask));
        let typing = cx.subscribe_in(&field, window, |this, _, event, window, cx| match event {
            InputEvent::Change => this.typed(cx),
            InputEvent::PressEnter { .. } => this.pick(this.lit, window, cx),
            _ => {}
        });
        let known = store.read(cx);
        let from = (ids.len() == 1).then(|| known.node(&ids[0]).and_then(Parent::of)).flatten();
        let unsure = ids.len() == 1 && from.is_none();
        let here = match &known.here {
            Route::Page(id) => format!("&here={id}"),
            _ => String::new(),
        };
        let path = format!("/api/move-places?ids={}{here}", ids.join(","));
        let places = known.client.get::<Places>(&path);
        let page = unsure.then(|| known.client.get::<serde_json::Value>(&format!("/api/pages/{}", ids[0])));
        let remembered = known.cache.read_json(REMEMBERED).unwrap_or_default();
        let places = cx.spawn(async move |this, cx| {
            let places = places.await.unwrap_or_default();
            let from = match page {
                Some(page) => page.await.ok().and_then(|open| {
                    let id = open["page"]["parentId"].as_str().map(Arc::from);
                    Parent::read(open["page"]["parentType"].as_str()?, id.as_ref())
                }),
                None => None,
            };
            let _ = this.update(cx, |this, cx| {
                this.places = Some(places);
                this.from = this.from.take().or(from);
                this.offer(cx);
            });
        });
        let mut this = Self {
            ids,
            from,
            field,
            remembered,
            places: None,
            hits: Vec::new(),
            found: SharedString::default(),
            options: Vec::new(),
            lit: 0,
            busy: false,
            scroll: ScrollHandle::new(),
            search: Task::ready(()),
            moved,
            store,
            _typing: typing,
            _places: places,
        };
        if !unsure {
            this.offer(cx);
        }
        this
    }

    fn text(&self, cx: &App) -> String {
        self.field.read(cx).value().trim().to_string()
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        self.lit = 0;
        let text = self.text(cx);
        self.offer(cx);
        if text.is_empty() {
            self.search = Task::ready(());
            return;
        }
        let client = self.store.read(cx).client.clone();
        self.search = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_millis(120)).await;
            let mut query = String::new();
            for byte in text.bytes() {
                if byte.is_ascii_alphanumeric() {
                    query.push(byte as char);
                } else {
                    query.push_str(&format!("%{byte:02X}"));
                }
            }
            let path = format!("/api/search?q={query}&limit=12&titleOnly=1&types=page&typos=1");
            let hits = client.get::<Hits>(&path).await.map(|found| found.hits).unwrap_or_default();
            let _ = this.update(cx, |this, cx| {
                this.hits = hits.into_iter().map(target).collect();
                this.found = text.into();
                this.offer(cx);
            });
        });
    }

    /// Works out the list. Each place once, and never where the page already is or itself.
    fn offer(&mut self, cx: &mut Context<Self>) {
        let mut seen = HashSet::new();
        let mut options = Vec::new();
        let mut add = |group: &'static str, list: &mut dyn Iterator<Item = Target>| {
            for target in list {
                let parent = target.parent();
                let own = matches!(&parent, Parent::Page(id) if self.ids.contains(id));
                if !own && self.from.as_ref() != Some(&parent) && seen.insert(parent) {
                    options.push((group, target));
                }
            }
        };
        let text = self.text(cx).to_lowercase();
        let spaces: Vec<_> = self.store.read(cx).sidebar.teamspaces.iter().map(|space| Target {
            kind: "teamspace".into(),
            id: Some(space.id.clone()),
            title: space.name.clone(),
            icon: serde_json::to_value(&space.icon).unwrap_or_default(),
            path: String::new(),
        });
        let spaces = spaces.collect::<Vec<_>>();
        todo!()
    }
}
