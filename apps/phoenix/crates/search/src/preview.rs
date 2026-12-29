//! A look at the page that's lit, without opening it (search/preview-pane.tsx and
//! block-preview.tsx): its outline, and the start of what's in it.

use crate::data::{Block, Cell, Database, Preview};
use gpui_kit::{
    AnyElement, App, AsyncApp, ClickEvent, Context, EventEmitter, FocusHandle, FontStyle,
    FontWeight, HighlightStyle, InteractiveElement, IntoElement, KeyDownEvent, ParentElement,
    Pixels, Render, Role, ScrollHandle, SharedString, StatefulInteractiveElement,
    StrikethroughStyle, Styled, StyledText, Task, UnderlineStyle, Window, div, linear_color_stop,
    linear_gradient, prelude::FluentBuilder, px, relative, rems,
};
use phoenix_client::Client;
use phoenix_core::{now, parse_time, relative_time, store};
use phoenix_ui::{
    ActiveTheme, Chip, INLINE_MONO, Icon, IconButton, IconName, Images, MONO, PageIcon, Skeleton,
    motion, page_icon, scrollbar, tooltip,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

/// Long enough that holding an arrow key down doesn't ask for every page it passes.
const WAIT: Duration = Duration::from_millis(120);
/// How much of a page is drawn.
const MOST_BLOCKS: usize = 40;

/// What's known of the page before it's fetched.
#[derive(Clone, PartialEq)]
pub struct Seed {
    pub id: Arc<str>,
    pub title: SharedString,
    pub muted: bool,
    pub icon: Option<PageIcon>,
    pub kind: Arc<str>,
    pub crumb: SharedString,
}

/// Open the page, at a block if one was picked.
pub struct Opened(pub Option<Arc<str>>);
/// The keyboard is wanted back in the field.
pub struct Left;

pub struct PreviewPane {
    seed: Option<Seed>,
    seen: HashMap<Arc<str>, Rc<Preview>>,
    failed: bool,
    outline: bool,
    /// The heading or toggle that opening the page goes to.
    target: Option<Arc<str>>,
    /// Toggles the other way round from how they start.
    flipped: HashSet<Arc<str>>,
    scroll: ScrollHandle,
    focus: FocusHandle,
    load: Task<()>,
}

impl EventEmitter<Opened> for PreviewPane {}
impl EventEmitter<Left> for PreviewPane {}

impl PreviewPane {
    pub fn new(cx: &mut Context<Self>) -> Self {
        Self {
            seed: None,
            seen: HashMap::new(),
            failed: false,
            outline: true,
            target: None,
            flipped: HashSet::new(),
            scroll: ScrollHandle::new(),
            focus: cx.focus_handle(),
            load: Task::ready(()),
        }
    }

    pub fn target(&self) -> Option<Arc<str>> {
        self.target.clone()
    }

    pub fn show(&mut self, seed: Option<Seed>, cx: &mut Context<Self>) {
        if self.seed == seed {
            return;
        }
        let same = self.seed.as_ref().map(|seed| &seed.id) == seed.as_ref().map(|seed| &seed.id);
        self.seed = seed;
        cx.notify();
        if same {
            return;
        }
        self.failed = false;
        self.target = None;
        self.flipped.clear();
        self.scroll = ScrollHandle::new();
        self.fetch(cx);
    }

    fn fetch(&mut self, cx: &mut Context<Self>) {
        let Some(id) = self.seed.as_ref().map(|seed| seed.id.clone()) else {
            self.load = Task::ready(());
            return;
        };
        if self.seen.contains_key(&id) {
            self.load = Task::ready(());
            return;
        }
        let client: Client = store(cx).read(cx).client.clone();
        self.load = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(WAIT).await;
            let zone = jiff::tz::TimeZone::system();
            let zone = zone.iana_name().unwrap_or("UTC").replace('/', "%2F");
            let reply = client.get::<Preview>(&format!("/api/pages/{id}/preview?tz={zone}")).await;
            let _ = this.update(cx, |this, cx| {
                match reply {
                    Ok(preview) => {
                        this.seen.insert(id, Rc::new(preview));
                    }
                    Err(_) => this.failed = true,
                }
                cx.notify();
            });
        });
    }

    /// The arrows walk the page's headings from here. False when it has none to walk.
    pub fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let some = !self.stops().is_empty();
        if some {
            window.focus(&self.focus, cx);
            if self.target.is_none() {
                self.step(1, cx);
            }
        }
        some
    }

    /// Everything on the page that can be picked as where to open.
    fn stops(&self) -> Vec<Arc<str>> {
        fn add(blocks: &[Block], out: &mut Vec<Arc<str>>) {
            for block in blocks {
                if is_toggle(block) || &*block.kind == "heading" {
                    out.push(block.id.clone());
                }
                add(&block.children, out);
            }
        }
        let Some(page) = self.seed.as_ref().and_then(|seed| self.seen.get(&seed.id)) else {
            return Vec::new();
        };
        if page.outline.len() >= 2 {
            return page.outline.iter().map(|heading| heading.id.clone()).collect();
        }
        let mut out = Vec::new();
        add(&page.blocks, &mut out);
        out
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let stops = self.stops();
        let at = self.target.as_ref().and_then(|id| stops.iter().position(|stop| stop == id));
        let to = match at {
            Some(at) => (at as isize + by).clamp(0, stops.len() as isize - 1) as usize,
            None => 0,
        };
        if let Some(id) = stops.get(to) {
            self.jump(&id.clone(), cx);
        }
    }

    fn key(&mut self, event: &KeyDownEvent, cx: &mut Context<Self>) {
        if event.keystroke.modifiers.modified() {
            return;
        }
        match &*event.keystroke.key {
            "down" => self.step(1, cx),
            "up" => self.step(-1, cx),
            "enter" => cx.emit(Opened(self.target.clone())),
            "left" => cx.emit(Left),
            _ => return,
        }
        cx.stop_propagation();
    }

    fn pick(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        self.target = (self.target.as_ref() != Some(id)).then(|| id.clone());
        cx.notify();
    }

    /// From the outline: picks it, opens what it's folded into, and scrolls there.
    fn jump(&mut self, id: &Arc<str>, cx: &mut Context<Self>) {
        self.target = Some(id.clone());
        let page = self.seed.as_ref().and_then(|seed| self.seen.get(&seed.id)).cloned();
        if let Some(page) = page {
            let mut folded = Vec::new();
            let at = page.blocks.iter().position(|block| path_to(block, id, &mut folded));
            self.flipped.extend(folded);
            if let Some(at) = at {
                self.scroll.scroll_to_top_of_item(at + 1);
            }
        }
        cx.notify();
    }

    fn outline(&self, page: &Preview, cx: &mut Context<Self>) -> Option<AnyElement> {
        let headings = &page.outline;
        let several = headings.len() >= 2;
        if !several && self.target.is_none() {
            return None;
        }
        let theme = cx.theme();
        let (line, wash, faint, dim, strong) = (
            theme.border,
            theme.bg_hover,
            theme.text_tertiary,
            theme.text_secondary,
            theme.text_primary,
        );
        let (tint, accent, accent_text) = (theme.accent_bg, theme.accent, theme.accent_text);
        let least = headings.iter().map(|heading| heading.level).min().unwrap_or(1);
        let named = self.target.as_ref().map(|id| {
            let heading = headings.iter().find(|heading| heading.id == *id);
            heading
                .map(|heading| heading.text.to_string())
                .or_else(|| page.blocks.iter().find_map(|block| text_of(block, id)))
                .unwrap_or_else(|| "selected block".into())
        });
        let toggle = div()
            .id("outline")
            .role(Role::Button)
            .aria_label("Outline")
            .aria_expanded(self.outline)
            .h(px(24.))
            .flex()
            .items_center()
            .gap(px(2.))
            .pl(px(2.))
            .pr(px(6.))
            .rounded(px(6.))
            .text_size(px(12.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(faint)
            .cursor_pointer()
            .hover(move |style| style.bg(wash).text_color(dim))
            .child(chevron(self.outline))
            .child("Outline")
            .on_click(cx.listener(|this, _, _, cx| {
                this.outline = !this.outline;
                cx.notify();
            }));
        let picked = named.map(|name| {
            div()
                .ml_auto()
                .h(px(24.))
                .min_w_0()
                .flex()
                .items_center()
                .gap(px(2.))
                .rounded_full()
                .bg(tint)
                .pl(px(8.))
                .pr(px(2.))
                .text_size(px(12.))
                .text_color(accent_text)
                .child(div().min_w_0().truncate().child(format!("Opens at “{name}”")))
                .child(
                    IconButton::new("from-top", "X", "Open from the top")
                        .size(px(20.), px(14.))
                        .color(accent_text)
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.target = None;
                            cx.notify();
                        })),
                )
        });
        let list = (several && self.outline).then(|| {
            div()
                .id("outline-list")
                .mt(px(2.))
                .max_h(px(96.))
                .overflow_y_scroll()
                .flex()
                .flex_col()
                .children(headings.iter().enumerate().map(|(ix, heading)| {
                    let on = self.target.as_ref() == Some(&heading.id);
                    let id = heading.id.clone();
                    div()
                        .id(ix)
                        .role(Role::Button)
                        .aria_label(SharedString::from(heading.text.clone()))
                        .flex_none()
                        .w_full()
                        .pl(px(8. + (heading.level - least) as f32 * 12.))
                        .pr(px(8.))
                        .py(px(3.))
                        .rounded(px(6.))
                        .truncate()
                        .text_size(px(12.))
                        .line_height(px(18.))
                        .cursor_pointer()
                        .map(|this| match (on, heading.level == least) {
                            (true, _) => this.bg(tint).text_color(accent),
                            (_, true) => this.font_weight(FontWeight::MEDIUM).text_color(strong),
                            _ => this.text_color(dim),
                        })
                        .when(!on, |this| this.hover(move |style| style.bg(wash)))
                        .child(SharedString::from(heading.text.clone()))
                        .on_click(cx.listener(move |this, _, _, cx| this.jump(&id, cx)))
                }))
        });
        let head = div()
            .min_h(px(24.))
            .flex()
            .items_center()
            .gap(px(4.))
            .children(several.then_some(toggle))
            .children(picked);
        let whole = div()
            .flex_none()
            .border_b_1()
            .border_color(line)
            .px(px(8.))
            .py(px(6.))
            .child(head)
            .children(list);
        Some(whole.into_any_element())
    }
}

/// Whether `id` is `block` or in it, and which toggles it's folded into.
fn path_to(block: &Block, id: &Arc<str>, folded: &mut Vec<Arc<str>>) -> bool {
    if block.id == *id {
        return true;
    }
    if block.children.iter().any(|child| path_to(child, id, folded)) {
        if is_toggle(block) {
            folded.push(block.id.clone());
        }
        return true;
    }
    false
}

fn text_of(block: &Block, id: &Arc<str>) -> Option<String> {
    if block.id == *id {
        return Some(plain(&block.content).trim().to_string()).filter(|text| !text.is_empty());
    }
    block.children.iter().find_map(|child| text_of(child, id))
}

fn is_toggle(block: &Block) -> bool {
    matches!(&*block.kind, "toggleListItem" | "toggleHeading")
        || &*block.kind == "heading" && block.props["isToggleable"] == true
}

fn chevron(open: bool) -> impl IntoElement {
    phoenix_ui::icon(if open { "ChevronDown" } else { "ChevronRight" }).size(px(14.))
}

fn plain(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(nodes) => nodes.iter().map(plain).collect(),
        Value::Object(node) => match (node.get("text"), node.get("props")) {
            (Some(Value::String(text)), _) => text.clone(),
            (_, Some(props)) if node.get("type").is_some_and(|kind| kind == "mention") => {
                mention(props)
            }
            _ => node.get("content").map(plain).unwrap_or_default(),
        },
        _ => String::new(),
    }
}

/// What a mention says on its own, without looking anything up.
fn mention(props: &Value) -> String {
    let say = |name: &str| props[name].as_str().filter(|text| !text.is_empty());
    match say("kind").unwrap_or_default() {
        "user" | "agent" | "group" => format!("@{}", say("label").unwrap_or("someone")),
        "date" => format!("@{}", say("label").or(say("date")).unwrap_or("date")),
        _ => say("label").or(say("title")).or(say("url")).unwrap_or("Untitled").into(),
    }
}

/// Text in runs, gathered into one paragraph.
#[derive(Default)]
struct Rich {
    text: String,
    styles: Vec<(Range<usize>, HighlightStyle)>,
    mono: Vec<(Range<usize>, SharedString)>,
}

impl Rich {
    fn of(content: &Value, cx: &App) -> Self {
        let mut rich = Self::default();
        rich.add(content, HighlightStyle::default(), cx);
        rich
    }

    fn push(&mut self, text: &str, style: HighlightStyle) {
        let from = self.text.len();
        self.text.push_str(text);
        if style != HighlightStyle::default() && !text.is_empty() {
            self.styles.push((from..self.text.len(), style));
        }
    }

    fn add(&mut self, node: &Value, around: HighlightStyle, cx: &App) {
        let theme = cx.theme();
        let line =
            UnderlineStyle { thickness: px(1.), color: Some(theme.text_quaternary), wavy: false };
        match node {
            Value::String(text) => self.push(text, around),
            Value::Array(nodes) => nodes.iter().for_each(|node| self.add(node, around, cx)),
            Value::Object(_) => match node["type"].as_str().unwrap_or_default() {
                "text" => {
                    let styles = &node["styles"];
                    let on = |name: &str| styles[name] == true;
                    let mut style = around;
                    if on("bold") {
                        style.font_weight = Some(FontWeight::SEMIBOLD);
                    }
                    if on("italic") {
                        style.font_style = Some(FontStyle::Italic);
                    }
                    if on("underline") {
                        style.underline =
                            Some(UnderlineStyle { thickness: px(1.), ..Default::default() });
                    }
                    if on("strike") {
                        style.strikethrough =
                            Some(StrikethroughStyle { thickness: px(1.), color: None });
                    }
                    if on("code") {
                        style.background_color = Some(theme.code_inline_bg);
                        style.color = Some(theme.code_inline_text);
                    }
                    if let Some(color) = styles["textColor"].as_str() {
                        style.color = theme.text_color(color).or(style.color);
                    }
                    if let Some(color) = styles["backgroundColor"].as_str() {
                        style.background_color =
                            theme.background_color(color).or(style.background_color);
                    }
                    let from = self.text.len();
                    self.push(node["text"].as_str().unwrap_or_default(), style);
                    if on("code") && self.text.len() > from {
                        self.mono.push((from..self.text.len(), INLINE_MONO.into()));
                    }
                }
                "link" => {
                    let style = HighlightStyle { underline: Some(line), ..around };
                    self.add(&node["content"], style, cx);
                }
                "mention" => {
                    let props = &node["props"];
                    let style = match props["kind"].as_str() {
                        Some("page") => HighlightStyle {
                            underline: Some(line),
                            font_weight: Some(FontWeight::MEDIUM),
                            ..around
                        },
                        Some("link") => HighlightStyle { underline: Some(line), ..around },
                        _ => HighlightStyle { color: Some(theme.text_secondary), ..around },
                    };
                    self.push(&mention(props), style);
                }
                "inlineEquation" => {
                    let latex = node["props"]["latex"].as_str().unwrap_or_default();
                    self.push(
                        latex,
                        HighlightStyle { font_style: Some(FontStyle::Italic), ..around },
                    );
                }
                _ => self.add(&node["content"], around, cx),
            },
            _ => {}
        }
    }

    fn draw(self) -> StyledText {
        StyledText::new(self.text)
            .with_highlights(self.styles)
            .with_font_family_overrides(self.mono)
    }
}

struct Drawing {
    left: usize,
}

impl PreviewPane {
    fn blocks(
        &self,
        blocks: &[Block],
        depth: usize,
        drawing: &mut Drawing,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let mut number = 0;
        let mut out = Vec::new();
        for block in blocks {
            let kind = &*block.kind;
            let hidden =
                matches!(kind, "tableOfContents" | "breadcrumb" | "pageBreak" | "formEmbed");
            if drawing.left == 0 || kind.is_empty() {
                break;
            }
            number = if kind == "numberedListItem" {
                match block.props["start"].as_u64() {
                    _ if number > 0 => number + 1,
                    Some(start) if start > 0 => start as usize,
                    _ => 1,
                }
            } else {
                0
            };
            if hidden {
                // Still a child, so the outline's places hold.
                out.push(div().into_any_element());
                continue;
            }
            if !matches!(kind, "columnList" | "column" | "syncedBlock" | "tabs") {
                drawing.left -= 1;
            }
            out.push(self.block(block, depth, number, drawing, window, cx));
        }
        out
    }

    fn block(
        &self,
        block: &Block,
        depth: usize,
        number: usize,
        drawing: &mut Drawing,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (strong, dim, faint) = (theme.text_primary, theme.text_secondary, theme.text_tertiary);
        let (edge, soft, fill) = (theme.border_strong, theme.bg_sidebar, theme.accent_fill);
        let props = &block.props;
        let say = |name: &str| props[name].as_str().unwrap_or_default().to_string();
        let color = |name: &str| props[name].as_str().filter(|color| *color != "default");
        let ink = color("textColor").and_then(|color| theme.text_color(color));
        let paper = color("backgroundColor").and_then(|color| theme.background_color(color));
        let toned = move |this: gpui_kit::Div| {
            this.when_some(ink, |this, ink| this.text_color(ink))
                .when_some(paper, |this, paper| this.bg(paper))
        };
        let line = |name: IconName, text: String| {
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .py(px(1.))
                .child(phoenix_ui::icon(name).size(px(14.)).color(faint))
                .child(div().min_w_0().truncate().child(text))
        };
        let or = |text: String, other: &str| if text.is_empty() { other.into() } else { text };
        let text = Rich::of(&block.content, cx);
        let empty = text.text.trim().is_empty();
        match &*block.kind {
            "heading" | "toggleHeading" => {
                let (size, height, above): (_, f32, _) = match props["level"].as_u64().unwrap_or(1)
                {
                    1 => (16., 1.3, 12.),
                    2 => (14., 1.35, 10.),
                    3 => (13., 1.4, 8.),
                    _ => (12., 1.55, 6.),
                };
                let toggle = is_toggle(block);
                let open = !toggle || self.flipped.contains(&block.id);
                let children =
                    if open { self.nested(block, depth, drawing, window, cx) } else { None };
                toned(div())
                    .mt(px(above))
                    .mb(px(2.))
                    .child(
                        div()
                            .flex()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_size(px(size))
                            .line_height(relative(height))
                            .children(toggle.then(|| self.disclosure(block, open, cx)))
                            .child(self.pickable(block, text.draw(), cx)),
                    )
                    .children(children.map(|this| this.text_size(px(12.))))
                    .into_any_element()
            }
            kind @ ("bulletListItem" | "numberedListItem" | "toggleListItem" | "checkListItem") => {
                let toggle = kind == "toggleListItem";
                let checked = kind == "checkListItem" && props["checked"] == true;
                let open = !toggle || self.flipped.contains(&block.id);
                let slot = || {
                    div()
                        .min_w(px(18.))
                        .h(rems(1.1625))
                        .flex_none()
                        .flex()
                        .items_center()
                        .pr(px(4.))
                };
                let marker = match kind {
                    "bulletListItem" => {
                        slot().justify_center().child(["•", "◦", "▪"][depth % 3]).into_any_element()
                    }
                    "numberedListItem" => {
                        slot().child(format!("{}.", count(number, depth))).into_any_element()
                    }
                    "toggleListItem" => self.disclosure(block, open, cx).into_any_element(),
                    _ => slot()
                        .justify_center()
                        .child(
                            div()
                                .size(px(12.))
                                .rounded(px(3.))
                                .flex()
                                .items_center()
                                .justify_center()
                                .map(|this| {
                                    if checked {
                                        let tick = phoenix_ui::icon("Check").size(px(10.));
                                        this.bg(fill).child(tick.color(gpui_kit::white()))
                                    } else {
                                        this.border(px(1.5)).border_color(strong)
                                    }
                                }),
                        )
                        .into_any_element(),
                };
                let words = if toggle {
                    self.pickable(block, text.draw(), cx)
                } else {
                    div()
                        .flex_1()
                        .min_w_0()
                        .when(checked, |this| this.text_color(faint).line_through())
                        .child(text.draw())
                        .into_any_element()
                };
                let children =
                    if open { self.nested(block, depth, drawing, window, cx) } else { None };
                toned(div())
                    .py(px(1.))
                    .child(div().flex().child(marker).child(words))
                    .children(children)
                    .into_any_element()
            }
            "quote" => toned(div())
                .my(px(4.))
                .pl(px(10.))
                .border_l_2()
                .border_color(ink.unwrap_or(strong))
                .child(text.draw())
                .children(self.blocks(&block.children, depth + 1, drawing, window, cx))
                .into_any_element(),
            "callout" => {
                let tint = color("color").and_then(|color| theme.background_color(color));
                let named = say("iconName");
                let sign = match Icon::lucide(&named) {
                    Some(icon) => icon.size(px(14.)).into_any_element(),
                    None => {
                        let emoji: String = or(say("icon"), "💡");
                        phoenix_ui::emoji_glyph(emoji, px(14.), window, cx)
                    }
                };
                div()
                    .my(px(4.))
                    .flex()
                    .gap(px(6.))
                    .rounded(px(4.))
                    .px(px(10.))
                    .py(px(8.))
                    .map(|this| match tint {
                        Some(tint) => this.bg(tint),
                        None => this.border_1().border_color(edge),
                    })
                    .child(div().w(px(18.)).flex_none().flex().justify_center().child(sign))
                    .child(div().flex_1().min_w_0().child(text.draw()).children(self.blocks(
                        &block.children,
                        depth + 1,
                        drawing,
                        window,
                        cx,
                    )))
                    .into_any_element()
            }
            "codeBlock" => div()
                .my(px(4.))
                .max_h(px(132.))
                .overflow_hidden()
                .rounded(px(4.))
                .bg(soft)
                .px(px(10.))
                .py(px(8.))
                .font_family(MONO)
                .text_size(px(11.))
                .line_height(relative(1.55))
                .child(text.text)
                .into_any_element(),
            "divider" => div().my(px(8.)).h(px(1.)).bg(edge).into_any_element(),
            "image" => {
                let url = say("url");
                let file =
                    url.strip_prefix("/api/files/").and_then(|id| id.split(['?', '/']).next());
                // Only Easel's own: a preview shouldn't tell other sites who's looking.
                let Some(id) = file else {
                    return line("Image", or(say("caption"), "Image")).into_any_element();
                };
                let address = SharedString::from(format!("/api/files/{id}?v=thumb"));
                let picture = Images::get(&address, window, cx).map(|image| {
                    gpui_kit::img(image).max_h(px(96.)).max_w(relative(0.7)).rounded(px(4.))
                });
                div().my(px(4.)).min_h(px(24.)).children(picture).into_any_element()
            }
            "video" => {
                line("PlayCircle", or(say("name"), "Video")).text_color(dim).into_any_element()
            }
            "audio" => line("Music", or(say("name"), "Audio")).text_color(dim).into_any_element(),
            "file" => line("Paperclip", or(say("name"), "File")).text_color(dim).into_any_element(),
            "embed" => {
                line("Globe", or(host(&say("url")), "Embed")).text_color(dim).into_any_element()
            }
            "bookmark" => div()
                .my(px(4.))
                .rounded(px(4.))
                .border_1()
                .border_color(edge)
                .px(px(10.))
                .py(px(6.))
                .child(
                    div()
                        .truncate()
                        .font_weight(FontWeight::MEDIUM)
                        .child(or(say("title"), &say("url"))),
                )
                .child(line("Globe", host(&say("url"))).text_size(px(11.)).text_color(dim))
                .into_any_element(),
            "table" => {
                let headers = block.content["headerRows"].as_u64().unwrap_or(0) as usize;
                let rows = block.content["rows"].as_array().cloned().unwrap_or_default();
                let rows = rows.iter().enumerate().map(|(ix, row)| {
                    let cells = row["cells"].as_array().cloned().unwrap_or_default();
                    div().flex().children(cells.iter().map(|cell| {
                        let inside = if cell.is_array() { cell } else { &cell["content"] };
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .border_r_1()
                            .border_b_1()
                            .border_color(edge)
                            .px(px(6.))
                            .py(px(2.))
                            .when(ix < headers, |this| {
                                this.bg(soft).font_weight(FontWeight::MEDIUM)
                            })
                            .child(Rich::of(inside, cx).draw())
                    }))
                });
                div()
                    .my(px(4.))
                    .border_t_1()
                    .border_l_1()
                    .border_color(edge)
                    .text_size(px(11.))
                    .children(rows)
                    .into_any_element()
            }
            "childPage" | "linkToPage" | "pageEmbed" => {
                line("FileText", or(say("title"), "Untitled"))
                    .font_weight(FontWeight::MEDIUM)
                    .into_any_element()
            }
            "childDatabase" | "linkedDatabase" | "chart" => {
                line("Table2", or(say("title"), "Untitled database"))
                    .font_weight(FontWeight::MEDIUM)
                    .into_any_element()
            }
            "grafana" => line("Activity", "Grafana chart".into()).into_any_element(),
            "equation" => div()
                .my(px(4.))
                .truncate()
                .text_center()
                .font_family(MONO)
                .text_size(px(11.))
                .child(say("latex"))
                .into_any_element(),
            "button" => div()
                .py(px(1.))
                .flex()
                .child(
                    div()
                        .h(px(20.))
                        .flex()
                        .items_center()
                        .rounded(px(4.))
                        .border_1()
                        .border_color(edge)
                        .px(px(8.))
                        .text_size(px(11.))
                        .font_weight(FontWeight::MEDIUM)
                        .child(or(say("label"), "Button")),
                )
                .into_any_element(),
            "columnList" => div()
                .flex()
                .gap(px(12.))
                .children(block.children.iter().map(|column| {
                    let inside = self.blocks(&column.children, depth, drawing, window, cx);
                    div().flex_1().min_w_0().children(inside)
                }))
                .into_any_element(),
            "tab" => div()
                .child(
                    div()
                        .pt(px(4.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(dim)
                        .child(or(say("title"), "Untitled")),
                )
                .children(self.blocks(&block.children, depth, drawing, window, cx))
                .into_any_element(),
            "tabs" | "column" | "syncedBlock" => div()
                .children(self.blocks(&block.children, depth, drawing, window, cx))
                .into_any_element(),
            _ => toned(div())
                .map(
                    |this| if empty { this.pt(px(8.)) } else { this.py(px(1.)).child(text.draw()) },
                )
                .children(self.nested(block, depth, drawing, window, cx))
                .into_any_element(),
        }
    }

    fn nested(
        &self,
        block: &Block,
        depth: usize,
        drawing: &mut Drawing,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<gpui_kit::Div> {
        let inside = self.blocks(&block.children, depth + 1, drawing, window, cx);
        (!inside.is_empty()).then(|| div().pl(px(18.)).children(inside))
    }

    fn disclosure(&self, block: &Block, open: bool, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (wash, faint) = (theme.bg_hover, theme.text_tertiary);
        let id = block.id.clone();
        div()
            .id(SharedString::from(format!("fold-{id}")))
            .role(Role::Button)
            .aria_label(if open { "Collapse" } else { "Expand" })
            .w(px(16.))
            .h(px(18.))
            .mr(px(2.))
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(4.))
            .text_color(faint)
            .cursor_pointer()
            .hover(move |style| style.bg(wash))
            .child(chevron(open))
            .on_click(cx.listener(move |this, _, _, cx| {
                if !this.flipped.remove(&id) {
                    this.flipped.insert(id.clone());
                }
                cx.notify();
            }))
    }

    /// The words of a block that can be picked as where to open.
    fn pickable(
        &self,
        block: &Block,
        words: impl IntoElement,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (wash, tint, accent) = (theme.bg_hover, theme.accent_bg, theme.accent);
        let on = self.target.as_ref() == Some(&block.id);
        let id = block.id.clone();
        div()
            .id(SharedString::from(format!("target-{id}")))
            .role(Role::Button)
            .aria_selected(on)
            .flex_1()
            .min_w_0()
            .mx(px(-4.))
            .px(px(4.))
            .py(px(1.))
            .rounded(px(4.))
            .cursor_pointer()
            .map(|this| {
                if on {
                    this.bg(tint).text_color(accent)
                } else {
                    this.hover(move |style| style.bg(wash))
                }
            })
            .tooltip(tooltip("Jump to this block when opening"))
            .child(words)
            .on_click(cx.listener(move |this, event: &ClickEvent, _, cx| {
                if event.click_count() == 2 {
                    cx.emit(Opened(Some(id.clone())));
                } else {
                    this.pick(&id, cx);
                }
            }))
            .into_any_element()
    }
}

fn host(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|url| url.host_str().map(|host| host.trim_start_matches("www.").to_string()))
        .unwrap_or_default()
}

/// 1, a, i, then round again.
fn count(number: usize, depth: usize) -> String {
    match depth % 3 {
        1 => {
            let (mut left, mut out) = (number, String::new());
            while left > 0 {
                out.insert(0, (b'a' + ((left - 1) % 26) as u8) as char);
                left = (left - 1) / 26;
            }
            out
        }
        2 => {
            let (mut left, mut out) = (number.min(39), String::new());
            for (size, letters) in [(10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
                while left >= size {
                    out.push_str(letters);
                    left -= size;
                }
            }
            out
        }
        _ => number.to_string(),
    }
}

/// The icon for a kind of property, or the plain text one for a kind this version hasn't met.
fn property_icon(kind: &str) -> IconName {
    match kind {
        "title" => "prop.title",
        "number" => "prop.number",
        "select" => "prop.select",
        "multi_select" => "prop.multi_select",
        "status" => "prop.status",
        "date" => "prop.date",
        "person" => "prop.person",
        "files" => "prop.files",
        "checkbox" => "prop.checkbox",
        "url" => "prop.url",
        "email" => "prop.email",
        "phone" => "prop.phone",
        "formula" => "prop.formula",
        "relation" => "prop.relation",
        "rollup" => "prop.rollup",
        "created_time" => "prop.created_time",
        "created_by" => "prop.created_by",
        "last_edited_time" => "prop.last_edited_time",
        "last_edited_by" => "prop.last_edited_by",
        "unique_id" => "prop.unique_id",
        _ => "prop.text",
    }
}

fn view_icon(layout: &str) -> IconName {
    match layout {
        "board" => "view.board",
        "calendar" => "view.calendar",
        "chart" => "view.chart",
        "dashboard" => "view.dashboard",
        "feed" => "view.feed",
        "form" => "view.form",
        "gallery" => "view.gallery",
        "list" => "view.list",
        "map" => "view.map",
        "timeline" => "view.timeline",
        _ => "view.table",
    }
}

fn value(cell: Option<&Cell>, cx: &App) -> AnyElement {
    let theme = cx.theme();
    match cell {
        None => div().into_any_element(),
        Some(Cell::Text { text }) => {
            div().truncate().child(SharedString::from(text.clone())).into_any_element()
        }
        Some(Cell::Chips { chips, status }) => div()
            .min_w_0()
            .flex()
            .items_center()
            .gap(px(4.))
            .overflow_hidden()
            .children(chips.iter().map(|chip| {
                let chip = Chip::new(chip.name.clone(), chip.color.clone()).small();
                if *status { chip.status() } else { chip }
            }))
            .into_any_element(),
        Some(Cell::Checkbox { checked }) => {
            phoenix_ui::icon(if *checked { "CheckSquare" } else { "Square" })
                .size(px(14.))
                .color(if *checked { theme.accent } else { theme.text_tertiary })
                .into_any_element()
        }
    }
}

/// Drawn by the column, so each is as wide as what's in it.
fn table(database: &Database, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let (line, wash, faint) = (theme.border, theme.bg_hover, theme.text_tertiary);
    let cell = |first: bool| {
        div()
            .h(px(28.))
            .flex()
            .items_center()
            .gap(px(4.))
            .overflow_hidden()
            .border_b_1()
            .border_color(line)
            .map(|this| if first { this.pr(px(8.)) } else { this.px(px(6.)).border_l_1() })
    };
    let head = |icon: IconName, name: &Arc<str>, first: bool| {
        cell(first)
            .text_color(faint)
            .child(phoenix_ui::icon(icon).size(px(14.)))
            .child(div().min_w_0().truncate().child(SharedString::from(name.clone())))
    };
    let count = match (database.rows.len(), database.total) {
        (0, _) => "No rows yet".to_string(),
        (_, 1) => "1 row".to_string(),
        (_, total) => format!("{total} rows"),
    };
    let view = database.view.as_ref().map(|view| {
        div().pb(px(6.)).flex().border_b_1().border_color(line).child(
            div()
                .h(px(24.))
                .flex()
                .items_center()
                .gap(px(6.))
                .rounded(px(6.))
                .bg(wash)
                .px(px(8.))
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .child(phoenix_ui::icon(view_icon(&view.layout)).size(px(14.)))
                .child(SharedString::from(view.name.clone())),
        )
    });
    let titles = database.rows.iter().map(|row| {
        let untitled = row.title.is_empty();
        let title = if untitled { "Untitled".into() } else { row.title.clone() };
        let title = div().min_w_0().truncate().child(SharedString::from(title));
        cell(true)
            .children(row.icon.as_ref().map(|icon| page_icon(Some(icon), "FileText", px(14.))))
            .child(if untitled {
                title.text_color(faint)
            } else {
                title.font_weight(FontWeight::MEDIUM)
            })
    });
    let columns = database.columns.iter().map(|column| {
        let cells = database.rows.iter().map(|row| {
            let inside = row.cells.get(&column.id).and_then(Option::as_ref);
            cell(false).child(value(inside, cx))
        });
        div()
            .flex_none()
            .max_w(px(180.))
            .child(head(property_icon(&column.kind), &column.name, false))
            .children(cells)
    });
    let title = div()
        .flex_1()
        .flex_shrink_0()
        .min_w(px(140.))
        .max_w(px(220.))
        .child(head("prop.title", &database.title_name, true))
        .children(titles);
    div()
        .mt(px(16.))
        .children(view)
        .child(
            div()
                .id("preview-table")
                .overflow_x_scroll()
                .flex()
                .text_size(px(12.))
                .child(title)
                .children(columns),
        )
        .child(div().mt(px(8.)).text_size(px(12.)).text_color(faint).child(count))
}

impl Render for PreviewPane {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (line, strong, dim, faint) =
            (theme.border, theme.text_primary, theme.text_secondary, theme.text_tertiary);
        let paper = theme.bg_primary;
        let whole = div()
            .id("preview-pane")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| this.key(event, cx)))
            .size_full()
            .flex()
            .flex_col();
        let Some(seed) = self.seed.clone() else {
            return whole;
        };
        let page = self.seen.get(&seed.id).cloned();
        let (title, muted) = match &page {
            Some(page) if !page.title.is_empty() => (page.title.clone().into(), false),
            Some(page) => {
                let line = page.first_line.clone().unwrap_or_else(|| "Untitled".into());
                (SharedString::from(line), true)
            }
            None => (seed.title.clone(), seed.muted),
        };
        let icon = page.as_ref().map_or(&seed.icon, |page| &page.icon);
        let plain = match &*seed.kind {
            "database" => "Database",
            "base" => "Table2",
            _ => "FileText",
        };
        let edited = page.as_ref().and_then(|page| parse_time(page.last_edited_at.as_ref()?));
        let id = seed.id.clone();
        let copy = cx.listener(move |this, _: &ClickEvent, _, cx| {
            crate::quick::copy_link(&id, this.target.as_deref(), cx);
        });
        let head = div()
            .h(px(36.))
            .flex_none()
            .flex()
            .items_center()
            .gap(px(2.))
            .border_b_1()
            .border_color(line)
            .pl(px(16.))
            .pr(px(4.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(12.))
                    .text_color(dim)
                    .child(seed.crumb.clone()),
            )
            .child(
                IconButton::new("copy-link", "Link2", "Copy link")
                    .size(px(28.), px(15.))
                    .color(faint)
                    .on_click(copy),
            )
            .child(
                IconButton::new(
                    "open-page",
                    "ArrowUpRight",
                    if &*seed.kind == "database" { "Open database" } else { "Open page" },
                )
                .size(px(28.), px(15.))
                .color(faint)
                .on_click(cx.listener(|this, _, _, cx| cx.emit(Opened(this.target.clone())))),
            );
        let outline = page.as_ref().and_then(|page| self.outline(page, cx));
        let mut body: Vec<AnyElement> = Vec::new();
        let mut top = div()
            .child(page_icon(icon.as_ref(), plain, px(32.)))
            .child(
                div()
                    .mt(px(8.))
                    .line_clamp(3)
                    .text_size(px(20.))
                    .line_height(relative(1.25))
                    .font_family(phoenix_ui::HEADING)
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(if muted { faint } else { strong })
                    .child(title),
            )
            .child(
                div()
                    .mt(px(4.))
                    .h(px(16.))
                    .truncate()
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(faint)
                    .children(edited.map(|at| format!("Edited {}", relative_time(at, now())))),
            );
        match page.as_deref() {
            Some(page) if page.database.is_some() => {
                top = top.children(page.database.as_ref().map(|database| table(database, cx)));
            }
            Some(page) => {
                let mut drawing = Drawing { left: MOST_BLOCKS };
                let empty = page.blocks.iter().all(|block| {
                    &*block.kind == "paragraph"
                        && block.children.is_empty()
                        && plain_is_empty(&block.content)
                });
                if !page.properties.is_empty() {
                    top =
                        top.child(
                            div()
                                .mt(px(12.))
                                .pb(px(12.))
                                .flex()
                                .flex_col()
                                .gap(px(2.))
                                .border_b_1()
                                .border_color(line)
                                .children(page.properties.iter().map(|property| {
                                    div()
                                        .min_h(px(24.))
                                        .flex()
                                        .items_center()
                                        .gap(px(8.))
                                        .text_size(px(12.))
                                        .child(
                                            div()
                                                .w(px(104.))
                                                .flex_none()
                                                .flex()
                                                .items_center()
                                                .gap(px(6.))
                                                .text_color(dim)
                                                .child(
                                                    phoenix_ui::icon(property_icon(&property.kind))
                                                        .size(px(14.))
                                                        .color(faint),
                                                )
                                                .child(div().min_w_0().truncate().child(
                                                    SharedString::from(property.name.clone()),
                                                )),
                                        )
                                        .child(
                                            div()
                                                .flex_1()
                                                .min_w_0()
                                                .child(value(property.value.as_ref(), cx)),
                                        )
                                })),
                        );
                }
                if empty && page.properties.is_empty() {
                    top = top.child(
                        div()
                            .mt(px(16.))
                            .text_size(px(13.))
                            .text_color(faint)
                            .child("This page is empty"),
                    );
                } else if !empty {
                    top = top.pb(px(16.));
                    body = self.blocks(&page.blocks, 0, &mut drawing, window, cx);
                }
            }
            None if self.failed => {
                top = top.child(
                    div()
                        .mt(px(16.))
                        .flex()
                        .gap(px(4.))
                        .text_size(px(13.))
                        .text_color(dim)
                        .child("Couldn’t load the preview ·")
                        .child(
                            div()
                                .id("try-again")
                                .role(Role::Button)
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(strong)
                                .underline()
                                .cursor_pointer()
                                .child("Try again")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.failed = false;
                                    this.fetch(cx);
                                    cx.notify();
                                })),
                        ),
                );
            }
            None => {
                let bars: [(f32, Pixels); 5] = [
                    (370., px(0.)),
                    (310., px(0.)),
                    (250., px(0.)),
                    (280., px(8.)),
                    (246., px(0.)),
                ];
                top = top.child(div().mt(px(16.)).flex().flex_col().gap(px(10.)).children(
                    bars.into_iter().enumerate().map(|(ix, (width, above))| {
                        div().pt(above).child(Skeleton::new(("line", ix), px(width), px(12.)))
                    }),
                ));
            }
        }
        // A different page fades in over the old one's place instead of snapping.
        let top = motion::fade_in(
            top.flex_none(),
            SharedString::from(format!("preview-{}", seed.id)),
            cx,
        );
        whole.child(head).children(outline).child(
            div()
                .flex_1()
                .min_h_0()
                .relative()
                .child(
                    div()
                        .id("preview")
                        .size_full()
                        .overflow_y_scroll()
                        .track_scroll(&self.scroll)
                        .px(px(20.))
                        .pt(px(20.))
                        .pb(px(40.))
                        .flex()
                        .flex_col()
                        .text_size(px(12.))
                        .line_height(relative(1.55))
                        .child(top)
                        .children(body),
                )
                .child(scrollbar("preview-scrollbar", &self.scroll))
                .child(div().absolute().left_0().right_0().bottom_0().h(px(56.)).bg(
                    linear_gradient(
                        180.,
                        linear_color_stop(paper.opacity(0.), 0.),
                        linear_color_stop(paper, 1.),
                    ),
                )),
        )
    }
}

fn plain_is_empty(content: &Value) -> bool {
    plain(content).trim().is_empty()
}
