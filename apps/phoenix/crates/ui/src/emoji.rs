//! The emoji picker, the emoji a workspace added, and how one emoji is drawn anywhere.

use crate::icon_picker::PickerMemory;
use crate::{ActiveTheme, Icon, Images, TextInput, scrollbar, tooltip};
use gpui_kit::base::input::{
    InputEvent, InputState, MoveDown, MoveLeft, MovePageDown, MovePageUp, MoveRight, MoveUp,
};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, FontWeight, Global, InteractiveElement, IntoElement, MouseMoveEvent, ObjectFit,
    ParentElement, Pixels, Render, Role, ScrollStrategy, SharedString, StatefulInteractiveElement,
    Styled, StyledImage, Subscription, UniformListScrollHandle, Window, div, img,
    prelude::FluentBuilder, px, uniform_list,
};
use serde::Deserialize;
use std::ops::Range;
use std::rc::Rc;
use std::sync::LazyLock;

/// Written by scripts/build-emoji.ts from the web app's own list.
#[derive(Deserialize)]
struct Emoji {
    glyph: &'static str,
    name: &'static str,
    words: &'static str,
    /// The five skin tones, from light to dark.
    #[serde(default)]
    tones: Option<[&'static str; 5]>,
}

static EMOJI: LazyLock<Vec<(&'static str, Vec<Emoji>)>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/emoji/emoji.json")).unwrap_or_default()
});

/// Each with its Lucide icon.
const GROUPS: [(&str, &str, &str); 10] = [
    ("recent", "Frequently used", "clock"),
    ("custom", "Custom", "sparkles"),
    ("people", "Smileys & People", "smile"),
    ("nature", "Animals & Nature", "leaf"),
    ("foods", "Food & Drink", "coffee"),
    ("activity", "Activity", "trophy"),
    ("places", "Travel & Places", "plane"),
    ("objects", "Objects", "lightbulb"),
    ("symbols", "Symbols", "hash"),
    ("flags", "Flags", "flag"),
];

/// The hand that shows each tone, with none first.
const HANDS: [&str; 6] = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];

/// The emoji a workspace added for itself. The app fills it in; pickers follow it.
pub struct WorkspaceEmoji {
    /// Names and the files they're in.
    pub list: Vec<(SharedString, SharedString)>,
    refresh: Rc<dyn Fn(&mut App)>,
}

impl Global for WorkspaceEmoji {}

impl WorkspaceEmoji {
    /// `refresh` fetches the list and hands it to [`Self::set`]. It's asked each time a picker
    /// opens, so it decides how often is often enough.
    pub fn install(refresh: impl Fn(&mut App) + 'static, cx: &mut App) {
        cx.set_global(Self { list: Vec::new(), refresh: Rc::new(refresh) });
    }

    pub fn set(list: Vec<(SharedString, SharedString)>, cx: &mut App) {
        if cx.try_global::<Self>().is_some_and(|have| have.list != list) {
            cx.global_mut::<Self>().list = list;
        }
    }

    pub(crate) fn ask(cx: &mut App) {
        if let Some(refresh) = cx.try_global::<Self>().map(|this| this.refresh.clone()) {
            refresh(cx);
        }
    }

    /// The file behind `:name:`.
    pub fn file(name: &str, cx: &App) -> Option<SharedString> {
        let list = &cx.try_global::<Self>()?.list;
        list.iter().find(|(have, _)| have == name).map(|(_, file)| file.clone())
    }
}

/// Emoji whose short name (`joy`) or meaning fits what was typed after a `:`, the closest first,
/// with that name.
pub fn emoji_named(typed: &str) -> impl Iterator<Item = (&'static str, &'static str)> + use<> {
    let typed = typed.to_lowercase();
    let mut found: Vec<_> = EMOJI
        .iter()
        .flat_map(|(_, list)| list)
        .filter_map(|emoji| {
            let mut words = emoji.words.split(' ');
            let name = words.next()?;
            let close = if name == typed {
                0
            } else if name.starts_with(&typed) {
                1
            } else if name.contains(&typed) {
                2
            } else if words.any(|word| word.starts_with(&typed)) {
                3
            } else {
                return None;
            };
            Some((close, name.len(), emoji.glyph, name))
        })
        .collect();
    found.sort_by_key(|(close, long, ..)| (*close, *long));
    found.into_iter().map(|(_, _, glyph, name)| (glyph, name))
}

/// One emoji in a square of `size`. Windows has no flags in its emoji font, so there they're
/// pictures.
pub fn emoji_glyph(
    emoji: impl Into<SharedString>,
    size: Pixels,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    let emoji = emoji.into();
    let slot = div().size(size).flex_none().flex().items_center().justify_center();
    if cfg!(target_os = "windows")
        && let Some(address) = flag_picture(&emoji)
    {
        return picture(slot, &address, size, window, cx);
    }
    // Emoji glyphs are wider than their font size.
    slot.text_size(size * 0.86)
        .line_height(size)
        .text_color(cx.theme().emoji_ink)
        .child(emoji)
        .into_any_element()
}

/// A workspace's own emoji, from its file.
pub fn custom_emoji(file_id: &str, size: Pixels, window: &mut Window, cx: &mut App) -> AnyElement {
    let slot = div().size(size).flex_none();
    picture(slot, &format!("/api/files/{file_id}?v=thumb").into(), size, window, cx)
}

fn picture(
    slot: gpui_kit::Div,
    address: &SharedString,
    size: Pixels,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    let image = Images::get(address, window, cx);
    slot.children(image.map(|image| img(image).size(size).object_fit(ObjectFit::Contain)))
        .into_any_element()
}

fn flag_picture(emoji: &str) -> Option<SharedString> {
    let first = emoji.chars().next()?;
    let regional = ('\u{1f1e6}'..='\u{1f1ff}').contains(&first);
    if !regional && !(first == '🏴' && emoji.chars().count() > 1) {
        return None;
    }
    let codes: Vec<_> =
        emoji.chars().filter(|c| *c != '\u{fe0f}').map(|c| format!("{:x}", u32::from(c))).collect();
    let folder = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg";
    Some(format!("{folder}/{}.svg", codes.join("-")).into())
}

/// What was picked. A [`DismissEvent`] follows, unless Shift was held to pick several.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EmojiPicked {
    Unicode(SharedString),
    Custom { file_id: SharedString, name: SharedString },
}

#[derive(Clone)]
struct Cell {
    picks: EmojiPicked,
    name: SharedString,
}

#[derive(Clone)]
enum Line {
    Heading(&'static str),
    /// Which cells.
    Cells(Range<usize>),
}

const COLUMNS: usize = 10;
const ROW: Pixels = px(36.);
/// Ten emoji and the edges.
pub(crate) const WIDTH: Pixels = px(380.);

/// Open it with [`open_popover`](crate::open_popover) and subscribe for an [`EmojiPicked`].
pub struct EmojiPicker {
    search: Entity<InputState>,
    cells: Vec<Cell>,
    lines: Vec<Line>,
    /// Where each group starts, for the tabs along the top.
    starts: Vec<(usize, usize)>,
    lit: Option<usize>,
    /// The arrow keys are moving through the grid, not the text.
    steering: bool,
    tones_open: bool,
    height: Pixels,
    scroll: UniformListScrollHandle,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<EmojiPicked> for EmojiPicker {}
impl EventEmitter<DismissEvent> for EmojiPicker {}

impl Focusable for EmojiPicker {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.search.focus_handle(cx)
    }
}

impl EmojiPicker {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        WorkspaceEmoji::ask(cx);
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search"));
        let typing = cx.subscribe_in(&search, window, |this, _, event, window, cx| match event {
            InputEvent::Change => {
                this.steering = false;
                this.fill(cx);
                this.scroll.scroll_to_item(0, ScrollStrategy::Top);
            }
            InputEvent::PressEnter { shift, .. } => {
                if let Some(ix) = this.lit {
                    this.pick(ix, *shift, window, cx);
                }
            }
            InputEvent::Focus | InputEvent::Blur => {}
        });
        let added = cx.observe_global::<WorkspaceEmoji>(Self::fill);
        let mut this = Self {
            search,
            cells: Vec::new(),
            lines: Vec::new(),
            starts: Vec::new(),
            lit: None,
            steering: false,
            tones_open: false,
            height: px(320.),
            scroll: UniformListScrollHandle::new(),
            _subscriptions: [typing, added],
        };
        this.fill(cx);
        this
    }

    /// How tall the grid is.
    pub fn height(mut self, height: Pixels) -> Self {
        self.height = height;
        self
    }

    fn fill(&mut self, cx: &mut Context<Self>) {
        let typed = self.search.read(cx).value().trim().to_lowercase();
        let words: Vec<&str> = typed.split_whitespace().collect();
        let tone = PickerMemory::get(cx).tone as usize;
        let toned = |emoji: &Emoji| match (&emoji.tones, tone) {
            (Some(tones), 1..=5) => tones[tone - 1],
            _ => emoji.glyph,
        };
        let cell = |emoji: &Emoji| Cell {
            picks: EmojiPicked::Unicode(toned(emoji).into()),
            name: emoji.name.into(),
        };
        let mine = |cx: &App| -> Vec<Cell> {
            let Some(custom) = cx.try_global::<WorkspaceEmoji>() else {
                return Vec::new();
            };
            let all = custom.list.iter();
            all.filter(|(name, _)| words.iter().all(|word| name.to_lowercase().contains(word)))
                .map(|(name, file_id)| Cell {
                    picks: EmojiPicked::Custom { file_id: file_id.clone(), name: name.clone() },
                    name: name.clone(),
                })
                .collect()
        };
        self.cells.clear();
        self.lines.clear();
        self.starts.clear();
        if words.is_empty() {
            for (group, (key, title, _)) in GROUPS.iter().enumerate() {
                let cells: Vec<Cell> = match *key {
                    "recent" => {
                        let recent = PickerMemory::get(cx).emoji.iter().take(COLUMNS * 2);
                        recent
                            .map(|glyph| Cell {
                                picks: EmojiPicked::Unicode(glyph.clone().into()),
                                name: glyph.clone().into(),
                            })
                            .collect()
                    }
                    "custom" => mine(cx),
                    key => {
                        let group = EMOJI.iter().find(|(name, _)| *name == key);
                        group.map_or_else(Vec::new, |(_, list)| list.iter().map(cell).collect())
                    }
                };
                if !cells.is_empty() {
                    self.starts.push((group, self.lines.len()));
                    self.lines.push(Line::Heading(title));
                    self.add(cells);
                }
            }
            self.lit = None;
        } else {
            let mut found = mine(cx);
            let all = || EMOJI.iter().flat_map(|(_, list)| list);
            // What it's called before what it's like.
            let called = |emoji: &Emoji| {
                let name = emoji.name.to_lowercase();
                words.iter().all(|word| name.split(' ').any(|part| part.starts_with(word)))
            };
            let like = |emoji: &Emoji| words.iter().all(|word| emoji.words.contains(word));
            found.extend(all().filter(|emoji| called(emoji)).map(cell));
            found.extend(all().filter(|emoji| !called(emoji) && like(emoji)).map(cell));
            self.lit = (!found.is_empty()).then_some(0);
            self.add(found);
        }
        cx.notify();
    }

    fn add(&mut self, cells: Vec<Cell>) {
        let (from, to) = (self.cells.len(), self.cells.len() + cells.len());
        self.cells.extend(cells);
        let rows = (from..to).step_by(COLUMNS);
        self.lines.extend(rows.map(|start| Line::Cells(start..(start + COLUMNS).min(to))));
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        if self.cells.is_empty() {
            return;
        }
        let last = self.cells.len() - 1;
        let next = match (self.lit, by) {
            (None, _) => 0,
            (Some(ix), -1 | 1) => ix.saturating_add_signed(by).min(last),
            // Up and down a line, to the same column or the end of a short line.
            (Some(ix), _) => {
                let rows: Vec<_> = self
                    .lines
                    .iter()
                    .filter_map(|line| match line {
                        Line::Cells(cells) => Some(cells.clone()),
                        Line::Heading(_) => None,
                    })
                    .collect();
                let at = rows.iter().position(|cells| cells.contains(&ix)).unwrap_or(0);
                let to = at.saturating_add_signed(by / COLUMNS as isize).min(rows.len() - 1);
                (rows[to].start + ix - rows[at].start).min(rows[to].end - 1)
            }
        };
        (self.lit, self.steering) = (Some(next), true);
        let line = self
            .lines
            .iter()
            .position(|line| matches!(line, Line::Cells(cells) if cells.contains(&next)));
        if let Some(line) = line {
            let line = if line == 1 { 0 } else { line };
            self.scroll.scroll_to_item(line, ScrollStrategy::Nearest);
        }
        cx.notify();
    }

    fn pick(&mut self, ix: usize, stay: bool, _: &mut Window, cx: &mut Context<Self>) {
        let Some(cell) = self.cells.get(ix) else {
            return;
        };
        let picked = cell.picks.clone();
        if let EmojiPicked::Unicode(glyph) = &picked {
            let glyph = glyph.to_string();
            PickerMemory::change(cx, |memory| {
                memory.emoji.retain(|have| *have != glyph);
                memory.emoji.insert(0, glyph);
                memory.emoji.truncate(COLUMNS * 2);
            });
        }
        cx.emit(picked);
        if !stay {
            cx.emit(DismissEvent);
        }
    }

    fn line(&self, ix: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (wash, faint) = (theme.bg_hover, theme.text_secondary);
        let cells = match self.lines[ix].clone() {
            Line::Cells(cells) => cells,
            Line::Heading(title) => {
                return div()
                    .h(ROW)
                    .px(px(6.))
                    .flex()
                    .items_center()
                    .text_size(px(13.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(faint)
                    .child(title)
                    .into_any_element();
            }
        };
        let cells: Vec<_> = cells
            .map(|ix| {
                let cell = self.cells[ix].clone();
                let glyph = match cell.picks {
                    EmojiPicked::Unicode(glyph) => emoji_glyph(glyph, px(26.), window, cx),
                    EmojiPicked::Custom { file_id, .. } => {
                        custom_emoji(&file_id, px(24.), window, cx)
                    }
                };
                div()
                    .id(ix)
                    .role(Role::Button)
                    .aria_label(cell.name)
                    .size(ROW)
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(8.))
                    .cursor_pointer()
                    .when(self.lit == Some(ix), |this| this.bg(wash))
                    .child(glyph)
                    .on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, _, cx| {
                        if this.lit != Some(ix) {
                            this.lit = Some(ix);
                            cx.notify();
                        }
                    }))
                    .on_click(cx.listener(move |this, event: &gpui_kit::ClickEvent, window, cx| {
                        this.pick(ix, event.modifiers().shift, window, cx);
                    }))
            })
            .collect();
        div().h(ROW).flex().children(cells).into_any_element()
    }

    /// The line at the top of what shows.
    fn top(&self) -> usize {
        let offset = self.scroll.0.borrow().base_handle.offset().y;
        (-offset / ROW + 0.5).max(0.) as usize
    }

    fn tabs(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (wash, faint, ink, border) =
            (theme.bg_hover, theme.text_tertiary, theme.text_primary, theme.border);
        let top = self.top();
        let on = self.starts.iter().rev().find(|(_, line)| *line <= top).map(|(group, _)| *group);
        let tabs = self.starts.iter().map(|(group, line)| {
            let (group, line) = (*group, *line);
            let (key, title, name) = GROUPS[group];
            div()
                .id(key)
                .role(Role::Tab)
                .aria_label(title)
                .size(px(28.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .cursor_pointer()
                .text_color(if on == Some(group) { ink } else { faint })
                .hover(move |style| style.bg(wash))
                .tooltip(tooltip(title))
                .children(Icon::lucide(name))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scroll.scroll_to_item_strict(line, ScrollStrategy::Top);
                    cx.notify();
                }))
        });
        div()
            .h(px(36.))
            .px(px(10.))
            .flex()
            .items_center()
            .justify_between()
            .border_b_1()
            .border_color(border)
            .children(tabs.collect::<Vec<_>>())
    }

    fn tones(&self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let tone = PickerMemory::get(cx).tone as usize;
        let wash = cx.theme().bg_hover;
        let shown = if self.tones_open { 0..HANDS.len() } else { tone.min(5)..tone.min(5) + 1 };
        let hands: Vec<_> = shown
            .map(|ix| {
                div()
                    .id(ix)
                    .role(Role::Button)
                    .aria_label("Skin tone")
                    .size(px(28.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .cursor_pointer()
                    .when(self.tones_open && ix == tone, |this| this.bg(wash))
                    .hover(move |style| style.bg(wash))
                    .child(emoji_glyph(HANDS[ix], px(18.), window, cx))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        if this.tones_open {
                            PickerMemory::change(cx, |memory| memory.tone = ix as u8);
                            this.fill(cx);
                        }
                        this.tones_open = !this.tones_open;
                        cx.notify();
                    }))
            })
            .collect();
        div().id("tones").flex_none().flex().children(hands)
    }
}

impl Render for EmojiPicker {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let searching = !self.search.read(cx).value().trim().is_empty();
        let steer = |by: isize| {
            move |this: &mut Self, cx: &mut Context<Self>| {
                // Left and right belong to the text until the arrows have gone into the grid.
                if by.abs() == 1 && !this.steering {
                    return;
                }
                cx.stop_propagation();
                this.step(by, cx);
            }
        };
        let (left, right) = (steer(-1), steer(1));
        let row = COLUMNS as isize;
        let (up, down, page_up, page_down) =
            (steer(-row), steer(row), steer(-row * 6), steer(row * 6));
        let faint = cx.theme().text_secondary;
        div()
            .id("emoji")
            .w(WIDTH)
            .capture_action(cx.listener(move |this, _: &MoveLeft, _, cx| left(this, cx)))
            .capture_action(cx.listener(move |this, _: &MoveRight, _, cx| right(this, cx)))
            .capture_action(cx.listener(move |this, _: &MoveUp, _, cx| up(this, cx)))
            .capture_action(cx.listener(move |this, _: &MoveDown, _, cx| down(this, cx)))
            .capture_action(cx.listener(move |this, _: &MovePageUp, _, cx| page_up(this, cx)))
            .capture_action(cx.listener(move |this, _: &MovePageDown, _, cx| page_down(this, cx)))
            .when(!searching, |this| this.child(self.tabs(cx)))
            .child(
                div()
                    .px(px(10.))
                    .pt(px(8.))
                    .pb(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(TextInput::new(&self.search).icon("Search").clearable())
                    .child(self.tones(window, cx)),
            )
            .child(
                div()
                    .relative()
                    .h(if searching { self.height + px(36.) } else { self.height })
                    .px(px(10.))
                    .when(self.lines.is_empty(), |this| {
                        this.child(
                            div()
                                .size_full()
                                .flex()
                                .items_center()
                                .justify_center()
                                .text_color(faint)
                                .child("No emoji match"),
                        )
                    })
                    .child(
                        uniform_list(
                            "grid",
                            self.lines.len(),
                            cx.processor(|this, range: Range<usize>, window, cx| {
                                range.map(|ix| this.line(ix, window, cx)).collect::<Vec<_>>()
                            }),
                        )
                        .track_scroll(&self.scroll)
                        .size_full(),
                    )
                    .child(scrollbar("grid-scrollbar", &self.scroll)),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_emoji_reads() {
        assert_eq!(EMOJI.len(), 8);
        let all: usize = EMOJI.iter().map(|(_, list)| list.len()).sum();
        assert!(all > 1800, "{all}");
        for (group, _) in EMOJI.iter() {
            assert!(GROUPS.iter().any(|(key, ..)| key == group), "{group}");
        }
        for (_, _, name) in GROUPS {
            assert!(crate::assets::LUCIDE.contains_key(name), "{name}");
        }
    }

    #[test]
    fn flags_have_pictures() {
        assert!(flag_picture("🇬🇧").is_some_and(|url| url.ends_with("/1f1ec-1f1e7.svg")));
        assert!(flag_picture("🏴󠁧󠁢󠁥󠁮󠁧󠁿").is_some());
        assert_eq!(flag_picture("🏴"), None);
        assert_eq!(flag_picture("😀"), None);
    }
}
