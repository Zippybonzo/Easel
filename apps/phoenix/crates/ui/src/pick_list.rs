//! A list to search and pick from: people, tags, pages, relations. It draws only the rows on
//! screen, so it opens as fast with ten thousand as with ten.

use crate::{ActiveTheme, icon, scrollbar};
use gpui_kit::base::input::{
    Input, InputEvent, InputState, MoveDown, MovePageDown, MovePageUp, MoveUp,
};
use gpui_kit::{
    AnyElement, App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle,
    Focusable, FontWeight, InteractiveElement, IntoElement, MouseMoveEvent, ParentElement, Pixels,
    Render, Role, ScrollStrategy, SharedString, StatefulInteractiveElement, Styled, Subscription,
    UniformListScrollHandle, Window, div, prelude::FluentBuilder, px, uniform_list,
};
use std::ops::Range;
use std::rc::Rc;

type Mark = Rc<dyn Fn(&mut Window, &mut App) -> AnyElement>;
type Pick = Rc<dyn Fn(SharedString, &mut Window, &mut App)>;
type Draw = Rc<dyn Fn(&PickRow, &mut Window, &mut App) -> AnyElement>;

/// One row to pick.
#[derive(Clone)]
pub struct PickRow {
    pub id: SharedString,
    pub label: SharedString,
    /// Muted, at the end of the row.
    pub hint: Option<SharedString>,
    /// The heading it goes under. Rows of one section come one after another.
    pub section: Option<SharedString>,
    pub checked: bool,
    also: SharedString,
    mark: Option<Mark>,
}

impl PickRow {
    pub fn new(id: impl Into<SharedString>, label: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            hint: None,
            section: None,
            checked: false,
            also: SharedString::default(),
            mark: None,
        }
    }

    pub fn hint(mut self, hint: impl Into<SharedString>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn section(mut self, section: impl Into<SharedString>) -> Self {
        self.section = Some(section.into());
        self
    }

    pub fn checked(mut self, checked: bool) -> Self {
        self.checked = checked;
        self
    }

    /// Other words that find it: an email address, another name.
    pub fn also(mut self, words: impl Into<SharedString>) -> Self {
        self.also = words.into();
        self
    }

    /// What goes before its name: a face, an icon, a swatch.
    pub fn mark<E: IntoElement>(
        mut self,
        draw: impl Fn(&mut Window, &mut App) -> E + 'static,
    ) -> Self {
        self.mark = Some(Rc::new(move |window, cx| draw(window, cx).into_any_element()));
        self
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Line {
    Section(usize),
    Row(usize),
    Create,
}

/// Open it with [`open_popover`](crate::open_popover).
pub struct PickList {
    search: Entity<InputState>,
    rows: Vec<PickRow>,
    /// Each row's words in small letters, so typing doesn't make them again for every key.
    words: Vec<String>,
    lines: Vec<Line>,
    lit: Option<usize>,
    multiple: bool,
    empty: SharedString,
    create: SharedString,
    width: Pixels,
    on_pick: Option<Pick>,
    on_create: Option<Pick>,
    on_search: Option<Pick>,
    draw: Option<Draw>,
    scroll: UniformListScrollHandle,
    _typing: Subscription,
}

impl EventEmitter<DismissEvent> for PickList {}

impl Focusable for PickList {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.search.focus_handle(cx)
    }
}

const ROW: f32 = 28.;
/// How much of the list shows at once, at most.
const TALLEST: f32 = 296.;

impl PickList {
    pub fn new(rows: Vec<PickRow>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search…"));
        let typing =
            cx.subscribe_in(&search, window, |this, search, event, window, cx| match event {
                InputEvent::Change => {
                    let text = search.read(cx).value();
                    this.lit = None;
                    this.filter(cx);
                    this.scroll.scroll_to_item(0, ScrollStrategy::Top);
                    if let Some(on_search) = this.on_search.clone() {
                        window.defer(cx, move |window, cx| on_search(text, window, cx));
                    }
                }
                InputEvent::PressEnter { .. } => {
                    if let Some(ix) = this.lit {
                        this.pick(ix, window, cx);
                    }
                }
                InputEvent::Focus | InputEvent::Blur => {}
            });
        let mut this = Self {
            search,
            rows: Vec::new(),
            words: Vec::new(),
            lines: Vec::new(),
            lit: None,
            multiple: false,
            empty: "No results".into(),
            create: "Create".into(),
            width: px(260.),
            on_pick: None,
            on_create: None,
            on_search: None,
            draw: None,
            scroll: UniformListScrollHandle::new(),
            _typing: typing,
        };
        this.set_rows(rows, cx);
        this
    }

    pub fn placeholder(
        self,
        text: impl Into<SharedString>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        self.search.update(cx, |search, cx| search.set_placeholder(text, window, cx));
        self
    }

    /// Starts with something typed already, for a list that was opened by typing.
    pub fn typed(
        mut self,
        text: impl Into<SharedString>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        self.search.update(cx, |search, cx| {
            search.set_value(text.into(), window, cx);
            let end = search.value().len();
            search.set_selections(vec![(end..end, false)], cx);
        });
        self.filter(cx);
        self
    }

    /// Stays open while things are picked; each pick ticks or unticks.
    pub fn multiple(mut self) -> Self {
        self.multiple = true;
        self
    }

    pub fn width(mut self, width: Pixels) -> Self {
        self.width = width;
        self
    }

    /// What it says when nothing matches.
    pub fn empty(mut self, text: impl Into<SharedString>) -> Self {
        self.empty = text.into();
        self
    }

    pub fn on_pick(mut self, pick: impl Fn(SharedString, &mut Window, &mut App) + 'static) -> Self {
        self.on_pick = Some(Rc::new(pick));
        self
    }

    /// Offers to make what was typed when no row is called exactly that. `label` goes before it:
    /// "Create" for `Create "Design"`.
    pub fn on_create(
        mut self,
        label: impl Into<SharedString>,
        create: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.create = label.into();
        self.on_create = Some(Rc::new(create));
        self
    }

    /// Hears what's typed, for rows that come from the server: answer with [`Self::set_rows`].
    pub fn on_search(
        mut self,
        search: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_search = Some(Rc::new(search));
        self
    }

    /// Draws what's inside a row, in place of its mark, name and hint. Rows are 28px tall.
    pub fn draw<E: IntoElement>(
        mut self,
        draw: impl Fn(&PickRow, &mut Window, &mut App) -> E + 'static,
    ) -> Self {
        self.draw = Some(Rc::new(move |row, window, cx| draw(row, window, cx).into_any_element()));
        self
    }

    pub fn set_rows(&mut self, rows: Vec<PickRow>, cx: &mut Context<Self>) {
        self.words =
            rows.iter().map(|row| format!("{} {}", row.label, row.also).to_lowercase()).collect();
        self.rows = rows;
        self.filter(cx);
    }

    pub fn text(&self, cx: &App) -> SharedString {
        self.search.read(cx).value().trim().to_string().into()
    }

    fn filter(&mut self, cx: &mut Context<Self>) {
        let typed = self.text(cx).to_lowercase();
        self.lines.clear();
        let mut section = None;
        let mut exact = false;
        for (ix, row) in self.rows.iter().enumerate() {
            if !typed.split_whitespace().all(|word| self.words[ix].contains(word)) {
                continue;
            }
            exact |= row.label.to_lowercase() == typed;
            if row.section.is_some() && row.section != section {
                self.lines.push(Line::Section(ix));
            }
            section.clone_from(&row.section);
            self.lines.push(Line::Row(ix));
        }
        if self.on_create.is_some() && !typed.is_empty() && !exact {
            self.lines.push(Line::Create);
        }
        let can = |ix: usize| self.lines.get(ix).is_some_and(|l| !matches!(l, Line::Section(_)));
        self.lit =
            self.lit.filter(|ix| can(*ix)).or_else(|| (0..self.lines.len()).find(|ix| can(*ix)));
        cx.notify();
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let count = self.lines.len() as isize;
        if count == 0 {
            return;
        }
        let from = self.lit.map_or(-1, |ix| ix as isize);
        // One step goes round at the ends; a page stops there.
        let start = if by.abs() == 1 {
            (from + by).rem_euclid(count)
        } else {
            (from + by).clamp(0, count - 1)
        };
        let next = (0..count).map(|i| (start + by.signum() * i).rem_euclid(count) as usize);
        if let Some(ix) = next.into_iter().find(|ix| !matches!(self.lines[*ix], Line::Section(_))) {
            self.lit = Some(ix);
            // The first row brings its heading with it.
            let show =
                if matches!(ix.checked_sub(1).map(|ix| self.lines[ix]), Some(Line::Section(_))) {
                    ix - 1
                } else {
                    ix
                };
            self.scroll.scroll_to_item(show, ScrollStrategy::Nearest);
            cx.notify();
        }
    }

    fn pick(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        let (run, with) = match self.lines.get(ix) {
            Some(Line::Row(row)) => {
                let row = *row;
                if self.multiple {
                    self.rows[row].checked = !self.rows[row].checked;
                }
                (self.on_pick.clone(), self.rows[row].id.clone())
            }
            Some(Line::Create) => (self.on_create.clone(), self.text(cx)),
            Some(Line::Section(_)) | None => return,
        };
        if self.multiple {
            self.search.update(cx, |search, cx| {
                if !search.value().is_empty() {
                    search.set_value("", window, cx);
                }
            });
            self.filter(cx);
        } else {
            cx.emit(DismissEvent);
        }
        if let Some(run) = run {
            window.defer(cx, move |window, cx| {
                window.defer(cx, move |window, cx| run(with, window, cx));
            });
        }
    }

    fn line(&self, ix: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (wash, faint, dim) = (theme.bg_hover, theme.text_secondary, theme.text_tertiary);
        let line = self.lines[ix];
        if let Line::Section(row) = line {
            return div()
                .h(px(ROW))
                .px(px(8.))
                .flex()
                .items_end()
                .pb(px(4.))
                .text_size(px(12.))
                .line_height(px(16.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(faint)
                .children(self.rows[row].section.clone())
                .into_any_element();
        }
        let shell = div()
            .id(ix)
            .role(Role::ListBoxOption)
            .h(px(ROW))
            .w_full()
            .px(px(8.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .when(self.lit == Some(ix), |this| this.bg(wash))
            .on_mouse_move(cx.listener(move |this, _: &MouseMoveEvent, _, cx| {
                if this.lit != Some(ix) {
                    this.lit = Some(ix);
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |this, _, window, cx| this.pick(ix, window, cx)));
        let Line::Row(row) = line else {
            return shell
                .child(icon("Plus").size(px(16.)).color(faint))
                .child(div().flex_none().child(self.create.clone()))
                .child(div().min_w_0().truncate().text_color(faint).child(self.text(cx)))
                .into_any_element();
        };
        let row = &self.rows[row];
        let shell = shell.aria_label(row.label.clone()).aria_selected(row.checked);
        let shell = match &self.draw {
            Some(draw) => shell.child(div().flex_1().min_w_0().child(draw(row, window, cx))),
            None => shell
                .children(row.mark.as_ref().map(|draw| draw(window, cx)))
                .child(div().flex_1().min_w_0().truncate().child(row.label.clone()))
                .children(row.hint.clone().map(|hint| {
                    div()
                        .flex_none()
                        .max_w(px(140.))
                        .truncate()
                        .text_size(px(12.))
                        .text_color(dim)
                        .child(hint)
                })),
        };
        shell
            .when(row.checked, |this| this.child(icon("Check").size(px(14.)).color(faint)))
            .into_any_element()
    }
}

impl Render for PickList {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (border, faint) = (theme.border, theme.text_tertiary);
        let height = (self.lines.len() as f32 * ROW).min(TALLEST);
        div()
            .id("pick-list")
            .w(self.width)
            .flex()
            .flex_col()
            .capture_action(cx.listener(|this, _: &MoveDown, _, cx| {
                cx.stop_propagation();
                this.step(1, cx);
            }))
            .capture_action(cx.listener(|this, _: &MoveUp, _, cx| {
                cx.stop_propagation();
                this.step(-1, cx);
            }))
            .capture_action(cx.listener(|this, _: &MovePageDown, _, cx| {
                cx.stop_propagation();
                this.step(10, cx);
            }))
            .capture_action(cx.listener(|this, _: &MovePageUp, _, cx| {
                cx.stop_propagation();
                this.step(-10, cx);
            }))
            .child(
                div()
                    .h(px(36.))
                    .flex_none()
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .border_b_1()
                    .border_color(border)
                    .child(Input::new(&self.search)),
            )
            .when(self.lines.is_empty(), |this| {
                this.child(
                    div().px(px(12.)).py(px(10.)).text_color(faint).child(self.empty.clone()),
                )
            })
            .when(!self.lines.is_empty(), |this| {
                this.child(
                    div()
                        .relative()
                        .p(px(4.))
                        .child(
                            uniform_list(
                                "rows",
                                self.lines.len(),
                                cx.processor(|this, range: Range<usize>, window, cx| {
                                    range.map(|ix| this.line(ix, window, cx)).collect::<Vec<_>>()
                                }),
                            )
                            .track_scroll(&self.scroll)
                            .h(px(height)),
                        )
                        .child(scrollbar("rows-scrollbar", &self.scroll)),
                )
            })
    }
}
