use crate::line::Lines;
use crate::rows::{Place, Row, Rows};
use gpui_kit::{
    AnyElement, App, Context, EventEmitter, FocusHandle, Focusable, ListAlignment, ListOffset,
    ListState, Pixels, Point, SharedString, Task, Window, px,
};
use phoenix_doc::{Block, BlockId, Incoming, Marks, PageDoc, RichText};
use phoenix_ui::PageIcon;
use std::collections::HashSet;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

const BLINK: Duration = Duration::from_millis(530);
/// How far past the window to lay rows out, so scrolling never meets a blank edge.
/// How many new rows it takes to be worth guessing their heights.
const MANY: usize = 20;
const OVERDRAW: Pixels = px(600.);

/// What the editor needs to know about the rest of the app.
pub trait Host {
    /// The page behind an id, for links to pages. `None` until it's known.
    fn page(&self, id: &str, cx: &App) -> Option<PageRef>;
    /// What goes above the title: cover, icon, breadcrumbs.
    fn header(&self, window: &mut Window, cx: &mut App) -> AnyElement;
    /// What goes between the title and the body, such as a row's properties.
    fn below_title(&self, _: &mut Window, _: &mut App) -> Option<AnyElement> {
        None
    }
}

#[derive(Clone)]
pub struct PageRef {
    pub title: SharedString,
    pub icon: Option<PageIcon>,
}

pub enum EditorEvent {
    /// There are frames to send ([`Editor::take_outgoing`]).
    Edited,
    TitleChanged(SharedString),
    OpenPage(SharedString),
    OpenUrl(SharedString),
    /// Something on this page that only the web app can show yet.
    OpenInBrowser,
}

/// How the page is set out. Changes with the page's own settings.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Setup {
    pub full_width: bool,
    pub small_text: bool,
    /// `default`, `serif` or `mono`.
    pub font: SharedString,
    pub can_edit: bool,
}

/// A place in the text: a block and a byte offset in it. The title counts as a block.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Caret {
    pub block: BlockId,
    pub offset: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Selection {
    pub anchor: Caret,
    pub head: Caret,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Grain {
    Character,
    Word,
    Block,
}

/// Not an id any block can have: those are UUIDs and ULIDs.
pub(crate) const TITLE: &str = "title";

pub struct Editor {
    /// The live document. Until it arrives, `snapshot` is shown and nothing can be edited.
    pub(crate) doc: Option<PageDoc>,
    /// The document is the page, not just the start of it arriving.
    synced: bool,
    snapshot: Vec<Arc<Block>>,
    pub(crate) title: RichText,
    pub(crate) setup: Setup,
    pub(crate) host: Rc<dyn Host>,
    pub(crate) rows: Rows,
    pub(crate) list: ListState,
    pub(crate) lines: Lines,
    pub(crate) open: HashSet<BlockId>,
    pub(crate) focus: FocusHandle,
    pub(crate) selection: Option<Selection>,
    /// The column the caret keeps to while moving up and down.
    pub(crate) goal: Option<Pixels>,
    /// Text an input method is still working on, in the caret's block.
    pub(crate) composing: Option<Range<usize>>,
    /// Styles picked with nothing selected, for what's typed next.
    pub(crate) pending: Option<Marks>,
    pub(crate) dragging: Option<(Selection, Grain)>,
    pub(crate) pointer: Point<Pixels>,
    pub(crate) reveal: bool,
    pub(crate) caret_on: bool,
    blink: Task<()>,
    pub(crate) autoscroll: Task<()>,
}

impl EventEmitter<EditorEvent> for Editor {}

impl Focusable for Editor {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Editor {
    pub fn new(host: Rc<dyn Host>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle().tab_stop(true);
        cx.on_focus(&focus, window, |this, _, cx| this.wake_caret(cx)).detach();
        cx.on_blur(&focus, window, |this, _, cx| {
            this.blink = Task::ready(());
            this.composing = None;
            cx.notify();
        })
        .detach();
        Self {
            doc: None,
            synced: false,
            snapshot: Vec::new(),
            title: RichText::default(),
            setup: Setup::default(),
            host,
            rows: Rows::default(),
            // The header, then the rows, then the space below them.
            list: ListState::new(2, ListAlignment::Top, OVERDRAW),
            lines: Lines::default(),
            open: HashSet::new(),
            focus,
            selection: None,
            goal: None,
            composing: None,
            pending: None,
            dragging: None,
            pointer: Point::default(),
            reveal: false,
            caret_on: true,
            blink: Task::ready(()),
            autoscroll: Task::ready(()),
        }
    }

    pub fn set_setup(&mut self, setup: Setup, cx: &mut Context<Self>) {
        if self.setup != setup {
            self.setup = setup;
            self.list.remeasure();
            cx.notify();
        }
    }

    /// The title from the server. Ignored while the person is in it.
    pub fn set_title(&mut self, title: &str, cx: &mut Context<Self>) {
        let editing = self.selection.as_ref().is_some_and(|s| s.head.block.as_ref() == TITLE);
        if self.title.text.as_ref() != title && !editing {
            self.title = RichText::plain(title);
            self.list.remeasure_items(0..1);
            cx.notify();
        }
    }

    /// What [`Host::header`] draws has changed.
    pub fn header_changed(&mut self, cx: &mut Context<Self>) {
        self.list.remeasure_items(0..1);
        cx.notify();
    }

    pub fn title(&self) -> SharedString {
        SharedString::from(self.title.text.clone())
    }

    /// The page as last saved, to look at while the live document is on its way.
    pub fn show_snapshot(&mut self, blocks: Vec<Arc<Block>>, cx: &mut Context<Self>) {
        if self.doc.is_none() {
            self.snapshot = blocks;
            self.update_rows(cx);
        }
    }

    /// A document kept from last time. It can be read and edited at once; what changed since
    /// arrives when it connects.
    pub fn set_document(&mut self, doc: PageDoc, cx: &mut Context<Self>) {
        self.doc = Some(doc);
        self.synced = true;
        self.snapshot = Vec::new();
        self.update_rows(cx);
    }

    pub fn has_document(&self) -> bool {
        self.doc.is_some()
    }

    pub fn is_empty(&self) -> bool {
        self.blocks().iter().all(|block| block.is_blank())
    }

    pub fn document(&self) -> Option<&PageDoc> {
        self.doc.as_ref()
    }

    /// What to send first on a new connection.
    pub fn hello(&mut self) -> Vec<u8> {
        let doc = self.doc.get_or_insert_with(PageDoc::new);
        // Whatever was queued while offline is covered by the exchange that follows.
        doc.take_outgoing();
        doc.hello()
    }

    pub fn take_outgoing(&mut self) -> Vec<Vec<u8>> {
        self.doc.as_mut().map(PageDoc::take_outgoing).unwrap_or_default()
    }

    /// Applies a frame from the server, keeping the caret with its text.
    pub fn receive(&mut self, frame: &[u8], cx: &mut Context<Self>) -> Incoming {
        let Some(doc) = &mut self.doc else {
            return Incoming::Ignored;
        };
        let before = doc.revision();
        let anchors = self
            .selection
            .as_ref()
            .filter(|s| s.head.block.as_ref() != TITLE)
            .map(|s| [&s.anchor, &s.head].map(|c| doc.anchor(&c.block, c.offset)));
        let incoming = doc.receive(frame);
        let first = matches!(incoming, Incoming::Document { synced: true, .. }) && !self.synced;
        self.synced |= first;
        if doc.revision() != before {
            if let Some([anchor, head]) = anchors {
                let at =
                    |anchor| doc.resolve(anchor).map(|(block, offset)| Caret { block, offset });
                self.selection = match (at(&anchor), at(&head)) {
                    (Some(anchor), Some(head)) => Some(Selection { anchor, head }),
                    _ => None,
                };
            }
            self.update_rows(cx);
        } else if first {
            self.update_rows(cx);
        }
        incoming
    }

    pub(crate) fn blocks(&self) -> &[Arc<Block>] {
        match &self.doc {
            Some(doc) if self.synced => doc.blocks(),
            _ => &self.snapshot,
        }
    }

    pub(crate) fn block(&self, id: &str) -> Option<Arc<Block>> {
        let place = self.rows.places.get(id)?;
        let row = &self.rows.list.get(place.row)?.block;
        fn within(block: &Arc<Block>, id: &str) -> Option<Arc<Block>> {
            if block.id.as_ref() == id {
                return Some(block.clone());
            }
            block.children.iter().find_map(|child| within(child, id))
        }
        within(row, id)
    }

    /// Brings the rows in line with the document, leaving those that didn't change measured.
    pub(crate) fn update_rows(&mut self, cx: &mut Context<Self>) {
        let rows = Rows::new(self.blocks(), &self.open);
        if let Some((range, count)) = self.rows.changed(&rows) {
            self.list.splice(range.start + 1..range.end + 1, count);
            // Rows are only measured once they're on screen. Until then a guess stands in, or the
            // scrollbar would shrink and jump as the page is scrolled.
            if count > MANY {
                let total: f32 = rows.list.iter().map(Row::guess).sum();
                let each = px(total / rows.list.len() as f32);
                self.list = self.list.clone().with_uniform_item_height(each);
            }
        }
        self.rows = rows;
        if self.synced {
            self.snapshot = Vec::new();
        }
        self.clamp_selection();
        cx.notify();
    }

    /// The same for an edit within one block, which can't have moved any other.
    pub(crate) fn update_block(&mut self, id: &str, cx: &mut Context<Self>) {
        let Some(place) = self.rows.places.get(id).copied() else {
            return self.update_rows(cx);
        };
        let row_id = self.rows.list[place.row].block.id.clone();
        if let Some(block) = self.doc.as_ref().and_then(|doc| doc.block(&row_id)) {
            self.rows.list[place.row].block = block;
            self.list.remeasure_items(place.row + 1..place.row + 2);
        }
        cx.notify();
    }

    pub(crate) fn can_edit(&self) -> bool {
        self.setup.can_edit && self.synced
    }

    pub(crate) fn text_of(&self, id: &str) -> Option<RichText> {
        if id == TITLE {
            return Some(self.title.clone());
        }
        self.block(id).map(|block| block.text.clone())
    }

    /// The title comes before every block.
    pub(crate) fn order_of(&self, id: &str) -> Option<usize> {
        if id == TITLE {
            return Some(0);
        }
        self.rows.places.get(id).map(|place| place.order + 1)
    }

    pub(crate) fn text_at(&self, order: usize) -> Option<BlockId> {
        match order.checked_sub(1) {
            None => Some(TITLE.into()),
            Some(i) => self.rows.texts.get(i).cloned(),
        }
    }

    pub(crate) fn place_of(&self, id: &str) -> Option<Place> {
        self.rows.places.get(id).copied()
    }

    /// The selection's ends, first to last. Equal when it's just a caret.
    pub(crate) fn ends(&self) -> Option<(Caret, Caret)> {
        let Selection { anchor, head } = self.selection.clone()?;
        let key = |c: &Caret| (self.order_of(&c.block), c.offset);
        Some(if key(&anchor) <= key(&head) { (anchor, head) } else { (head, anchor) })
    }

    fn clamp_selection(&mut self) {
        let Some(selection) = &self.selection else {
            return;
        };
        let clamp = |caret: &Caret| {
            let text = self.text_of(&caret.block)?;
            Some(Caret { block: caret.block.clone(), offset: text.snap(caret.offset) })
        };
        let (anchor, head) = (clamp(&selection.anchor), clamp(&selection.head));
        self.selection = match (anchor, head) {
            (Some(anchor), Some(head)) => Some(Selection { anchor, head }),
            _ => None,
        };
    }

    pub(crate) fn place_caret(&mut self, caret: Caret, cx: &mut Context<Self>) {
        self.select(Selection { anchor: caret.clone(), head: caret }, cx);
    }

    pub(crate) fn select(&mut self, selection: Selection, cx: &mut Context<Self>) {
        if self.selection.as_ref() != Some(&selection)
            && let Some(doc) = &mut self.doc
        {
            // Typing somewhere else is a new thing to undo.
            doc.end_undo_group();
        }
        self.set_selection(selection, cx);
    }

    /// Moves the selection as part of an edit.
    pub(crate) fn set_selection(&mut self, selection: Selection, cx: &mut Context<Self>) {
        self.selection = Some(selection);
        self.composing = None;
        self.pending = None;
        self.reveal = true;
        self.scroll_to_caret();
        self.wake_caret(cx);
    }

    /// The caret's own row reveals it exactly, but only once it's laid out.
    fn scroll_to_caret(&mut self) {
        let Some(selection) = &self.selection else {
            return;
        };
        if self.lines.get(&selection.head.block).is_none() {
            let item = self.place_of(&selection.head.block).map_or(0, |place| place.row + 1);
            self.list.scroll_to_reveal_item(item);
        }
    }

    /// Focuses the title of a page with nothing in it, or leaves the caret where it was.
    pub fn focus_start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.focus, cx);
        if self.selection.is_none() && self.title.is_empty() && self.setup.can_edit {
            self.place_caret(Caret { block: TITLE.into(), offset: 0 }, cx);
        }
    }

    /// Where the page is scrolled to, for coming back to it.
    pub fn scroll_position(&self) -> ListOffset {
        self.list.logical_scroll_top()
    }

    pub fn scroll_to(&self, position: ListOffset) {
        self.list.scroll_to(position);
    }

    /// Shows the caret solidly for a moment, then blinks it.
    pub(crate) fn wake_caret(&mut self, cx: &mut Context<Self>) {
        self.caret_on = true;
        self.blink = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(BLINK).await;
                let alive = this.update(cx, |this, cx| {
                    this.caret_on = !this.caret_on;
                    cx.notify();
                });
                if alive.is_err() {
                    break;
                }
            }
        });
        cx.notify();
    }
}

/// Lets a test or a preview draw an editor on its own.
pub struct NoHost;

impl Host for NoHost {
    fn page(&self, _: &str, _: &App) -> Option<PageRef> {
        None
    }

    fn header(&self, _: &mut Window, _: &mut App) -> AnyElement {
        use gpui_kit::{IntoElement, Styled};
        gpui_kit::div().h(px(80.)).into_any_element()
    }
}
