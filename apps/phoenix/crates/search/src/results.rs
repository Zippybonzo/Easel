//! The full search page (search-results.tsx): everything that matches, a page at a time.

use crate::bar::{Bar, Change, Changed, Spots};
use crate::data::{Found, Hit};
use crate::filters::{Filters, Where};
use crate::matching;
use crate::memory::{Memory, memory};
use crate::quick::{Next, Open, OpenTab, Previous, copy_link, sorry};
use crate::sections::crumb;
use crate::syntax::{self, Context as Known};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, ClickEvent, Context, Entity, FontWeight, Global,
    HighlightStyle, InteractiveElement, IntoElement, MouseButton, MouseDownEvent, ParentElement,
    Render, Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, StyledText,
    Subscription, Task, Window, div, prelude::FluentBuilder, px,
};
use phoenix_core::{Route, Screen, follow, go_in_new_tab, now, parse_time, relative_time, store};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, EmptyState, Menu, Spinner, TextInput, icon, motion, page_icon,
    scrollbar, top_bar,
};
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

const WAIT: Duration = Duration::from_millis(200);
const MANY: usize = 30;

/// What quick find's "See all results" was looking for, until the page takes it.
struct LookFor(Option<(String, Filters)>);
impl Global for LookFor {}

pub fn look_for(words: String, filters: Filters, cx: &mut App) {
    cx.set_global(LookFor(Some((words, filters))));
}

pub fn open(window: &mut Window, cx: &mut App) -> Screen {
    let view = cx.new(|cx| Results::new(window, cx));
    let shown = view.downgrade();
    Screen::new(view).on_shown(move |on, window, cx| {
        let _ = shown.update(cx, |this, cx| {
            this.shown = on;
            if on {
                this.arrive(window, cx);
            }
        });
    })
}

struct Results {
    memory: Entity<Memory>,
    input: Entity<InputState>,
    words: String,
    filters: Filters,
    known: Rc<Known>,
    hits: Vec<Hit>,
    next: Option<usize>,
    /// What's on screen answers this.
    answered: Option<(String, Filters)>,
    /// When the search began, so "Show more" pages through the same results.
    began: jiff::ZonedDateTime,
    loading: bool,
    loading_more: bool,
    failed: bool,
    lit: Option<Arc<str>>,
    /// Enter came first: open the top one when it's here.
    waiting: bool,
    shown: bool,
    spots: Spots,
    scroll: ScrollHandle,
    load: Task<()>,
    _subscriptions: [Subscription; 3],
}

impl Results {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let memory = memory(cx);
        memory.update(cx, |memory, cx| memory.refresh(cx));
        let input = cx.new(|cx| {
            let mut input = InputState::new(window, cx);
            let hint = "Search pages, or filter with in: by: type: edited: is:";
            input.set_placeholder(hint, window, cx);
            input
        });
        let subscriptions = [
            cx.subscribe_in(&input, window, |this, input, event: &InputEvent, window, cx| {
                if matches!(event, InputEvent::Change) {
                    let text = input.read(cx).value().to_string();
                    if text != this.words {
                        this.typed(text, window, cx);
                    }
                }
            }),
            cx.observe_in(&memory, window, |this, _, window, cx| {
                this.learn(cx);
                this.typed(this.words.clone(), window, cx);
            }),
            // Asked for again from quick find, with this page already in front.
            cx.observe_global_in::<LookFor>(window, |this, window, cx| {
                if this.shown && cx.global::<LookFor>().0.is_some() {
                    this.arrive(window, cx);
                }
            }),
        ];
        let mut this = Self {
            memory,
            input,
            words: String::new(),
            filters: Filters::default(),
            known: Rc::default(),
            hits: Vec::new(),
            next: None,
            answered: None,
            began: jiff::ZonedDateTime::now(),
            loading: false,
            loading_more: false,
            failed: false,
            lit: None,
            waiting: false,
            shown: false,
            spots: Spots::default(),
            scroll: ScrollHandle::new(),
            load: Task::ready(()),
            _subscriptions: subscriptions,
        };
        this.learn(cx);
        this
    }

    /// Takes up what quick find was looking for, or waits for something to be typed.
    fn arrive(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let asked = cx.try_global::<LookFor>().and_then(|look| look.0.clone());
        if let Some((words, filters)) = asked {
            cx.set_global(LookFor(None));
            self.filters = filters;
            self.write(words, window, cx);
            self.ask(true, cx);
        }
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    fn learn(&mut self, cx: &mut Context<Self>) {
        let memory = self.memory.read(cx);
        self.known = Rc::new(Known {
            me: store(cx).read(cx).user.id.clone(),
            people: memory.people.clone(),
            spaces: memory.spaces.clone(),
            here: None,
        });
        cx.notify();
    }

    fn write(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.input.update(cx, |input, cx| {
            input.set_value(text.clone(), window, cx);
            let end = text.len();
            input.set_selected_range(end..end, cx);
        });
        self.words = text;
    }

    fn typed(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        if text != self.words {
            self.waiting = false;
        }
        match syntax::apply(&text, &self.filters, &self.known) {
            Some((rest, filters, _)) => {
                self.filters = filters;
                self.write(rest, window, cx);
            }
            None => self.words = text,
        }
        self.ask(false, cx);
    }

    fn change(&mut self, filters: Filters, _: Changed, cx: &mut Context<Self>) {
        self.waiting = false;
        self.filters = filters;
        self.ask(false, cx);
    }

    fn searching(&self) -> bool {
        !self.words.trim().is_empty() || self.filters.count() > 0
    }

    fn ask(&mut self, at_once: bool, cx: &mut Context<Self>) {
        let ask = (self.words.trim().to_string(), self.filters.clone());
        cx.notify();
        if !self.searching() {
            self.load = Task::ready(());
            self.hits.clear();
            (self.next, self.answered) = (None, None);
            (self.loading, self.failed) = (false, false);
            return;
        }
        if self.answered.as_ref() == Some(&ask) && !self.failed {
            return;
        }
        self.answered = Some(ask.clone());
        self.began = jiff::ZonedDateTime::now();
        (self.loading, self.loading_more, self.failed) = (true, false, false);
        let path = ask.1.api(&ask.0, &self.began, MANY, 0);
        let client = store(cx).read(cx).client.clone();
        self.load = cx.spawn(async move |this, cx: &mut AsyncApp| {
            if !at_once {
                cx.background_executor().timer(WAIT).await;
            }
            let reply = client.get::<Found>(&path).await;
            let _ = this.update(cx, |this, cx| {
                this.loading = false;
                this.failed = reply.is_err();
                let found = reply.unwrap_or_default();
                (this.hits, this.next, this.lit) = (found.hits, found.next_offset, None);
                this.scroll.scroll_to_top_of_item(0);
                if std::mem::take(&mut this.waiting)
                    && let Some(first) = this.hits.first()
                {
                    phoenix_core::go(Route::Page(first.page_id.clone()), cx);
                }
                cx.notify();
            });
        });
    }

    fn more(&mut self, cx: &mut Context<Self>) {
        let Some(offset) = self.next.filter(|_| !self.loading_more) else {
            return;
        };
        self.loading_more = true;
        cx.notify();
        let path = self.filters.api(self.words.trim(), &self.began, MANY, offset);
        let client = store(cx).read(cx).client.clone();
        self.load = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let reply = client.get::<Found>(&path).await;
            let _ = this.update(cx, |this, cx| {
                this.loading_more = false;
                // If it failed the button stays, so another click tries again.
                if let Ok(found) = reply {
                    let new = |hit: &Hit| this.hits.iter().all(|have| have.page_id != hit.page_id);
                    let fresh: Vec<_> =
                        found.hits.into_iter().filter(|hit| !hit.similar && new(hit)).collect();
                    let at = this.hits.iter().position(|hit| hit.similar);
                    let at = at.unwrap_or(this.hits.len());
                    this.hits.splice(at..at, fresh);
                    this.next = found.next_offset;
                }
                cx.notify();
            });
        });
    }

    fn clear(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.change(Filters { sort: self.filters.sort, ..Filters::default() }, Vec::new(), cx);
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    fn at(&self) -> Option<usize> {
        let lit = self.lit.as_ref()?;
        self.hits.iter().position(|hit| hit.page_id == *lit)
    }

    /// The arrows walk the results from the field.
    fn step(&mut self, down: bool, cx: &mut Context<Self>) {
        if self.hits.is_empty() {
            return;
        }
        let at = match (self.at(), down) {
            (None, true) => Some(0),
            (None, false) => None,
            (Some(at), true) => Some((at + 1).min(self.hits.len() - 1)),
            (Some(at), false) => at.checked_sub(1),
        };
        self.light(at, cx);
    }

    /// The lit one, or the first.
    fn enter(&mut self, tab: bool, cx: &mut Context<Self>) {
        let at = self.at();
        if self.loading && at.is_none() {
            self.waiting = true;
        } else if let Some(hit) = self.hits.get(at.unwrap_or(0)) {
            let route = Route::Page(hit.page_id.clone());
            if tab { go_in_new_tab(route, true, cx) } else { phoenix_core::go(route, cx) }
        }
    }

    fn light(&mut self, ix: Option<usize>, cx: &mut Context<Self>) {
        self.lit = ix.map(|ix| self.hits[ix].page_id.clone());
        // Past the field, the filters and the count; and a heading, for similar ones.
        let past = ix.map_or(0, |ix| ix + 1 + usize::from(self.hits[ix].similar));
        self.scroll.scroll_to_item(past);
        cx.notify();
    }

    fn row(&self, hit: &Hit, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (strong, dim, faint, wash, glow) = (
            theme.text_primary,
            theme.text_secondary,
            theme.text_tertiary,
            theme.bg_hover,
            theme.search_highlight,
        );
        let query = if hit.similar { "" } else { self.words.trim() };
        let first = hit.first_line.as_ref().filter(|_| hit.title.is_empty());
        let title: SharedString = match first {
            Some(line) => line.clone().into(),
            None if hit.title.is_empty() => "Untitled".into(),
            None => hit.title.clone().into(),
        };
        let bold = if first.is_some() { Vec::new() } else { matching::matches(&title, query) };
        let heavy = HighlightStyle { font_weight: Some(FontWeight::BOLD), ..Default::default() };
        let name =
            StyledText::new(title.clone()).with_highlights(bold.into_iter().map(|at| (at, heavy)));
        let mark = HighlightStyle {
            background_color: Some(glow),
            color: Some(strong),
            ..Default::default()
        };
        let snippet = hit.snippet.as_deref().filter(|text| !text.is_empty()).map(|text| {
            let (text, marks) = matching::snippet(text);
            div()
                .mt(px(2.))
                .line_clamp(2)
                .text_size(px(13.))
                .line_height(px(18.))
                .text_color(dim)
                .child(
                    StyledText::new(text).with_highlights(marks.into_iter().map(|at| (at, mark))),
                )
        });
        let place = crumb(hit, &self.known);
        let when = hit.last_edited_at.as_deref().and_then(parse_time);
        let plain = match &*hit.kind {
            "database" => "Database",
            "base" => "Table2",
            _ => "FileText",
        };
        let (id, warm, menu) = (hit.page_id.clone(), hit.page_id.clone(), hit.page_id.clone());
        div()
            .id(SharedString::from(hit.page_id.clone()))
            .role(Role::Link)
            .aria_label(title)
            .flex_none()
            .flex()
            .gap(px(10.))
            .rounded(px(6.))
            .px(px(8.))
            .py(px(8.))
            .cursor_pointer()
            .when(self.lit.as_ref() == Some(&hit.page_id), |this| this.bg(wash))
            .hover(move |style| style.bg(wash))
            .on_hover(move |on, _, cx| {
                if *on {
                    store(cx).update(cx, |store, cx| store.warm_page(&warm, cx));
                }
            })
            .on_click(move |event: &ClickEvent, _, cx| {
                follow(Route::Page(id.clone()), event.modifiers(), cx);
            })
            .on_mouse_down(MouseButton::Right, move |event: &MouseDownEvent, window, cx| {
                let (open, tab, link) = (menu.clone(), menu.clone(), menu.clone());
                Menu::show(event.position, window, cx, move |menu| {
                    menu.item("FileText", "Open", move |_, cx| {
                        phoenix_core::go(Route::Page(open.clone()), cx);
                    })
                    .item("ExternalLink", "Open in new tab", move |_, cx| {
                        go_in_new_tab(Route::Page(tab.clone()), true, cx);
                    })
                    .rule()
                    .item("Link2", "Copy link", move |_, cx| copy_link(&link, None, cx))
                });
            })
            .child(div().h(px(22.)).flex_none().flex().items_center().child(page_icon(
                hit.icon.as_ref(),
                plain,
                px(18.),
            )))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .truncate()
                            .text_size(px(14.))
                            .line_height(px(22.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(if hit.title.is_empty() { faint } else { strong })
                            .child(name),
                    )
                    .children((!place.is_empty()).then(|| {
                        let place = div().truncate().text_size(px(12.)).line_height(px(18.));
                        place.text_color(dim).child(crumb(hit, &self.known))
                    }))
                    .children(snippet),
            )
            .children(when.map(|at| {
                div()
                    .flex_none()
                    .text_size(px(12.))
                    .line_height(px(22.))
                    .text_color(dim)
                    .child(relative_time(at, now()))
            }))
            .into_any_element()
    }

    fn list(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let theme = cx.theme();
        let (dim, line, accent) = (theme.text_secondary, theme.border, theme.accent_text);
        let query = self.words.trim();
        let exact = self.hits.iter().filter(|hit| !hit.similar).count();
        let count = match (exact, self.next) {
            (0, _) => format!("No exact matches for “{query}”"),
            (1, None) => "1 result".into(),
            (some, None) => format!("{some} results"),
            (some, Some(_)) => format!("{some}+ results"),
        };
        let fade = if self.loading { 0.6 } else { 1. };
        let small = |text: String| {
            div().flex_none().text_size(px(12.)).line_height(px(18.)).text_color(dim).child(text)
        };
        let mut out = vec![
            small(count).mb(px(4.)).h(px(28.)).flex().items_center().pl(px(8.)).into_any_element(),
        ];
        for hit in self.hits.iter().filter(|hit| !hit.similar) {
            out.push(self.row(hit, cx));
        }
        if self.next.is_some() && exact > 0 {
            let more = Button::new("more", "Show more results")
                .small()
                .kind(ButtonKind::Subtle)
                .busy(self.loading_more)
                .on_click(cx.listener(|this, _, _, cx| this.more(cx)));
            out.push(div().flex().px(px(8.)).pt(px(8.)).child(more).into_any_element());
        }
        if exact < self.hits.len() {
            let title = small("Similar titles".into())
                .font_weight(FontWeight::MEDIUM)
                .px(px(8.))
                .pb(px(4.))
                .map(|this| {
                    if exact > 0 {
                        this.mt(px(16.)).pt(px(12.)).border_t_1().border_color(line)
                    } else {
                        this.mt(px(8.))
                    }
                });
            out.push(title.into_any_element());
            for hit in self.hits.iter().filter(|hit| hit.similar) {
                out.push(self.row(hit, cx));
            }
        }
        if self.filters.count() > 0 && self.next.is_none() {
            let clear = div()
                .id("without-filters")
                .role(Role::Button)
                .font_weight(FontWeight::MEDIUM)
                .text_color(accent)
                .cursor_pointer()
                .hover(|style| style.underline())
                .child("Search without filters")
                .on_click(cx.listener(|this, _, window, cx| this.clear(window, cx)));
            let ask = div()
                .flex()
                .gap(px(4.))
                .px(px(8.))
                .pt(px(16.))
                .text_size(px(13.))
                .text_color(dim)
                .child("Not finding it?")
                .child(clear);
            out.push(ask.into_any_element());
        }
        out.into_iter()
            .map(|row| div().flex_none().opacity(fade).child(row).into_any_element())
            .collect()
    }

    fn nothing(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if self.failed {
            let again = cx.listener(|this: &mut Self, _: &ClickEvent, _, cx| this.ask(true, cx));
            return Some(sorry("Search failed", again, cx));
        }
        if !self.searching() {
            let place = match &self.filters.place {
                Some(Where::Teamspace(id)) => self.known.spaces.iter().find(|have| have.id == *id),
                _ => None,
            };
            let title = place.map_or("Search your workspace".to_string(), |space| {
                format!("Search {}", space.name)
            });
            let empty = EmptyState::new(title).icon("Search").description(
                "Results appear as you type. Narrow them with the filters above, or by typing \
                 in: or by: in the box.",
            );
            return Some(empty.into_any_element());
        }
        if self.loading {
            return None;
        }
        let query = self.words.trim();
        let title = if query.is_empty() {
            "No pages match these filters".to_string()
        } else {
            format!("No pages match “{query}”")
        };
        let empty = EmptyState::new(title).icon("Search");
        let set = self.filters.count();
        let empty = if set > 0 {
            let which = if set == 1 { "this filter" } else { "these filters" };
            empty.description(format!("Nothing matches with {which}.")).action(
                Button::new("clear", "Clear filters")
                    .small()
                    .on_click(cx.listener(|this, _, window, cx| this.clear(window, cx))),
            )
        } else {
            empty.description("Try fewer words, or the start of a word.")
        };
        Some(empty.into_any_element())
    }
}

impl Render for Results {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let this = cx.weak_entity();
        let change: Change = Rc::new(move |filters, changed, _, cx| {
            let _ = this.update(cx, |this, cx| this.change(filters, changed, cx));
        });
        let inside = match &self.filters.place {
            Some(Where::Within(id)) => store(cx).read(cx).known(id).map(|(title, _)| title),
            _ => None,
        };
        let bar = Bar {
            filters: &self.filters,
            ctx: &self.known,
            spots: &self.spots,
            change,
            page: Rc::new(move |_| inside.clone().map_or("a page".into(), Into::into)),
            first: None,
        };
        let bar = bar.draw_page(cx).mb(px(16.));
        let list = if self.hits.is_empty() { Vec::new() } else { self.list(cx) };
        let nothing = if self.hits.is_empty() { self.nothing(cx) } else { None };
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let field = TextInput::new(&self.input).icon("Search").height(px(40.));
        let field = if self.loading {
            let spinner = Spinner::new(px(15.)).color(faint);
            field.trailing(motion::fade_in(div().child(spinner), "searching", cx))
        } else {
            field
        };
        let narrow = window.viewport_size().width < px(700.);
        div()
            .key_context("SearchPage")
            .size_full()
            .flex()
            .flex_col()
            .bg(theme.bg_primary)
            .on_action(cx.listener(|this, _: &Next, _, cx| this.step(true, cx)))
            .on_action(cx.listener(|this, _: &Previous, _, cx| this.step(false, cx)))
            .on_action(cx.listener(|this, _: &Open, _, cx| this.enter(false, cx)))
            .on_action(cx.listener(|this, _: &OpenTab, _, cx| this.enter(true, cx)))
            .child(top_bar(icon("Search").size(px(16.)), "Search", cx))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .child(
                        div()
                            .id("search-page")
                            .size_full()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .child(
                                div()
                                    .w_full()
                                    .max_w(px(760.))
                                    .mx_auto()
                                    .px(if narrow { px(16.) } else { px(48.) })
                                    .pt(px(48.))
                                    .pb(px(64.))
                                    .flex()
                                    .flex_col()
                                    .child(div().mb(px(12.)).child(field))
                                    .child(bar)
                                    .children(list)
                                    .children(nothing),
                            ),
                    )
                    .child(scrollbar("search-scrollbar", &self.scroll)),
            )
    }
}
