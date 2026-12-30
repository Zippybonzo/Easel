use crate::cover::cover_height;
use crate::header::{ROOM_ABOVE, is_database};
use crate::host::PageHost;
use crate::names::Names;
use futures::StreamExt;
use gpui_kit::{
    App, AppContext, AsyncApp, Context, Entity, Focusable, FontWeight, Hsla, InteractiveElement,
    IntoElement, Modifiers, ParentElement, Render, SharedString, StatefulInteractiveElement,
    StyleRefinement, Styled, Subscription, Task, Window, div, linear_color_stop, linear_gradient,
    prelude::FluentBuilder, px,
};
use phoenix_client::{Close, Error, Socket, SocketEvent};
use phoenix_core::{
    Config, Route, Screen, StoreEvent, WarmPage, follow, go_to_block, now, open_in_browser,
    parse_time, relative_time, store,
};
use phoenix_databases::{Body, Strip};
use phoenix_doc::{Incoming, PageDoc, blocks_from_json};
use phoenix_editor::{Editor, EditorEvent, Host, Setup};
use phoenix_model::{OpenPage, TrailStep};
use phoenix_ui::{ActiveTheme, Button, IconButton, icon, page_icon};
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

const SAVE_AFTER: Duration = Duration::from_secs(1);
/// How long a page that's been left stays connected, for someone flicking between two.
const LINGER: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Link {
    Connecting,
    Live,
    Lost,
}

enum Trouble {
    /// Deleted, or no longer shared with them.
    Gone,
    Failed(SharedString),
}

pub fn open(id: Arc<str>, window: &mut Window, cx: &mut App) -> Screen {
    let page = cx.new(|cx| PageScreen::new(id, window, cx));
    let shown = page.downgrade();
    Screen::new(page).on_shown(move |on, window, cx| {
        let _ = shown.update(cx, |this, cx| this.shown(on, window, cx));
    })
}

struct PageScreen {
    id: Arc<str>,
    editor: Entity<Editor>,
    /// For a page that is a database.
    body: Option<Body>,
    /// For a page that is a row: its properties, shared with the editor's host.
    strip: Rc<RefCell<Option<Entity<Strip>>>>,
    strip_watch: Option<Subscription>,
    on_screen: bool,
    link: Link,
    socket: Option<Socket>,
    listen: Task<()>,
    trouble: Option<Trouble>,
    /// Something to draw has arrived, from wherever.
    filled: bool,
    opened: Instant,
    unsaved: bool,
    save: Task<()>,
    writing: Task<()>,
    leave: Task<()>,
    /// The block to go to once it's here.
    aim: Option<Arc<str>>,
    /// The server won't take changes from this person any more.
    read_only: bool,
    _subscriptions: [Subscription; 4],
}

impl PageScreen {
    fn new(id: Arc<str>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let names = Names::shared(cx);
        let strip = Rc::new(RefCell::new(None));
        let host = Rc::new(PageHost { id: id.clone(), names: names.clone(), strip: strip.clone() });
        let editor = cx.new(|cx| Editor::new(host, window, cx));
        let subscriptions = [
            cx.subscribe_in(&editor, window, Self::on_editor),
            cx.subscribe(&names, |this, _, _, cx| {
                this.editor.update(cx, |editor, cx| editor.pages_changed(cx));
            }),
            cx.subscribe(&store(cx), |this, _, event, cx| match event {
                StoreEvent::PageChanged(id) if *id == this.id => this.settle(cx),
                StoreEvent::Jump(id) if *id == this.id => this.aim(cx),
                StoreEvent::SidebarChanged => {
                    this.editor.update(cx, |editor, cx| editor.pages_changed(cx));
                }
                _ => {}
            }),
            // What was typed offline has nowhere else to be, so quitting waits for it.
            cx.on_app_quit(|this: &mut Self, cx| {
                this.save_now(cx);
                std::mem::replace(&mut this.writing, Task::ready(()))
            }),
        ];
        let mut this = Self {
            id,
            editor,
            body: None,
            strip,
            strip_watch: None,
            on_screen: false,
            link: Link::Connecting,
            socket: None,
            listen: Task::ready(()),
            trouble: None,
            filled: false,
            opened: Instant::now(),
            unsaved: false,
            save: Task::ready(()),
            writing: Task::ready(()),
            leave: Task::ready(()),
            aim: None,
            read_only: false,
            _subscriptions: subscriptions,
        };
        this.fill(cx);
        this
    }

    fn doc_name(&self) -> String {
        format!("doc-{}", self.id)
    }

    /// Draws what's already here: the document as it was last time, or what hovering fetched.
    fn fill(&mut self, cx: &mut Context<Self>) {
        let id = self.id.clone();
        let (kept, warm) = store(cx).update(cx, |store, _| {
            let warm = store.take_warm(&id);
            store.recall_page(&id);
            (store.cache.read(&self.doc_name()), warm)
        });
        let kept = kept.and_then(|state| PageDoc::from_state(&state).ok());
        self.settle(cx);
        if let Some(doc) = kept {
            self.editor.update(cx, |editor, cx| editor.set_document(doc, cx));
            self.filled("kept", cx);
        } else if let Some(WarmPage { document, .. }) = warm {
            self.show_snapshot(&document.blocks, cx);
        }
    }

    fn show_snapshot(&mut self, blocks: &serde_json::Value, cx: &mut Context<Self>) {
        let blocks = blocks_from_json(blocks);
        self.editor.update(cx, |editor, cx| editor.show_snapshot(blocks, cx));
        self.filled("fetched", cx);
        cx.notify();
    }

    /// The document is there to be read. `from` is where it came from, for the log.
    fn filled(&mut self, from: &'static str, cx: &mut Context<Self>) {
        self.aim(cx);
        if !std::mem::replace(&mut self.filled, true) {
            tracing::debug!(us = self.opened.elapsed().as_micros() as u64, from, "page filled");
        }
    }

    fn aim(&mut self, cx: &mut Context<Self>) {
        // The same page can be open in another tab, which it isn't for.
        if self.on_screen
            && let Some(block) = store(cx).update(cx, |store, _| store.take_jump(&self.id))
        {
            self.aim = Some(block);
        }
        if let Some(block) = &self.aim
            && self.editor.update(cx, |editor, cx| editor.go_to(block, cx))
        {
            self.aim = None;
        }
    }

    fn page(&self, cx: &App) -> Option<OpenPage> {
        store(cx).read(cx).page(&self.id).cloned()
    }

    /// Brings the editor in line with the page's own settings.
    fn settle(&mut self, cx: &mut Context<Self>) {
        let Some(open) = self.page(cx) else {
            return;
        };
        if is_database(&open.page.kind) {
            // Asked for before anyone knew what kind of page it was.
            (self.socket, self.listen, self.link) = (None, Task::ready(()), Link::Live);
            self.filled = true;
            cx.notify();
            return;
        }
        if let Some(database) = &open.page.database_id {
            self.add_strip(database.clone(), cx);
        }
        let setup = Setup {
            full_width: open.page.full_width,
            small_text: open.page.small_text,
            font: open.page.font.clone().unwrap_or_default().into(),
            can_edit: open.can_edit() && !self.read_only,
            compact: None,
        };
        self.editor.update(cx, |editor, cx| {
            editor.set_setup(setup, cx);
            editor.set_title(&open.page.title, cx);
            editor.header_changed(cx);
        });
        cx.notify();
    }

    fn add_strip(&mut self, database: Arc<str>, cx: &mut Context<Self>) {
        if self.strip.borrow().is_some() {
            return;
        }
        let strip = phoenix_databases::row_strip(database, self.id.clone(), cx);
        // It grows as its row arrives, and the editor has to measure it again.
        self.strip_watch = Some(cx.observe(&strip, |this, _, cx| {
            this.editor.update(cx, |editor, cx| editor.header_changed(cx));
        }));
        if self.on_screen {
            strip.update(cx, |strip, cx| strip.show(true, cx));
        }
        *self.strip.borrow_mut() = Some(strip);
    }

    fn shown(&mut self, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.on_screen = on;
        if let Some(body) = &self.body {
            (body.shown)(on, window, cx);
        }
        self.editor.update(cx, |editor, cx| editor.set_visible(on, cx));
        let strip = self.strip.borrow().clone();
        if let Some(strip) = strip {
            strip.update(cx, |strip, cx| strip.show(on, cx));
        }
        if !on {
            self.save_now(cx);
            self.leave = cx.spawn(async move |this, cx: &mut AsyncApp| {
                cx.background_executor().timer(LINGER).await;
                let _ = this.update(cx, |this, cx| {
                    this.socket = None;
                    this.listen = Task::ready(());
                    this.editor.update(cx, |editor, cx| editor.disconnected(cx));
                });
            });
            return;
        }
        self.leave = Task::ready(());
        if self.socket.is_none() && !matches!(self.trouble, Some(Trouble::Gone)) {
            self.connect(cx);
        }
        if self.body.is_none() {
            window.focus(&self.editor.focus_handle(cx), cx);
            self.aim(cx);
        }
    }

    fn is_database(&self, cx: &App) -> bool {
        self.page(cx).is_some_and(|open| is_database(&open.page.kind))
    }

    /// The database or base that fills this page, made the first time it's drawn.
    fn database(&mut self, window: &mut Window, cx: &mut Context<Self>) -> &Body {
        let is_base = self.page(cx).is_some_and(|open| &*open.page.kind == "base");
        self.body.get_or_insert_with(|| {
            let host =
                PageHost { id: self.id.clone(), names: Names::shared(cx), strip: Rc::default() };
            let head = Rc::new(move |window: &mut Window, cx: &mut App| host.header(window, cx));
            let body = if is_base {
                let body = phoenix_bases::body(self.id.clone(), head, window, cx);
                let phoenix_bases::Body { view, shown, scrolled } = body;
                Body { view, shown, scrolled }
            } else {
                phoenix_databases::body(self.id.clone(), head, window, cx)
            };
            if self.on_screen {
                let shown = body.shown.clone();
                window.defer(cx, move |window, cx| shown(true, window, cx));
            }
            body
        })
    }

    fn connect(&mut self, cx: &mut Context<Self>) {
        self.link = Link::Connecting;
        self.trouble = None;
        self.read_only = false;
        let id = self.id.clone();
        let store = store(cx);
        let client = store.read(cx).client.clone();
        if client.session().is_none() {
            // Drawn from disk before the keychain answered. The window shows it again after.
            return;
        }
        let details = store.update(cx, |store, cx| store.refresh_page(&id, cx));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = details.await;
            let _ = this.update(cx, |this, cx| match result {
                Ok(()) => {}
                Err(Error::Refused { status: 403 | 404, .. }) => this.gone(cx),
                // Fine as long as there's something to look at.
                Err(_) if this.filled => {}
                Err(error) => {
                    this.trouble = Some(Trouble::Failed(error.to_string().into()));
                    cx.notify();
                }
            });
        })
        .detach();
        if self.is_database(cx) {
            // It has no document, and listens for its own changes.
            self.link = Link::Live;
            return;
        }
        if !self.filled {
            // One round trip, where the live document takes three.
            let snapshot = client.page_document(&id);
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                if let Ok(snapshot) = snapshot.await {
                    let _ = this.update(cx, |this, cx| {
                        if !this.filled {
                            this.show_snapshot(&snapshot.blocks, cx);
                        }
                    });
                }
            })
            .detach();
        }
        let (socket, mut events) = client.socket(&format!("/ws/{id}"));
        self.socket = Some(socket);
        self.listen = cx.spawn(async move |this, cx: &mut AsyncApp| {
            while let Some(event) = events.next().await {
                if this.update(cx, |this, cx| this.on_socket(event, cx)).is_err() {
                    break;
                }
            }
        });
    }

    fn on_socket(&mut self, event: SocketEvent, cx: &mut Context<Self>) {
        match event {
            SocketEvent::Open => {
                let hello = self.editor.update(cx, |editor, _| editor.hello());
                if let Some(socket) = &self.socket {
                    socket.send(hello);
                }
            }
            SocketEvent::Binary(frame) => {
                let incoming = self.editor.update(cx, |editor, cx| editor.receive(&frame, cx));
                self.flush(cx);
                match incoming {
                    Incoming::Document { changed, synced } => {
                        if synced {
                            self.filled("live", cx);
                            self.link = Link::Live;
                            cx.notify();
                        }
                        if changed {
                            self.save_soon(cx);
                        }
                    }
                    Incoming::ReadOnly(reason) => {
                        tracing::info!(reason, "the server stopped taking changes to this page");
                        self.read_only = true;
                        self.settle(cx);
                    }
                    _ => {}
                }
            }
            SocketEvent::Text(_) => {}
            SocketEvent::Lost => {
                self.editor.update(cx, |editor, cx| editor.disconnected(cx));
                self.link = Link::Lost;
                cx.notify();
            }
            SocketEvent::Closed(close) => {
                self.socket = None;
                self.editor.update(cx, |editor, cx| editor.disconnected(cx));
                match close {
                    Close::AccessEnded => self.gone(cx),
                    Close::SignedOut => {
                        store(cx).update(cx, |_, cx| cx.emit(StoreEvent::SignedOut))
                    }
                    Close::Unavailable(reason) => {
                        tracing::warn!(reason, "the page's live connection was refused");
                        self.link = Link::Lost;
                        cx.notify();
                    }
                }
            }
        }
    }

    fn gone(&mut self, cx: &mut Context<Self>) {
        let id = self.id.clone();
        store(cx).update(cx, |store, _| store.forget_page(&id));
        self.unsaved = false;
        self.save = Task::ready(());
        self.socket = None;
        self.trouble = Some(Trouble::Gone);
        cx.notify();
    }

    fn flush(&mut self, cx: &mut Context<Self>) {
        let frames = self.editor.update(cx, |editor, _| {
            let mut frames = editor.take_outgoing();
            frames.extend(editor.take_awareness());
            frames
        });
        // While offline they're dropped: the next hello sends whatever the server lacks.
        if let Some(socket) = &self.socket {
            for frame in frames {
                socket.send(frame);
            }
        }
    }

    fn save_soon(&mut self, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.unsaved, true) {
            return;
        }
        self.save = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SAVE_AFTER).await;
            let _ = this.update(cx, |this, cx| this.save_now(cx));
        });
    }

    fn save_now(&mut self, cx: &mut Context<Self>) {
        if !std::mem::take(&mut self.unsaved) {
            return;
        }
        let Some(state) = self.editor.read(cx).document().map(PageDoc::state) else {
            return;
        };
        let (cache, name) = (store(cx).read(cx).cache.clone(), self.doc_name());
        // One at a time, so an older copy can't land on top of a newer one.
        let before = std::mem::replace(&mut self.writing, Task::ready(()));
        self.writing = cx.background_spawn(async move {
            before.await;
            cache.write(&name, &state);
        });
    }

    fn on_editor(
        &mut self,
        _: &Entity<Editor>,
        event: &EditorEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let held = window.modifiers();
        match event {
            EditorEvent::Edited => {
                self.flush(cx);
                self.save_soon(cx);
            }
            EditorEvent::TitleChanged(title) => {
                let id = self.id.clone();
                store(cx).update(cx, |store, cx| store.rename_page(&id, title, cx));
            }
            EditorEvent::Moved => self.flush(cx),
            EditorEvent::PagesChanged => {
                store(cx).update(cx, |store, cx| store.refresh_sidebar(cx));
            }
            EditorEvent::OpenPage(id) => follow(Route::Page(id.as_ref().into()), held, cx),
            EditorEvent::OpenUrl(url) => self.follow(url, held, cx),
            EditorEvent::OpenInBrowser => open_in_browser(&Route::Page(self.id.clone()), cx),
        }
    }

    /// Links into Easel open here, the rest in the browser.
    fn follow(&mut self, url: &str, held: Modifiers, cx: &mut Context<Self>) {
        let server = cx.global::<Config>().server.clone();
        let Ok(url) = server.join(url) else {
            return;
        };
        if url.origin() == server.origin()
            && let Some(route) = Route::parse(url.path())
        {
            let block = url.fragment().and_then(|part| part.strip_prefix("block-"));
            return match (route, block) {
                (Route::Page(page), Some(block)) => {
                    if page != self.id || held.secondary(cx) {
                        follow(Route::Page(page.clone()), held, cx);
                    }
                    go_to_block(&page, block.into(), cx);
                }
                (route, _) => follow(route, held, cx),
            };
        }
        // Never hands the system anything that could run.
        if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
            cx.open_url(url.as_str());
        }
    }

    fn crumb(&self, step: &TrailStep, color: Hsla, hover: Hsla) -> impl IntoElement + use<> {
        let title = step.name();
        let id = step.id.clone();
        div()
            .id(SharedString::from(format!("crumb-{id}")))
            .h(px(29.))
            .min_w_0()
            .max_w(px(180.))
            .flex()
            .items_center()
            .gap(px(4.))
            .px(px(6.))
            .rounded(px(6.))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .text_color(color)
            .child(page_icon(step.icon.as_ref(), "FileText", px(16.)))
            .child(div().min_w_0().truncate().child(SharedString::from(title)))
            .on_click(move |event, _, cx| follow(Route::Page(id.clone()), event.modifiers(), cx))
    }

    fn bar(
        &self,
        open: Option<&OpenPage>,
        over_cover: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let theme = cx.theme();
        let (color, hover) = if over_cover {
            (Hsla::white().opacity(0.92), Hsla::white().opacity(0.18))
        } else {
            (theme.text_secondary, theme.bg_hover)
        };
        let trail = store(cx).read(cx).trail(&self.id).cloned().unwrap_or_default();
        let mut steps = trail.ancestors;
        if let Some(open) = open {
            steps.push(TrailStep {
                id: self.id.clone(),
                title: open.page.title.clone(),
                first_line: None,
                icon: open.page.icon_json.clone(),
                kind: open.page.kind.clone(),
            });
        }
        let folded = steps.len() > 4;
        if folded {
            steps.drain(1..steps.len() - 2);
        }
        let mut crumbs = Vec::new();
        for (i, step) in steps.iter().enumerate() {
            if i > 0 {
                let slash = div().flex_none().text_color(color.opacity(0.5)).child("/");
                crumbs.push(slash.into_any_element());
            }
            if i == 1 && folded {
                crumbs.push(div().px(px(4.)).text_color(color).child("… /").into_any_element());
            }
            crumbs.push(self.crumb(step, color, hover).into_any_element());
        }
        let edited = open
            .and_then(|open| parse_time(open.page.last_edited_at.as_deref()?))
            .map(|then| format!("Edited {}", relative_time(then, now())));
        let id = self.id.clone();
        div()
            .absolute()
            .top_0()
            .left_0()
            .right_0()
            .h(px(ROOM_ABOVE))
            .pl(px(12.))
            .pr(px(12.))
            .flex()
            .items_center()
            .gap(px(4.))
            .text_size(px(14.))
            .line_height(px(21.))
            .when(!over_cover, |this| this.bg(theme.bg_primary))
            .when(over_cover, |this| {
                this.child(div().absolute().top_0().left_0().right_0().h(px(72.)).bg(
                    linear_gradient(
                        180.,
                        linear_color_stop(Hsla::black().opacity(0.5), 0.),
                        linear_color_stop(Hsla::black().opacity(0.), 1.),
                    ),
                ))
            })
            .child(div().flex_1().min_w_0().flex().items_center().relative().children(crumbs))
            .when(self.link == Link::Lost, |this| {
                this.child(
                    div()
                        .id("offline")
                        .relative()
                        .flex()
                        .flex_none()
                        .items_center()
                        .gap(px(6.))
                        .px(px(8.))
                        .text_size(px(12.))
                        .text_color(color)
                        .child(icon("WifiOff").size(px(14.)).color(color))
                        .child("Offline")
                        .tooltip(phoenix_ui::tooltip(
                            "What you write is kept here and sent when you’re back online",
                        )),
                )
            })
            .when_some(edited, |this, edited| {
                this.child(
                    div()
                        .relative()
                        .flex_none()
                        .px(px(8.))
                        .text_size(px(12.))
                        .line_height(px(18.))
                        .text_color(color)
                        .child(edited),
                )
            })
            .child(
                div().relative().child(
                    IconButton::new("open-in-browser", "ExternalLink", "Open in browser")
                        .size(px(28.), px(16.))
                        .color(color)
                        .hover_color(hover)
                        .on_click(move |_, _, cx| open_in_browser(&Route::Page(id.clone()), cx)),
                ),
            )
    }

    fn notice(&self, trouble: &Trouble, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (title, detail, retry): (&str, SharedString, bool) = match trouble {
            Trouble::Gone => (
                "This page isn’t available",
                "It may have been deleted, or it’s no longer shared with you.".into(),
                false,
            ),
            Trouble::Failed(message) => ("Couldn’t open this page", message.clone(), true),
        };
        div()
            .size_full()
            .bg(theme.bg_primary)
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(4.))
            .child(
                div()
                    .text_size(px(16.))
                    .line_height(px(24.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(theme.text_primary)
                    .child(title.to_string()),
            )
            .child(
                div()
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .text_color(theme.text_secondary)
                    .child(detail),
            )
            .when(retry, |this| {
                this.child(
                    div().pt(px(8.)).child(
                        Button::new("retry", "Try again")
                            .on_click(cx.listener(|this, _, _, cx| this.connect(cx))),
                    ),
                )
            })
    }
}

impl Render for PageScreen {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = div().size_full().relative();
        if let Some(trouble) = &self.trouble
            && (!self.filled || matches!(trouble, Trouble::Gone))
        {
            return root.child(self.notice(trouble, cx)).child(self.bar(None, false, cx));
        }
        let open = self.page(cx);
        let cover = open.as_ref().and_then(|open| cover_height(&open.page, window));
        if open.as_ref().is_some_and(|open| is_database(&open.page.kind)) {
            let body = self.database(window, cx);
            let (view, scrolled) = (body.view.clone(), body.scrolled.clone());
            let over_cover = cover.is_some_and(|height| scrolled(cx) < height - px(ROOM_ABOVE));
            return root.child(view).child(self.bar(open.as_ref(), over_cover, cx));
        }
        let over_cover = cover.is_some_and(|height| {
            let at = self.editor.read(cx).scroll_position();
            at.item_ix == 0 && at.offset_in_item < height - px(ROOM_ABOVE)
        });
        root.child(self.editor.clone().cached(StyleRefinement::default().size_full()))
            .child(self.bar(open.as_ref(), over_cover, cx))
    }
}
