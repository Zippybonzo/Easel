use crate::block::{Block, BlockId};
use crate::read::{
    CONTAINER, Index, cell_id, elements, id_of, read_block, read_cell, read_page, tag_of,
};
use crate::sync::{self, Frame, Incoming};
use crate::table::Table;
use crate::text::SegmentKind;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use yrs::types::{DeepObservable, Event, TypeRef};
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{
    Assoc, Doc, IndexedSequence, OffsetKind, Options, ReadTxn, StateVector, StickyIndex, Transact,
    Update, Xml, XmlElementRef, XmlFragment, XmlFragmentRef, XmlOut, XmlTextRef, undo::UndoManager,
};

pub(crate) const LOCAL: &str = "local";
const REMOTE: &str = "remote";
/// Typing within this long of the last keystroke undoes together, as in the web editor.
const UNDO_GROUP_MS: u64 = 500;

/// A live page. Reads are cheap (`blocks` is kept up to date); every edit is one Yjs
/// transaction, queued for the server.
pub struct PageDoc {
    pub(crate) doc: Doc,
    pub(crate) root: XmlFragmentRef,
    pub(crate) blocks: Vec<Arc<Block>>,
    pub(crate) index: Index,
    undo: UndoManager<()>,
    outgoing: Arc<Mutex<Vec<Vec<u8>>>>,
    touched: Arc<Mutex<Touched>>,
    revision: u64,
}

/// What transactions since the last [`PageDoc::refresh`] changed.
#[derive(Default)]
enum Touched {
    #[default]
    Nothing,
    /// Only what is inside these blocks (or cells): their text and attributes.
    Within(HashSet<BlockId>),
    /// Blocks were added, removed or moved.
    Everything,
}

impl Touched {
    fn add(&mut self, id: Option<BlockId>) {
        match (&mut *self, id) {
            (Self::Everything, _) => {}
            (Self::Within(ids), Some(id)) => {
                ids.insert(id);
            }
            (Self::Nothing, Some(id)) => *self = Self::Within(HashSet::from([id])),
            (_, None) => *self = Self::Everything,
        }
    }
}

/// The block a changed node is part of the content of, or the cell if it's inside one (a cell's own
/// attributes are its table's business). `None` when it holds blocks itself.
fn owner<T: ReadTxn>(txn: &T, node: XmlOut) -> Option<BlockId> {
    let mut node = node;
    let mut within = false;
    loop {
        let parent = match &node {
            XmlOut::Text(text) => text.parent(),
            XmlOut::Fragment(_) => return None,
            XmlOut::Element(element) => match tag_of(element) {
                CONTAINER | "blockGroup" | "columnList" | "column" => return None,
                "tableCell" | "tableHeader" if within => return Some(cell_id(element)),
                _ => element.parent(),
            },
        }?;
        if let XmlOut::Element(element) = &parent
            && tag_of(element) == CONTAINER
        {
            return Some(id_of(txn, element));
        }
        node = parent;
        within = true;
    }
}

/// A caret that stays with its text while other people edit around it.
#[derive(Clone, Debug)]
pub struct Anchor {
    block: BlockId,
    offset: usize,
    sticky: Option<StickyIndex>,
}

impl Default for PageDoc {
    fn default() -> Self {
        Self::new()
    }
}

impl PageDoc {
    pub fn new() -> Self {
        let doc = Doc::with_options(Options {
            // Offsets count UTF-16 units, as they do for every JavaScript client.
            offset_kind: OffsetKind::Utf16,
            ..Options::default()
        });
        let root = doc.get_or_insert_xml_fragment("document");
        let outgoing = Arc::new(Mutex::new(Vec::new()));
        let queue = outgoing.clone();
        doc.observe_update_v1("outgoing", move |txn, event| {
            if txn.origin() != Some(&REMOTE.into())
                && let Ok(mut queue) = queue.lock()
            {
                queue.push(sync::encode_sync(sync::UPDATE, &event.update));
            }
        })
        .expect("a new document has no open transaction");
        let touched = Arc::new(Mutex::new(Touched::default()));
        let seen = touched.clone();
        root.observe_deep("touched", move |txn, events| {
            let Ok(mut seen) = seen.lock() else {
                return;
            };
            for event in events.iter() {
                let node = match event {
                    Event::XmlText(event) => Some(XmlOut::Text(event.target().clone())),
                    Event::XmlFragment(event) => Some(event.target().clone()),
                    _ => None,
                };
                seen.add(node.and_then(|node| owner(txn, node)));
            }
        });
        let mut undo = UndoManager::with_options(yrs::undo::Options {
            capture_timeout_millis: UNDO_GROUP_MS,
            ..Default::default()
        });
        undo.expand_scope(&doc, &root);
        undo.include_origin(LOCAL);
        Self {
            doc,
            root,
            blocks: Vec::new(),
            index: Index::default(),
            undo,
            outgoing,
            touched,
            revision: 0,
        }
    }

    /// A document from [`PageDoc::state`], as kept on disk between launches.
    pub fn from_state(state: &[u8]) -> anyhow::Result<Self> {
        let mut page = Self::new();
        page.apply(state)?;
        Ok(page)
    }

    /// Everything in the document, as one Yjs update.
    pub fn state(&self) -> Vec<u8> {
        self.doc.transact().encode_state_as_update_v1(&StateVector::default())
    }

    pub fn blocks(&self) -> &[Arc<Block>] {
        &self.blocks
    }

    /// Goes up whenever `blocks` changes.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// This copy's Yjs client id, which awareness goes by too.
    pub fn client(&self) -> u64 {
        self.doc.client_id().get()
    }

    /// The table a cell is in.
    pub fn table_of(&self, cell: &str) -> Option<BlockId> {
        self.index.get(cell)?.table.clone()
    }

    /// A block, or a cell of a table, by its id.
    pub fn block(&self, id: &str) -> Option<Arc<Block>> {
        if let Some(table) = self.table_of(id) {
            let table = self.block(&table)?.table.clone()?;
            return table.cells().find(|cell| cell.id.as_ref() == id).cloned();
        }
        fn find(list: &[Arc<Block>], id: &str) -> Option<Arc<Block>> {
            list.iter().find_map(|block| {
                if block.id.as_ref() == id {
                    Some(block.clone())
                } else {
                    find(&block.children, id)
                }
            })
        }
        find(&self.blocks, id)
    }

    /// The first frame to send on a fresh connection: what we have, asking for the rest.
    pub fn hello(&self) -> Vec<u8> {
        sync::encode_sync(sync::STEP_1, &self.doc.transact().state_vector().encode_v1())
    }

    /// Applies one frame from the server. Any answer it calls for is queued with the edits.
    pub fn receive(&mut self, frame: &[u8]) -> Incoming {
        match sync::decode(frame) {
            Some(Frame::Sync(sync::STEP_1, state)) => {
                if let Ok(vector) = StateVector::decode_v1(&state) {
                    let missing = self.doc.transact().encode_state_as_update_v1(&vector);
                    self.queue(sync::encode_sync(sync::STEP_2, &missing));
                }
                Incoming::Document { changed: false, synced: false }
            }
            Some(Frame::Sync(step, update)) => match self.apply(&update) {
                Ok(changed) => Incoming::Document { changed, synced: step == sync::STEP_2 },
                Err(_) => Incoming::Ignored,
            },
            Some(Frame::Other(incoming)) => incoming,
            None => Incoming::Ignored,
        }
    }

    /// Frames waiting to be sent. Safe to drop when offline: the next [`PageDoc::hello`] has the
    /// server ask for whatever it missed.
    pub fn take_outgoing(&mut self) -> Vec<Vec<u8>> {
        self.outgoing.lock().map(|mut queue| std::mem::take(&mut *queue)).unwrap_or_default()
    }

    fn queue(&self, frame: Vec<u8>) {
        if let Ok(mut queue) = self.outgoing.lock() {
            queue.push(frame);
        }
    }

    fn apply(&mut self, update: &[u8]) -> anyhow::Result<bool> {
        let update = Update::decode_v1(update)?;
        let before = self.doc.transact().state_vector();
        self.doc.transact_mut_with(REMOTE).apply_update(update)?;
        let changed = self.refresh();
        Ok(changed || before != self.doc.transact().state_vector())
    }

    pub fn can_undo(&self) -> bool {
        self.undo.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.undo.can_redo()
    }

    pub fn undo(&mut self) -> bool {
        self.undo.undo_blocking() && self.refresh()
    }

    pub fn redo(&mut self) -> bool {
        self.undo.redo_blocking() && self.refresh()
    }

    /// Ends the current undo step, so the next edit starts another.
    pub fn end_undo_group(&mut self) {
        self.undo.reset();
    }

    /// Brings `blocks` up to date with the document, reading no more of it than changed and
    /// keeping every block that came out the same.
    pub(crate) fn refresh(&mut self) -> bool {
        let touched = match self.touched.lock() {
            Ok(mut touched) => std::mem::take(&mut *touched),
            Err(_) => Touched::Everything,
        };
        let changed = match touched {
            Touched::Nothing if self.revision > 0 => false,
            Touched::Within(ids) if ids.iter().all(|id| self.index.contains_key(id)) => {
                ids.iter().fold(false, |changed, id| self.refresh_block(id) | changed)
            }
            _ => {
                let (mut blocks, index) = read_page(&self.doc.transact(), &self.root);
                self.index = index;
                let changed = !reuse(&self.blocks, &mut blocks);
                if changed {
                    self.blocks = blocks;
                }
                changed
            }
        };
        self.revision += u64::from(changed);
        changed
    }

    /// Reads every label again, for when what they show has changed though the document hasn't.
    pub fn relabel(&mut self) -> bool {
        if let Ok(mut touched) = self.touched.lock() {
            *touched = Touched::Everything;
        }
        self.refresh()
    }

    /// Reads one block, or one cell, again.
    fn refresh_block(&mut self, id: &str) -> bool {
        /// Puts `make`'s answer in place of the block `id`. `None` if it isn't in the list, else
        /// whether it's any different.
        fn replace(
            list: &mut [Arc<Block>],
            id: &str,
            make: &mut dyn FnMut(&Arc<Block>) -> Block,
        ) -> Option<bool> {
            for block in list {
                if block.id.as_ref() == id {
                    let new = make(block);
                    let changed = !new.same_line(block);
                    if changed {
                        *block = Arc::new(new);
                    }
                    return Some(changed);
                }
                if !block.children.is_empty() {
                    let mut children = block.children.clone();
                    if let Some(changed) = replace(&mut children, id, make) {
                        if changed {
                            let mut parent = (**block).clone();
                            parent.children = children;
                            *block = Arc::new(parent);
                        }
                        return Some(changed);
                    }
                }
            }
            None
        }
        let Some(handle) = self.index.get(id).cloned() else {
            return false;
        };
        let txn = self.doc.transact();
        let (row, index) = (handle.table.as_deref().unwrap_or(id), &mut self.index);
        replace(&mut self.blocks, row, &mut |old| {
            let Some(table) = old.table.as_ref().filter(|_| handle.table.is_some()) else {
                return read_block(&txn, old.id.clone(), &handle, old.children.clone(), index);
            };
            let mut table = Table::clone(table);
            for cell in table.rows.iter_mut().flatten().filter(|cell| cell.id.as_ref() == id) {
                *cell = Arc::new(read_cell(&txn, cell.id.clone(), &handle.container));
                // Its first paragraph may be another element now.
                if let Some(entry) = index.get_mut(id) {
                    entry.content = elements(&txn, &handle.container).into_iter().next();
                }
            }
            Block { table: Some(Arc::new(table)), ..Block::clone(old) }
        })
        .unwrap_or(false)
    }

    /// Ties a caret to the text around it.
    pub fn anchor(&self, block: &BlockId, offset: usize) -> Anchor {
        Anchor { block: block.clone(), offset, sticky: self.sticky(block, offset) }
    }

    fn sticky(&self, id: &str, offset: usize) -> Option<StickyIndex> {
        let content = self.index.get(id)?.content.clone()?;
        let text = self.block(id)?.text.clone();
        let segment = text.segments.iter().find(|s| {
            s.kind == SegmentKind::Text && s.range.start <= offset && offset <= s.range.end
        })?;
        let txn = self.doc.transact();
        let Some(XmlOut::Text(node)) = content.get(&txn, segment.child) else {
            return None;
        };
        let units = utf16_len(&text.text[segment.range.start..offset]);
        // Stick to the character before, so text someone inserts at the caret lands after it.
        let assoc = if units == 0 { Assoc::After } else { Assoc::Before };
        node.sticky_index(&txn, units, assoc)
    }

    /// Where an anchored caret is now. `None` when its block has gone.
    pub fn resolve(&self, anchor: &Anchor) -> Option<(BlockId, usize)> {
        let block = self.block(&anchor.block)?;
        let sticky = anchor.sticky.as_ref().and_then(|sticky| self.locate(sticky));
        Some(match sticky {
            Some((id, offset)) if id == block.id => (id, offset),
            _ => (block.id.clone(), block.text.snap(anchor.offset)),
        })
    }

    fn locate(&self, sticky: &StickyIndex) -> Option<(BlockId, usize)> {
        let txn = self.doc.transact();
        let at = sticky.get_offset(&txn)?;
        // A caret in an empty line, or beside a mention, is in the line's element itself.
        let (content, child) = match at.branch.type_ref() {
            TypeRef::XmlElement(_) => (XmlElementRef::from(at.branch), None),
            TypeRef::XmlText => {
                let node = XmlTextRef::from(at.branch);
                (node.parent()?.into_xml_element()?, Some(node))
            }
            _ => return None,
        };
        let id = owner(&txn, XmlOut::Element(content.clone()))?;
        if self.index.get(&id)?.content.as_ref() != Some(&content) {
            return None;
        }
        let text = self.block(&id)?.text.clone();
        let offset = match child {
            Some(node) => {
                let child = child_index(&txn, &content, &node)?;
                let segment = text.segments.iter().find(|s| s.child == child)?;
                segment.range.start + byte_offset(&text.text[segment.range.clone()], at.index)
            }
            None => (text.segments.iter())
                .find(|s| s.child >= at.index)
                .map_or(text.len(), |s| s.range.start),
        };
        Some((id, text.snap(offset)))
    }

    /// Where a caret is, as y-prosemirror's cursor plugin writes it for everyone else.
    pub fn cursor(&self, block: &str, offset: usize) -> Option<Value> {
        if let Some(sticky) = self.sticky(block, offset) {
            return serde_json::to_value(sticky).ok();
        }
        let content = self.index.get(block)?.content.clone()?;
        let text = self.block(block)?.text.clone();
        let child = text.segments.iter().filter(|s| s.range.end <= offset).count() as u32;
        let txn = self.doc.transact();
        serde_json::to_value(content.sticky_index(&txn, child, Assoc::Before)?).ok()
    }

    /// The other way: where someone else's caret is on this copy of the page.
    pub fn cursor_at(&self, cursor: &Value) -> Option<(BlockId, usize)> {
        // Yjs writes the parts it has no use for as nulls, which yrs won't take.
        let parts = cursor.as_object()?.iter().filter(|(_, value)| !value.is_null());
        let parts: serde_json::Map<_, _> =
            parts.map(|(key, value)| (key.clone(), value.clone())).collect();
        // Knowing the item is enough, and yrs would go by whichever comes first.
        let mut parts = parts;
        if parts.contains_key("item") {
            parts.remove("type");
            parts.remove("tname");
        }
        self.locate(&serde_json::from_value(Value::Object(parts)).ok()?)
    }
}

fn child_index<T: ReadTxn>(txn: &T, content: &XmlElementRef, node: &XmlTextRef) -> Option<u32> {
    content
        .children(txn)
        .position(|child| matches!(&child, XmlOut::Text(text) if text == node))
        .map(|i| i as u32)
}

/// Swaps in the old `Arc` for every block that reads the same, so views can compare pointers.
/// True if the two lists were equal throughout.
fn reuse(old: &[Arc<Block>], new: &mut [Arc<Block>]) -> bool {
    let mut same = old.len() == new.len();
    let aligned = same;
    let by_id: std::collections::HashMap<&str, &Arc<Block>> =
        if aligned { Default::default() } else { old.iter().map(|b| (b.id.as_ref(), b)).collect() };
    for (i, block) in new.iter_mut().enumerate() {
        let before = old
            .get(i)
            .filter(|b| b.id == block.id)
            .or_else(|| by_id.get(block.id.as_ref()).copied());
        let Some(before) = before else {
            same = false;
            continue;
        };
        if old.get(i).is_none_or(|b| b.id != block.id) {
            same = false;
        }
        let mut children = block.children.clone();
        let children_same = reuse(&before.children, &mut children);
        if children_same && before.same_line(block) {
            *block = before.clone();
        } else {
            same = false;
            let mut next = (**block).clone();
            next.children = children;
            *block = Arc::new(next);
        }
    }
    same
}

pub(crate) fn utf16_len(text: &str) -> u32 {
    text.chars().map(|c| c.len_utf16() as u32).sum()
}

pub(crate) fn byte_offset(text: &str, units: u32) -> usize {
    let mut seen = 0;
    for (at, c) in text.char_indices() {
        if seen >= units {
            return at;
        }
        seen += c.len_utf16() as u32;
    }
    text.len()
}
