//! Drawing the page. Sizes and spacing are the web editor's (apps/web/src/editor/theme/notion.css).

use crate::edit::word_at;
use crate::editor::{Caret, Editor, EditorEvent, Grain, Selection, TITLE};
use crate::keys::CONTEXT;
use crate::line::{Line, Wash};
use crate::rows::{bullets_within, is_box, is_toggle, numbered};
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, Div, ElementInputHandler, Font, FontWeight, Hsla,
    InteractiveElement, IntoElement, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent,
    ParentElement, Pixels, Point, Render, SharedString, StatefulInteractiveElement,
    StrikethroughStyle, Styled, StyledImage, TextAlign, TextRun, UnderlineStyle, Window, canvas,
    div, font, img, list, point, prelude::FluentBuilder, px, relative,
};
use phoenix_doc::{Block, BlockId, Kind, Marks, RichText, Table};
use phoenix_ui::{
    ActiveTheme, HEADING, INLINE_MONO, Icon, IconName, Images, MONO, SANS, SERIF, Skeleton, icon,
    page_icon, scrollbar,
};
use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

const INDENT: f32 = 24.;
const COLUMN: Pixels = px(708.);
const GUTTER: Pixels = px(96.);
const BELOW: Pixels = px(240.);
const LINK_EDGE: f32 = 0.35;

/// How one block's text looks before any styling within it.
#[derive(Clone)]
struct Look {
    font: Font,
    size: Pixels,
    line_height: Pixels,
    color: Hsla,
    align: TextAlign,
    strike: bool,
}

/// What a block is drawn inside of.
#[derive(Clone, Copy)]
struct Within {
    depth: usize,
    /// How many bulleted items it's within, which is what picks its bullet.
    bullets: usize,
    /// First on the page, or in its column.
    first: bool,
}

impl Editor {
    fn look(&self, cx: &App) -> Look {
        let small = self.setup.small_text;
        let family = match self.setup.font.as_ref() {
            "serif" => SERIF,
            "mono" => MONO,
            _ => SANS,
        };
        Look {
            font: font(family),
            size: px(if small { 14. } else { 16. }),
            line_height: px(if small { 21. } else { 24. }),
            color: cx.theme().text_primary,
            align: TextAlign::Left,
            strike: false,
        }
    }

    fn heading_font(&self) -> Font {
        let mut font = match self.setup.font.as_ref() {
            "serif" => font(SERIF),
            "mono" => font(MONO),
            _ => font(HEADING),
        };
        font.weight = FontWeight::SEMIBOLD;
        font
    }

    /// The text of a block, with whatever of the selection and caret is in it.
    fn line(
        &self,
        id: Option<&BlockId>,
        text: &RichText,
        look: &Look,
        hint: Option<&'static str>,
        window: &Window,
        cx: &App,
    ) -> Line {
        let theme = cx.theme();
        let focused = self.focus.is_focused(window);
        let mut line = Line {
            id: id.cloned(),
            text: SharedString::from(text.text.clone()),
            runs: Vec::new(),
            font_size: look.size,
            line_height: look.line_height,
            align: look.align,
            placeholder: None,
            washes: Vec::new(),
            links: Vec::new(),
            selection: None,
            selection_color: theme.selection,
            caret: None,
            reveal: None,
            lines: self.lines.clone(),
        };
        self.style(text, look, &mut line, cx);
        let Some(id) = id else {
            return line;
        };
        let head = self.selection.as_ref().map(|s| &s.head).filter(|head| head.block == *id);
        if let Some(head) = head {
            if focused && self.caret_on && !self.has_range() {
                line.caret = Some((head.offset, look.color));
            }
            line.reveal = self.reveal.then_some(head.offset);
            if let Some(range) = self.composing.clone() {
                underline(&mut line.runs, range, look.color);
            }
        }
        if let Some(range) = self.selected_in(id, text.len()) {
            line.selection = Some(range);
        }
        if let Some(hint) = hint.filter(|_| text.is_empty()) {
            let run = TextRun {
                len: hint.len(),
                font: look.font.clone(),
                color: theme.text_quaternary,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            line.placeholder = Some((hint.into(), run));
        }
        line
    }

    /// The selected part of a block, and whether the selection carries on after it.
    fn selected_in(&self, id: &BlockId, len: usize) -> Option<(Range<usize>, bool)> {
        let (start, end) = self.ends().filter(|(start, end)| start != end)?;
        let here = self.order_of(id)?;
        let (first, last) = (self.order_of(&start.block)?, self.order_of(&end.block)?);
        if here < first || here > last {
            return None;
        }
        let from = if here == first { start.offset } else { 0 };
        let to = if here == last { end.offset } else { len };
        (from < to || here < last).then_some((from..to, here < last))
    }

    /// Fills in the runs, highlights and links for `text`.
    fn style(&self, text: &RichText, look: &Look, line: &mut Line, cx: &App) {
        let theme = cx.theme();
        let plain = Marks::default();
        let mut cuts: Vec<usize> = [0, text.len()].into();
        cuts.extend(text.spans.iter().flat_map(|s| [s.range.start, s.range.end]));
        cuts.extend(text.atoms.iter().flat_map(|a| [a.range.start, a.range.end]));
        cuts.sort_unstable();
        cuts.dedup();
        for pair in cuts.windows(2) {
            let range = pair[0]..pair[1];
            let covers = |of: &Range<usize>| of.start <= range.start && range.end <= of.end;
            let marks = text.spans.iter().find(|s| covers(&s.range)).map_or(&plain, |s| &s.marks);
            let atom = text.atoms.iter().find(|a| covers(&a.range));
            let mut run = TextRun {
                len: range.len(),
                font: look.font.clone(),
                color: look.color,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            if let Some(color) = marks.color.as_deref().and_then(|name| theme.text_color(name)) {
                run.color = color;
            }
            if marks.code {
                run.font = font(INLINE_MONO);
                run.color = theme.code_inline_text;
                line.washes.push(Wash { range: range.clone(), color: theme.code_inline_bg });
            }
            if marks.bold {
                run.font.weight = run.font.weight.max_of(FontWeight::SEMIBOLD);
            }
            if marks.italic {
                run.font.style = gpui_kit::FontStyle::Italic;
            }
            if let Some(color) =
                marks.background.as_deref().and_then(|name| theme.background_color(name))
            {
                line.washes.push(Wash { range: range.clone(), color });
            }
            if marks.comment {
                line.washes.push(Wash { range: range.clone(), color: theme.comment_mark });
            }
            let mut edge = marks.underline.then_some(run.color);
            if marks.link.is_some() {
                line.links.push(range.clone());
                edge = Some(run.color.opacity(LINK_EDGE));
            }
            if let Some(atom) = atom {
                match (atom.name.as_ref(), atom.props.str_or("kind", "user")) {
                    ("mention", "page" | "link") => {
                        run.font.weight = run.font.weight.max_of(FontWeight::MEDIUM);
                        edge = Some(theme.text_quaternary);
                        line.links.push(range.clone());
                    }
                    ("mention", "date") => run.color = theme.text_secondary,
                    ("mention", "agent") => {
                        run.font.weight = run.font.weight.max_of(FontWeight::MEDIUM);
                        run.color = theme.ai;
                    }
                    ("mention", _) => {
                        run.font.weight = run.font.weight.max_of(FontWeight::MEDIUM);
                        run.color = theme.text_secondary;
                    }
                    _ => {
                        run.font = font(INLINE_MONO);
                        run.color = theme.text_secondary;
                    }
                }
            }
            if let Some(color) = edge {
                run.underline =
                    Some(UnderlineStyle { thickness: px(1.), color: Some(color), wavy: false });
            }
            if marks.strike || look.strike {
                run.strikethrough = Some(StrikethroughStyle {
                    thickness: px(1.),
                    color: Some(if look.strike { theme.text_tertiary } else { run.color }),
                });
            }
            line.runs.push(run);
        }
    }

    fn hint(&self, block: &Block, window: &Window) -> Option<&'static str> {
        let here = self.can_edit()
            && self.focus.is_focused(window)
            && self.selection.as_ref().is_some_and(|s| s.head.block == block.id);
        match block.kind {
            Kind::Callout | Kind::CodeBlock => None,
            Kind::Heading | Kind::ToggleHeading if here => Some(match block.props.level() {
                1 => "Heading 1",
                2 => "Heading 2",
                3 => "Heading 3",
                _ => "Heading",
            }),
            Kind::CheckListItem if here => Some("To-do"),
            Kind::BulletListItem | Kind::NumberedListItem if here => Some("List"),
            Kind::ToggleListItem if here => Some("Toggle"),
            Kind::Quote if here => Some("Quote"),
            Kind::Paragraph if here => Some("Write something"),
            _ => None,
        }
    }

    /// A block as it looks in a list of blocks, spacing included.
    fn block_view(
        &self,
        block: &Arc<Block>,
        number: Option<u32>,
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let mut look = self.look(cx);
        let props = &block.props;
        if let Some(color) = theme.text_color(props.str("textColor")) {
            look.color = color;
        }
        look.align = match props.str("textAlignment") {
            "center" => TextAlign::Center,
            "right" => TextAlign::Right,
            _ => TextAlign::Left,
        };
        let background = theme.background_color(props.str("backgroundColor"));
        let (mut top, mut bottom) = (px(0.), px(0.));
        let hint = self.hint(block, window);
        let id = &block.id;
        let one = look.line_height;
        let beside = |marker: AnyElement, text: Line| {
            div()
                .flex()
                .items_start()
                .child(
                    div()
                        .w(px(INDENT))
                        .h(one)
                        .flex()
                        .flex_none()
                        .items_center()
                        .justify_center()
                        .child(marker),
                )
                .child(div().flex_1().min_w_0().child(text))
        };
        let content: Div =
            match &block.kind {
                Kind::Paragraph => {
                    div().child(self.line(Some(id), &block.text, &look, hint, window, cx))
                }
                Kind::Heading | Kind::ToggleHeading => {
                    let level = props.level();
                    let scale = look.size / px(16.);
                    let (size, height, above, below) = match level {
                        1 => (30., 39., 32., 4.),
                        2 => (24., 31.2, 22., 2.),
                        3 => (20., 26., 16., 1.),
                        _ => (16., 24., 12., 1.),
                    };
                    top = px(if within.first { 4. } else { above });
                    bottom = px(below);
                    look.font = self.heading_font();
                    (look.size, look.line_height) = (px(size * scale), px(height * scale));
                    let text = self.line(Some(id), &block.text, &look, hint, window, cx);
                    if block.kind == Kind::ToggleHeading {
                        let open = self.open.contains(id);
                        div()
                            .flex()
                            .items_start()
                            .child(self.toggle(id, open, look.line_height, cx))
                            .child(div().flex_1().min_w_0().child(text))
                    } else {
                        div().child(text)
                    }
                }
                Kind::BulletListItem => {
                    let bullet = match within.bullets % 3 {
                        0 => "•",
                        1 => "◦",
                        _ => "▪",
                    };
                    let mark = div().text_size(px(20.)).line_height(one).child(bullet);
                    beside(
                        mark.text_color(look.color).into_any_element(),
                        self.line(Some(id), &block.text, &look, hint, window, cx),
                    )
                }
                Kind::NumberedListItem => {
                    let mark = div()
                        .text_size(look.size)
                        .line_height(one)
                        .text_color(look.color)
                        .whitespace_nowrap()
                        .child(format!("{}.", number.unwrap_or(1)));
                    beside(
                        mark.into_any_element(),
                        self.line(Some(id), &block.text, &look, hint, window, cx),
                    )
                }
                Kind::CheckListItem => {
                    let checked = props.bool("checked");
                    if checked {
                        look.color = theme.text_secondary;
                        look.strike = true;
                    }
                    let mark = self.checkbox(id, checked, cx);
                    beside(mark, self.line(Some(id), &block.text, &look, hint, window, cx))
                }
                Kind::ToggleListItem => {
                    let open = self.open.contains(id);
                    let text = self.line(Some(id), &block.text, &look, hint, window, cx);
                    div()
                        .flex()
                        .items_start()
                        .child(self.toggle(id, open, one, cx))
                        .child(div().flex_1().min_w_0().child(text))
                }
                Kind::Quote => {
                    (top, bottom) = (px(6.), px(6.));
                    div().child(
                        div()
                            .border_l(px(3.))
                            .border_color(look.color)
                            .pl(px(14.))
                            .child(self.line(Some(id), &block.text, &look, hint, window, cx)),
                    )
                }
                Kind::Callout => return self.callout(block, &look, within, window, cx),
                Kind::CodeBlock => {
                    (top, bottom) = (px(1.), px(1.));
                    look.font = font(MONO);
                    (look.size, look.line_height) = (look.size * 0.85, look.size * 0.85 * 1.5);
                    look.color = theme.text_primary;
                    div().py(px(0.)).child(
                        div()
                            .rounded(px(6.))
                            .bg(theme.bg_sidebar)
                            .pt(px(30.))
                            .px(px(20.))
                            .pb(px(26.))
                            .child(self.line(Some(id), &block.text, &look, None, window, cx)),
                    )
                }
                Kind::Divider => div().child(div().my(px(6.)).h(px(1.)).bg(theme.border_strong)),
                Kind::PageBreak => div().child(
                    div().my(px(6.)).border_t_1().border_dashed().border_color(theme.border_strong),
                ),
                Kind::Image => self.image(block, window, cx),
                Kind::Bookmark => self.bookmark(block, window, cx),
                Kind::ChildPage | Kind::LinkToPage => self.page_link(block, cx),
                Kind::Table => match &block.table {
                    Some(table) => {
                        (top, bottom) = (px(9.), px(12.));
                        self.table(id, table, &look, window, cx)
                    }
                    None => div(),
                },
                Kind::ColumnList => {
                    (top, bottom) = (px(1.), px(2.));
                    let total: f64 =
                        block.children.iter().map(|c| c.props.number("width").unwrap_or(1.)).sum();
                    div().flex().items_start().gap(px(46.)).children(block.children.iter().map(
                        |column| {
                            let width = column.props.number("width").unwrap_or(1.) / total.max(0.1);
                            div()
                                .flex_grow(width as f32)
                                .flex_basis(px(0.))
                                .min_w_0()
                                .children(self.nested(&column.children, 0, 0, window, cx))
                        },
                    ))
                }
                _ => self.elsewhere(block, cx),
            };
        div()
            .pl(px(INDENT * within.depth as f32))
            .pt(px(1.) + top)
            .pb(bottom)
            .child(
                content
                    .py(px(3.))
                    .when_some(background, |this, color| this.bg(color).rounded(px(3.))),
            )
            .into_any_element()
    }

    /// Blocks inside a box, all of them at once.
    fn nested(
        &self,
        blocks: &[Arc<Block>],
        depth: usize,
        bullets: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let mut out = Vec::new();
        for (i, (block, number)) in numbered(blocks).enumerate() {
            let within = Within { depth, bullets, first: i == 0 && depth == 0 };
            out.push(self.block_view(block, number, within, window, cx));
            if !is_box(block) && (!is_toggle(&block.kind) || self.open.contains(&block.id)) {
                let bullets = bullets_within(&block.kind, bullets);
                out.extend(self.nested(&block.children, depth + 1, bullets, window, cx));
            }
        }
        out
    }

    fn callout(
        &self,
        block: &Arc<Block>,
        look: &Look,
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let color = block.props.str_or("color", "gray");
        let background = theme.background_color(color).unwrap_or(theme.bg_secondary);
        let named = block.props.str("iconName");
        let tint = match block.props.str("iconColor") {
            "" => color,
            other => other,
        };
        let tint = theme.named(&format!("callout-icon-{tint}")).unwrap_or(look.color);
        let mark = match Icon::lucide(named).filter(|_| !named.is_empty()) {
            Some(icon) => icon.size(px(20.)).color(tint).into_any_element(),
            None => div()
                .text_size(look.size * 1.25)
                .line_height(look.line_height)
                .text_color(theme.emoji_ink)
                .child(SharedString::from(block.props.str_or("icon", "💡").to_string()))
                .into_any_element(),
        };
        let text = self.line(Some(&block.id), &block.text, look, None, window, cx);
        div()
            .pl(px(INDENT * within.depth as f32))
            .pt(px(5.))
            .pb(px(4.))
            .child(
                div()
                    .rounded(px(6.))
                    .bg(background)
                    .px(px(12.))
                    .py(px(16.))
                    .child(
                        div()
                            .flex()
                            .items_start()
                            .gap(px(8.))
                            .child(
                                div()
                                    .w(px(24.))
                                    .h(look.line_height)
                                    .flex()
                                    .flex_none()
                                    .items_center()
                                    .justify_center()
                                    .child(mark),
                            )
                            // The room its colour button takes in the web app.
                            .child(div().flex_1().min_w_0().pr(px(32.)).child(text)),
                    )
                    .child(div().pl(px(32.)).children(self.nested(
                        &block.children,
                        0,
                        0,
                        window,
                        cx,
                    ))),
            )
            .into_any_element()
    }

    fn checkbox(&self, id: &BlockId, checked: bool, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let block = id.clone();
        div()
            .id(SharedString::from(format!("check-{id}")))
            .size(px(16.))
            .rounded(px(3.))
            .flex()
            .items_center()
            .justify_center()
            .when(self.can_edit(), |this| this.cursor_pointer())
            .map(|this| {
                if checked {
                    this.bg(theme.accent).child(icon("Check").size(px(12.)).color(Hsla::white()))
                } else {
                    this.border(px(1.5))
                        .border_color(theme.text_primary)
                        .hover(move |s| s.bg(hover))
                }
            })
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| this.toggle_check(&block, cx)))
            .into_any_element()
    }

    fn toggle(
        &self,
        id: &BlockId,
        open: bool,
        height: Pixels,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (hover, color) = (theme.bg_hover, theme.text_primary);
        let block = id.clone();
        div()
            .w(px(INDENT))
            .h(height)
            .flex()
            .flex_none()
            .items_center()
            .child(
                div()
                    .id(SharedString::from(format!("toggle-{id}")))
                    .size(px(22.))
                    .rounded(px(4.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(
                        cx.listener(move |this, _: &ClickEvent, _, cx| {
                            this.toggle_open(&block, cx)
                        }),
                    )
                    .child(
                        canvas(
                            |_, _, _| {},
                            move |bounds, (), window, _| {
                                triangle(bounds.center(), open, color, window)
                            },
                        )
                        .size_full(),
                    ),
            )
            .into_any_element()
    }

    fn image(&self, block: &Block, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let props = &block.props;
        let address = SharedString::from(props.str("url").to_string());
        if address.is_empty() {
            return self.card("Image", "Image", "No image yet".into(), None, cx);
        }
        let caption = props.str("caption").to_string();
        let width = props.number("previewWidth").map(|w| px(w as f32));
        let picture = match Images::get(&address, window, cx) {
            Some(image) => img(image)
                .max_w_full()
                .when_some(width, |this, width| this.w(width))
                .rounded(px(3.))
                .into_any_element(),
            None => Skeleton::new(
                SharedString::from(format!("image-{}", block.id)),
                width.unwrap_or(COLUMN),
                px(200.),
            )
            .into_any_element(),
        };
        div()
            .flex()
            .flex_col()
            .map(|this| match props.str("textAlignment") {
                "center" => this.items_center(),
                "right" => this.items_end(),
                _ => this.items_start(),
            })
            .child(picture)
            .when(!caption.is_empty(), |this| {
                this.child(
                    div()
                        .mt(px(6.))
                        .text_size(px(14.))
                        .line_height(px(20.))
                        .text_color(cx.theme().text_secondary)
                        .child(caption),
                )
            })
    }

    fn bookmark(&self, block: &Block, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let props = &block.props;
        let url = SharedString::from(props.str("url").to_string());
        if url.is_empty() {
            return self.card("Globe", "Bookmark", "No link yet".into(), None, cx);
        }
        let own = |name: &str| SharedString::from(props.str(name).to_string());
        let (title, description, picture, favicon) =
            (own("title"), own("description"), own("imageUrl"), own("favicon"));
        let picture = (!picture.is_empty()).then(|| Images::get(&picture, window, cx)).flatten();
        let favicon = (!favicon.is_empty()).then(|| Images::get(&favicon, window, cx)).flatten();
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let open = url.clone();
        div().child(
            div()
                .id(SharedString::from(format!("bookmark-{}", block.id)))
                .flex()
                .w_full()
                .min_h(px(72.))
                .overflow_hidden()
                .rounded(px(6.))
                .border_1()
                .border_color(theme.border_strong)
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                    cx.emit(EditorEvent::OpenUrl(open.clone()));
                }))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .justify_center()
                        .gap(px(4.))
                        .px(px(16.))
                        .py(px(12.))
                        .text_color(theme.text_primary)
                        .child(
                            div()
                                .truncate()
                                .text_size(px(14.))
                                .line_height(px(20.))
                                .child(if title.is_empty() { url.clone() } else { title }),
                        )
                        .when(!description.is_empty(), |this| {
                            this.child(
                                div()
                                    .line_clamp(2)
                                    .text_size(px(12.))
                                    .line_height(px(16.))
                                    .text_color(theme.text_secondary)
                                    .child(description),
                            )
                        })
                        .child(
                            div()
                                .mt(px(4.))
                                .flex()
                                .items_center()
                                .gap(px(6.))
                                .text_size(px(12.))
                                .line_height(px(16.))
                                .child(match favicon {
                                    Some(image) => img(image)
                                        .size(px(16.))
                                        .flex_none()
                                        .rounded(px(3.))
                                        .into_any_element(),
                                    None => icon("Globe")
                                        .size(px(14.))
                                        .color(theme.text_tertiary)
                                        .into_any_element(),
                                })
                                .child(div().min_w_0().truncate().child(url)),
                        ),
                )
                .when_some(picture, |this, picture| {
                    this.child(
                        img(picture)
                            .w(relative(0.33))
                            .max_w(px(250.))
                            .min_h(px(106.))
                            .flex_none()
                            .object_fit(gpui_kit::ObjectFit::Cover),
                    )
                }),
        )
    }

    fn page_link(&self, block: &Block, cx: &mut Context<Self>) -> Div {
        let id = SharedString::from(block.props.str("pageId").to_string());
        let page = self.host.page(&id, cx);
        let theme = cx.theme();
        let (hover, active) = (theme.bg_hover, theme.bg_active);
        let title = page
            .as_ref()
            .map(|page| page.title.clone())
            .or_else(|| Some(SharedString::from(block.props.str("title").to_string())))
            .filter(|title| !title.is_empty())
            .unwrap_or_else(|| "Untitled".into());
        let link = block.kind == Kind::LinkToPage;
        div().child(
            div()
                .id(SharedString::from(format!("page-{}", block.id)))
                .flex()
                .items_center()
                .gap(px(6.))
                .rounded(px(6.))
                .py(px(4.))
                .pl(px(4.))
                .pr(px(8.))
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .active(move |s| s.bg(active))
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                    cx.emit(EditorEvent::OpenPage(id.clone()));
                }))
                .child(page_icon(page.and_then(|p| p.icon).as_ref(), "FileText", px(20.)))
                .when(link, |this| {
                    this.child(icon("ArrowUpRight").size(px(12.)).color(theme.text_tertiary))
                })
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .text_size(self.look(cx).size)
                        .line_height(px(24.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.text_primary)
                        .border_b_1()
                        .border_color(theme.text_quaternary)
                        .child(title),
                ),
        )
    }

    fn table(
        &self,
        id: &BlockId,
        table: &Table,
        look: &Look,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let mut look = look.clone();
        look.size = (look.size * 0.875).max(px(13.));
        look.line_height = look.size * 1.5;
        let (edge, head) = (theme.border_strong, theme.bg_secondary);
        let columns = table.rows.iter().map(Vec::len).max().unwrap_or(0);
        let width = |i: usize| px(table.widths.get(i).copied().flatten().unwrap_or(120.).max(120.));
        let rows = table.rows.iter().enumerate().map(|(r, row)| {
            div().flex().children((0..columns).map(|c| {
                let header = r < table.header_rows || c < table.header_cols;
                let mut look = look.clone();
                if header {
                    look.font.weight = FontWeight::MEDIUM;
                }
                let cell = row.get(c);
                let own = |name: &str| cell.map_or("", |cell| cell.props.str(name));
                if let Some(color) = theme.text_color(own("textColor")) {
                    look.color = color;
                }
                let background =
                    theme.background_color(own("backgroundColor")).or(header.then_some(head));
                div()
                    .w(width(c))
                    .flex_none()
                    .border_r_1()
                    .border_b_1()
                    .when(r == 0, |this| this.border_t_1())
                    .when(c == 0, |this| this.border_l_1())
                    .border_color(edge)
                    .px(px(9.))
                    .py(px(7.))
                    .when_some(background, |this, color| this.bg(color))
                    .children(cell.map(|cell| self.line(None, &cell.text, &look, None, window, cx)))
            }))
        });
        div().child(
            div()
                .id(SharedString::from(format!("table-{id}")))
                .overflow_x_scroll()
                .child(div().flex().flex_col().children(rows.collect::<Vec<_>>())),
        )
    }

    /// Blocks this version can't draw yet: what it is, and a way to see it.
    fn elsewhere(&self, block: &Block, cx: &mut Context<Self>) -> Div {
        let (mark, name): (IconName, &str) = match &block.kind {
            Kind::ChildDatabase | Kind::LinkedDatabase | Kind::LinkedBase => ("Table2", "Database"),
            Kind::Chart => ("BarChart3", "Chart"),
            Kind::Video => ("Video", "Video"),
            Kind::Audio => ("Music", "Audio"),
            Kind::File => ("Paperclip", "File"),
            Kind::Pdf => ("FileText", "PDF"),
            Kind::Embed => ("Globe", "Embed"),
            Kind::Equation => ("Sigma", "Equation"),
            Kind::TableOfContents => ("List", "Table of contents"),
            Kind::PageEmbed => ("FileText", "Embedded page"),
            Kind::SyncedBlock => ("RefreshCw", "Synced block"),
            Kind::Button => ("MousePointerClick", "Button"),
            Kind::FormEmbed => ("ClipboardList", "Form"),
            Kind::Whiteboard => ("PenTool", "Whiteboard"),
            Kind::Tabs => ("PanelTop", "Tabs"),
            Kind::AiBlock | Kind::AiImage | Kind::AgentEmbed => ("Sparkles", "AI"),
            _ => ("FileText", "Block"),
        };
        let props = &block.props;
        let detail = ["title", "name", "label", "latex", "url"]
            .iter()
            .map(|name| props.str(name))
            .find(|text| !text.is_empty())
            .unwrap_or("Open in browser")
            .to_string();
        let url = props.str("url");
        let file =
            matches!(block.kind, Kind::Video | Kind::Audio | Kind::File | Kind::Pdf | Kind::Embed);
        let url = (file && !url.is_empty()).then(|| SharedString::from(url.to_string()));
        let card = self.card(mark, name, detail.into(), Some(url), cx);
        div().child(card)
    }

    /// `open` is where a click goes: a link, or the page itself in the browser.
    fn card(
        &self,
        mark: IconName,
        name: &str,
        detail: SharedString,
        open: Option<Option<SharedString>>,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let active = theme.bg_active;
        let key = SharedString::from(format!("card-{name}-{detail}"));
        div().child(
            div()
                .id(key)
                .flex()
                .items_center()
                .gap(px(10.))
                .w_full()
                .min_h(px(46.))
                .px(px(14.))
                .rounded(px(6.))
                .bg(theme.bg_hover)
                .text_color(theme.text_secondary)
                .text_size(px(14.))
                .line_height(px(20.))
                .child(icon(mark).size(px(16.)).color(theme.text_tertiary))
                .child(SharedString::from(name.to_string()))
                .child(div().min_w_0().truncate().text_color(theme.text_tertiary).child(detail))
                .when_some(open, |this, open| {
                    this.cursor_pointer()
                        .hover(move |s| s.bg(active))
                        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                        .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                            cx.emit(match &open {
                                Some(url) => EditorEvent::OpenUrl(url.clone()),
                                None => EditorEvent::OpenInBrowser,
                            });
                        }))
                }),
        )
    }

    fn column(&self, content: impl IntoElement) -> Div {
        // A list lays its items out alone, so what centres the column has to come with it.
        div().w_full().flex().justify_center().child(
            div()
                .w_full()
                .px(GUTTER)
                .when(!self.setup.full_width, |this| this.max_w(COLUMN + GUTTER * 2.))
                .child(content),
        )
    }

    fn item(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if ix == 0 {
            return self.top(window, cx);
        }
        let Some(row) = self.rows.list.get(ix - 1).cloned() else {
            return div()
                .id("below")
                .h(BELOW)
                .when(self.can_edit(), |this| this.cursor_text())
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, _: &MouseDownEvent, window, cx| {
                        cx.stop_propagation();
                        window.focus(&this.focus, cx);
                        this.click_below(cx);
                    }),
                )
                .into_any_element();
        };
        let within = Within { depth: row.depth, bullets: row.bullets, first: ix == 1 };
        let block = self.block_view(&row.block, row.number, within, window, cx);
        self.column(block).into_any_element()
    }

    fn top(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let host = self.host.clone();
        let header = host.header(window, cx);
        let below = host.below_title(window, cx);
        let theme = cx.theme();
        let mut font = self.heading_font();
        font.weight = FontWeight::BOLD;
        let look = Look {
            font,
            size: px(40.),
            line_height: px(48.),
            color: theme.text_primary,
            align: TextAlign::Left,
            strike: false,
        };
        let id: BlockId = TITLE.into();
        let title = self.line(Some(&id), &self.title, &look, Some("Untitled"), window, cx);
        div()
            .child(
                div()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(header),
            )
            .child(self.column(title).pb(px(8.)))
            .children(below.map(|below| {
                // Its clicks are its own, as the header's are.
                let below = div()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(below);
                self.column(below)
            }))
            .into_any_element()
    }

    fn press(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.focus, cx);
        window.prevent_default();
        let Some((block, offset)) = self.lines.hit(event.position) else {
            return;
        };
        let head = Caret { block, offset };
        let grain = match event.click_count {
            1 => Grain::Character,
            2 => Grain::Word,
            _ => Grain::Block,
        };
        if event.modifiers.shift
            && let Some(selection) = &self.selection
        {
            let whole = Selection { anchor: selection.anchor.clone(), head };
            self.dragging = Some((
                Selection { anchor: whole.anchor.clone(), head: whole.anchor.clone() },
                Grain::Character,
            ));
            return self.select(whole, cx);
        }
        let selection = self.grown(&head, grain);
        self.dragging = Some((selection.clone(), grain));
        self.pointer = event.position;
        self.goal = None;
        self.select(selection, cx);
        self.reveal = false;
        self.scroll_while_dragging(window, cx);
    }

    /// A caret widened to its word or its block.
    fn grown(&self, at: &Caret, grain: Grain) -> Selection {
        let range = match (grain, self.text_of(&at.block)) {
            (Grain::Word, Some(text)) => word_at(&text, at.offset),
            (Grain::Block, Some(text)) => 0..text.len(),
            _ => at.offset..at.offset,
        };
        Selection {
            anchor: Caret { block: at.block.clone(), offset: range.start },
            head: Caret { block: at.block.clone(), offset: range.end },
        }
    }

    fn drag_to(&mut self, position: Point<Pixels>, cx: &mut Context<Self>) {
        self.pointer = position;
        let (Some((from, grain)), Some((block, offset))) =
            (self.dragging.clone(), self.lines.hit(position))
        else {
            return;
        };
        let to = self.grown(&Caret { block, offset }, grain);
        let key = |caret: &Caret| (self.order_of(&caret.block), caret.offset);
        let next = if key(&to.anchor) < key(&from.anchor) {
            Selection { anchor: from.head, head: to.anchor }
        } else {
            Selection { anchor: from.anchor, head: to.head }
        };
        if self.selection.as_ref() != Some(&next) {
            self.select(next, cx);
            self.reveal = false;
        }
    }

    fn release(&mut self, event: &MouseUpEvent, cx: &mut Context<Self>) {
        self.autoscroll = gpui_kit::Task::ready(());
        if self.dragging.take().is_none() || self.has_range() || event.click_count != 1 {
            return;
        }
        let Some(target) = self.link_under(event.position) else {
            return;
        };
        cx.emit(target);
    }

    fn link_under(&self, at: Point<Pixels>) -> Option<EditorEvent> {
        let (block, _) = self.lines.hit(at)?;
        let (bounds, shaped) = self.lines.get(&block)?;
        let text = self.text_of(&block)?;
        let under = |range: &Range<usize>| {
            shaped
                .boxes(range.clone(), false, bounds.size.width)
                .iter()
                .any(|area| area.contains(&(at - bounds.origin)))
        };
        if let Some(atom) = text.atoms.iter().find(|atom| under(&atom.range)) {
            return match atom.props.str("kind") {
                "page" => Some(EditorEvent::OpenPage(atom.props.str("id").to_string().into())),
                "link" => Some(EditorEvent::OpenUrl(atom.props.str("url").to_string().into())),
                _ => None,
            };
        }
        let span = text.spans.iter().find(|s| s.marks.link.is_some() && under(&s.range))?;
        Some(EditorEvent::OpenUrl(span.marks.link.clone()?.into()))
    }

    /// Keeps the page moving while a selection is dragged past its edge.
    fn scroll_while_dragging(&mut self, window: &Window, cx: &mut Context<Self>) {
        self.autoscroll = cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(16)).await;
                let going = this.update(cx, |this, cx| {
                    if this.dragging.is_none() {
                        return false;
                    }
                    let view = this.list.viewport_bounds();
                    let y = this.pointer.y;
                    let past = if y > view.bottom() - px(24.) {
                        y - (view.bottom() - px(24.))
                    } else if y < view.top() + px(24.) {
                        y - (view.top() + px(24.))
                    } else {
                        return true;
                    };
                    this.list.scroll_by(past.min(px(80.)).max(px(-80.)) * 0.3);
                    this.drag_to(this.pointer, cx);
                    cx.notify();
                    true
                });
                if !matches!(going, Ok(true)) {
                    break;
                }
            }
        });
    }
}

trait MaxWeight {
    fn max_of(self, other: FontWeight) -> FontWeight;
}

impl MaxWeight for FontWeight {
    fn max_of(self, other: FontWeight) -> FontWeight {
        if self.0 >= other.0 { self } else { other }
    }
}

/// Underlines what an input method is still working on.
fn underline(runs: &mut Vec<TextRun>, range: Range<usize>, color: Hsla) {
    let mut at = 0;
    let mut out = Vec::with_capacity(runs.len() + 2);
    for run in runs.drain(..) {
        let (start, end) = (at, at + run.len);
        at = end;
        let cut = |i: usize| i.clamp(start, end);
        let (from, to) = (cut(range.start), cut(range.end));
        for (piece, marked) in [(start..from, false), (from..to, true), (to..end, false)] {
            if piece.is_empty() {
                continue;
            }
            let mut run = TextRun { len: piece.len(), ..run.clone() };
            if marked {
                run.underline =
                    Some(UnderlineStyle { thickness: px(1.), color: Some(color), wavy: false });
            }
            out.push(run);
        }
    }
    *runs = out;
}

fn triangle(center: Point<Pixels>, open: bool, color: Hsla, window: &mut Window) {
    let (long, short) = (px(5.), px(4.));
    let points = if open {
        [point(-long, -short), point(long, -short), point(px(0.), short)]
    } else {
        [point(-short, -long), point(short, px(0.)), point(-short, long)]
    };
    let mut path = gpui_kit::PathBuilder::fill();
    path.move_to(center + points[0]);
    path.line_to(center + points[1]);
    path.line_to(center + points[2]);
    path.close();
    if let Ok(path) = path.build() {
        window.paint_path(path, color);
    }
}

impl Render for Editor {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.lines.clear();
        let editor = cx.entity();
        let focus = self.focus.clone();
        let state = self.list.clone();
        let root = div()
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .size_full()
            .relative()
            .bg(cx.theme().bg_primary)
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press));
        self.listen(root, cx)
            .child(list(state, cx.processor(Self::item)).size_full())
            .child(
                // Painted last, so the lines it asks about are where they are in this frame.
                canvas(
                    |_, _, _| {},
                    move |bounds, (), window, cx| {
                        window.handle_input(
                            &focus,
                            ElementInputHandler::new(bounds, editor.clone()),
                            cx,
                        );
                        editor.update(cx, |this, _| this.reveal = false);
                        if editor.read(cx).dragging.is_none() {
                            return;
                        }
                        let moved = editor.clone();
                        window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                            if phase.bubble() {
                                moved.update(cx, |this, cx| this.drag_to(event.position, cx));
                            }
                        });
                        window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                            if phase.bubble() && event.button == MouseButton::Left {
                                editor.update(cx, |this, cx| this.release(event, cx));
                            }
                        });
                    },
                )
                .absolute()
                .size_full(),
            )
            .child(scrollbar("page-scroll", &self.list))
    }
}
