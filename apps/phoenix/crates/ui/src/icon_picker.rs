//! Picking a page's icon: one of the Lucide set in a colour, an emoji, or a picture.

use crate::{
    ActiveTheme, COLORS, EmojiPicked, EmojiPicker, EmptyState, Icon, IconButton, Spinner,
    TextInput, Toast, icon, scrollbar, tooltip,
};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, FontWeight, Global, InteractiveElement, IntoElement, ParentElement,
    PathPromptOptions, Render, Role, SharedString, StatefulInteractiveElement, Styled,
    Subscription, Task, UniformListScrollHandle, Window, div, prelude::FluentBuilder, px,
    uniform_list,
};
use phoenix_model::PageIcon;
use serde::{Deserialize, Serialize};
use std::ops::Range;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::LazyLock;

/// What the pickers remember on this computer.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PickerMemory {
    /// Last picked first.
    pub emoji: Vec<String>,
    pub icons: Vec<String>,
    /// 0 for none, then from light to dark.
    pub tone: u8,
}

struct Remembered(PickerMemory, Rc<dyn Fn(&PickerMemory, &mut App)>);

impl Global for Remembered {}

impl PickerMemory {
    /// Starts from what was saved. `save` gets every change.
    pub fn install(self, save: impl Fn(&Self, &mut App) + 'static, cx: &mut App) {
        cx.set_global(Remembered(self, Rc::new(save)));
    }

    pub(crate) fn get(cx: &App) -> &Self {
        static NONE: PickerMemory = PickerMemory { emoji: Vec::new(), icons: Vec::new(), tone: 0 };
        cx.try_global::<Remembered>().map_or(&NONE, |remembered| &remembered.0)
    }

    pub(crate) fn change(cx: &mut App, change: impl FnOnce(&mut Self)) {
        if !cx.has_global::<Remembered>() {
            Self::default().install(|_, _| {}, cx);
        }
        let remembered = cx.global_mut::<Remembered>();
        change(&mut remembered.0);
        let (memory, save) = (remembered.0.clone(), remembered.1.clone());
        save(&memory, cx);
    }
}

type Send = Rc<dyn Fn(PathBuf, &mut App) -> Task<anyhow::Result<SharedString>>>;

/// How a file gets to the server. Supplied by the app, which holds the session.
pub struct Uploads(Send);

impl Global for Uploads {}

impl Uploads {
    pub fn install(
        send: impl Fn(PathBuf, &mut App) -> Task<anyhow::Result<SharedString>> + 'static,
        cx: &mut App,
    ) {
        cx.set_global(Self(Rc::new(send)));
    }

    /// Sends the file and gives back its id.
    pub fn send(path: PathBuf, cx: &mut App) -> Task<anyhow::Result<SharedString>> {
        match cx.try_global::<Self>().map(|this| this.0.clone()) {
            Some(send) => send(path, cx),
            None => Task::ready(Err(anyhow::anyhow!("uploads aren't set up"))),
        }
    }
}

/// Shown above the alphabetical list, which otherwise opens on a wall of arrows.
const COMMON: [&str; 40] = [
    "star",
    "heart",
    "house",
    "flag",
    "bookmark",
    "book-open",
    "file-text",
    "folder",
    "calendar",
    "clock",
    "circle-check",
    "list-checks",
    "target",
    "rocket",
    "lightbulb",
    "zap",
    "users",
    "user",
    "message-circle",
    "mail",
    "bell",
    "briefcase",
    "graduation-cap",
    "trophy",
    "chart-column",
    "wallet",
    "shopping-cart",
    "gift",
    "globe",
    "map-pin",
    "image",
    "camera",
    "music",
    "code",
    "wrench",
    "settings",
    "sun",
    "moon",
    "leaf",
    "smile",
];

static NAMES: LazyLock<Vec<&'static str>> = LazyLock::new(|| {
    let mut names: Vec<_> = crate::assets::LUCIDE.keys().copied().collect();
    names.sort_unstable();
    names
});

/// `file-text` as "File text".
fn spoken(name: &str) -> SharedString {
    let words = name.replace('-', " ");
    let mut letters = words.chars();
    let first = letters.next().map(|c| c.to_ascii_uppercase());
    first.into_iter().chain(letters).collect::<String>().into()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IconTab {
    Icons,
    Emoji,
    Upload,
}

impl IconTab {
    const ALL: [Self; 3] = [Self::Icons, Self::Emoji, Self::Upload];

    fn title(self) -> &'static str {
        match self {
            Self::Icons => "Icons",
            Self::Emoji => "Emoji",
            Self::Upload => "Upload",
        }
    }
}

/// The new icon, or none to take it away. A [`DismissEvent`] follows.
#[derive(Clone, Debug, PartialEq)]
pub struct IconPicked(pub Option<PageIcon>);

#[derive(Clone)]
enum Line {
    Heading(&'static str),
    Icons(Vec<&'static str>),
}

const COLUMNS: usize = 10;

/// Open it with [`open_popover`](crate::open_popover) and subscribe for an [`IconPicked`].
pub struct IconPicker {
    value: Option<PageIcon>,
    tab: IconTab,
    tabs: Vec<IconTab>,
    filter: Entity<InputState>,
    emoji: Entity<EmojiPicker>,
    lines: Vec<Line>,
    /// The icon whose colour is being picked.
    coloring: Option<&'static str>,
    sending: Option<Task<()>>,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<IconPicked> for IconPicker {}
impl EventEmitter<DismissEvent> for IconPicker {}

impl Focusable for IconPicker {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        match self.tab {
            IconTab::Icons if self.coloring.is_none() => self.filter.focus_handle(cx),
            IconTab::Emoji => self.emoji.focus_handle(cx),
            IconTab::Icons | IconTab::Upload => self.focus.clone(),
        }
    }
}

impl IconPicker {
    pub fn new(value: Option<PageIcon>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Filter icons"));
        let emoji = cx.new(|cx| EmojiPicker::new(window, cx));
        let typing = cx.subscribe_in(&filter, window, |this, _, event, window, cx| match event {
            InputEvent::Change => {
                this.fill(cx);
                this.scroll.scroll_to_item(0, gpui_kit::ScrollStrategy::Top);
            }
            InputEvent::PressEnter { .. } => {
                let first = this.lines.iter().find_map(|line| match line {
                    Line::Icons(names) => names.first().copied(),
                    Line::Heading(_) => None,
                });
                if let Some(name) = first.filter(|_| !this.filter.read(cx).value().is_empty()) {
                    this.color(Some(name), window, cx);
                }
            }
            InputEvent::Focus | InputEvent::Blur => {}
        });
        let picked = cx.subscribe(&emoji, |this, _, picked: &EmojiPicked, cx| {
            let icon = match picked {
                EmojiPicked::Unicode(emoji) => PageIcon::Emoji { emoji: emoji.as_ref().into() },
                EmojiPicked::Custom { file_id, .. } => {
                    PageIcon::File { file_id: file_id.as_ref().into() }
                }
            };
            this.choose(Some(icon), cx);
        });
        let tab = match &value {
            Some(PageIcon::Lucide { .. }) => IconTab::Icons,
            Some(PageIcon::File { .. }) => IconTab::Upload,
            Some(PageIcon::Emoji { .. }) | None => IconTab::Emoji,
        };
        let mut this = Self {
            value,
            tab,
            tabs: IconTab::ALL.to_vec(),
            filter,
            emoji,
            lines: Vec::new(),
            coloring: None,
            sending: None,
            scroll: UniformListScrollHandle::new(),
            focus: cx.focus_handle(),
            _subscriptions: [typing, picked],
        };
        this.fill(cx);
        this
    }

    /// Only some of the tabs, for things that can't have a picture.
    pub fn tabs(mut self, tabs: &[IconTab]) -> Self {
        self.tabs = tabs.to_vec();
        if !tabs.contains(&self.tab) {
            self.tab = tabs.first().copied().unwrap_or(IconTab::Icons);
        }
        self
    }

    fn choose(&mut self, icon: Option<PageIcon>, cx: &mut Context<Self>) {
        cx.emit(IconPicked(icon));
        cx.emit(DismissEvent);
    }

    fn fill(&mut self, cx: &mut Context<Self>) {
        let typed = self.filter.read(cx).value().trim().to_lowercase();
        let needle = typed.split_whitespace().collect::<Vec<_>>().join("-");
        self.lines.clear();
        let mut group = |title, names: Vec<&'static str>| {
            if !names.is_empty() {
                self.lines.push(Line::Heading(title));
                self.lines.extend(names.chunks(COLUMNS).map(|row| Line::Icons(row.to_vec())));
            }
        };
        if needle.is_empty() {
            let known = |name: &str| NAMES.binary_search(&name).ok().map(|ix| NAMES[ix]);
            let recent = PickerMemory::get(cx).icons.iter();
            group("Recent", recent.filter_map(|name| known(name)).take(COLUMNS).collect());
            group("Common", COMMON.iter().filter_map(|name| known(name)).collect());
            group("All icons", NAMES.clone());
        } else {
            group("Results", NAMES.iter().copied().filter(|name| name.contains(&needle)).collect());
        }
        cx.notify();
    }

    fn show(&mut self, tab: IconTab, window: &mut Window, cx: &mut Context<Self>) {
        (self.tab, self.coloring) = (tab, None);
        window.focus(&self.focus_handle(cx), cx);
        cx.notify();
    }

    fn color(&mut self, name: Option<&'static str>, window: &mut Window, cx: &mut Context<Self>) {
        self.coloring = name;
        window.focus(&self.focus_handle(cx), cx);
        cx.notify();
    }

    fn random(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Any number that changes will do.
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
        let ix = now.map_or(0, |now| now.subsec_nanos() as usize / 97) % NAMES.len().max(1);
        self.color(NAMES.get(ix).copied(), window, cx);
    }

    fn upload(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Choose an image".into()),
        });
        self.sending = Some(cx.spawn_in(window, async move |this, cx| {
            let path = match paths.await {
                Ok(Ok(Some(paths))) => paths.into_iter().next(),
                _ => None,
            };
            let sent = match path {
                Some(path) => match cx.update(|_, cx| Uploads::send(path, cx)) {
                    Ok(sending) => Some(sending.await),
                    Err(_) => return,
                },
                None => None,
            };
            let _ = this.update(cx, |this, cx| {
                this.sending = None;
                match sent {
                    Some(Ok(file_id)) => {
                        let icon = PageIcon::File { file_id: file_id.as_ref().into() };
                        this.choose(Some(icon), cx);
                    }
                    Some(Err(_)) => Toast::new("Couldn’t upload the image").error().show(cx),
                    None => {}
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    fn current(&self) -> Option<(&str, &str)> {
        match &self.value {
            Some(PageIcon::Lucide { name, color }) => {
                Some((name, color.as_deref().unwrap_or("default")))
            }
            _ => None,
        }
    }

    fn line(&self, ix: usize, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (wash, press, faint) = (theme.bg_hover, theme.bg_active, theme.text_tertiary);
        let names = match &self.lines[ix] {
            Line::Icons(names) => names.clone(),
            Line::Heading(title) => {
                return div()
                    .h(px(34.))
                    .px(px(2.))
                    .pb(px(4.))
                    .flex()
                    .items_end()
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(faint)
                    .child(*title)
                    .into_any_element();
            }
        };
        let current = self.current().map(|(name, _)| name.to_string());
        let cells = names.into_iter().enumerate().map(|(column, name)| {
            div()
                .id(ix * COLUMNS + column)
                .role(Role::Button)
                .aria_label(spoken(name))
                .tooltip(tooltip(spoken(name)))
                .h(px(32.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .cursor_pointer()
                .when(current.as_deref() == Some(name), |this| this.bg(press))
                .hover(move |style| style.bg(wash))
                .active(move |style| style.bg(press))
                .children(Icon::lucide(name).map(|icon| icon.size(px(17.))))
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.color(Some(name), window, cx);
                }))
        });
        div()
            .h(px(34.))
            .w_full()
            .grid()
            .grid_cols(COLUMNS as u16)
            .gap(px(2.))
            .children(cells.collect::<Vec<_>>())
            .into_any_element()
    }

    fn icons(&self, cx: &mut Context<Self>) -> AnyElement {
        div()
            .pt(px(10.))
            .child(
                div()
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .child(TextInput::new(&self.filter).icon("Search").clearable())
                    .child(
                        IconButton::new("random", "Shuffle", "Random icon")
                            .on_click(cx.listener(|this, _, window, cx| this.random(window, cx))),
                    ),
            )
            .child(if self.lines.is_empty() {
                let typed = self.filter.read(cx).value();
                EmptyState::new(format!("No icons match “{}”", typed.trim()))
                    .icon("Search")
                    .description("Try a simpler word, such as “star” or “file”.")
                    .compact()
                    .into_any_element()
            } else {
                div()
                    .relative()
                    .h(px(326.))
                    .px(px(12.))
                    .child(
                        uniform_list(
                            "icons",
                            self.lines.len(),
                            cx.processor(|this, range: Range<usize>, _, cx| {
                                range.map(|ix| this.line(ix, cx)).collect::<Vec<_>>()
                            }),
                        )
                        .track_scroll(&self.scroll)
                        .size_full(),
                    )
                    .child(scrollbar("icons-scrollbar", &self.scroll))
                    .into_any_element()
            })
            .into_any_element()
    }

    fn colors(&self, name: &'static str, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (wash, press, faint) = (theme.bg_hover, theme.bg_active, theme.text_secondary);
        let current = self.current().filter(|(have, _)| *have == name).map(|(_, color)| color);
        let tiles = COLORS.map(|(color, label)| {
            let ink = theme.text_color(color).unwrap_or(theme.text_primary);
            div()
                .id(color)
                .role(Role::Button)
                .aria_label(label)
                .flex()
                .flex_col()
                .items_center()
                .gap(px(6.))
                .pt(px(10.))
                .pb(px(6.))
                .rounded(px(6.))
                .cursor_pointer()
                .when(current == Some(color), |this| this.bg(wash))
                .hover(move |style| style.bg(wash))
                .active(move |style| style.bg(press))
                .children(Icon::lucide(name).map(|icon| icon.size(px(20.)).color(ink)))
                .child(div().text_size(px(11.)).line_height(px(14.)).text_color(faint).child(label))
                .on_click(cx.listener(move |this, _, _, cx| {
                    PickerMemory::change(cx, |memory| {
                        memory.icons.retain(|have| have != name);
                        memory.icons.insert(0, name.to_string());
                        memory.icons.truncate(COLUMNS);
                    });
                    let icon = PageIcon::Lucide { name: name.into(), color: Some(color.into()) };
                    this.choose(Some(icon), cx);
                }))
        });
        div()
            .p(px(12.))
            .child(
                div()
                    .mb(px(10.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        IconButton::new("back", "ArrowLeft", "Back to icons").on_click(
                            cx.listener(|this, _, window, cx| this.color(None, window, cx)),
                        ),
                    )
                    .child(
                        div()
                            .size(px(32.))
                            .flex_none()
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded(px(6.))
                            .bg(wash)
                            .children(Icon::lucide(name).map(|icon| icon.size(px(18.)))),
                    )
                    .child(
                        div()
                            .min_w_0()
                            .child(
                                div()
                                    .truncate()
                                    .text_size(px(14.))
                                    .line_height(px(18.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(spoken(name)),
                            )
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .line_height(px(16.))
                                    .text_color(faint)
                                    .child("Choose a color"),
                            ),
                    ),
            )
            .child(div().grid().grid_cols(5).gap(px(4.)).children(tiles))
            .into_any_element()
    }

    fn uploading(&self, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let wash = theme.bg_hover;
        let busy = self.sending.is_some();
        div()
            .p(px(12.))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .id("upload")
                    .role(Role::Button)
                    .aria_label("Choose an image")
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(8.))
                    .px(px(24.))
                    .py(px(32.))
                    .rounded(px(6.))
                    .border_1()
                    .border_dashed()
                    .border_color(theme.border_strong)
                    .text_size(px(14.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_secondary)
                    .map(|this| {
                        if busy {
                            this.child(Spinner::new(px(16.))).child("Uploading…")
                        } else {
                            this.child(icon("Upload"))
                                .child("Choose an image")
                                .cursor_pointer()
                                .hover(move |style| style.bg(wash))
                                .on_click(cx.listener(|this, _, window, cx| {
                                    this.upload(window, cx);
                                }))
                        }
                    }),
            )
            .child(
                div()
                    .text_center()
                    .text_size(px(12.))
                    .text_color(theme.text_tertiary)
                    .child("Images work best at 280×280 pixels or larger."),
            )
            .into_any_element()
    }
}

impl Render for IconPicker {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (ink, faint, wash, border) =
            (theme.text_primary, theme.text_secondary, theme.bg_hover, theme.border);
        let tabs = self.tabs.clone().into_iter().map(|tab| {
            let on = tab == self.tab;
            div()
                .id(tab.title())
                .role(Role::Tab)
                .aria_label(tab.title())
                .aria_selected(on)
                .relative()
                .h(px(36.))
                .px(px(6.))
                .flex()
                .items_center()
                .font_weight(FontWeight::MEDIUM)
                .cursor_pointer()
                .text_color(if on { ink } else { faint })
                .hover(move |style| style.text_color(ink))
                .child(tab.title())
                .when(on, |this| {
                    this.child(
                        div()
                            .absolute()
                            .bottom(px(-1.))
                            .left(px(6.))
                            .right(px(6.))
                            .h(px(2.))
                            .rounded_full()
                            .bg(ink),
                    )
                })
                .on_click(cx.listener(move |this, _, window, cx| this.show(tab, window, cx)))
        });
        let tabs = tabs.collect::<Vec<_>>();
        let body = match (self.tab, self.coloring) {
            (IconTab::Icons, Some(name)) => self.colors(name, cx),
            (IconTab::Icons, None) => self.icons(cx),
            (IconTab::Emoji, _) => self.emoji.clone().into_any_element(),
            (IconTab::Upload, _) => self.uploading(cx),
        };
        div()
            .id("icon-picker")
            .track_focus(&self.focus)
            .w(crate::emoji::WIDTH)
            .text_size(px(14.))
            .child(
                div()
                    .px(px(10.))
                    .pt(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .border_b_1()
                    .border_color(border)
                    .children(tabs)
                    .child(div().flex_1())
                    .when(self.value.is_some(), |this| {
                        this.child(
                            div()
                                .id("remove")
                                .role(Role::Button)
                                .aria_label("Remove")
                                .h(px(28.))
                                .px(px(8.))
                                .flex()
                                .items_center()
                                .rounded(px(6.))
                                .text_size(px(13.))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(faint)
                                .cursor_pointer()
                                .hover(move |style| style.bg(wash).text_color(ink))
                                .child("Remove")
                                .on_click(cx.listener(|this, _, _, cx| this.choose(None, cx))),
                        )
                    }),
            )
            .child(body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn common_icons_exist() {
        let missing: Vec<_> =
            COMMON.iter().filter(|name| NAMES.binary_search(name).is_err()).collect();
        assert!(missing.is_empty(), "{missing:?}");
        assert_eq!(spoken("file-text"), "File text");
    }
}
