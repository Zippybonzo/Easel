//! The composer's GIF and sticker pickers. Picking one sends it as a message of its own.

use crate::rooms::Rooms;
use crate::words::gif_address;
use gpui_kit::base::input::{InputEvent, InputState, MoveDown, MoveLeft, MoveRight, MoveUp};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Div, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, Global, Hsla, InteractiveElement, IntoElement, ObjectFit,
    ParentElement, Pixels, Render, Role, ScrollHandle, SharedString, StatefulInteractiveElement,
    Styled, StyledImage, Subscription, Task, Window, div, img, prelude::FluentBuilder, px, rgb,
};
use phoenix_core::store;
use phoenix_model::Gif;
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Images, Skeleton, TextInput, icon, scrollbar, tooltip,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The message to send for what was picked.
pub(crate) struct Picked(pub String);

const WIDTH: Pixels = px(384.);
const HEIGHT: Pixels = px(460.);
const GAP: f32 = 6.;
const EDGE: f32 = 8.;
/// How wide each of the two columns is.
const COLUMN: f32 = (384. - EDGE * 2. - GAP) / 2.;
const FAVOURITES: &str = "chat-gif-favourites";
const MOST_FAVOURITES: usize = 48;
/// Trending GIFs from a moment ago draw at once when the picker opens again.
const KEPT: Duration = Duration::from_secs(5 * 60);

struct Trending {
    provider: Option<Arc<str>>,
    results: Vec<Gif>,
    next: Option<Arc<str>>,
    at: Instant,
}
impl Global for Trending {}

#[derive(Default, Serialize, Deserialize)]
struct Favourites(Vec<Gif>);

/// A GIF's place in the grid, in pixels from the top of everything.
#[derive(Clone)]
struct Tile {
    gif: Gif,
    column: usize,
    top: f32,
    height: f32,
}

struct Section {
    label: Option<&'static str>,
    top: f32,
    tiles: Vec<Tile>,
}

pub(crate) struct GifPicker {
    search: Entity<InputState>,
    query: String,
    provider: Option<Arc<str>>,
    results: Option<Vec<Gif>>,
    next: Option<Arc<str>>,
    loading: bool,
    error: Option<SharedString>,
    favourites: Vec<Gif>,
    sections: Vec<Section>,
    tall: f32,
    lit: Option<usize>,
    asking: Task<()>,
    scroll: ScrollHandle,
    _typing: Subscription,
}

impl EventEmitter<Picked> for GifPicker {}
impl EventEmitter<DismissEvent> for GifPicker {}
impl Focusable for GifPicker {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.search.focus_handle(cx)
    }
}

impl GifPicker {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search GIFs"));
        let typing = cx.subscribe(&search, |this, search, event, cx| match event {
            InputEvent::Change => {
                let query = search.read(cx).value().trim().to_string();
                this.lit = None;
                if query != this.query {
                    this.query = query;
                    this.start(Duration::from_millis(250), cx);
                }
            }
            InputEvent::PressEnter { .. } => {
                if let Some(tile) = this.lit.and_then(|ix| this.tiles().nth(ix)) {
                    let gif = tile.gif.clone();
                    this.pick(&gif, cx);
                }
            }
            _ => {}
        });
        let kept: Option<Favourites> = store(cx).read(cx).cache.read_json(FAVOURITES);
        let mut this = Self {
            search,
            query: String::new(),
            provider: None,
            results: None,
            next: None,
            loading: false,
            error: None,
            favourites: kept.unwrap_or_default().0,
            sections: Vec::new(),
            tall: 0.,
            lit: None,
            asking: Task::ready(()),
            scroll: ScrollHandle::new(),
            _typing: typing,
        };
        this.start(Duration::ZERO, cx);
        this
    }

    /// Asks for what's typed from the first page.
    fn start(&mut self, wait: Duration, cx: &mut Context<Self>) {
        self.scroll.set_offset(Default::default());
        if self.query.is_empty()
            && let Some(kept) = cx.try_global::<Trending>().filter(|t| t.at.elapsed() < KEPT)
        {
            self.provider = kept.provider.clone();
            self.results = Some(kept.results.clone());
            self.next = kept.next.clone();
            (self.loading, self.error) = (false, None);
            self.asking = Task::ready(());
            return self.place(cx);
        }
        self.results = None;
        self.next = None;
        self.load(wait, cx);
    }

    fn load(&mut self, wait: Duration, cx: &mut Context<Self>) {
        self.loading = true;
        self.error = None;
        let (query, next) = (self.query.clone(), self.next.clone());
        let client = store(cx).read(cx).client.clone();
        self.asking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(wait).await;
            let page = client.gifs(&query, next.as_deref()).await;
            let _ = this.update(cx, |this, cx| {
                this.loading = false;
                match page {
                    Ok(page) => {
                        this.provider = page.provider;
                        this.next = page.next;
                        let have = this.results.get_or_insert_default();
                        // Pages overlap when a provider's ranking moves between them.
                        for gif in page.results {
                            if !have.iter().any(|known| known.id == gif.id) {
                                have.push(gif);
                            }
                        }
                        if query.is_empty() && next.is_none() && this.provider.is_some() {
                            cx.set_global(Trending {
                                provider: this.provider.clone(),
                                results: have.clone(),
                                next: this.next.clone(),
                                at: Instant::now(),
                            });
                        }
                    }
                    Err(error) => this.error = Some(error.to_string().into()),
                }
                this.place(cx);
            });
        });
        self.place(cx);
    }

    /// Each GIF goes to the shorter column.
    fn place(&mut self, cx: &mut Context<Self>) {
        let mut top = EDGE;
        self.sections.clear();
        let mut add = |label: Option<&'static str>, gifs: &[Gif]| {
            let head = if label.is_some() { 24. } else { 0. };
            let start = top;
            let mut columns = [top + head; 2];
            let tiles = gifs.iter().map(|gif| {
                let column = (columns[1] < columns[0]) as usize;
                let height = (COLUMN * gif.height / gif.width.max(1.)).round().clamp(24., 600.);
                let tile = Tile { gif: gif.clone(), column, top: columns[column], height };
                columns[column] += height + GAP;
                tile
            });
            let tiles = tiles.collect();
            top = columns[0].max(columns[1]) + 2.;
            self.sections.push(Section { label, top: start, tiles });
        };
        let favourites = self.query.is_empty() && !self.favourites.is_empty();
        if favourites {
            add(Some("FAVOURITES"), &self.favourites);
        }
        if let Some(results) = self.results.as_ref().filter(|results| !results.is_empty()) {
            add(favourites.then_some("TRENDING"), results);
        }
        self.tall = top;
        cx.notify();
    }

    fn tiles(&self) -> impl Iterator<Item = &Tile> {
        self.sections.iter().flat_map(|section| &section.tiles)
    }

    fn pick(&mut self, gif: &Gif, cx: &mut Context<Self>) {
        let side = |length: f32| length.round().clamp(1., 10_000.) as u32;
        let body = format!("<gif:{}x{}:{}>", side(gif.width), side(gif.height), gif.url);
        cx.emit(Picked(body));
        cx.emit(DismissEvent);
    }

    fn star(&mut self, gif: &Gif, cx: &mut Context<Self>) {
        let known = self.favourites.len();
        self.favourites.retain(|have| have.url != gif.url);
        if self.favourites.len() == known {
            self.favourites.insert(0, gif.clone());
            self.favourites.truncate(MOST_FAVOURITES);
        }
        let cache = store(cx).read(cx).cache.clone();
        let kept = Favourites(self.favourites.clone());
        cx.background_spawn(async move { cache.write_json(FAVOURITES, &kept) }).detach();
        self.place(cx);
    }

    fn step(&mut self, (across, down): (i32, i32), cx: &mut Context<Self>) {
        // Left and right move the caret until a GIF is picked out.
        if self.lit.is_none() && down <= 0 {
            return;
        }
        cx.stop_propagation();
        let tiles: Vec<_> = self.tiles().cloned().collect();
        let Some(ix) = self.lit else {
            self.lit = (!tiles.is_empty()).then_some(0);
            return cx.notify();
        };
        let here = &tiles[ix];
        let middle = |tile: &Tile| tile.top + tile.height / 2.;
        let fits = |tile: &Tile| match (across, down) {
            (_, 1) => tile.column == here.column && tile.top > here.top,
            (_, -1) => tile.column == here.column && tile.top < here.top,
            (1, _) => tile.column > here.column,
            _ => tile.column < here.column,
        };
        let near = tiles.iter().enumerate().filter(|(_, tile)| fits(tile)).min_by(|a, b| {
            let far = |tile: &Tile| (middle(tile) - middle(here)).abs();
            far(a.1).total_cmp(&far(b.1))
        });
        match near {
            Some((next, tile)) => {
                self.lit = Some(next);
                let offset = self.scroll.offset();
                let (top, tall) =
                    (-f32::from(offset.y), f32::from(self.scroll.bounds().size.height));
                let to = if tile.top < top + EDGE {
                    tile.top - EDGE
                } else if tile.top + tile.height > top + tall - EDGE {
                    tile.top + tile.height - tall + EDGE
                } else {
                    top
                };
                self.scroll.set_offset(gpui_kit::point(offset.x, px(-to)));
            }
            None if down < 0 => self.lit = None,
            None => {}
        }
        cx.notify();
    }

    fn tile(
        &self,
        ix: usize,
        tile: &Tile,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let gif = &tile.gif;
        let small = if gif.preview.is_empty() { &gif.url } else { &gif.preview };
        let image = Images::get(&gif_address(small), window, cx);
        let theme = cx.theme();
        let lit = self.lit == Some(ix);
        let starred = self.favourites.iter().any(|have| have.url == gif.url);
        let group = SharedString::from(format!("gif-tile-{ix}"));
        let (picked, kept) = (gif.clone(), gif.clone());
        let label = if gif.title.is_empty() { "GIF".into() } else { gif.title.to_string() };
        div()
            .id(("gif", ix))
            .group(group.clone())
            .role(Role::ListBoxOption)
            .aria_label(label)
            .absolute()
            .top(px(tile.top))
            .left(px(EDGE + tile.column as f32 * (COLUMN + GAP)))
            .w(px(COLUMN))
            .h(px(tile.height))
            .rounded(px(6.))
            .bg(theme.bg_hover)
            .cursor_pointer()
            .children(image.map(|image| {
                img(image).id("image").size_full().rounded(px(6.)).object_fit(ObjectFit::Cover)
            }))
            .when(lit, |this| {
                let ring = div().absolute().inset(px(-2.)).rounded(px(8.));
                this.child(ring.border_2().border_color(theme.accent))
            })
            .on_mouse_move(cx.listener(move |this, _, _, cx| {
                if this.lit != Some(ix) {
                    this.lit = Some(ix);
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |this, _, _, cx| this.pick(&picked, cx)))
            .child(
                div()
                    .id("star")
                    .role(Role::Button)
                    .aria_label(if starred {
                        "Remove from favourites"
                    } else {
                        "Add to favourites"
                    })
                    .absolute()
                    .top(px(4.))
                    .right(px(4.))
                    .size(px(24.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .bg(Hsla::black().opacity(0.5))
                    .hover(|s| s.bg(Hsla::black().opacity(0.7)))
                    .when(!starred && !lit, |star| {
                        star.opacity(0.).group_hover(group, |s| s.opacity(1.))
                    })
                    .child(icon("Star").size(px(14.)).color(match starred {
                        true => rgb(0xf5c542).into(),
                        false => Hsla::white(),
                    }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.stop_propagation();
                        this.star(&kept, cx);
                    })),
            )
            .into_any_element()
    }

    fn grid(&self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        // Only the GIFs in view, and a little around it, are drawn: every one of them plays.
        let top = -f32::from(self.scroll.offset().y);
        let (from, to) = (top - 200., top + f32::from(HEIGHT) + 200.);
        let mut tiles = Vec::new();
        let mut heads = Vec::new();
        let faint = cx.theme().text_tertiary;
        let mut ix = 0;
        for section in &self.sections {
            heads.extend(section.label.map(|label| {
                div()
                    .absolute()
                    .top(px(section.top + 2.))
                    .left(px(EDGE + 2.))
                    .text_size(px(11.))
                    .line_height(px(16.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(faint)
                    .child(label)
            }));
            for tile in &section.tiles {
                if tile.top + tile.height >= from && tile.top <= to {
                    tiles.push(self.tile(ix, tile, window, cx));
                }
                ix += 1;
            }
        }
        div()
            .relative()
            .w_full()
            .h(px(self.tall))
            .children(heads)
            .children(tiles)
            .into_any_element()
    }
}

/// The words in an empty picker.
fn empty(cx: &App) -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .gap(px(6.))
        .px(px(16.))
        .py(px(40.))
        .text_center()
        .text_size(px(13.))
        .line_height(px(19.))
        .text_color(cx.theme().text_secondary)
}

fn strong(text: impl Into<SharedString>, cx: &App) -> Div {
    let ink = cx.theme().text_primary;
    div().font_weight(FontWeight::MEDIUM).text_color(ink).child(text.into())
}

impl Render for GifPicker {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // The next page is asked for before the end of this one shows.
        let left = self.tall + f32::from(self.scroll.offset().y) - f32::from(HEIGHT);
        if self.next.is_some() && !self.loading && self.error.is_none() && left < 400. {
            self.load(Duration::ZERO, cx);
        }
        let theme = cx.theme().clone();
        let grid = self.grid(window, cx);
        let nothing = self.tiles().next().is_none();
        let waiting = self.loading && self.results.as_ref().is_none_or(Vec::is_empty);
        let note = if let Some(error) = &self.error {
            let again = Button::new("again", "Try again").kind(ButtonKind::Ghost).small();
            let again = again.on_click(cx.listener(|this, _, _, cx| this.load(Duration::ZERO, cx)));
            Some(empty(cx).child(error.clone()).child(again))
        } else if waiting || !nothing {
            None
        } else if self.provider.is_none() {
            let how = "A server admin can turn it on by setting GIPHY_API_KEY or TENOR_API_KEY.";
            Some(empty(cx).child(strong("GIF search isn’t set up", cx)).child(how))
        } else if self.query.is_empty() {
            Some(empty(cx).child("Nothing here yet"))
        } else {
            Some(empty(cx).child(format!("No GIFs for “{}”", self.query)))
        };
        let skeleton = waiting.then(|| {
            let column = |heights: [f32; 3], at: usize| {
                let bones = heights.into_iter().enumerate().map(move |(i, height)| {
                    Skeleton::new(("gif-bone", at * 3 + i), px(COLUMN), px(height))
                });
                div().flex().flex_col().gap(px(GAP)).children(bones)
            };
            div()
                .flex()
                .gap(px(GAP))
                .px(px(EDGE))
                .pb(px(EDGE))
                .child(column([90., 110., 120.], 0))
                .child(column([130., 80., 100.], 1))
        });
        let by = match self.provider.as_deref() {
            Some("giphy") => Some("Powered by GIPHY"),
            Some(_) => Some("Via Tenor"),
            None => None,
        };
        div()
            .w(WIDTH)
            .h(HEIGHT)
            .flex()
            .flex_col()
            .capture_action(cx.listener(|this, _: &MoveDown, _, cx| this.step((0, 1), cx)))
            .capture_action(cx.listener(|this, _: &MoveUp, _, cx| this.step((0, -1), cx)))
            .capture_action(cx.listener(|this, _: &MoveLeft, _, cx| this.step((-1, 0), cx)))
            .capture_action(cx.listener(|this, _: &MoveRight, _, cx| this.step((1, 0), cx)))
            .child(
                div()
                    .p(px(8.))
                    .border_b_1()
                    .border_color(theme.border)
                    .child(TextInput::new(&self.search).icon("Search").clearable()),
            )
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .child(
                        div()
                            .id("gif-grid")
                            .role(Role::ListBox)
                            .aria_label("GIFs")
                            .size_full()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .child(grid)
                            .children(skeleton)
                            .children(note),
                    )
                    .child(scrollbar("gif-scrollbar", &self.scroll)),
            )
            .children(by.map(|by| {
                div()
                    .px(px(10.))
                    .py(px(6.))
                    .border_t_1()
                    .border_color(theme.border)
                    .text_right()
                    .text_size(px(11.))
                    .line_height(px(16.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(theme.text_tertiary)
                    .child(by)
            }))
    }
}

// ----- Stickers -----------------------------------------------------------------------------------

pub(crate) struct StickerPicker {
    rooms: Entity<Rooms>,
    search: Entity<InputState>,
    focus: FocusHandle,
    scroll: ScrollHandle,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<Picked> for StickerPicker {}
impl EventEmitter<DismissEvent> for StickerPicker {}
impl Focusable for StickerPicker {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl StickerPicker {
    pub fn new(rooms: Entity<Rooms>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        rooms.update(cx, |rooms, cx| rooms.load_stickers(cx));
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search stickers"));
        let many = rooms.read(cx).stickers.as_ref().is_some_and(|list| list.len() > 6);
        let subscriptions = [
            cx.subscribe(&search, |_, _, event, cx| {
                if matches!(event, InputEvent::Change) {
                    cx.notify();
                }
            }),
            cx.observe(&rooms, |_, _, cx| cx.notify()),
        ];
        let focus = if many { search.focus_handle(cx) } else { cx.focus_handle() };
        Self { rooms, search, focus, scroll: ScrollHandle::new(), _subscriptions: subscriptions }
    }
}

impl Render for StickerPicker {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let all = self.rooms.read(cx).stickers.clone();
        let typed = self.search.read(cx).value().trim().to_lowercase();
        let many = all.as_ref().is_some_and(|all| all.len() > 6);
        let shown: Vec<_> = all
            .iter()
            .flatten()
            .filter(|sticker| sticker.name.to_lowercase().contains(&typed))
            .cloned()
            .collect();
        let note = shown.is_empty().then(|| match &all {
            None => empty(cx).child("Loading stickers…"),
            Some(_) if !typed.is_empty() => empty(cx).child(format!("No stickers for “{typed}”")),
            Some(_) => empty(cx)
                .child(strong("No stickers yet", cx))
                .child("Add some in Settings, under Stickers."),
        });
        let tiles: Vec<_> = shown
            .into_iter()
            .enumerate()
            .map(|(ix, sticker)| {
                let address = format!("/api/files/{}?v=thumb", sticker.file_id).into();
                let image = Images::get(&address, window, cx);
                let wash = theme.bg_hover;
                let body = format!("<sticker:{}>", sticker.file_id);
                div()
                    .id(("sticker", ix))
                    .role(Role::Button)
                    .aria_label(sticker.name.to_string())
                    .size(px(104.))
                    .p(px(8.))
                    .rounded(px(8.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(wash))
                    .tooltip(tooltip(sticker.name.to_string()))
                    .children(image.map(|image| {
                        img(image).id("image").size_full().object_fit(ObjectFit::Contain)
                    }))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(Picked(body.clone()));
                        cx.emit(DismissEvent);
                    }))
            })
            .collect();
        let none = all.as_ref().is_some_and(|all| all.is_empty());
        div()
            .track_focus(&self.focus)
            .w(px(336.))
            .when(!none, |this| this.h(px(380.)))
            .flex()
            .flex_col()
            .when(many, |this| {
                this.child(
                    div()
                        .p(px(8.))
                        .border_b_1()
                        .border_color(theme.border)
                        .child(TextInput::new(&self.search).icon("Search").clearable()),
                )
            })
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .child(
                        div()
                            .id("sticker-grid")
                            .size_full()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .p(px(8.))
                            .child(div().flex().flex_wrap().gap(px(4.)).children(tiles))
                            .children(note),
                    )
                    .child(scrollbar("sticker-scrollbar", &self.scroll)),
            )
    }
}
