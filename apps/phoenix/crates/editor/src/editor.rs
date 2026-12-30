use crate::act::Ask;
use crate::code::Codes;
use crate::compact::Compact;
use crate::dates;
use crate::gesture::Gesture;
use crate::host::{Host, Standing};
use crate::labels::{self, Called};
use crate::line::Lines;
use crate::media::Fetched;
use crate::pdf::Pdfs;
use crate::peers::Peers;
use crate::popup::Menu;
use crate::rows::{Place, Row, Rows, Shown};
use crate::suggest::{Around, Suggest};
use crate::tables::CellPick;
use gpui_kit::{
    App, Context, EventEmitter, FocusHandle, Focusable, ListAlignment, ListOffset, ListState,
    Pixels, Point, SharedString, Task, Window, px,
};
use phoenix_doc::{Atom, Block, BlockId, Incoming, Marks, PageDoc, RichText};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

const BLINK: Duration = Duration::from_millis(530);
/// How many new rows it takes to be worth guessing their heights.
const MANY: usize = 20;
/// How far past the window to lay rows out, so scrolling never meets a blank edge.
const OVERDRAW: Pixels = px(600.);

pub enum EditorEvent {
    /// There are frames to send ([`Editor::take_outgoing`]).
    Edited,
    TitleChanged(SharedString),
    OpenPage(SharedString),
    OpenUrl(SharedString),
    /// Something on this page that only the web app can show yet.
    OpenInBrowser,
    /// Our own cursor moved ([`Editor::take_awareness`]).
    Moved,
    /// Pages were made under this one.
    PagesChanged,
}

/// How the page is set out. Changes with the page's own settings.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Setup {
    pub full_width: bool,
    pub small_text: bool,
    /// `default`, `serif` or `mono`.
    pub font: SharedString,
    pub can_edit: bool,
    /// Set for a small editor that is part of something else ([`Editor::from_blocks`]).
    pub compact: Option<Compact>,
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
    pub(crate) shown: Shown,
    pub(crate) focus: FocusHandle,
    pub(crate) selection: Option<Selection>,
    /// The column the caret keeps to while moving up and down.
    pub(crate) goal: Option<Pixels>,
    /// Text an input method is still working on, in the caret's block.
    pub(crate) composing: Option<Range<usize>>,
    /// Styles picked with nothing selected, for what's typed next.
    pub(crate) pending: Option<Marks>,
    pub(crate) gesture: Option<Gesture>,
    pub(crate) pointer: Point<Pixels>,
    pub(crate) reveal: bool,
    pub(crate) caret_on: bool,
    blink: Task<()>,
    pub(crate) autoscroll: Task<()>,
    pub(crate) suggest: Option<Suggest>,
    pub(crate) menu: Option<Menu>,
    pub(crate) around: Around,
    /// Something to ask about a block once it's on screen.
    pub(crate) asking: Option<Ask>,
    /// Whole blocks picked, in reading order. There's no selection in the text while there are any.
    pub(crate) picked: Vec<BlockId>,
    /// The first and last picked, the last being the end that moves.
    pub(crate) pick_ends: Option<(BlockId, BlockId)>,
    pub(crate) cells: Option<CellPick>,
    /// The table cell under the pointer: its table, row and column.
    pub(crate) over_cell: Option<(BlockId, usize, usize)>,
    /// A column being dragged wider: its table, which one, and how wide it is now.
    pub(crate) sizing: Option<(BlockId, usize, f32)>,
    /// How wide each table has to share out, as last laid out.
    pub(crate) room: Rc<RefCell<HashMap<BlockId, Pixels>>>,
    /// Blocks whose file is on its way.
    pub(crate) sending: HashSet<BlockId>,
    /// The block the pointer is beside.
    pub(crate) hovered: Option<BlockId>,
    /// Nothing but typing since the pointer last moved, so its buttons stay out of the way.
    pub(crate) typing: bool,
    /// A block to point out, and since when.
    pub(crate) lit: Option<(BlockId, Instant)>,
    pub(crate) fetched: RefCell<Fetched>,
    pub(crate) codes: RefCell<Codes>,
    pub(crate) pdfs: RefCell<Pdfs>,
    pub(crate) peers: Peers,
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
        labels::install(width_of_fill(window));
        labels::learn_today(dates::today());
        cx.on_blur(&focus, window, |this, _, cx| {
            this.blink = Task::ready(());
            this.composing = None;
            this.close_popups(cx);
            cx.notify();
        })
        .detach();
        cx.on_release(|this, cx| this.drop_pdf_pages(cx)).detach();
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
            shown: Shown::default(),
            focus,
            selection: None,
            goal: None,
            composing: None,
            pending: None,
            gesture: None,
            pointer: Point::default(),
            reveal: false,
            caret_on: true,
            blink: Task::ready(()),
            autoscroll: Task::ready(()),
            suggest: None,
            menu: None,
            around: Around::default(),
            asking: None,
            picked: Vec::new(),
            pick_ends: None,
            cells: None,
            over_cell: None,
            sizing: None,
            room: Rc::default(),
            sending: HashSet::new(),
            hovered: None,
            typing: false,
            lit: None,
            fetched: RefCell::default(),
            codes: RefCell::default(),
            pdfs: RefCell::default(),
            peers: Peers::default(),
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

    /// What [`Host::page`] says of some page has changed. Mentions read as their page is called.
    pub fn pages_changed(&mut self, cx: &mut Context<Self>) {
        if self.learn_titles(cx) {
            self.relabel(cx);
        }
        cx.notify();
    }

    fn learn_titles(&self, cx: &App) -> bool {
        let mut news = labels::learn_today(dates::today());
        self.each_atom(&mut |atom| {
            if atom.props.str("kind") == "page"
                && let id = atom.props.str("id")
                && let Some(page) = self.host.page(id, cx)
                // What it was called when it was mentioned is all there is to go on.
                && page.standing != Standing::Private
            {
                let called = Called { title: page.title.to_string(), icon: page.icon };
                news |= labels::learn_page(id, called);
            }
        });
        news
    }

    /// Reads every mention again, keeping the selection with its text: one may be longer now.
    fn relabel(&mut self, cx: &mut Context<Self>) {
        let anchors = self.anchors();
        if self.doc.as_mut().is_some_and(PageDoc::relabel) {
            self.follow_anchors(anchors);
            self.lay_rows(cx);
        }
    }

    /// The selection's ends as places in the document that keep up with it.
    fn anchors(&self) -> Option<[phoenix_doc::Anchor; 2]> {
        let doc = self.doc.as_ref()?;
        let selection = self.selection.as_ref().filter(|s| s.head.block.as_ref() != TITLE)?;
        Some([&selection.anchor, &selection.head].map(|c| doc.anchor(&c.block, c.offset)))
    }

    fn follow_anchors(&mut self, anchors: Option<[phoenix_doc::Anchor; 2]>) {
        let (Some(doc), Some([anchor, head])) = (&self.doc, anchors) else {
            return;
        };
        let at = |anchor| doc.resolve(anchor).map(|(block, offset)| Caret { block, offset });
        self.selection = match (at(&anchor), at(&head)) {
            (Some(anchor), Some(head)) => Some(Selection { anchor, head }),
            _ => None,
        };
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
        let Some(doc) = &self.doc else {
            return Incoming::Ignored;
        };
        let before = doc.revision();
        let anchors = self.anchors();
        let doc = self.doc.as_mut().unwrap();
        let incoming = doc.receive(frame);
        let changed = doc.revision() != before;
        let first = matches!(incoming, Incoming::Document { synced: true, .. }) && !self.synced;
        self.synced |= first;
        if changed {
            self.follow_anchors(anchors);
        }
        if changed || first {
            self.update_rows(cx);
        }
        match &incoming {
            Incoming::Document { synced: true, .. } => {
                self.join(cx);
                self.find_peers(cx);
            }
            Incoming::Document { .. } if changed => self.find_peers(cx),
            Incoming::Awareness(update) => self.hear(update, cx),
            _ => {}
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
        fn within(block: &Arc<Block>, id: &str) -> Option<Arc<Block>> {
            if block.id.as_ref() == id {
                return Some(block.clone());
            }
            let cells = block.table.iter().flat_map(|table| table.cells());
            let cell = cells.into_iter().find(|cell| cell.id.as_ref() == id).cloned();
            cell.or_else(|| block.children.iter().find_map(|child| within(child, id)))
        }
        within(&self.rows.list.get(self.rows.row_of(id)?)?.block, id)
    }

    /// Brings the rows in line with the document, leaving those that didn't change measured.
    pub(crate) fn update_rows(&mut self, cx: &mut Context<Self>) {
        if self.learn_titles(cx) {
            let anchors = self.anchors();
            if self.doc.as_mut().is_some_and(PageDoc::relabel) {
                self.follow_anchors(anchors);
            }
        }
        self.lay_rows(cx);
    }

    fn lay_rows(&mut self, cx: &mut Context<Self>) {
        let rows = Rows::new(self.blocks(), &self.shown);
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
        self.drop_frames();
        if self.synced {
            self.snapshot = Vec::new();
        }
        self.clamp_selection();
        self.forget_gone();
        cx.notify();
    }

    /// Lets go of blocks that aren't there any more.
    fn forget_gone(&mut self) {
        let there = |id: &BlockId| self.rows.at.contains_key(id);
        if !self.picked.iter().all(there) {
            self.pick_ends = None;
            let picked = std::mem::take(&mut self.picked);
            self.picked = picked.into_iter().filter(|id| self.rows.at.contains_key(id)).collect();
        }
        if self.pick_ends.as_ref().is_some_and(|(a, b)| !there(a) || !there(b)) {
            self.pick_ends = None;
        }
        if self.cells.as_ref().is_some_and(|cells| !there(&cells.table)) {
            self.cells = None;
        }
        if self.hovered.as_ref().is_some_and(|id| !there(id)) {
            self.hovered = None;
        }
        if self.over_cell.as_ref().is_some_and(|(id, ..)| !there(id)) {
            self.over_cell = None;
        }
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
        self.drop_frames();
        cx.notify();
    }

    /// A small editor's document goes nowhere, so neither do its edits.
    fn drop_frames(&mut self) {
        if self.setup.compact.is_some() {
            self.take_outgoing();
        }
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
            None => self.setup.compact.is_none().then(|| TITLE.into()),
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
        self.picked.clear();
        self.pick_ends = None;
        self.cells = None;
        self.say_moved(cx);
        self.composing = None;
        self.pending = None;
        self.reveal = true;
        self.scroll_to_caret();
        self.wake_caret(cx);
        self.follow_suggest(cx);
    }

    pub(crate) fn close_popups(&mut self, cx: &mut Context<Self>) {
        let open = self.suggest.take().is_some() | self.menu.take().is_some();
        if open {
            cx.notify();
        }
    }

    /// Every mention and equation on the page.
    pub(crate) fn each_atom(&self, see: &mut dyn FnMut(&Atom)) {
        fn walk(blocks: &[Arc<Block>], see: &mut dyn FnMut(&Atom)) {
            for block in blocks {
                block.text.atoms.iter().for_each(&mut *see);
                for cell in block.table.iter().flat_map(|table| table.cells()) {
                    cell.text.atoms.iter().for_each(&mut *see);
                }
                walk(&block.children, see);
            }
        }
        walk(self.blocks(), see);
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
        if self.setup.compact.is_some() {
            return self.caret_to_first(cx);
        }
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

/// How wide the character is that mentions and equations keep room with, in ems.
fn width_of_fill(window: &Window) -> f32 {
    let system = window.text_system();
    let font = system.resolve_font(&gpui_kit::font(phoenix_ui::SANS));
    system.advance(font, px(100.), phoenix_doc::FILL).map_or(0.27, |size| size.width / px(100.))
}
