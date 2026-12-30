//! The Mail screen: the list, and beside it the open email or the one being written.

use crate::compose::{Answering, Compose, ComposeEvent, Start};
use crate::desk::{Desk, DeskEvent};
use crate::line::Folder;
use crate::list::{self, Item};
use crate::reader::{Reader, ReaderEvent};
use crate::types::Draft;
use crate::searchbar::{self, SearchBar};
use crate::{settings, shortcuts, views};
use gpui_kit::{
    AppContext, Context, Entity, FocusHandle, InteractiveElement, IntoElement, KeyDownEvent,
    ParentElement, Render, ScrollStrategy, SharedString, Styled, Subscription,
    UniformListScrollHandle, Window, div, prelude::FluentBuilder, px, uniform_list,
};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, EmptyState, IconButton, Menu, Place, Spinner, Spot,
    scrollbar,
};
use std::ops::Range;
use std::rc::Rc;
use std::time::{Duration, Instant};

pub struct MailScreen {
    pub desk: Entity<Desk>,
    reader: Entity<Reader>,
    compose: Option<(Entity<Compose>, Subscription)>,
    search: Entity<SearchBar>,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    items: Rc<Vec<Item>>,
    more: Spot,
    /// `g` was just pressed.
    going: Option<Instant>,
    _watch: Vec<Subscription>,
}

impl MailScreen {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let desk = cx.new(Desk::new);
        let reader = cx.new(|cx| Reader::new(desk.clone(), cx));
        let search = cx.new(|cx| SearchBar::new(desk.clone(), window, cx));
        let watch = vec![
            cx.observe(&desk, |_, _, cx| cx.notify()),
            cx.subscribe_in(&desk, window, |this: &mut Self, _, event, window, cx| match event {
                DeskEvent::Top => this.scroll.scroll_to_item(0, ScrollStrategy::Top),
                DeskEvent::Reveal(id) => {
                    let sections = this.desk.read(cx).sections.clone();
                    if let Some(at) = list::position(&this.items, &sections, id) {
                        this.scroll.scroll_to_item(at, ScrollStrategy::Nearest);
                    }
                }
                DeskEvent::Opened => {
                    if this.desk.read(cx).open.is_some() {
                        if let Some((compose, _)) = &this.compose {
                            compose.update(cx, |compose, cx| compose.close(cx));
                        }
                        window.focus(&this.focus, cx);
                    }
                }
                DeskEvent::Search(words) => {
                    let words = words.clone();
                    this.search.update(cx, |search, cx| {
                        search.set(words, window, cx);
                        search.focus(window, cx);
                    });
                }
            }),
            cx.subscribe_in(&search, window, |this: &mut Self, _, _: &searchbar::Done, window, cx| {
                window.focus(&this.focus, cx);
            }),
            cx.subscribe_in(&reader, window, |this: &mut Self, _, event, window, cx| {
                match event {
                    ReaderEvent::Reply { message, thread, account, all } => {
                        let answering = Answering { message, thread, account, all: *all };
                        this.write(Some(answering), window, cx);
                    }
                    ReaderEvent::Draft(draft) => this.resume((**draft).clone(), window, cx),
                }
            }),
        ];
        Self {
            desk,
            reader,
            compose: None,
            search,
            scroll: UniformListScrollHandle::new(),
            focus: cx.focus_handle(),
            items: Rc::default(),
            more: Spot::default(),
            going: None,
            _watch: watch,
        }
    }

    pub fn write(
        &mut self,
        answering: Option<Answering>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some((compose, _)) = &self.compose {
            // One at a time.
            return compose.update(cx, |_, cx| cx.notify());
        }
        self.compose_from(answering.map_or(Start::New, Start::Reply), window, cx);
    }

    /// Carries on with a draft.
    fn resume(&mut self, mut draft: Draft, window: &mut Window, cx: &mut Context<Self>) {
        self.desk.update(cx, |desk, cx| desk.close(cx));
        if let Some((compose, _)) = &self.compose {
            if compose.read(cx).draft == draft.id {
                return;
            }
            compose.update(cx, |compose, cx| compose.close(cx));
        }
        // What was last written here may not have been read back yet.
        if let Some(mine) = self.desk.read(cx).mailbox.read(cx).written.get(&draft.id) {
            draft = Draft {
                send_at: draft.send_at,
                send_state: draft.send_state,
                send_error: draft.send_error,
                ..mine.clone()
            };
        }
        self.compose_from(Start::Draft(Box::new(draft)), window, cx);
    }

    fn compose_from(&mut self, start: Start, window: &mut Window, cx: &mut Context<Self>) {
        let desk = self.desk.clone();
        let compose = cx.new(|cx| Compose::new(desk, start, window, cx));
        let watch = cx.subscribe_in(&compose, window, |this: &mut Self, from, event, window, cx| {
            let ComposeEvent::Closed = event;
            // One that was already replaced closes by itself.
            if this.compose.as_ref().is_some_and(|(compose, _)| compose == from) {
                this.compose = None;
                window.focus(&this.focus, cx);
                cx.notify();
            }
        });
        self.compose = Some((compose, watch));
        cx.notify();
    }

    pub fn take_keys(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.compose.is_none() {
            window.focus(&self.focus, cx);
        }
    }

    pub fn find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.search.update(cx, |search, cx| search.focus(window, cx));
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let key = &*event.keystroke.key;
        let modifiers = event.keystroke.modifiers;
        // Fields have the keys while they're typed in; Escape still gets out of them.
        if !self.focus.is_focused(window) {
            if key == "escape" && self.compose.is_none() {
                self.search.update(cx, |search, cx| {
                    search.set(SharedString::default(), window, cx);
                });
                window.focus(&self.focus, cx);
                cx.stop_propagation();
            }
            return;
        }
        if modifiers.platform || modifiers.control || modifiers.alt {
            return;
        }
        let shift = modifiers.shift;
        if self.going.take().is_some_and(|at| at.elapsed() < Duration::from_millis(1200)) {
            let folder = match key {
                "i" => Some(Folder::Inbox),
                "s" => Some(Folder::Sent),
                "d" => Some(Folder::Drafts),
                "a" => Some(Folder::All),
                "t" => Some(Folder::Trash),
                _ => None,
            };
            if let Some(folder) = folder {
                self.desk.update(cx, |desk, cx| desk.go_to_folder(folder, cx));
                return cx.stop_propagation();
            }
        }
        match (key, shift) {
            ("g", false) => self.going = Some(Instant::now()),
            ("c", false) => self.write(None, window, cx),
            ("/", true) | ("?", _) => shortcuts::open(window, cx),
            ("/", false) => self.find(window, cx),
            ("r" | "a", false) if self.desk.read(cx).open.is_some() => {
                self.reader.update(cx, |reader, cx| reader.key(key, cx));
            }
            _ => {
                let used = self.desk.update(cx, |desk, cx| {
                    // The open email's own line, or what's picked.
                    let mut targets = desk.targets();
                    if desk.picked().is_empty()
                        && let Some(open) = desk.open.clone()
                    {
                        let lines = desk.lines().filter(|line| line.is_open(Some(&open)));
                        targets = lines.cloned().collect();
                    }
                    let first = targets.first().cloned();
                    match (key, shift) {
                        ("j", false) | ("down", false) => desk.step(1, cx),
                        ("k", false) | ("up", false) => desk.step(-1, cx),
                        ("enter", _) | ("o", false) => {
                            if let Some(id) = desk.cursor.clone() {
                                desk.open(&id, cx);
                            }
                        }
                        ("escape", _) if desk.open.is_some() => desk.close(cx),
                        ("escape", _) => desk.pick_none(cx),
                        ("x", _) => {
                            if let Some(id) = desk.cursor.clone() {
                                desk.pick(&id, shift, cx);
                            }
                        }
                        ("e", false) => match first {
                            Some(line) if line.inbox => desk.archive(&targets, cx),
                            Some(_) => desk.back_to_inbox(&targets, cx),
                            None => {}
                        },
                        ("#", _) | ("3", true) => desk.trash(&targets, true, cx),
                        ("s", false) => {
                            if let Some(line) = first {
                                desk.star(&targets, !line.starred, cx);
                            }
                        }
                        ("i", true) => desk.mark_read(&targets, true, cx),
                        ("u", true) => desk.mark_read(&targets, false, cx),
                        _ => return false,
                    }
                    true
                });
                if !used {
                    return;
                }
            }
        }
        cx.stop_propagation();
    }

    fn header(&mut self, narrow: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let desk = self.desk.read(cx);
        let view = desk.view(cx).cloned();
        let label = desk.label.as_ref().and_then(|id| Some(desk.boot(cx)?.label(id)?.clone()));
        let title: SharedString = match (&label, &view) {
            (Some(label), _) => (&label.name).into(),
            (None, Some(view)) => (&view.name).into(),
            _ => "Mail".into(),
        };
        let syncing = desk.mailbox.read(cx).syncing;
        let selection = list::selection(&self.desk, cx);
        let theme = cx.theme();
        let mut bar = div()
            .h(px(44.))
            .flex_none()
            .px(px(12.))
            .flex()
            .items_center()
            .gap(px(8.))
            .border_b_1()
            .border_color(theme.border);
        if let Some(selection) = selection {
            return bar.child(selection);
        }
        bar = bar
            .child(
                div()
                    .flex_none()
                    .max_w(px(if narrow { 130. } else { 280. }))
                    .truncate()
                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                    .child(title),
            )
            .when_some(view, |this, view| {
                this.child(
                    IconButton::new("view-menu", "MoreHorizontal", "View options")
                        .size(px(24.), px(14.))
                        .spot(&self.more)
                        .on_click(cx.listener(move |this, _, window, cx| {
                            let (desk, view) = (this.desk.clone(), view.clone());
                            let build = views::menu(&desk, &view, cx);
                            Menu::show(Place::below(&this.more), window, cx, build);
                        })),
                )
            })
            .child(div().flex_1())
            .child(div().w(px(if narrow { 130. } else { 220. })).child(self.search.clone()))
            .child(
                IconButton::new("sync", "RefreshCw", "Check for new mail")
                    .size(px(28.), px(16.))
                    .disabled(syncing)
                    .on_click(cx.listener(|this, _, _, cx| {
                        let mailbox = this.desk.read(cx).mailbox.clone();
                        mailbox.update(cx, |mailbox, cx| mailbox.sync(true, cx));
                    })),
            )
            .child(if narrow {
                IconButton::new("compose-small", "SquarePen", "Compose")
                    .size(px(28.), px(16.))
                    .on_click(cx.listener(|this, _, window, cx| this.write(None, window, cx)))
                    .into_any_element()
            } else {
                Button::new("compose", "Compose")
                    .kind(ButtonKind::Primary)
                    .small()
                    .icon("SquarePen")
                    .on_click(cx.listener(|this, _, window, cx| this.write(None, window, cx)))
                    .into_any_element()
            });
        bar
    }

    fn body(&mut self, narrow: bool, cx: &mut Context<Self>) -> gpui_kit::Div {
        let desk = self.desk.read(cx);
        let data = desk.data.as_ref().map(|data| data.read(cx));
        let trouble = data.as_ref().and_then(|data| data.query_trouble.clone());
        let more = data
            .is_some_and(|data| data.rows.as_ref().is_some_and(|rows| rows.next_cursor.is_some()));
        let sections = desk.sections.clone();
        let loading = desk.is_loading(cx);
        let searched = !desk.searched(cx).is_empty() || desk.is_narrowed();
        self.items = Rc::new(list::items(&sections, more));
        let middle = || div().flex_1().flex().items_center().justify_center().p(px(24.));
        if self.items.is_empty() {
            if let Some(trouble) = trouble {
                return middle().child(SharedString::from(trouble.to_string()));
            }
            if loading {
                return middle().child(Spinner::new(px(20.)));
            }
            let empty = if searched {
                EmptyState::new("Nothing matches").icon("Search")
            } else {
                EmptyState::new("Nothing here").icon("Inbox")
            };
            return middle().child(empty);
        }
        let items = self.items.clone();
        div()
            .relative()
            .flex_1()
            .min_h_0()
            .child(
                uniform_list(
                    "mail-list",
                    items.len(),
                    cx.processor(move |this, range: Range<usize>, _, cx| {
                        range
                            .map(|ix| {
                                let item = &items[ix];
                                if matches!(item, Item::More) {
                                    let desk = this.desk.clone();
                                    cx.defer(move |cx| {
                                        desk.update(cx, |desk, cx| desk.load_more(cx));
                                    });
                                }
                                list::row(&this.desk, &sections, item, ix, narrow, cx)
                            })
                            .collect::<Vec<_>>()
                    }),
                )
                .track_scroll(&self.scroll)
                .size_full(),
            )
            .child(scrollbar("mail-scrollbar", &self.scroll))
    }

    /// Before there's a mailbox, or an inbox in it.
    fn start(&self, cx: &mut Context<Self>) -> Option<gpui_kit::Div> {
        let mailbox = self.desk.read(cx).mailbox.read(cx);
        let failed = mailbox.failed.clone();
        let middle = div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(12.))
            .bg(cx.theme().bg_primary);
        let Some(boot) = &mailbox.boot else {
            return Some(match failed {
                Some(why) => middle.child(why).child(Button::new("retry", "Try again").on_click(
                    cx.listener(|this, _, _, cx| {
                        let mailbox = this.desk.read(cx).mailbox.clone();
                        mailbox.update(cx, |mailbox, cx| mailbox.refresh_boot(cx));
                    }),
                )),
                None => middle.child(Spinner::new(px(20.))),
            });
        };
        if !boot.accounts.is_empty() {
            return None;
        }
        Some(
            middle
                .child(
                    EmptyState::new("Set up Mail")
                        .icon("Mail")
                        .description("Connect an inbox or claim an address."),
                )
                .child(
                    Button::new("connect", "Add an inbox").kind(ButtonKind::Primary).on_click(
                        cx.listener(|this, _, window, cx| {
                            settings::open(&this.desk, settings::Tab::Accounts, window, cx);
                        }),
                    ),
                ),
        )
    }
}

impl Render for MailScreen {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if let Some(start) = self.start(cx) {
            return start.into_any_element();
        }
        // So the keys work before anything is pressed.
        if window.focused(cx).is_none() {
            window.focus(&self.focus, cx);
        }
        let side: Option<gpui_kit::AnyElement> = match &self.compose {
            Some((compose, _)) => Some(compose.clone().into_any_element()),
            None => {
                let open = self.desk.read(cx).open.is_some();
                open.then(|| self.reader.clone().into_any_element())
            }
        };
        let narrow = side.is_some();
        let header = self.header(narrow, cx);
        let body = self.body(narrow, cx);
        let border = cx.theme().border;
        let list = div()
            .h_full()
            .flex()
            .flex_col()
            .when(narrow, |this| this.w(px(380.)).flex_none().border_r_1().border_color(border))
            .when(!narrow, |this| this.flex_1().min_w_0())
            .child(header)
            .children(searchbar::chips(&self.desk, cx))
            .child(body);
        div()
            .id("mail")
            .key_context("Mail")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .size_full()
            .flex()
            .bg(cx.theme().bg_primary)
            .text_color(cx.theme().text_primary)
            .child(list)
            .when_some(side, |this, side| this.child(div().flex_1().min_w_0().h_full().child(side)))
            .into_any_element()
    }
}
