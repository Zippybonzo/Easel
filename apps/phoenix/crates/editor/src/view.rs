//! Drawing the page. Sizes and spacing are the web editor's (apps/web/src/editor/theme/notion.css).

use crate::code::Paint;
use crate::editor::{Editor, EditorEvent, TITLE};
use crate::float::spot;
use crate::gesture::Gesture;
use crate::handle::does;
use crate::keys::CONTEXT;
use crate::labels;
use crate::line::{Decor, Drawing, Line, Wash};
use crate::math::{LARGER, Math};
use crate::media::reveal;
use crate::rows::{Shade, bullets_within, is_box, numbered, shade_of};
use gpui_kit::{
    AnyElement, App, AppContext, ClickEvent, ContentMask, Context, Div, ElementInputHandler,
    ExternalPaths, Font, FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, ParentElement, Pixels, Point, Render, Role,
    SharedString, StatefulInteractiveElement, StrikethroughStyle, Styled, TextAlign, TextRun,
    Toggled, UnderlineStyle, Window, canvas, div, fill, font, list, point, prelude::FluentBuilder,
    px, transparent_black,
};
use phoenix_doc::{Atom, Block, BlockId, Kind, Marks, RichText};
use phoenix_ui::{
    ActiveTheme, COLORS, HEADING, INLINE_MONO, Icon, IconName, IconPicked, IconPicker, IconTab,
    MONO, Menu, PageIcon, SANS, SERIF, color_swatch, icon, open_popover, scrollbar,
};
use serde_json::json;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

const INDENT: f32 = 24.;
/// How far a colour behind a block reaches past what's in it.
const INSET: f32 = 6.;
pub(crate) const COLUMN: Pixels = px(708.);
const GUTTER: Pixels = px(96.);
const BELOW: Pixels = px(240.);
const LINK_EDGE: f32 = 0.35;

/// How long a block someone jumped to stays lit.
const LIT: Duration = Duration::from_secs(2);

/// How one block's text looks before any styling within it.
#[derive(Clone)]
pub(crate) struct Look {
    pub font: Font,
    pub size: Pixels,
    pub line_height: Pixels,
    pub color: Hsla,
    pub align: TextAlign,
    pub strike: bool,
    /// Code's own colours.
    pub paints: Rc<Vec<Paint>>,
}

/// Where a block comes in what it's in, which decides how much room goes above it.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Spot {
    #[default]
    Usual,
    PageFirst,
    /// Columns line up at the top.
    ColumnFirst,
    Callout,
    CalloutFirst,
}

/// What a block is drawn inside of.
#[derive(Clone, Copy, Default)]
pub(crate) struct Within {
    pub depth: usize,
    /// How many bulleted items it's within, which is what picks its bullet.
    pub bullets: usize,
    pub spot: Spot,
    /// How many coloured blocks it's within, each of which insets what it holds.
    pub shades: usize,
    /// To look at only: it belongs to another page.
    pub inert: bool,
}

impl Editor {
    pub(crate) fn look(&self, cx: &App) -> Look {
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
            paints: Rc::default(),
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
    pub(crate) fn line(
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
            decor: Vec::new(),
            peers: Vec::new(),
            wrap: true,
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
        if self.has_peers(id) {
            line.peers = self.peers_in(id, text.len(), window);
        }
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
        for atom in &text.atoms {
            let named = atom.range.start + labels::before_title(atom, &text.text);
            let room = atom.range.start + atom.room;
            cuts.extend([
                atom.range.start,
                room,
                named,
                atom.range.end - atom.tail,
                atom.range.end,
            ]);
            self.decorate(atom, look, line, cx);
        }
        cuts.extend(look.paints.iter().flat_map(|p| [p.range.start, p.range.end]));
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
            let paint = look.paints.partition_point(|paint| paint.range.end <= range.start);
            if let Some(paint) = look.paints.get(paint).filter(|paint| covers(&paint.range)) {
                run.color = paint.color;
                if paint.bold {
                    run.font.weight = FontWeight::SEMIBOLD;
                }
                if paint.italic {
                    run.font.style = gpui_kit::FontStyle::Italic;
                }
            }
            if let Some(color) = marks.color.as_deref().and_then(|name| theme.text_color(name)) {
                run.color = color;
            }
            if marks.code {
                run.font = font(INLINE_MONO);
                run.color = theme.code_inline_text;
                line.washes.push(Wash {
                    range: range.clone(),
                    color: theme.code_inline_bg,
                    edge: None,
                    pad: px(2.),
                });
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
                line.washes.push(Wash { range: range.clone(), color, edge: None, pad: px(0.) });
            }
            if !marks.comments.is_empty() {
                line.washes.push(Wash {
                    range: range.clone(),
                    color: theme.comment_mark,
                    edge: Some(theme.comment_mark_edge),
                    pad: px(0.),
                });
            }
            let mut edge = marks.underline.then_some(run.color);
            if marks.link.is_some() {
                line.links.push(range.clone());
                edge = Some(run.color.opacity(LINK_EDGE));
            }
            if let Some(atom) = atom {
                let medium = run.font.weight.max_of(FontWeight::MEDIUM);
                let title = atom.range.start + labels::before_title(atom, &text.text);
                match (atom.name.as_ref(), atom.props.str_or("kind", "user")) {
                    ("mention", "page" | "link") if range.start >= title => {
                        run.font.weight = medium;
                        edge = Some(theme.text_quaternary);
                    }
                    ("mention", "page") => {}
                    // The site it's on, before its title.
                    ("mention", "link") => run.color = theme.text_secondary,
                    ("mention", "date") => run.color = theme.text_secondary,
                    ("mention", "agent") => {
                        run.font.weight = medium;
                        run.color = theme.ai;
                    }
                    ("mention", _) => {
                        run.font.weight = medium;
                        run.color = theme.text_secondary;
                    }
                    // One that can't be set shows as what was typed.
                    _ => {
                        run.font = font(INLINE_MONO);
                        run.color = theme.danger;
                    }
                }
                let own = range.start - atom.range.start;
                if own < atom.room || range.end > atom.range.end - atom.tail {
                    // Only here to keep room for what's drawn over it.
                    run.color = transparent_black();
                    edge = None;
                }
            }
            if let Some(color) = edge {
                let color = solid(color, theme);
                run.underline =
                    Some(UnderlineStyle { thickness: px(1.), color: Some(color), wavy: false });
            }
            if marks.strike || look.strike {
                run.strikethrough = Some(StrikethroughStyle {
                    thickness: px(1.),
                    color: Some(solid(
                        if look.strike { theme.text_tertiary } else { run.color },
                        theme,
                    )),
                });
            }
            line.runs.push(run);
        }
    }

    /// What's drawn over the room a mention or an equation keeps.
    fn decorate(&self, atom: &Atom, look: &Look, line: &mut Line, cx: &App) {
        let theme = cx.theme();
        let at = &atom.range;
        let head = at.start..at.start + atom.room;
        if atom.name.as_ref() == "inlineEquation" {
            if let Ok(math) = Math::cached(atom.props.str("latex"), false)
                && atom.room > 0
            {
                // A tall one makes its line taller, and so every line of the block.
                let tall = math.height(look.size * LARGER) + px(2.);
                line.line_height = line.line_height.max(tall);
                line.decor.push(Decor {
                    range: head,
                    what: Drawing::Math(math),
                    color: look.color,
                });
                line.links.push(at.clone());
            }
            return;
        }
        let kind = atom.props.str("kind");
        if matches!(kind, "page" | "link") || kind == "date" && self.can_edit() {
            line.links.push(at.clone());
        }
        if atom.tail > 0 {
            let range = at.end - atom.tail..at.end;
            let what = Drawing::Icon("ui/AlarmClock".into());
            line.decor.push(Decor { range, what, color: theme.accent });
        }
        if atom.room == 0 {
            return;
        }
        let plain = |name: &str| Drawing::Icon(format!("ui/{name}").into());
        let (what, color) = match kind {
            "page" => match labels::page(atom.props.str("id")).and_then(|page| page.icon) {
                Some(PageIcon::Lucide { name, color }) if Icon::lucide(&name).is_some() => {
                    let color = color.and_then(|name| theme.text_color(&name));
                    let path = format!("lucide/{name}").into();
                    (Drawing::Icon(path), color.unwrap_or(theme.text_secondary))
                }
                Some(PageIcon::File { file_id }) => {
                    let address = format!("/api/files/{file_id}?v=thumb");
                    (Drawing::Picture(address.into()), theme.text_tertiary)
                }
                _ => (plain("FileText"), theme.text_tertiary),
            },
            _ => (plain("Globe"), theme.text_tertiary),
        };
        line.decor.push(Decor { range: head, what, color });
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
            Kind::Paragraph if here => Some("Press ‘/’ for commands"),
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
        let theme = cx.theme().clone();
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
        // A heading's own colour is only behind its line. Other blocks share theirs with what's
        // nested in them, which `shade` draws.
        let background = (theme.background_color(props.str("backgroundColor")))
            .filter(|_| block.kind == Kind::Heading);
        // The room around it, and between its edge and what's in it.
        let (mut top, mut bottom, mut pad) = (px(0.), px(0.), px(3.));
        // A small editor says what it's for while there's nothing in it.
        let asks = (self.setup.compact.as_ref())
            .filter(|_| within.depth == 0 && self.is_empty())
            .map(|compact| compact.placeholder);
        let hint = asks.filter(|hint| !hint.is_empty()).or_else(|| self.hint(block, window));
        let id = &block.id;
        // What's from another page can't have the caret in it.
        let own = (!within.inert).then_some(id);
        let one = look.line_height;
        let beside = |marker: AnyElement, text: Line| {
            div()
                .flex()
                .items_start()
                .child(
                    div()
                        .w(px(INDENT))
                        .h(one)
                        .pr(px(4.))
                        .flex()
                        .flex_none()
                        .items_center()
                        .justify_center()
                        .child(marker),
                )
                .child(div().flex_1().min_w_0().child(text))
        };
        let content: Div = match &block.kind {
            Kind::Paragraph => div().child(self.line(own, &block.text, &look, hint, window, cx)),
            Kind::Heading | Kind::ToggleHeading => {
                let level = props.level();
                let scale = look.size / px(16.);
                let (size, height, above, below) = match level {
                    1 => (30., 39., 32., 4.),
                    2 => (24., 31., 22., 2.),
                    3 => (20., 26., 16., 1.),
                    _ => (16., 24., 12., 1.),
                };
                let toggles = block.kind == Kind::ToggleHeading;
                let above = match within.spot {
                    Spot::Usual => above,
                    Spot::PageFirst | Spot::CalloutFirst => 4.,
                    Spot::ColumnFirst => 0.,
                    Spot::Callout => 10.,
                };
                (top, bottom) = if toggles { (px(0.), px(0.)) } else { (px(above), px(below)) };
                look.font = self.heading_font();
                (look.size, look.line_height) = (px(size * scale), px(height * scale));
                let text = self.line(own, &block.text, &look, hint, window, cx);
                if toggles {
                    let open = self.shown.inside(block);
                    div()
                        .flex()
                        .items_start()
                        .child(self.toggle(block, open, look.line_height, cx))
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
                let mark = div().text_size(look.size).line_height(one).child(bullet);
                beside(
                    mark.text_color(look.color).into_any_element(),
                    self.line(own, &block.text, &look, hint, window, cx),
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
                    self.line(own, &block.text, &look, hint, window, cx),
                )
            }
            Kind::CheckListItem => {
                let checked = props.bool("checked");
                if checked {
                    look.color = theme.text_secondary;
                    look.strike = true;
                }
                let mark = self.checkbox(id, checked, cx);
                beside(mark, self.line(own, &block.text, &look, hint, window, cx))
            }
            Kind::ToggleListItem => {
                let open = self.shown.inside(block);
                let text = self.line(own, &block.text, &look, hint, window, cx);
                div()
                    .flex()
                    .items_start()
                    .child(self.toggle(block, open, one, cx))
                    .child(div().flex_1().min_w_0().child(text))
            }
            Kind::Quote => {
                (top, bottom) = (px(6.), px(6.));
                div().child(
                    div().border_l(px(3.)).border_color(look.color).pl(px(14.)).child(self.line(
                        own,
                        &block.text,
                        &look,
                        hint,
                        window,
                        cx,
                    )),
                )
            }
            Kind::Callout => self.callout(block, &look, within, window, cx),
            Kind::CodeBlock => {
                (top, bottom, pad) = (px(4.), px(4.), px(0.));
                look.font = font(MONO);
                (look.size, look.line_height) = (look.size * 0.85, look.size * 0.85 * 1.5);
                look.color = theme.text_primary;
                self.code(block, &look, own.is_some(), window, cx)
            }
            Kind::Divider => div().child(div().my(px(6.)).h(px(1.)).bg(theme.border_strong)),
            Kind::PageBreak => div().child(
                div().my(px(6.)).border_t_1().border_dashed().border_color(theme.border_strong),
            ),
            Kind::Image => self.image(block, window, cx),
            Kind::Pdf if !block.props.str("url").is_empty() && shows_preview(block) => {
                pad = px(4.);
                self.pdf(block, window, cx)
            }
            Kind::Video | Kind::Audio | Kind::File | Kind::Pdf => {
                pad = px(4.);
                self.file(block, cx)
            }
            Kind::Embed => {
                pad = px(4.);
                self.embed(block, window, cx)
            }
            Kind::Bookmark => {
                pad = px(4.);
                self.bookmark(block, window, cx)
            }
            Kind::Equation => self.equation(block, &look, cx),
            Kind::TableOfContents => div().child(self.contents(&look, cx)),
            Kind::Breadcrumb => div().child(self.trail(cx)),
            Kind::ChildPage | Kind::LinkToPage => self.page_link(block, cx),
            Kind::Tabs => {
                bottom = px(-3.);
                self.tabs(block, within, window, cx)
            }
            Kind::SyncedBlock => self.synced(block, within, window, cx),
            Kind::Table => match &block.table {
                Some(table) => {
                    (top, bottom) = (px(12.), px(10.));
                    self.table(id, table, &look, own.is_some(), window, cx)
                }
                None => div(),
            },
            Kind::ColumnList => {
                let spot = Spot::ColumnFirst;
                let flat = Within { inert: within.inert, spot, ..Default::default() };
                (top, bottom) = (px(2.), px(2.));
                let total: f64 =
                    block.children.iter().map(|c| c.props.number("width").unwrap_or(1.)).sum();
                div().flex().items_start().gap(px(46.)).children(block.children.iter().map(
                    |column| {
                        let width = column.props.number("width").unwrap_or(1.) / total.max(0.1);
                        div()
                            .flex_grow(width as f32)
                            .flex_basis(px(0.))
                            .min_w_0()
                            .children(self.nested(&column.children, flat, window, cx))
                    },
                ))
            }
            _ => match self.host.clone().draw(block, window, cx) {
                Some(drawn) => div().child(drawn),
                None => self.elsewhere(block, cx),
            },
        };
        let above = match within.spot {
            Spot::ColumnFirst => px(0.),
            Spot::CalloutFirst => px(2.),
            _ => px(1.),
        };
        let carried = matches!(&self.gesture, Some(Gesture::Carry { ids, going: true, .. })
            if ids.iter().any(|held| held == id));
        // Only the outermost of what's picked, or the wash would double up.
        let picked = !within.inert && self.picked.contains(id);
        let lines = self.lines.clone();
        let marked = own.cloned();
        let lit = (self.lit.as_ref()).filter(|(lit, _)| lit == id).map(|(_, since)| *since);
        let (wash, flash) = (theme.accent, theme.accent_bg);
        let strength = if theme.dark { 0.18 } else { 0.14 };
        let role = self.role_of(block);
        div()
            .id(SharedString::from(format!("block-{id}")))
            .map(|this| match role {
                Some((role, level, name)) => this
                    .role(role)
                    .aria_label(name)
                    .when_some(level, |this, level| this.aria_level(level)),
                None => this,
            })
            .pl(px(INDENT * within.depth as f32 + INSET * within.shades as f32))
            .pr(px(INSET * within.shades as f32))
            .pt(top + above)
            .pb(bottom)
            .when(carried, |this| this.opacity(0.4))
            .child(
                content
                    .relative()
                    .py(pad)
                    .when_some(background, |this, color| {
                        this.bg(color).rounded(px(4.)).px(px(8.)).py(px(5.))
                    })
                    .child(
                        canvas(
                            move |bounds, _, _| {
                                if let Some(id) = marked {
                                    lines.mark_block(id, bounds);
                                }
                            },
                            move |bounds, (), window, _| {
                                let mut wash_over = |color: Hsla| {
                                    window.paint_quad(fill(bounds, color).corner_radii(px(4.)));
                                };
                                if picked {
                                    wash_over(wash.opacity(strength));
                                }
                                if let Some(since) = lit {
                                    let left =
                                        1. - since.elapsed().as_secs_f32() / LIT.as_secs_f32();
                                    if left > 0. {
                                        wash_over(flash.opacity(flash.a * left.min(0.5) * 2.));
                                        window.request_animation_frame();
                                    }
                                }
                            },
                        )
                        .absolute()
                        .top_0()
                        .left_0()
                        .size_full(),
                    ),
            )
            .into_any_element()
    }

    /// What a screen reader calls a block, for those that aren't just a paragraph.
    fn role_of(&self, block: &Block) -> Option<(Role, Option<usize>, SharedString)> {
        let text = || SharedString::from(block.text.readable(0..block.text.len()));
        Some(match block.kind {
            Kind::Heading | Kind::ToggleHeading => {
                (Role::Heading, Some(block.props.level() as usize), text())
            }
            Kind::BulletListItem | Kind::NumberedListItem | Kind::ToggleListItem => {
                (Role::ListItem, None, text())
            }
            Kind::CheckListItem => (Role::ListItem, None, text()),
            Kind::Quote => (Role::Blockquote, None, text()),
            Kind::CodeBlock => (Role::Code, None, text()),
            Kind::Divider => (Role::Splitter, None, "Divider".into()),
            Kind::Paragraph if !block.text.is_empty() => (Role::Paragraph, None, text()),
            _ => return None,
        })
    }

    /// Blocks inside a box, all of them at once.
    pub(crate) fn nested(
        &self,
        blocks: &[Arc<Block>],
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let mut out = Vec::new();
        for (i, (block, number)) in numbered(blocks).enumerate() {
            let spot = match within.spot {
                _ if i == 0 => within.spot,
                Spot::CalloutFirst | Spot::Callout => Spot::Callout,
                _ => Spot::Usual,
            };
            let shade = shade_of(block).map(|color| Shade {
                color: color.to_string(),
                depth: within.depth,
                first: true,
                last: true,
            });
            let shades = within.shades + usize::from(shade.is_some());
            let within = Within { spot, shades, ..within };
            let mut own = vec![self.block_view(block, number, within, window, cx)];
            if !is_box(block) && self.shown.inside(block) {
                let bullets = bullets_within(&block.kind, within.bullets);
                let within = Within { depth: within.depth + 1, bullets, ..within };
                if block.is_toggle() && block.children.is_empty() {
                    own.push(self.empty_toggle(within.depth, cx));
                }
                own.extend(self.nested(&block.children, within, window, cx));
            }
            let color = shade.as_ref().and_then(|s| cx.theme().background_color(&s.color));
            match shade.zip(color) {
                Some((shade, color)) => {
                    let behind = shade_box(color, &shade);
                    out.push(div().relative().child(behind).children(own).into_any_element());
                }
                None => out.extend(own),
            }
        }
        out
    }

    fn empty_toggle(&self, depth: usize, cx: &App) -> AnyElement {
        div()
            .pl(px(INDENT * depth as f32))
            .py(px(4.))
            .text_size(self.look(cx).size)
            .line_height(px(24.))
            .text_color(cx.theme().text_quaternary)
            .child("Empty toggle. Click or drop blocks inside.")
            .into_any_element()
    }

    fn callout(
        &self,
        block: &Arc<Block>,
        look: &Look,
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme().clone();
        let id = &block.id;
        let edits = self.can_edit() && !within.inert;
        let own = (!within.inert).then_some(id);
        let color = block.props.str_or("color", "gray").to_string();
        let background = theme.background_color(&color).unwrap_or(gpui_kit::transparent_black());
        let named = block.props.str("iconName").to_string();
        let tint = match block.props.str("iconColor") {
            "" => &color,
            other => other,
        };
        let tint = theme.named(&format!("callout-icon-{tint}")).unwrap_or(look.color);
        let emoji = block.props.str_or("icon", "💡").to_string();
        let lucide = Icon::lucide(&named).filter(|_| !named.is_empty());
        let picked = match &lucide {
            Some(_) => PageIcon::Lucide {
                name: named.as_str().into(),
                color: Some(block.props.str("iconColor").into())
                    .filter(|c: &Arc<str>| !c.is_empty()),
            },
            None => PageIcon::Emoji { emoji: emoji.as_str().into() },
        };
        let mark = match lucide {
            Some(icon) => icon.size(px(20.)).color(tint).into_any_element(),
            None => div()
                .text_size(look.size * 1.25)
                .line_height(look.line_height)
                .text_color(theme.emoji_ink)
                .child(SharedString::from(emoji))
                .into_any_element(),
        };
        let text = self.line(own, &block.text, look, None, window, cx);
        let hover = theme.bg_hover;
        let (icon_spot, color_spot) = (format!("callout-icon-{id}"), format!("callout-color-{id}"));
        let (for_icon, for_color) = (id.clone(), id.clone());
        let icon_button = div()
            .id(SharedString::from(icon_spot.clone()))
            .relative()
            .w(px(24.))
            .h(look.line_height)
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(px(4.))
            .child(mark)
            .when(edits, |this| {
                this.role(Role::Button)
                    .aria_label("Change icon")
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .child(spot(icon_spot, &self.lines))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                        this.pick_callout_icon(&for_icon, picked.clone(), window, cx);
                    }))
            });
        let color_button = edits.then(|| {
            reveal(div(), "callout", false).absolute().top(px(12.)).right(px(8.)).child(
                div()
                    .id(SharedString::from(color_spot.clone()))
                    .role(Role::Button)
                    .aria_label("Change color")
                    .relative()
                    .size(px(24.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .tooltip(phoenix_ui::tooltip("Change color"))
                    .child(icon("Palette").size(px(14.)).color(theme.text_secondary))
                    .child(spot(color_spot, &self.lines))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                        this.pick_callout_color(&for_color, window, cx);
                    })),
            )
        });
        let (lines, area) = (self.lines.clone(), own.cloned());
        div().child(
            div()
                .group("callout")
                .relative()
                .rounded(px(6.))
                .bg(background)
                .px(px(12.))
                .py(px(16.))
                .child(
                    canvas(
                        move |bounds, _, _| {
                            if let Some(id) = area {
                                lines.mark_area(id, bounds);
                            }
                        },
                        |_, (), _, _| {},
                    )
                    .absolute()
                    .top_0()
                    .left_0()
                    .size_full(),
                )
                .child(
                    div()
                        .flex()
                        .items_start()
                        .gap(px(8.))
                        .child(icon_button)
                        .child(div().flex_1().min_w_0().pr(px(32.)).child(text)),
                )
                .child(div().pl(px(32.)).children(self.nested(
                    &block.children,
                    Within { inert: within.inert, spot: Spot::CalloutFirst, ..Default::default() },
                    window,
                    cx,
                )))
                .children(color_button),
        )
    }

    fn checkbox(&self, id: &BlockId, checked: bool, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let block = id.clone();
        div()
            .id(SharedString::from(format!("check-{id}")))
            .role(Role::CheckBox)
            .aria_label("Done")
            .aria_toggled(if checked { Toggled::True } else { Toggled::False })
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
        block: &Block,
        open: bool,
        height: Pixels,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = cx.theme();
        let (hover, color) = (theme.bg_hover, theme.text_primary);
        let quiet = theme.text_secondary;
        let heading = block.kind == Kind::ToggleHeading;
        let block = block.id.clone();
        div()
            .w(px(INDENT))
            .h(height)
            .flex()
            .flex_none()
            .items_center()
            .child(
                div()
                    .id(SharedString::from(format!("toggle-{block}")))
                    .role(Role::Button)
                    .aria_label(if open { "Close toggle" } else { "Open toggle" })
                    .aria_expanded(open)
                    .size(px(24.))
                    .max_h(height)
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(
                        cx.listener(move |this, _: &ClickEvent, _, cx| {
                            this.toggle_open(&block, cx)
                        }),
                    )
                    .flex()
                    .items_center()
                    .justify_center()
                    .map(|this| match heading {
                        true => {
                            let mark = icon(if open { "ChevronDown" } else { "ChevronRight" });
                            this.child(mark.size(px(16.)).color(quiet))
                        }
                        false => this.child(
                            canvas(
                                |_, _, _| {},
                                move |bounds, (), window, _| {
                                    triangle(bounds.center(), open, color, window)
                                },
                            )
                            .size_full(),
                        ),
                    }),
            )
            .into_any_element()
    }

    /// The pages this one is in.
    fn trail(&self, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let trail = self.host.trail(cx);
        let hover = theme.bg_hover;
        let mut row = div()
            .min_h(px(30.))
            .py(px(4.))
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(4.))
            .text_size(px(14.))
            .line_height(px(21.));
        if trail.is_empty() {
            let none = div().text_color(theme.text_tertiary).child("This page has no parent pages");
            row = row.child(none);
        }
        for (ix, (id, title)) in trail.into_iter().enumerate() {
            if ix > 0 {
                row = row.child(div().text_color(theme.text_tertiary).child("/"));
            }
            let title = if title.is_empty() { "Untitled".into() } else { title };
            row = row.child(
                div()
                    .id(SharedString::from(format!("trail-{id}")))
                    .role(Role::Link)
                    .aria_label(title.clone())
                    .px(px(4.))
                    .py(px(2.))
                    .rounded(px(4.))
                    .max_w(px(240.))
                    .truncate()
                    .text_color(theme.text_secondary)
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                        cx.emit(EditorEvent::OpenPage(id.clone()));
                    }))
                    .child(title),
            );
        }
        row
    }

    fn pick_callout_icon(
        &mut self,
        id: &BlockId,
        now: PageIcon,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(at) = self.lines.spot(&format!("callout-icon-{id}")) else {
            return;
        };
        let picker = cx.new(|cx| {
            IconPicker::new(Some(now), window, cx).tabs(&[IconTab::Emoji, IconTab::Icons])
        });
        let id = id.clone();
        cx.subscribe(&picker, move |this, _, picked: &IconPicked, cx| {
            let props = match &picked.0 {
                Some(PageIcon::Emoji { emoji }) => {
                    [("icon", json!(emoji)), ("iconName", json!("")), ("iconColor", json!(""))]
                }
                Some(PageIcon::Lucide { name, color }) => [
                    ("icon", json!("💡")),
                    ("iconName", json!(name)),
                    ("iconColor", json!(color.as_deref().unwrap_or(""))),
                ],
                _ => [("icon", json!("💡")), ("iconName", json!("")), ("iconColor", json!(""))],
            };
            this.change(cx, |doc| {
                doc.end_undo_group();
                doc.set_kind(&id, Kind::Callout, &props);
            });
        })
        .detach();
        open_popover(phoenix_ui::Place::around(at).gap(px(4.)), picker, window, cx);
    }

    fn pick_callout_color(&mut self, id: &BlockId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(at) = self.lines.spot(&format!("callout-color-{id}")) else {
            return;
        };
        let now = self.block(id).map_or(String::new(), |b| b.props.str_or("color", "gray").into());
        let (this, id) = (cx.weak_entity(), id.clone());
        let place = phoenix_ui::Place::around(at).gap(px(4.)).end();
        Menu::show(place, window, cx, |menu| {
            COLORS.iter().fold(menu.label("Background color"), |menu, (name, label)| {
                let id = id.clone();
                menu.plain(
                    *label,
                    does(&this, move |this, _, cx| {
                        this.change(cx, |doc| {
                            doc.end_undo_group();
                            doc.set_kind(&id, Kind::Callout, &[("color", json!(name))]);
                        });
                    }),
                )
                .mark(move |_, cx| color_swatch(name, true, cx))
                .checked(now == *name)
            })
        });
    }

    /// Blocks this version can't draw yet: what it is, and a way to see it.
    fn elsewhere(&self, block: &Block, cx: &mut Context<Self>) -> Div {
        let (mark, name): (IconName, &str) = match &block.kind {
            Kind::ChildDatabase | Kind::LinkedDatabase | Kind::LinkedBase => ("Table2", "Database"),
            Kind::Chart => ("BarChart3", "Chart"),
            Kind::PageEmbed => ("FileText", "Embedded page"),
            Kind::Button => ("MousePointerClick", "Button"),
            Kind::FormEmbed => ("ClipboardList", "Form"),
            Kind::Whiteboard => ("PenTool", "Whiteboard"),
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
        self.card(&block.id, mark, name, detail.into(), cx)
    }

    /// A click opens the page itself in the browser.
    fn card(
        &self,
        id: &BlockId,
        mark: IconName,
        name: &str,
        detail: SharedString,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let active = theme.bg_active;
        div().child(
            div()
                .id(SharedString::from(format!("card-{id}")))
                .role(Role::Link)
                .aria_label(format!("{name}: {detail}"))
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
                .cursor_pointer()
                .hover(move |s| s.bg(active))
                .child(icon(mark).size(px(16.)).color(theme.text_tertiary))
                .child(SharedString::from(name.to_string()))
                .child(div().min_w_0().truncate().text_color(theme.text_tertiary).child(detail))
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .on_click(cx.listener(|_, _: &ClickEvent, _, cx| {
                    cx.emit(EditorEvent::OpenInBrowser);
                })),
        )
    }

    fn column(&self, content: impl IntoElement) -> Div {
        if self.setup.compact.is_some() {
            return div().w_full().child(content);
        }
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
        let (depth, bullets) = (row.depth, row.bullets);
        let spot = if ix == 1 { Spot::PageFirst } else { Spot::Usual };
        let shades = row.shades.len();
        let within = Within { depth, bullets, spot, shades, ..Default::default() };
        let block = self.block_view(&row.block, row.number, within, window, cx);
        let hollow =
            row.block.is_toggle() && row.block.children.is_empty() && self.shown.inside(&row.block);
        let hollow = hollow.then(|| self.empty_toggle(depth + 1, cx));
        let theme = cx.theme();
        let shades = row
            .shades
            .iter()
            .filter_map(|shade| Some(shade_box(theme.background_color(&shade.color)?, shade)));
        let shades: Vec<_> = shades.collect();
        self.column(div().relative().children(shades).child(block).children(hollow))
            .into_any_element()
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
            paints: Rc::default(),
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
/// A colour as it looks on the page. GPUI draws a see-through line fainter than it should be.
pub(crate) fn solid(color: Hsla, theme: &phoenix_ui::Theme) -> Hsla {
    theme.bg_primary.blend(color)
}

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

/// The part of a block's colour that's behind one row. It goes in before the row's own content.
fn shade_box(color: Hsla, shade: &Shade) -> Div {
    let round = |end: bool| if end { px(4.) } else { px(0.) };
    div()
        .absolute()
        .left(px(INDENT * shade.depth as f32))
        .right_0()
        // The room between blocks isn't part of the first one.
        .top(px(if shade.first { 1. } else { 0. }))
        .bottom_0()
        .bg(color)
        .rounded_t(round(shade.first))
        .rounded_b(round(shade.last))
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
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if tracing::enabled!(target: "places", tracing::Level::TRACE) {
            for (id, b) in self.lines.blocks() {
                let text = self.lines.get(&id).map(|(b, _)| (b.left(), b.top()));
                tracing::trace!(target: "places", "@@ {id} {} {} {} {} {:?}", b.top(), b.size.height, b.left(), b.size.width, text);
            }
        }
        self.lines.clear();
        let editor = cx.entity();
        let focus = self.focus.clone();
        let compact = self.setup.compact.is_some();
        let label = match &self.setup.compact {
            Some(compact) => compact.placeholder.into(),
            None => self.title(),
        };
        let root = div()
            .id("page-editor")
            .role(Role::Document)
            .aria_label(label)
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .relative()
            .map(|this| match compact {
                // As tall as what's in it, on whatever it's put on.
                true => this.w_full(),
                false => this.size_full().bg(cx.theme().bg_primary),
            })
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press))
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                this.typing = false;
                this.hover(event.position, cx);
            }))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, window, cx| {
                let at = this.block_near(window.mouse_position()).map(|(id, _)| id);
                if let Some(at) = at.filter(|_| this.can_edit()) {
                    this.drop_files(at, paths.paths(), cx);
                }
            }));
        let layers = [
            self.side_buttons(cx).filter(|_| !self.typing && !compact),
            self.toolbar(window, cx),
            self.menu_layer(window, cx),
        ];
        let body = match compact {
            // Every row is drawn: there's no scrolling of its own to leave any out.
            true => {
                let rows = (1..=self.rows.list.len()).map(|ix| self.item(ix, window, cx));
                div().flex().flex_col().children(rows.collect::<Vec<_>>()).into_any_element()
            }
            false => {
                list(self.list.clone(), cx.processor(Self::item)).size_full().into_any_element()
            }
        };
        self.listen(root, cx)
            .child(body)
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
                        editor.update(cx, |this, cx| {
                            this.reveal = false;
                            let around =
                                this.asking.as_ref().and_then(|ask| this.place_of_ask(ask));
                            if let Some(around) = around
                                && let Some(ask) = this.asking.take()
                            {
                                let editor = cx.entity();
                                window.defer(cx, move |window, cx| {
                                    editor.update(cx, |this, cx| {
                                        this.open_form(ask, around, window, cx);
                                    });
                                });
                            }
                        });
                        if editor.read(cx).gesture.is_none() {
                            return;
                        }
                        window.with_content_mask(Some(ContentMask { bounds }), |window| {
                            editor.read(cx).paint_gesture(bounds, window, cx);
                        });
                        let moved = editor.clone();
                        window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                            if phase.bubble() {
                                moved.update(cx, |this, cx| this.drag_to(event.position, cx));
                            }
                        });
                        window.on_mouse_event(move |event: &MouseUpEvent, phase, window, cx| {
                            if phase.bubble() && event.button == MouseButton::Left {
                                editor.update(cx, |this, cx| this.release(event, window, cx));
                            }
                        });
                    },
                )
                .absolute()
                .top_0()
                .left_0()
                .size_full(),
            )
            .children(layers.into_iter().flatten())
            .when(!compact, |this| this.child(scrollbar("page-scroll", &self.list)))
    }
}

/// A picture or a PDF can be turned back into its file name.
fn shows_preview(block: &Block) -> bool {
    block.props.0.get("showPreview").and_then(|v| v.as_bool()) != Some(false)
}
