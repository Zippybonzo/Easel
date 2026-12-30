//! "Move page to…": where you last moved things first, so the usual place is one Enter away.

use crate::moves::{move_many, undo};
use crate::why;
use gpui_kit::base::input::{Input, InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, InteractiveElement, IntoElement, KeyBinding, MouseMoveEvent, ParentElement, Render,
    Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Subscription, Task,
    Window, actions, div, prelude::FluentBuilder, px,
};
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
        let page = unsure
            .then(|| known.client.get::<serde_json::Value>(&format!("/api/pages/{}", ids[0])));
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
        if !self.text(cx).is_empty() {
            add("Pages", &mut self.hits.iter().cloned());
        } else if let Some(places) = &self.places {
            let store = self.store.read(cx);
            let spaces = store.prefs().in_order(&store.sidebar.teamspaces, |space| &space.id);
            let mut spaces: Vec<_> = spaces
                .into_iter()
                .map(|space| Target {
                    kind: "teamspace".into(),
                    id: Some(space.id.clone()),
                    title: space.name.clone(),
                    icon: serde_json::to_value(&space.icon).unwrap_or_default(),
                    path: String::new(),
                })
                .collect();
            spaces.push(Target::private());
            add("Recent", &mut self.remembered.iter().cloned());
            add("Nearby", &mut places.context.iter().cloned());
            add("Visited often", &mut places.frequent.iter().cloned());
            add("Teamspaces", &mut spaces.into_iter());
        }
        self.lit = self.lit.min(options.len().saturating_sub(1));
        self.options = options;
        cx.notify();
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let last = self.options.len().saturating_sub(1) as isize;
        self.lit = (self.lit as isize + by).clamp(0, last) as usize;
        self.scroll.scroll_to_item(self.lit);
        cx.notify();
    }

    fn pick(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some((_, target)) = self.options.get(ix).cloned() else {
            return;
        };
        if std::mem::replace(&mut self.busy, true) {
            return;
        }
        cx.notify();
        self.remembered.retain(|have| have.parent() != target.parent());
        self.remembered.insert(0, target.clone());
        self.remembered.truncate(KEEP);
        let cache = self.store.read(cx).cache.clone();
        cache.write_json(REMEMBERED, &self.remembered);
        let (ids, moved, window) = (self.ids.clone(), self.moved.clone(), window.window_handle());
        let name = target.name().to_string();
        cx.emit(DismissEvent);
        move_many(ids, target.parent(), cx, move |made, failed, cx| {
            let tell = {
                let moved = moved.clone();
                move |cx: &mut App| {
                    let _ = window.update(cx, |_, window, cx| moved(window, cx));
                }
            };
            if !made.is_empty() {
                tell(cx);
            }
            if let Some(error) = failed {
                let otherwise = if made.len() > 1 {
                    "Couldn’t move the pages"
                } else {
                    "Couldn’t move the page"
                };
                return Toast::new(why(&error, otherwise)).error().show(cx);
            }
            let text = match made.len() {
                1 => format!("Moved to {name}"),
                many => format!("Moved {many} pages to {name}"),
            };
            Toast::new(text)
                .action("Undo", move |_, cx| undo(made.clone(), tell.clone(), cx))
                .show(cx);
        });
    }

    fn option(
        &self,
        ix: usize,
        target: &Target,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let mark = match &*target.kind {
            "private" => icon("Lock").size(px(15.)).color(theme.text_secondary).into_any_element(),
            "teamspace" => match target.icon.as_str() {
                Some(emoji) => {
                    page_icon(Some(&PageIcon::Emoji { emoji: emoji.into() }), "Users", px(18.))
                        .into_any_element()
                }
                None => Avatar::new(target.title.clone(), px(18.)).square().into_any_element(),
            },
            _ => {
                let kept: Option<PageIcon> = serde_json::from_value(target.icon.clone()).ok();
                page_icon(kept.as_ref(), "FileText", px(16.)).into_any_element()
            }
        };
        let hover = theme.bg_hover;
        div()
            .id(("destination", ix))
            .role(Role::ListBoxOption)
            .aria_label(target.title.clone())
            .min_h(px(30.))
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .when(ix == self.lit, |this| this.bg(hover))
            .child(
                div().size(px(20.)).flex_none().flex().items_center().justify_center().child(mark),
            )
            .child(div().min_w_0().truncate().child(SharedString::from(target.title.clone())))
            .when(!target.path.is_empty(), |this| {
                this.child(div().flex_1()).child(
                    div()
                        .max_w(px(190.))
                        .truncate()
                        .text_size(px(12.))
                        .text_color(theme.text_tertiary)
                        .child(SharedString::from(target.path.clone())),
                )
            })
            .on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, _, cx| {
                if this.lit != ix {
                    this.lit = ix;
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |this, _, window, cx| this.pick(ix, window, cx)))
    }
}

fn target(hit: Hit) -> Target {
    let path: Vec<_> =
        hit.path.iter().map(|step| named(&step.title, step.first_line.as_ref())).collect();
    Target {
        kind: "page".into(),
        id: Some(hit.page_id),
        title: named(&hit.title, hit.first_line.as_ref()),
        icon: hit.icon,
        path: path.join(" / "),
    }
}

impl Render for MoveTo {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (edge, faint, dim) = (theme.border, theme.text_tertiary, theme.text_secondary);
        let text = self.text(cx);
        // Each child of the scroller is one option, with its group's title, so scrolling to the
        // lit one is by its number.
        let mut rows = Vec::new();
        let options = self.options.clone();
        for (ix, (group, target)) in options.iter().enumerate() {
            let first = ix == 0 || options[ix - 1].0 != *group;
            let title = first.then(|| {
                div()
                    .h(px(26.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(dim)
                    .child(*group)
            });
            rows.push(div().flex_none().children(title).child(self.option(ix, target, cx)));
        }
        let waiting = text.is_empty() && self.places.is_none();
        let nothing = !text.is_empty() && self.options.is_empty() && *self.found == *text;
        div()
            .key_context("MoveTo")
            .flex()
            .flex_col()
            .on_action(cx.listener(|this, _: &Next, _, cx| this.step(1, cx)))
            .on_action(cx.listener(|this, _: &Previous, _, cx| this.step(-1, cx)))
            .child(
                div()
                    .h(px(44.))
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .border_b_1()
                    .border_color(edge)
                    .child(icon("Search").size(px(16.)).color(faint))
                    .child(div().flex_1().min_w_0().child(Input::new(&self.field))),
            )
            .child(
                div()
                    .relative()
                    .child(
                        div()
                            .id("destinations")
                            .role(Role::ListBox)
                            .max_h(px(320.))
                            .p(px(4.))
                            .flex()
                            .flex_col()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .when(self.busy, |this| this.opacity(0.6))
                            .children(rows)
                            .when(waiting, |this| {
                                this.children((0..3usize).map(|i| {
                                    div().h(px(28.)).px(px(8.)).flex().items_center().child(
                                        Skeleton::new(
                                            ("place", i),
                                            px(180. - 30. * i as f32),
                                            px(12.),
                                        ),
                                    )
                                }))
                            })
                            .when(nothing, |this| {
                                this.child(
                                    div()
                                        .px(px(8.))
                                        .py(px(12.))
                                        .text_size(px(13.))
                                        .text_color(dim)
                                        .child(format!("No pages match “{text}”")),
                                )
                            }),
                    )
                    .child(scrollbar("destinations-bar", &self.scroll)),
            )
    }
}
