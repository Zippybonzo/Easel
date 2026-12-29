//! A message's body on screen: paragraphs, lists, code, pictures, stickers and GIFs.

use crate::body::{Block, Body, Part, Picture};
use crate::flow::{Act, Flow, FlowKey, Flows, Paragraph, Pen, TextStyle};
use gpui_kit::{
    AnyElement, App, Div, FontWeight, Hsla, InteractiveElement, IntoElement, ObjectFit,
    ParentElement, Pixels, SharedString, StatefulInteractiveElement, Styled, StyledImage, Window,
    div, img, prelude::FluentBuilder, px, size,
};
use phoenix_core::{Config, store};
use phoenix_ui::{ActiveTheme, Images, MONO, SANS};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

enum Shown {
    Text(Rc<Paragraph>),
    Quote(Rc<Paragraph>),
    Small(Rc<Paragraph>),
    Heading(Rc<Paragraph>),
    Item { marker: SharedString, depth: usize, first: bool, last: bool, text: Rc<Paragraph> },
    Code(Rc<Paragraph>),
}

impl Shown {
    fn paragraph(&self) -> &Rc<Paragraph> {
        match self {
            Self::Text(text)
            | Self::Quote(text)
            | Self::Small(text)
            | Self::Heading(text)
            | Self::Item { text, .. }
            | Self::Code(text) => text,
        }
    }
}

/// A body ready to draw. It's kept for as long as the message and the names in it stay the same,
/// so scrolling past a message again costs nothing but paint.
pub(crate) struct Words {
    blocks: Vec<Shown>,
    sticker: Option<SharedString>,
    images: Vec<Picture>,
    gifs: Vec<Picture>,
    pub chess: Option<Arc<str>>,
}

/// Selected text and clicks, for words in a conversation.
pub(crate) struct Around<'a> {
    pub flows: &'a Flows,
    pub selected: &'a dyn Fn(&FlowKey, usize) -> Option<Range<usize>>,
    pub act: &'a Act,
}

impl Words {
    /// `after` follows the last words, small and grey: "(edited)", or a time.
    pub fn new(body: &Body, color: Hsla, after: Option<&str>, pen: &Pen) -> Self {
        let theme = pen.theme;
        let mut blocks = Vec::with_capacity(body.blocks.len());
        for (i, block) in body.blocks.iter().enumerate() {
            let after = after.filter(|_| i + 1 == body.blocks.len());
            let write = |parts: &[Part], style: TextStyle| {
                Rc::new(Paragraph::new(parts, style, pen, None, after))
            };
            blocks.push(match block {
                Block::Text(parts) if body.jumbo => {
                    let style = TextStyle { jumbo: true, ..TextStyle::new(40., 50., color) };
                    Shown::Text(write(parts, style))
                }
                Block::Text(parts) => Shown::Text(write(parts, TextStyle::new(14., 21., color))),
                Block::Quote(parts) => {
                    Shown::Quote(write(parts, TextStyle::new(14., 21., theme.text_secondary)))
                }
                Block::Small(parts) => {
                    Shown::Small(write(parts, TextStyle::new(12., 18., theme.text_tertiary)))
                }
                Block::Heading(level, parts) => {
                    let (size, height) = [(20., 28.), (17., 24.), (15., 22.)][*level as usize - 1];
                    let weight = FontWeight::SEMIBOLD;
                    let style = TextStyle { weight, ..TextStyle::new(size, height, color) };
                    Shown::Heading(write(parts, style))
                }
                Block::Item { number, depth, parts } => {
                    let same = |at: Option<usize>| {
                        matches!(at.and_then(|at| body.blocks.get(at)), Some(Block::Item { .. }))
                    };
                    Shown::Item {
                        marker: match number {
                            Some(number) => format!("{number}.").into(),
                            None => ["•", "◦", "▪", "▪"][*depth].into(),
                        },
                        depth: *depth,
                        first: !same(i.checked_sub(1)),
                        last: !same(Some(i + 1)),
                        text: write(parts, TextStyle::new(14., 21., color)),
                    }
                }
                Block::Code(code) => {
                    let style = TextStyle::new(13., 19., theme.text_primary);
                    Shown::Code(Rc::new(Paragraph::code(code, style, theme)))
                }
            });
        }
        Self {
            blocks,
            sticker: body.sticker.as_ref().map(|file| format!("/api/files/{file}").into()),
            images: body.images.clone(),
            gifs: body.gifs.clone(),
            chess: body.chess.clone(),
        }
    }

    /// Something that happened: who did it, what, and when, in one line.
    pub fn system(body: &Body, who: Option<&str>, when: &str, pen: &Pen) -> Self {
        let style = TextStyle::new(13., 20., pen.theme.text_secondary);
        let parts = match body.blocks.first() {
            Some(Block::Text(parts)) => parts.as_slice(),
            _ => &[],
        };
        let line = Rc::new(Paragraph::new(parts, style, pen, who, Some(when)));
        Self {
            blocks: vec![Shown::Text(line)],
            sticker: None,
            images: Vec::new(),
            gifs: Vec::new(),
            chess: None,
        }
    }

    /// Whether there are words, or only pictures.
    pub fn has_text(&self) -> bool {
        !self.blocks.is_empty()
    }

    pub fn block_count(&self) -> usize {
        self.blocks.len()
    }

    pub fn paragraph(&self, block: usize) -> Option<&Rc<Paragraph>> {
        self.blocks.get(block).map(Shown::paragraph)
    }

    /// `message` keys what's selected in it. Without `around`, it's only to look at.
    pub fn draw(
        &self,
        message: &Arc<str>,
        around: Option<&Around>,
        window: &mut Window,
        cx: &mut App,
    ) -> Div {
        let mut out = div().w_full().min_w_0().font_family(SANS);
        for (i, block) in self.blocks.iter().enumerate() {
            let mut flow = Flow::new(block.paragraph().clone());
            if let Some(around) = around {
                let key = FlowKey { message: message.clone(), block: i };
                let selected = (around.selected)(&key, block.paragraph().len());
                flow = flow.place(key, around.flows, selected).act(around.act.clone());
            }
            let theme = cx.theme();
            out = out.child(match block {
                Shown::Text(_) => div().w_full().child(flow).into_any_element(),
                Shown::Small(_) => div().w_full().mt(px(1.)).child(flow).into_any_element(),
                Shown::Heading(_) => div()
                    .w_full()
                    .mt(px(if i == 0 { 2. } else { 6. }))
                    .mb(px(2.))
                    .child(flow)
                    .into_any_element(),
                Shown::Quote(_) => div()
                    .w_full()
                    .my(px(2.))
                    .pl(px(10.))
                    .border_l_3()
                    .border_color(theme.border_strong)
                    .child(flow)
                    .into_any_element(),
                Shown::Item { marker, depth, first, last, .. } => div()
                    .w_full()
                    .flex()
                    .pl(px(18. * *depth as f32))
                    .when(*first, |row| row.mt(px(2.)))
                    .when(*last, |row| row.mb(px(2.)))
                    .child(
                        div()
                            .w(px(22.))
                            .flex_none()
                            .pr(px(6.))
                            .flex()
                            .justify_end()
                            .text_size(px(14.))
                            .line_height(px(21.))
                            .text_color(theme.text_tertiary)
                            .child(marker.clone()),
                    )
                    .child(div().flex_1().min_w_0().child(flow))
                    .into_any_element(),
                Shown::Code(_) => div()
                    .id(("code", i))
                    .my(px(4.))
                    .w_full()
                    .overflow_x_scroll()
                    .rounded(px(6.))
                    .border_1()
                    .border_color(theme.border)
                    .bg(theme.bg_secondary)
                    .py(px(8.))
                    .px(px(10.))
                    .font_family(MONO)
                    .child(div().flex().child(flow))
                    .into_any_element(),
            });
        }
        if let Some(sticker) = &self.sticker {
            out = out.child(sticker_view(sticker, window, cx));
        }
        if !self.images.is_empty() {
            let many = self.images.len() > 1;
            let images = self.images.iter().enumerate();
            let images = images.map(|(i, image)| picture(i, image, many, window, cx));
            let images = images.collect::<Vec<_>>();
            out = out.child(div().mt(px(4.)).flex().flex_wrap().gap(px(4.)).children(images));
        }
        for (i, gif) in self.gifs.iter().enumerate() {
            out = out.child(gif_view(i, gif, window, cx));
        }
        out
    }
}

/// The space a picture takes: its own size, shrunk to fit.
fn fit(picture: &Picture) -> gpui_kit::Size<Pixels> {
    let scale = (400. / picture.width).min(300. / picture.height).min(1.);
    let side = |length: f32| px((length * scale).round().max(1.));
    size(side(picture.width), side(picture.height))
}

fn sticker_view(address: &SharedString, window: &mut Window, cx: &mut App) -> AnyElement {
    let slot = div().id("sticker").mt(px(4.)).size(px(160.));
    match Images::get(address, window, cx) {
        Some(image) => slot
            .child(img(image).id("sticker-image").size_full().object_fit(ObjectFit::Contain))
            .into_any_element(),
        None => slot.into_any_element(),
    }
}

fn picture(i: usize, image: &Picture, many: bool, window: &mut Window, cx: &mut App) -> AnyElement {
    let area = if many { size(px(200.), px(200.)) } else { fit(image) };
    let full = format!("/api/files/{}", image.source);
    let smaller = SharedString::from(format!("{full}?v=medium"));
    // One just uploaded may not have a smaller copy yet.
    let found = Images::get(&smaller, window, cx).or_else(|| {
        Images::failed(&smaller, cx).then(|| Images::get(&full.clone().into(), window, cx))?
    });
    let theme = cx.theme();
    div()
        .id(("image", i))
        .w(area.width)
        .h(area.height)
        .max_w_full()
        .rounded(px(8.))
        .overflow_hidden()
        .bg(theme.bg_hover)
        .cursor_pointer()
        .on_click(move |_, _, cx| {
            if let Ok(url) = cx.global::<Config>().server.join(&full) {
                cx.open_url(url.as_str());
            }
        })
        .children(found.map(|image| {
            img(image).id("picture").size_full().rounded(px(8.)).object_fit(ObjectFit::Cover)
        }))
        .into_any_element()
}

/// Every GIF comes through Easel, so GIPHY and Tenor never see who's reading.
pub(crate) fn gif_address(url: &str) -> SharedString {
    let url: String = url::form_urlencoded::byte_serialize(url.as_bytes()).collect();
    format!("/api/chat/gifs/media?u={url}").into()
}

fn gif_view(i: usize, gif: &Picture, window: &mut Window, cx: &mut App) -> AnyElement {
    let area = fit(gif);
    let found = Images::get(&gif_address(&gif.source), window, cx);
    let theme = cx.theme();
    let group = SharedString::from(format!("gif-{i}"));
    div()
        .id(("gif", i))
        .group(group.clone())
        .relative()
        .mt(px(4.))
        .w(area.width)
        .h(area.height)
        .max_w_full()
        .rounded(px(8.))
        .overflow_hidden()
        .bg(theme.bg_hover)
        .children(found.map(|image| {
            img(image).id("moving").size_full().rounded(px(8.)).object_fit(ObjectFit::Cover)
        }))
        .child(
            div()
                .absolute()
                .left(px(6.))
                .bottom(px(6.))
                .px(px(4.))
                .rounded(px(4.))
                .bg(Hsla::black().opacity(0.5))
                .text_color(Hsla::white().opacity(0.8))
                .text_size(px(10.))
                .line_height(px(16.))
                .font_weight(FontWeight::BOLD)
                .group_hover(group, |s| s.opacity(0.))
                .child("GIF"),
        )
        .into_any_element()
}

/// Whether someone's own server is what `url` points at, so a link opens here.
pub(crate) fn in_app(url: &str, cx: &App) -> Option<phoenix_core::Route> {
    let server = &cx.global::<Config>().server;
    let slug = store(cx).read(cx).workspace.slug.clone();
    let url = server.join(url).ok()?;
    if url.origin() != server.origin() {
        return None;
    }
    // Another workspace's pages open in the browser, which can switch.
    let route = phoenix_core::Route::parse(url.path())?;
    let ours = !url.path().starts_with("/w/") || url.path().starts_with(&format!("/w/{slug}"));
    ours.then_some(route)
}
