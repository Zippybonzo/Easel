//! The document as a flat list of rows, which is what lets a long page draw only what's on screen.

use phoenix_doc::{Block, BlockId, Kind};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Row {
    pub block: Arc<Block>,
    pub depth: usize,
    /// How many bulleted items it's within.
    pub bullets: usize,
    /// A numbered item's number.
    pub number: Option<u32>,
}

impl Row {
    /// Roughly how tall it'll be, before it's been laid out.
    pub fn guess(&self) -> f32 {
        fn lines(text: &phoenix_doc::RichText, across: f32) -> f32 {
            text.text.split('\n').map(|line| (line.len() as f32 / across).ceil().max(1.)).sum()
        }
        let block = &self.block;
        let across = (90. - 3. * self.depth as f32).max(20.);
        match block.kind {
            Kind::Heading | Kind::ToggleHeading => 60.,
            Kind::Divider | Kind::PageBreak => 20.,
            Kind::Image | Kind::Video => 320.,
            Kind::CodeBlock => 65. + 20. * lines(&block.text, 10_000.),
            Kind::Callout => 41. + 24. * lines(&block.text, across),
            Kind::Table => 45. + 36. * block.table.as_ref().map_or(0, |t| t.rows.len()) as f32,
            _ if block.kind.has_text() => 7. + 24. * lines(&block.text, across),
            _ => 60.,
        }
    }

    fn same(&self, other: &Row) -> bool {
        self.depth == other.depth
            && self.bullets == other.bullets
            && self.number == other.number
            && (Arc::ptr_eq(&self.block, &other.block)
                || self.block.same_line(&other.block)
                    && (!(is_box(&self.block) || is_box(&other.block))
                        || self.block.children == other.block.children))
    }
}

/// Where a block's text is: how many texts come before it, and which row it's in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Place {
    pub order: usize,
    pub row: usize,
}

#[derive(Default)]
pub(crate) struct Rows {
    pub list: Vec<Row>,
    /// Every visible block with text, in reading order.
    pub texts: Vec<BlockId>,
    pub places: HashMap<BlockId, Place>,
}

pub(crate) fn is_toggle(kind: &Kind) -> bool {
    matches!(kind, Kind::ToggleListItem | Kind::ToggleHeading)
}

pub(crate) fn bullets_within(kind: &Kind, bullets: usize) -> usize {
    bullets + usize::from(*kind == Kind::BulletListItem)
}

/// Blocks drawn around their children, which so share a row with them.
pub(crate) fn is_box(block: &Block) -> bool {
    match block.kind {
        Kind::ColumnList => true,
        Kind::Callout => !block.children.is_empty(),
        _ => false,
    }
}

impl Rows {
    pub fn new(blocks: &[Arc<Block>], open: &HashSet<BlockId>) -> Self {
        let mut rows = Self::default();
        rows.flatten(blocks, 0, 0, open);
        rows
    }

    fn flatten(
        &mut self,
        blocks: &[Arc<Block>],
        depth: usize,
        bullets: usize,
        open: &HashSet<BlockId>,
    ) {
        for (block, number) in numbered(blocks) {
            let row = self.list.len();
            self.list.push(Row { block: block.clone(), depth, bullets, number });
            self.place(block, row);
            if is_box(block) {
                self.place_all(&block.children, row, open);
                continue;
            }
            if !is_toggle(&block.kind) || open.contains(&block.id) {
                let bullets = bullets_within(&block.kind, bullets);
                self.flatten(&block.children, depth + 1, bullets, open);
            }
        }
    }

    /// A box is one row, but the caret still goes through the texts in it.
    fn place_all(&mut self, blocks: &[Arc<Block>], row: usize, open: &HashSet<BlockId>) {
        for block in blocks {
            self.place(block, row);
            if !is_toggle(&block.kind) || open.contains(&block.id) {
                self.place_all(&block.children, row, open);
            }
        }
    }

    fn place(&mut self, block: &Block, row: usize) {
        if block.kind.has_text() {
            self.places.insert(block.id.clone(), Place { order: self.texts.len(), row });
            self.texts.push(block.id.clone());
        }
    }

    /// The rows that differ: `(range in self, count in newer)`. None when nothing does.
    pub fn changed(&self, newer: &Rows) -> Option<(std::ops::Range<usize>, usize)> {
        let (old, new) = (&self.list, &newer.list);
        let head = old.iter().zip(new).take_while(|(a, b)| a.same(b)).count();
        if head == old.len() && head == new.len() {
            return None;
        }
        let most = old.len().min(new.len()) - head;
        let tail = old
            .iter()
            .rev()
            .zip(new.iter().rev())
            .take(most)
            .take_while(|(a, b)| a.same(b))
            .count();
        Some((head..old.len() - tail, new.len() - tail - head))
    }
}

/// Blocks beside each other, with the number each numbered item shows.
pub(crate) fn numbered(blocks: &[Arc<Block>]) -> impl Iterator<Item = (&Arc<Block>, Option<u32>)> {
    let mut next = None;
    blocks.iter().map(move |block| {
        if block.kind != Kind::NumberedListItem {
            next = None;
            return (block, None);
        }
        let start = || block.props.number("start").map_or(1, |n| n.max(0.) as u32);
        let number = next.unwrap_or_else(start);
        next = Some(number + 1);
        (block, Some(number))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use phoenix_doc::blocks_from_json;
    use serde_json::json;

    fn item(id: &str, kind: &str, children: serde_json::Value) -> serde_json::Value {
        json!({ "id": id, "type": kind, "props": {}, "content": [{ "type": "text", "text": id, "styles": {} }], "children": children })
    }

    fn page() -> Vec<Arc<Block>> {
        blocks_from_json(&json!([
            item("a", "numberedListItem", json!([item("a1", "numberedListItem", json!([]))])),
            item("b", "numberedListItem", json!([])),
            item("t", "toggleListItem", json!([item("t1", "paragraph", json!([]))])),
            item("c", "numberedListItem", json!([])),
            { "id": "d", "type": "divider", "props": {}, "children": [] },
        ]))
    }

    #[test]
    fn flattens_and_numbers() {
        let rows = Rows::new(&page(), &HashSet::new());
        let shown: Vec<_> =
            rows.list.iter().map(|r| (r.block.id.as_ref(), r.depth, r.number)).collect();
        assert_eq!(
            shown,
            [
                ("a", 0, Some(1)),
                ("a1", 1, Some(1)),
                ("b", 0, Some(2)),
                ("t", 0, None),
                ("c", 0, Some(1)),
                ("d", 0, None)
            ]
        );
        assert_eq!(rows.texts.len(), 5);
        let open = Rows::new(&page(), &HashSet::from(["t".into()]));
        assert_eq!(rows.changed(&open), Some((4..4, 1)));
        assert_eq!(open.changed(&rows), Some((4..5, 0)));
        assert_eq!(rows.changed(&Rows::new(&page(), &HashSet::new())), None);
    }
}
