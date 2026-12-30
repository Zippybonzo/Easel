//! A database's page: its cover, icon and title, its views as tabs, the tools beside them, and
//! whichever view is open underneath.

use crate::data::{Data, DataEvent, Phase};
use crate::grid::Grid;
use crate::kind::{LAYOUTS, layout_icon, layout_name, view_icon};
use crate::prompt;
use crate::tiles::Seen;
use crate::{board::Board, cards::Naming, gallery::Gallery, list::Listing};
use gpui_kit::base::{
    Scrollbar,
    input::{Input, InputEvent, InputState},
};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, Entity, FocusHandle, Focusable, FontWeight,
    Hsla, InteractiveElement, IntoElement, MouseButton, ParentElement, Pixels, Render, Role,
    ScrollHandle, SharedString, Size, StatefulInteractiveElement, Styled, Subscription, Task,
    Window, container_query, div, point, prelude::FluentBuilder, px,
};
use phoenix_core::{Route, StoreEvent, go, open_in_browser, store};
use phoenix_model::database::{Id, View};
use phoenix_ui::{
    ActiveTheme, Button, Confirm, EmptyState, HEADING, IconButton, MarksSpot, Menu, SANS, Skeleton,
    Spinner, Spot, TextInput, Toast, icon, scrollbar,
};
use serde_json::{Map, json};
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

/// The page's own bar lies over the top of the screen.
pub const BAR: f32 = 45.;
/// Room under the last row, so it isn't stuck to the window's edge.
const BELOW: f32 = 120.;

/// Draws what goes above the title: the cover and the page's icon.
pub type Head = Rc<dyn Fn(&mut Window, &mut App) -> AnyElement>;

/// What opens something, so it can hang off it.
#[derive(Default)]
pub struct Spots {
    pub filter: Spot,
    pub sort: Spot,
    pub settings: Spot,
    pub new: Spot,
    pub add_view: Spot,
    pub more_views: Spot,
    pub tabs: HashMap<Id, Spot>,
    pub columns: HashMap<Id, Spot>,
    pub totals: HashMap<Id, Spot>,
    pub add_property: Spot,
}

pub struct Surface {
    pub data: Entity<Data>,
    pub head: Head,
    title: Entity<InputState>,
    search: Entity<InputState>,
    searching: bool,
    pub scroll: ScrollHandle,
    pub across: ScrollHandle,
    pub focus: FocusHandle,
    pub spots: Spots,
    pub grid: Grid,
    pub board: Board,
    pub naming: Option<Naming>,
    pub list: Listing,
    pub gallery: Gallery,
    /// The month or week a calendar is turned to. `None` is today's.
    pub calendar_at: Option<jiff::civil::Date>,
    /// So more rows aren't asked for on every frame.
    more: Option<Task<()>>,
    /// The view on screen and its layout, to start afresh when either changes.
    seen: Option<(Id, Id)>,
    side: f32,
    _subscriptions: Vec<Subscription>,
}

impl Focusable for Surface {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Surface {
    pub fn new(id: Id, head: Head, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let data = Data::open(id.clone(), cx);
        let title = cx.new(|cx| InputState::new(window, cx).placeholder("Untitled"));
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Type to search…"));
        let subscriptions = vec![
            cx.observe_in(&data, window, |this, _, window, cx| {
                this.follow_title(window, cx);
                if this.seen != this.drawn_view(cx) {
                    this.view_changed(cx);
                }
                cx.notify();
            }),
            cx.subscribe(&data, |_, _, event, cx| match event {
                DataEvent::Trouble(words) => Toast::new(words.clone()).error().show(cx),
            }),
            cx.subscribe_in(&title, window, |this, title, event, window, cx| match event {
                InputEvent::Change => {
                    let (id, text) = (this.data.read(cx).id.clone(), title.read(cx).value());
                    store(cx).update(cx, |store, cx| store.rename_page(&id, &text, cx));
                }
                InputEvent::PressEnter { .. } => window.focus(&this.focus, cx),
                _ => {}
            }),
            cx.subscribe_in(&search, window, |this, search, event, window, cx| match event {
                InputEvent::Change => {
                    let text = search.read(cx).value();
                    this.data.update(cx, |data, cx| data.set_search(text, cx));
                }
                InputEvent::PressEnter { .. } => window.focus(&this.focus, cx),
                InputEvent::Blur if search.read(cx).value().is_empty() => {
                    this.searching = false;
                    cx.notify();
                }
                _ => {}
            }),
            cx.subscribe_in(&store(cx), window, move |this, _, event, window, cx| match event {
                StoreEvent::PageChanged(changed) if *changed == id => {
                    this.follow_title(window, cx);
                    cx.notify();
                }
                _ => {}
            }),
        ];
        let mut this = Self {
            data,
            head,
            title,
            search,
            searching: false,
            scroll: ScrollHandle::new(),
            across: ScrollHandle::new(),
            focus: cx.focus_handle(),
            spots: Spots::default(),
            grid: Grid::default(),
            board: Board::default(),
            naming: None,
            list: Listing::default(),
            gallery: Gallery::default(),
            calendar_at: None,
            more: None,
            seen: None,
            side: 96.,
            _subscriptions: subscriptions,
        };
        this.follow_title(window, cx);
        this
    }

    /// The title from the server, unless someone's in the middle of typing it.
    fn follow_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.title.focus_handle(cx).is_focused(window) {
            return;
        }
        let data = self.data.read(cx);
        let known = store(cx).read(cx).page(&data.id).map(|open| open.page.title.clone());
        let title = known.unwrap_or_else(|| data.database.title.clone());
        if self.title.read(cx).value().as_ref() != title.as_ref() {
            self.title.update(cx, |state, cx| {
                state.set_value(SharedString::from(title), window, cx);
            });
        }
    }

    pub fn shown(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| data.show(on, cx));
        if on {
            window.focus(&self.focus, cx);
        }
    }

    fn drawn_view(&self, cx: &App) -> Option<(Id, Id)> {
        self.data.read(cx).view().map(|view| (view.id.clone(), view.layout.clone()))
    }

    pub fn view_changed(&mut self, cx: &mut Context<Self>) {
        self.seen = self.drawn_view(cx);
        self.grid.forget();
        self.board = Board::default();
        self.list = Listing::default();
        self.gallery = Gallery::default();
        self.calendar_at = None;
        self.naming = None;
        self.across = ScrollHandle::new();
        cx.notify();
    }

    fn go_to_view(&mut self, id: &Id, window: &mut Window, cx: &mut Context<Self>) {
        self.finish_edit(window, cx);
        if self.searching {
            self.searching = false;
            self.search.update(cx, |search, cx| search.set_value("", window, cx));
        }
        self.data.update(cx, |data, cx| data.go_to_view(id, cx));
        self.view_changed(cx);
    }

    pub fn open_row(&self, id: &Id, cx: &mut Context<Self>) {
        // A row the server's still making has no page yet.
        if !self.data.read(cx).is_creating(id) {
            go(Route::Page(id.clone()), cx);
        }
    }

    /// Adds a row where this view would put it, ready to be named.
    pub fn new_row(&mut self, group: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        self.finish_edit(window, cx);
        let first = group.is_none();
        let layout = self.data.read(cx).view().map(|v| v.layout.clone()).unwrap_or_default();
        let index = (first && layout.as_ref() == "table").then_some(0);
        self.new_row_at(group, index, Map::new(), window, cx);
    }

    pub fn new_row_at(
        &mut self,
        group: Option<&str>,
        index: Option<usize>,
        mut values: Map<String, serde_json::Value>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // So it doesn't vanish from a filtered view the moment it's made.
        let data = self.data.read(cx);
        let filter = data.view().and_then(|view| view.filter.as_ref());
        for (id, value) in crate::filters::values_for(filter, data, crate::rules::me(cx).as_deref())
        {
            values.entry(id).or_insert(value);
        }
        let id = self.data.update(cx, |data, cx| data.add_row(values, group, index, "", cx));
        let layout = self.data.read(cx).view().map(|v| v.layout.clone()).unwrap_or_default();
        match layout.as_ref() {
            "table" => self.edit_title(&id, window, cx),
            "board" | "gallery" | "list" => self.name_in_place(&id, window, cx),
            "calendar" => {
                let data = self.data.clone();
                prompt::name_row(&data, &id, window, cx);
            }
            _ => {}
        }
    }

    /// Fetches the next rows once the end of these, at `y`, is nearly in sight.
    pub fn want_more(
        &mut self,
        group: Option<&Arc<str>>,
        y: f32,
        seen: Seen,
        cx: &mut Context<Self>,
    ) {
        let data = self.data.read(cx);
        let busy = group.map_or(data.busy, |group| data.is_paging(group));
        if busy || y > seen.bottom + 240. || data.query_trouble.is_some() {
            return;
        }
        let (data, group) = (self.data.clone(), group.cloned());
        self.more = Some(cx.spawn(async move |_, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(1)).await;
            data.update(cx, |data, cx| match group {
                Some(group) => data.load_more_in(&group, cx),
                None => data.load_more(cx),
            });
        }));
    }

    /// Holding something near an edge scrolls that way.
    fn scroll_at_edges(&mut self, window: &Window, cx: &mut Context<Self>) {
        const NEAR: f32 = 56.;
        if !cx.has_active_drag() {
            return;
        }
        let at = window.mouse_position();
        let push = |at: Pixels, from: Pixels, to: Pixels| {
            let (before, after) = (f32::from(at - from), f32::from(to - at));
            if before < NEAR {
                (NEAR - before.max(0.)) / 4.
            } else if after < NEAR {
                -(NEAR - after.max(0.)) / 4.
            } else {
                0.
            }
        };
        let page = self.scroll.bounds();
        let across = self.across.bounds();
        let down = push(at.y, page.top() + px(BAR), page.bottom());
        let over = push(at.x, across.left(), across.right());
        let mut moved = false;
        for (handle, by_x, by_y) in [(&self.scroll, 0., down), (&self.across, over, 0.)] {
            let (offset, most) = (handle.offset(), handle.max_offset());
            let to = point(
                (offset.x + px(by_x)).clamp(-most.x, px(0.)),
                (offset.y + px(by_y)).clamp(-most.y, px(0.)),
            );
            if to != offset {
                handle.set_offset(to);
                moved = true;
            }
        }
        if moved {
            cx.notify();
            window.request_animation_frame();
        }
    }

    // ----- the page ---------------------------------------------------------------------------

    fn page(
        &mut self,
        room: Size<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let width = f32::from(room.width);
        let side = if width < 700. { 40. } else { 96. };
        let column = (width - side * 2.).max(200.);
        self.side = side;
        self.scroll_at_edges(window, cx);
        let head = self.head.clone();
        let theme = cx.theme();
        let ink = theme.text_primary;
        let can_edit = self.data.read(cx).can_edit();
        let title = div()
            .px(px(side))
            .text_size(px(40.))
            .line_height(px(48.))
            .font_family(HEADING)
            .font_weight(FontWeight::BOLD)
            .text_color(ink)
            .child(if can_edit {
                Input::new(&self.title).into_any_element()
            } else {
                div().truncate().child(self.title.read(cx).value()).into_any_element()
            });
        let body = self.body(side, column, f32::from(room.height), window, cx);
        let bar = match self.selection_bar(cx) {
            Some(bar) => bar,
            None => self.toolbar(column, window, cx).into_any_element(),
        };
        div()
            .id("database")
            .size_full()
            .overflow_y_scroll()
            .restrict_scroll_to_axis()
            .track_scroll(&self.scroll)
            .text_size(px(14.))
            .line_height(px(21.))
            .text_color(ink)
            .child(div().flex_none().child(head(window, cx)))
            .child(title.pt(px(4.)))
            .child(div().px(px(side)).pt(px(10.)).child(bar))
            .child(div().pt(px(15.)).child(body))
            .child(div().h(px(BELOW)))
            .into_any_element()
    }

    fn body(
        &mut self,
        side: f32,
        column: f32,
        height: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let inset = |element: AnyElement| div().px(px(side)).child(element).into_any_element();
        let data = self.data.read(cx);
        let layout = data.view().map(|v| v.layout.clone()).unwrap_or_default();
        let trouble = match (&data.phase, &data.query_trouble) {
            (Phase::Failed(words), _) | (_, Some(words)) => Some(words.clone()),
            _ => None,
        };
        if let Some(words) = trouble {
            let retry =
                Button::new("retry", "Try again").on_click(cx.listener(|this, _, _, cx| {
                    this.data.update(cx, |data, cx| data.load(cx));
                }));
            let state = EmptyState::new("This view couldn’t be loaded")
                .icon("AlertTriangle")
                .description(words)
                .action(retry);
            return inset(state.into_any_element());
        }
        let ready = data.phase == Phase::Ready;
        let waiting = !ready
            || match layout.as_ref() {
                "chart" => data.chart.is_none() && data.busy,
                layout => LAYOUTS.contains(&layout) && data.rows.is_none(),
            };
        if waiting && layout.as_ref() != "calendar" {
            return inset(skeleton(&layout, cx));
        }
        match layout.as_ref() {
            "table" => self.table(side, column, window, cx),
            "board" => self.board(side, column, height, window, cx),
            "list" => inset(self.list(column, window, cx)),
            "gallery" => inset(self.gallery(column, window, cx)),
            "calendar" => inset(self.calendar(column, window, cx)),
            "chart" => inset(self.chart(column, window, cx)),
            other => {
                let id = data.id.clone();
                let state =
                    EmptyState::new(format!("{} views aren’t in Phoenix yet", layout_name(other)))
                        .icon(layout_icon(other))
                        .description("This one works as usual in your browser.")
                        .action(Button::new("browser", "Open in browser").on_click(
                            move |_, _, cx| open_in_browser(&Route::Page(id.clone()), cx),
                        ));
                inset(state.into_any_element())
            }
        }
    }

    // ----- tabs and tools -----------------------------------------------------------------------

    fn toolbar(
        &mut self,
        column: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let data = self.data.read(cx);
        let mut views: Vec<View> = data.database.views.clone();
        views.sort_by(|a, b| a.sort_index.total_cmp(&b.sort_index));
        let (current, can_shape) = (data.view_id.clone(), data.can_shape());
        let (busy, can_edit) = (data.busy && data.rows.is_some(), data.can_edit());
        let view = data.view().cloned().unwrap_or_default();
        let filters = view.filter.as_ref().map_or(0, crate::filters::count);
        let sorts = view.sorts.len();

        // As many tabs as fit; the rest are behind "2 more", with the open one always shown.
        let tools = if self.searching { 330. } else { 235. };
        let room = (column - tools).max(140.);
        let font = gpui_kit::Font { weight: FontWeight::MEDIUM, ..gpui_kit::font(SANS) };
        let widths: Vec<f32> = views
            .iter()
            .map(|view| {
                let name = tab_name(view);
                let run = gpui_kit::TextRun {
                    len: name.len(),
                    font: font.clone(),
                    color: Hsla::default(),
                    background_color: None,
                    underline: None,
                    strikethrough: None,
                };
                let line = window.text_system().shape_line(name, px(14.), &[run], None);
                f32::from(line.width()).min(220.) + 24. + 16. + 6.
            })
            .collect();
        let active = views.iter().position(|v| v.id == current).unwrap_or(0);
        let shown = fitting(&widths, room, active);
        let hidden = views.len() - shown.len();

        let theme = cx.theme();
        let (dim, faint, ink) = (theme.text_secondary, theme.text_tertiary, theme.text_primary);
        let (wash, lit) = (theme.bg_hover, theme.bg_active);
        let accent = theme.accent_text;
        let mut tabs = Vec::new();
        for ix in &shown {
            let view = &views[*ix];
            let on = view.id == current;
            let spot = self.spots.tabs.entry(view.id.clone()).or_default().clone();
            let (id, other) = (view.id.clone(), view.id.clone());
            let menu_spot = spot.clone();
            tabs.push(
                div()
                    .id(SharedString::from(format!("view-{}", view.id)))
                    .role(Role::Tab)
                    .aria_label(tab_name(view))
                    .aria_selected(on)
                    .h(px(32.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .px(px(12.))
                    .rounded_full()
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .text_color(if on { ink } else { dim })
                    .when(on, |this| this.bg(wash))
                    .hover(move |style| style.bg(if on { lit } else { wash }))
                    .spot(&spot)
                    .child(view_icon(view, px(16.), if on { ink } else { dim }))
                    .child(div().max_w(px(220.)).truncate().child(tab_name(view)))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        if on {
                            this.view_menu(&id, &menu_spot, window, cx);
                        } else {
                            this.go_to_view(&id, window, cx);
                        }
                    }))
                    .on_mouse_down(
                        MouseButton::Right,
                        cx.listener(move |this, _, window, cx| {
                            this.view_menu(&other, &spot, window, cx);
                        }),
                    )
                    .into_any_element(),
            );
        }
        if hidden > 0 {
            let spot = self.spots.more_views.clone();
            tabs.push(
                div()
                    .id("more-views")
                    .role(Role::Button)
                    .h(px(32.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .px(px(12.))
                    .rounded_full()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(dim)
                    .cursor_pointer()
                    .hover(move |style| style.bg(wash))
                    .spot(&spot)
                    .child(SharedString::from(format!("{hidden} more")))
                    .child(icon("ChevronDown").size(px(14.)).color(faint))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.more_views_menu(&spot, window, cx);
                    }))
                    .into_any_element(),
            );
        }
        if can_shape {
            let spot = self.spots.add_view.clone();
            tabs.push(
                IconButton::new("add-view", "Plus", "Add a view")
                    .size(px(28.), px(16.))
                    .color(faint)
                    .spot(&spot)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.add_view_menu(&spot, window, cx);
                    }))
                    .into_any_element(),
            );
        }

        let counted = |count: usize| {
            (count > 0).then(|| {
                div()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(accent)
                    .child(count.to_string())
            })
        };
        let tool = |id: &'static str, name: &'static str, label: &'static str, on: bool| {
            IconButton::new(id, name, label).size(px(28.), px(16.)).color(if on {
                accent
            } else {
                faint
            })
        };
        let searchable = !matches!(view.layout.as_ref(), "chart" | "form" | "dashboard");
        let search_text = !self.search.read(cx).value().is_empty();
        let tools = div()
            .flex_none()
            .flex()
            .items_center()
            .gap(px(2.))
            .when(busy, |this| {
                this.child(div().px(px(6.)).child(Spinner::new(px(14.)).color(faint)))
            })
            .child(
                div()
                    .flex()
                    .items_center()
                    .child(
                        tool("filter", "ListFilter", "Filter", filters > 0)
                            .spot(&self.spots.filter)
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.open_filters(window, cx);
                            })),
                    )
                    .children(counted(filters)),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .child(
                        tool("sort", "ArrowDownUp", "Sort", sorts > 0)
                            .spot(&self.spots.sort)
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.open_sorts(window, cx);
                            })),
                    )
                    .children(counted(sorts)),
            )
            .when(searchable && !self.searching, |this| {
                this.child(tool("search", "Search", "Search", search_text).on_click(cx.listener(
                    |this, _, window, cx| {
                        this.searching = true;
                        this.search.update(cx, |search, cx| search.focus(window, cx));
                        cx.notify();
                    },
                )))
            })
            .when(searchable && self.searching, |this| {
                this.child(
                    div()
                        .w(px(170.))
                        .on_key_down(cx.listener(
                            |this, event: &gpui_kit::KeyDownEvent, window, cx| {
                                if event.keystroke.key == "escape" {
                                    this.searching = false;
                                    this.search.update(cx, |s, cx| s.set_value("", window, cx));
                                    window.focus(&this.focus, cx);
                                    cx.stop_propagation();
                                    cx.notify();
                                }
                            },
                        ))
                        .child(
                            TextInput::new(&self.search).icon("Search").clearable().height(px(28.)),
                        ),
                )
            })
            .child(
                tool("settings", "SlidersHorizontal", "View settings", false)
                    .spot(&self.spots.settings)
                    .on_click(cx.listener(|this, _, window, cx| this.settings_menu(window, cx))),
            )
            .when(can_edit, |this| this.child(self.new_button(cx)));

        let chips = self.filter_chips(cx);
        div()
            .child(
                div()
                    .h(px(32.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        div()
                            .id("views")
                            .role(Role::TabList)
                            .min_w_0()
                            .flex_1()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .overflow_hidden()
                            .children(tabs),
                    )
                    .child(tools),
            )
            .children(chips)
    }

    fn new_button(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (fill, lit) = (theme.accent_fill, theme.accent_fill_hover);
        let white = Hsla::white();
        let spot = self.spots.new.clone();
        div()
            .ml(px(4.))
            .h(px(28.))
            .flex_none()
            .flex()
            .items_center()
            .rounded(px(6.))
            .bg(fill)
            .text_color(white)
            .spot(&spot)
            .child(
                div()
                    .id("new-row")
                    .role(Role::Button)
                    .aria_label("New")
                    .h_full()
                    .flex()
                    .items_center()
                    .px(px(10.))
                    .rounded_l(px(6.))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .hover(move |style| style.bg(lit))
                    .child("New")
                    .on_click(cx.listener(|this, _, window, cx| this.new_row(None, window, cx))),
            )
            .child(div().w(px(1.)).h(px(20.)).bg(white.opacity(0.25)))
            .child(
                div()
                    .id("new-from")
                    .role(Role::Button)
                    .aria_label("New from template")
                    .h_full()
                    .w(px(24.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_r(px(6.))
                    .cursor_pointer()
                    .hover(move |style| style.bg(lit))
                    .child(icon("ChevronDown").size(px(14.)).color(white))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.template_menu(&spot, window, cx);
                    })),
            )
    }

    fn view_menu(&mut self, id: &Id, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(view) = data.database.views.iter().find(|v| v.id == *id).cloned() else {
            return;
        };
        let can = data.can_edit() && !data.database.locked;
        let many = data.database.views.len() > 1;
        let link = self.link_to(Some(id), cx);
        let (surface, place) = (cx.entity(), spot.clone());
        let id = id.clone();
        Menu::show(spot, window, cx, move |menu| {
            let copy = move |_: &mut Window, cx: &mut App| {
                cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(link.clone()));
                Toast::new("Link copied").show(cx);
            };
            menu.when(can && !view.locked, |menu| {
                let (rename, layout) = (surface.clone(), surface.clone());
                let (name, chosen) = (view.name.clone(), view.layout.clone());
                let (rename_id, layout_id) = (id.clone(), id.clone());
                menu.item("Pencil", "Rename", move |window, cx| {
                    let (data, id) = (rename.read(cx).data.clone(), rename_id.clone());
                    prompt::text(
                        &place,
                        "View name",
                        SharedString::from(name.clone()),
                        window,
                        cx,
                        move |text, _, cx| {
                            data.update(cx, |data, cx| {
                                data.change_a_view(&id, json!({ "name": text }), cx);
                            });
                        },
                    );
                })
                .submenu("LayoutGrid", "Layout", move |menu| {
                    LAYOUTS.iter().fold(menu, |menu, layout_name_| {
                        let (surface, id) = (layout.clone(), layout_id.clone());
                        menu.item(layout_icon(layout_name_), layout_name(layout_name_), {
                            move |_, cx| {
                                surface.update(cx, |this, cx| {
                                    this.data.update(cx, |data, cx| {
                                        data.change_a_view(
                                            &id,
                                            json!({ "layout": layout_name_ }),
                                            cx,
                                        );
                                    });
                                    this.view_changed(cx);
                                });
                            }
                        })
                        .checked(chosen.as_ref() == *layout_name_)
                    })
                })
            })
            .item("Link", "Copy link to view", copy)
            .when(can, |menu| {
                let (lock, duplicate) = (surface.clone(), surface.clone());
                let (lock_id, copy_id, locked) = (id.clone(), id.clone(), view.locked);
                menu.item("Copy", "Duplicate view", move |_, cx| {
                    let data = duplicate.read(cx).data.clone();
                    let path = format!("/api/views/{copy_id}/duplicate");
                    data.update(cx, |data, cx| {
                        let what = "Couldn’t duplicate the view";
                        data.change(reqwest::Method::POST, &path, &json!({}), what, cx);
                    });
                })
                .item(
                    "Lock",
                    if locked { "Unlock view" } else { "Lock view" },
                    move |_, cx| {
                        let data = lock.read(cx).data.clone();
                        data.update(cx, |data, cx| {
                            data.change_a_view(&lock_id, json!({ "locked": !locked }), cx);
                        });
                    },
                )
            })
            .when(can && many && !view.locked, |menu| {
                let (surface, id, name) = (surface.clone(), id.clone(), view.name.clone());
                menu.rule()
                    .item("Trash2", "Delete view", move |window, cx| {
                        let (surface, id) = (surface.clone(), id.clone());
                        Confirm::new(format!("Delete the view “{name}”?"))
                            .detail(
                                "It is removed for everyone. The pages in the database stay as \
                                 they are.",
                            )
                            .action("Delete view")
                            .ask(window, cx, move |_, cx| {
                                surface.update(cx, |this, cx| {
                                    this.data.update(cx, |data, cx| data.delete_view(&id, cx));
                                    this.view_changed(cx);
                                });
                            });
                    })
                    .danger()
            })
        });
    }

    pub fn link_to(&self, view: Option<&Id>, cx: &App) -> String {
        let id = &self.data.read(cx).id;
        let path = view.map_or_else(|| format!("/{id}"), |view| format!("/{id}/v/{view}"));
        store(cx).read(cx).client.url(&path).to_string()
    }

    fn more_views_menu(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let mut views = data.database.views.clone();
        views.sort_by(|a, b| a.sort_index.total_cmp(&b.sort_index));
        let (current, surface) = (data.view_id.clone(), cx.entity());
        Menu::show(spot, window, cx, move |menu| {
            views.iter().fold(menu.width(px(240.)), |menu, view| {
                let (surface, id) = (surface.clone(), view.id.clone());
                menu.item(layout_icon(&view.layout), tab_name(view), move |window, cx| {
                    surface.update(cx, |this, cx| this.go_to_view(&id, window, cx));
                })
                .checked(view.id == current)
            })
        });
    }

    fn add_view_menu(&mut self, spot: &Spot, window: &mut Window, cx: &mut Context<Self>) {
        let surface = cx.entity();
        Menu::show(spot, window, cx, move |menu| {
            LAYOUTS.iter().fold(menu.label("Add a view").width(px(200.)), |menu, layout| {
                let surface = surface.clone();
                menu.item(layout_icon(layout), layout_name(layout), move |_, cx| {
                    surface.update(cx, |this, cx| {
                        this.data.update(cx, |data, cx| data.add_view(layout, cx));
                        this.view_changed(cx);
                    });
                })
            })
        });
    }
}

fn tab_name(view: &View) -> SharedString {
    if view.name.is_empty() { "Untitled".into() } else { SharedString::from(view.name.clone()) }
}

/// Which tabs fit, always with the open one, and with room for "2 more" when some don't.
fn fitting(widths: &[f32], room: f32, active: usize) -> Vec<usize> {
    const GAP: f32 = 4.;
    const MORE: f32 = 92.;
    const ADD: f32 = 32.;
    let total: f32 = widths.iter().map(|w| w + GAP).sum();
    if total + ADD <= room {
        return (0..widths.len()).collect();
    }
    let active_width = widths.get(active).map_or(0., |w| w + GAP);
    let mut left = room - MORE - ADD - active_width;
    let mut shown = Vec::new();
    for (ix, width) in widths.iter().enumerate() {
        if ix == active {
            continue;
        }
        if left < width + GAP {
            break;
        }
        left -= width + GAP;
        shown.push(ix);
    }
    if active < widths.len() {
        shown.push(active);
        shown.sort_unstable();
    }
    shown
}

fn skeleton(layout: &str, cx: &App) -> AnyElement {
    let edge = cx.theme().border;
    if matches!(layout, "board" | "gallery") {
        return div()
            .flex()
            .gap(px(16.))
            .children((0..3).map(|ix| {
                div().flex_1().flex().flex_col().gap(px(8.)).children(
                    (0..3).map(move |row| Skeleton::new(ix * 10 + row, px(400.), px(88.))),
                )
            }))
            .into_any_element();
    }
    div()
        .border_t_1()
        .border_color(edge)
        .children((0..8usize).map(|ix| {
            div()
                .h(px(33.))
                .flex()
                .items_center()
                .gap(px(40.))
                .px(px(8.))
                .border_b_1()
                .border_color(edge)
                .child(Skeleton::new(ix * 3, px(190. - (ix % 3) as f32 * 30.), px(12.)))
                .child(Skeleton::new(ix * 3 + 1, px(70.), px(12.)))
                .child(Skeleton::new(ix * 3 + 2, px(110.), px(12.)))
        }))
        .into_any_element()
}

impl Render for Surface {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = div().size_full().relative().bg(cx.theme().bg_primary);
        if self.data.read(cx).phase == Phase::Gone {
            return root.child(
                div().size_full().flex().items_center().child(
                    EmptyState::new("This database isn’t available").icon("Lock").description(
                        "It may have been deleted, or it’s no longer shared with you.",
                    ),
                ),
            );
        }
        let surface = cx.entity();
        root.child(
            div()
                .size_full()
                .track_focus(&self.focus)
                .on_key_down(cx.listener(Self::on_key))
                .child(container_query(move |size, window, cx| {
                    surface.update(cx, |this, cx| this.page(size, window, cx))
                })),
        )
        .child(scrollbar("database-scrollbar", &self.scroll))
        .child(
            div()
                .absolute()
                .left(px(self.side))
                .right(px(self.side))
                .bottom_0()
                .h(px(16.))
                .child(Scrollbar::horizontal(&self.across).id("across-scrollbar")),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_open_tab_always_shows() {
        let widths = [100., 100., 100., 100.];
        assert_eq!(fitting(&widths, 500., 3), [0, 1, 2, 3]);
        assert_eq!(fitting(&widths, 360., 3), [0, 3]);
        assert_eq!(fitting(&widths, 100., 2), [2]);
        assert!(fitting(&[], 100., 0).is_empty());
    }
}
