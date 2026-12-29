use crate::block::{Block, BlockId};
use crate::read::{Index, read_block, read_inline, read_page};
use crate::sync::{self, Frame, Incoming};
use crate::text::SegmentKind;
use std::sync::{Arc, Mutex};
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
    revision: u64,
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

    pub fn block(&self, id: &str) -> Option<Arc<Block>> {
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

    /// Reads the whole tree again, keeping every block that came out the same.
    pub(crate) fn refresh(&mut self) -> bool {
        let (mut blocks, index) = read_page(&self.doc.transact(), &self.root);
        self.index = index;
        let changed = !reuse(&self.blocks, &mut blocks);
        if changed {
            self.blocks = blocks;
            self.revision += 1;
        }
        changed
    }

    /// Reads one block again after an edit that touched nothing else.
    pub(crate) fn refresh_block(&mut self, id: &str) {
        fn replace(
            list: &mut [Arc<Block>],
            id: &str,
            make: &mut dyn FnMut(&Arc<Block>) -> Block,
        ) -> bool {
            for block in list {
                if block.id.as_ref() == id {
                    *block = Arc::new(make(block));
                    return true;
                }
                if !block.children.is_empty() {
                    let mut children = block.children.clone();
                    if replace(&mut children, id, make) {
                        let mut parent = (**block).clone();
                        parent.children = children;
                        *block = Arc::new(parent);
                        return true;
                    }
                }
            }
            false
        }
        let Some(handle) = self.index.get(id).cloned() else {
            return;
        };
        let txn = self.doc.transact();
        replace(&mut self.blocks, id, &mut |old| {
            read_block(&txn, old.id.clone(), &handle, old.children.clone())
        });
        drop(txn);
        self.revision += 1;
    }

    /// Ties a caret to the text around it.
    pub fn anchor(&self, block: &BlockId, offset: usize) -> Anchor {
        let plain = Anchor { block: block.clone(), offset, sticky: None };
        let Some(content) = self.index.get(block).and_then(|h| h.content.clone()) else {
            return plain;
        };
        let txn = self.doc.transact();
        let text = read_inline(&txn, &content);
        let Some(segment) = text.segments.iter().find(|s| {
            s.kind == SegmentKind::Text && s.range.start <= offset && offset <= s.range.end
        }) else {
            return plain;
        };
        let Some(XmlOut::Text(node)) = content.get(&txn, segment.child) else {
            return plain;
        };
        let units = utf16_len(&text.text[segment.range.start..offset]);
        // Stick to the character before, so text someone inserts at the caret lands after it.
        let assoc = if units == 0 { Assoc::After } else { Assoc::Before };
        Anchor { sticky: node.sticky_index(&txn, units, assoc), ..plain }
    }

    /// Where an anchored caret is now. `None` when its block has gone.
    pub fn resolve(&self, anchor: &Anchor) -> Option<(BlockId, usize)> {
        let block = self.block(&anchor.block)?;
        let fallback = (block.id.clone(), block.text.snap(anchor.offset));
        let Some(sticky) = &anchor.sticky else {
            return Some(fallback);
        };
        let txn = self.doc.transact();
        let Some(offset) = sticky.get_offset(&txn) else {
            return Some(fallback);
        };
        let node = XmlTextRef::from(offset.branch);
        let content = self.index.get(&anchor.block).and_then(|h| h.content.clone());
        let (Some(content), Some(XmlOut::Element(parent))) = (content, node.parent()) else {
            return Some(fallback);
        };
        if parent != content {
            return Some(fallback);
        }
        let Some(child) = child_index(&txn, &content, &node) else {
            return Some(fallback);
        };
        let Some(segment) = block.text.segments.iter().find(|s| s.child == child) else {
            return Some(fallback);
        };
        let within = &block.text.text[segment.range.clone()];
        Some((block.id.clone(), segment.range.start + byte_offset(within, offset.index)))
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
    let by_id: std::collections::HashMap<&str, &Arc<Block>> = if aligned {
        Default::default()
    } else {
        old.iter().map(|b| (b.id.as_ref(), b)).collect()
    };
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
