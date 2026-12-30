//! The editor as a field in something else, such as a message being written: no title and nothing
//! beside the blocks, as tall as what's in it, and no document anywhere but here.

use crate::editor::{Caret, Editor, Setup};
use crate::host::Host;
use gpui_kit::{Context, Window};
use phoenix_doc::{Block, NewBlock, PageDoc, blocks_from_json, blocks_to_json};
use serde_json::Value;
use std::rc::Rc;

/// What a small editor offers.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Compact {
    /// Shown while nothing has been written.
    pub placeholder: &'static str,
    /// The slash menu's entries, by key (`text`, `heading1`, `bullet`, `numbered`, `todo`,
    /// `quote`, `code`, `divider`, `table` …). Empty for everything.
    pub blocks: &'static [&'static str],
}

fn new_blocks(json: &Value) -> Vec<NewBlock> {
    blocks_from_json(json).iter().map(|block| block.as_ref().into()).collect()
}

/// A document holding `blocks`, or one empty line, with nothing yet to undo.
fn document(blocks: &Value) -> PageDoc {
    let mut seed = PageDoc::new();
    let mut blocks = new_blocks(blocks);
    if blocks.is_empty() {
        blocks.push(NewBlock::paragraph(""));
    }
    seed.insert_after(None, &blocks);
    // Read back in as if it had arrived, so undo can't take it away again.
    PageDoc::from_state(&seed.state()).unwrap_or(seed)
}

impl Editor {
    /// A small editor holding the web app's blocks, ready to be typed in.
    pub fn from_blocks(
        host: Rc<dyn Host>,
        blocks: &Value,
        compact: Compact,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut this = Self::new(host, window, cx);
        this.setup = Setup { can_edit: true, compact: Some(compact), ..Setup::default() };
        this.set_document(document(blocks), cx);
        this
    }

    /// What's in it, as the web app writes it.
    pub fn blocks_json(&self) -> Value {
        blocks_to_json(self.blocks())
    }

    /// Puts blocks after the one the caret is in (in place of it, if it's empty), or at the end.
    pub fn insert_blocks(&mut self, blocks: &Value, cx: &mut Context<Self>) {
        let blocks = new_blocks(blocks);
        if blocks.is_empty() || !self.can_edit() {
            return;
        }
        let at = self.caret().map(|caret| self.outer(&caret.block));
        let at = at.filter(|id| self.block(id).is_some());
        let after = at.or_else(|| self.blocks().last().map(|block| block.id.clone()));
        let blank = after.clone().filter(|id| self.block(id).is_some_and(|b| b.is_blank()));
        let added = self.change(cx, |doc| {
            doc.end_undo_group();
            let added = doc.insert_after(after.as_deref(), &blocks);
            if let Some(blank) = blank {
                doc.remove(&[blank]);
            }
            added
        });
        if let Some(last) = added.last() {
            let end = self.rows.texts.iter().rev().find(|id| self.rows.is_within(id, last));
            let end = end.cloned().unwrap_or_else(|| last.clone());
            let offset = self.text_of(&end).map_or(0, |text| text.len());
            self.move_to(end, offset, cx);
        }
    }

    /// Focuses it with the caret before everything.
    pub(crate) fn caret_to_first(&mut self, cx: &mut Context<Self>) {
        if let Some(first) = self.rows.texts.first().cloned() {
            self.move_to(first, 0, cx);
        }
    }

    /// Focuses it with the caret after everything.
    pub fn focus_end(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.focus, cx);
        let ends_in_text =
            self.blocks().last().is_some_and(|block: &std::sync::Arc<Block>| block.kind.has_text());
        if !ends_in_text {
            return self.click_below(cx);
        }
        if let Some(last) = self.rows.texts.last().cloned() {
            let offset = self.text_of(&last).map_or(0, |text| text.len());
            self.place_caret(Caret { block: last, offset }, cx);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_what_it_is_given_and_cant_undo_it() {
        let blocks = json!([
            { "type": "paragraph", "content": [{ "type": "text", "text": "Hi ", "styles": {} },
                { "type": "text", "text": "there", "styles": { "bold": true } }] },
            { "type": "bulletListItem", "content": "one", "children": [
                { "type": "bulletListItem", "content": "two" }] },
        ]);
        let mut doc = document(&blocks);
        assert!(!doc.can_undo());
        assert!(!doc.undo());
        let out = blocks_to_json(doc.blocks());
        assert_eq!(out[0]["content"][1]["styles"]["bold"], true);
        assert_eq!(out[1]["children"][0]["content"][0]["text"], "two");
    }

    #[test]
    fn has_a_line_to_type_on_when_given_nothing() {
        let doc = document(&Value::Null);
        assert_eq!(doc.blocks().len(), 1);
        assert!(doc.blocks()[0].is_blank());
    }
}
