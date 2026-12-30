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
    /// The coloured blocks it's in, itself among them, from the outermost.
    pub shades: Vec<Shade>,
}

/// A block's colour, which what's nested in it shares.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Shade {
    pub color: String,
    pub depth: usize,
    /// Whether this row is the first and the last it's behind.
    pub first: bool,
    pub last: bool,
}

/// The colour behind a block and all it holds. Headings and callouts draw their own.
pub(crate) fn shade_of(block: &Block) -> Option<&str> {
    let color = block.props.str_or("backgroundColor", "default");
    let own = matches!(block.kind, Kind::Heading | Kind::Callout | Kind::ColumnList);
    (color != "default" && !own).then_some(color)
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
            Kind::Pdf => 650.,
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
            && self.shades == other.shades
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

/// A visible block of any kind, for picking and dragging whole blocks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Flat {
    pub id: BlockId,
    pub row: usize,
    /// What it's nested in, by its place in the same list. What's in a column has none.
    pub parent: Option<usize>,
}

#[derive(Default)]
pub(crate) struct Rows {
    pub list: Vec<Row>,
    /// Every visible block with text, in reading order. A table's cells are among them.
    pub texts: Vec<BlockId>,
    pub places: HashMap<BlockId, Place>,
    /// Every visible block but the columns themselves, in reading order.
    pub flat: Vec<Flat>,
    pub at: HashMap<BlockId, usize>,
}

/// What of the page is showing: which toggles are open, and which tab of each set is in front.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Shown {
    /// Toggles that aren't how they start out: closed, or as the page says.
    pub flipped: HashSet<BlockId>,
    pub tabs: HashMap<BlockId, BlockId>,
}

impl Shown {
    /// Whether what's nested in a block can be seen.
    pub fn inside(&self, block: &Block) -> bool {
        let starts = block.kind == Kind::ToggleHeading && !block.props.bool("collapsed");
        !block.is_toggle() || starts != self.flipped.contains(&block.id)
    }

    pub fn tab<'a>(&self, tabs: &'a Block) -> Option<&'a Arc<Block>> {
        let front = self.tabs.get(&tabs.id);
        let front = front.and_then(|id| tabs.children.iter().find(|tab| tab.id == *id));
        front.or(tabs.children.first())
    }
}

pub(crate) fn bullets_within(kind: &Kind, bullets: usize) -> usize {
    bullets + usize::from(*kind == Kind::BulletListItem)
}

/// Blocks drawn around their children, which so share a row with them.
pub(crate) fn is_box(block: &Block) -> bool {
    match block.kind {
        Kind::ColumnList | Kind::Tabs | Kind::SyncedBlock => true,
        Kind::Callout => !block.children.is_empty(),
        _ => false,
    }
}

impl Rows {
    pub fn new(blocks: &[Arc<Block>], shown: &Shown) -> Self {
        let mut rows = Self::default();
        rows.flatten(blocks, 0, 0, None, &[], shown);
        rows
    }

    fn flatten(
        &mut self,
        blocks: &[Arc<Block>],
        depth: usize,
        bullets: usize,
        parent: Option<usize>,
        shades: &[Shade],
        shown: &Shown,
    ) {
        for (block, number) in numbered(blocks) {
            let row = self.list.len();
            let mut shades = shades.to_vec();
            if let Some(color) = shade_of(block) {
                let (color, last) = (color.to_string(), false);
                shades.push(Shade { color, depth, first: true, last });
            }
            let own_shade = shade_of(block).map(|_| shades.len() - 1);
            self.list.push(Row { block: block.clone(), depth, bullets, number, shades });
            let own = self.place(block, row, parent);
            if is_box(block) {
                let inside = match block.kind {
                    Kind::Tabs => shown.tab(block).map_or(&[][..], |tab| &tab.children),
                    _ => &block.children,
                };
                self.place_all(inside, row, Some(own), shown);
            } else if shown.inside(block) && !block.children.is_empty() {
                let bullets = bullets_within(&block.kind, bullets);
                let mut shades = self.list[row].shades.clone();
                shades.iter_mut().for_each(|shade| shade.first = false);
                self.flatten(&block.children, depth + 1, bullets, Some(own), &shades, shown);
            }
            if let Some(at) = own_shade
                && let Some(shade) = self.list.last_mut().and_then(|row| row.shades.get_mut(at))
            {
                shade.last = true;
            }
        }
    }

    /// A box is one row, but the caret still goes through the texts in it.
    fn place_all(
        &mut self,
        blocks: &[Arc<Block>],
        row: usize,
        parent: Option<usize>,
        shown: &Shown,
    ) {
        for block in blocks {
            if matches!(block.kind, Kind::Column | Kind::Tab) {
                self.place_all(&block.children, row, parent, shown);
                continue;
            }
            let own = self.place(block, row, parent);
            if block.kind == Kind::Tabs {
                let tab = shown.tab(block).map(|tab| &tab.children[..]);
                self.place_all(tab.unwrap_or(&[]), row, Some(own), shown);
            } else if is_box(block) || shown.inside(block) {
                self.place_all(&block.children, row, Some(own), shown);
            }
        }
    }

    /// Where it is among all the blocks.
    fn place(&mut self, block: &Block, row: usize, parent: Option<usize>) -> usize {
        let at = self.flat.len();
        self.flat.push(Flat { id: block.id.clone(), row, parent });
        self.at.insert(block.id.clone(), at);
        if block.kind.has_text() {
            self.place_text(&block.id, row);
        }
        for cell in block.table.iter().flat_map(|table| table.cells()) {
            self.place_text(&cell.id, row);
        }
        at
    }

    fn place_text(&mut self, id: &BlockId, row: usize) {
        self.places.insert(id.clone(), Place { order: self.texts.len(), row });
        self.texts.push(id.clone());
    }

    /// The row a block, or a table's cell, is in.
    pub fn row_of(&self, id: &str) -> Option<usize> {
        let text = self.places.get(id).map(|place| place.row);
        text.or_else(|| self.at.get(id).map(|at| self.flat[*at].row))
    }

    /// Whether `id` is `outer` or nested anywhere in it.
    pub fn is_within(&self, id: &str, outer: &str) -> bool {
        let mut at = self.at.get(id).copied();
        while let Some(i) = at {
            if self.flat[i].id.as_ref() == outer {
                return true;
            }
            at = self.flat[i].parent;
        }
        false
    }

    /// The blocks from one to another either way round, leaving out what's nested in another of
    /// them, which goes wherever that does.
    pub fn between(&self, a: &str, b: &str) -> Vec<BlockId> {
        let (Some(a), Some(b)) = (self.at.get(a), self.at.get(b)) else {
            return Vec::new();
        };
        let (from, to) = (*a.min(b), *a.max(b));
        self.outermost(from..=to)
    }

    pub fn outermost(&self, of: impl Iterator<Item = usize>) -> Vec<BlockId> {
        let of: Vec<usize> = of.collect();
        let chosen: HashSet<usize> = of.iter().copied().collect();
        let nested = |i: usize| {
            std::iter::successors(self.flat[i].parent, |at| self.flat[*at].parent)
                .any(|parent| chosen.contains(&parent))
        };
        of.iter().filter(|i| !nested(**i)).map(|i| self.flat[*i].id.clone()).collect()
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

    fn open(ids: &[&str]) -> Shown {
        Shown { flipped: ids.iter().map(|id| (*id).into()).collect(), ..Default::default() }
    }

    #[test]
    fn flattens_and_numbers() {
        let rows = Rows::new(&page(), &open(&[]));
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
        let opened = Rows::new(&page(), &open(&["t"]));
        assert_eq!(rows.changed(&opened), Some((4..4, 1)));
        assert_eq!(opened.changed(&rows), Some((4..5, 0)));
        assert_eq!(rows.changed(&Rows::new(&page(), &open(&[]))), None);
    }

    #[test]
    fn picks_only_the_outermost() {
        let rows = Rows::new(&page(), &open(&["t"]));
        let picked = |a, b| rows.between(a, b).iter().map(|id| id.to_string()).collect::<Vec<_>>();
        assert_eq!(picked("a", "b"), ["a", "b"]);
        assert_eq!(picked("t1", "a1"), ["a1", "b", "t"]);
        assert_eq!(picked("d", "c"), ["c", "d"]);
        assert!(rows.is_within("t1", "t") && !rows.is_within("t", "t1"));
    }

    #[test]
    fn a_tables_cells_are_texts_but_not_blocks() {
        let blocks = blocks_from_json(&json!([{
            "id": "t", "type": "table", "props": {}, "children": [],
            "content": { "type": "tableContent", "rows": [{ "cells": ["a", "b"] }] },
        }]));
        let rows = Rows::new(&blocks, &Shown::default());
        assert_eq!((rows.texts.len(), rows.flat.len(), rows.list.len()), (2, 1, 1));
        assert_eq!(rows.row_of(&rows.texts[1]), Some(0));
    }
}
