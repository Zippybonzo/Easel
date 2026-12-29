//! Edits, as Yjs transactions shaped the way y-prosemirror writes them.

use crate::block::{Block, BlockId, Kind, Props};
use crate::page::{LOCAL, PageDoc, byte_offset, utf16_len};
use crate::read::{CONTAINER, GROUP, HARD_BREAK, elements, tag_of};
use crate::table::{CELL_LINE, Table, new_cell};
use crate::text::{Mark, Marks, RichText, SegmentKind};
use serde_json::Value;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;
use yrs::types::Attrs;
use yrs::types::text::YChange;
use yrs::{
    Any, Out, ReadTxn, Text, Transact, TransactionMut, Xml, XmlElementPrelim, XmlElementRef,
    XmlFragment, XmlOut, XmlTextPrelim, XmlTextRef,
};

const COLUMN_LIST: &str = "columnList";
const COLUMN: &str = "column";

/// A block to insert, with what is nested in it.
#[derive(Clone, Debug)]
pub struct NewBlock {
    pub kind: Kind,
    pub props: Props,
    pub text: RichText,
    pub table: Option<Arc<Table>>,
    pub children: Vec<NewBlock>,
}

impl NewBlock {
    pub fn new(kind: Kind) -> Self {
        Self {
            kind,
            props: Props::default(),
            text: RichText::default(),
            table: None,
            children: Vec::new(),
        }
    }

    pub fn paragraph(text: impl AsRef<str>) -> Self {
        Self::new(Kind::Paragraph).text(text)
    }

    pub fn text(self, text: impl AsRef<str>) -> Self {
        Self { text: RichText::plain(text.as_ref()), ..self }
    }

    pub fn prop(mut self, name: &str, value: impl Into<Value>) -> Self {
        self.props.0.insert(name.into(), value.into());
        self
    }

    pub fn children(self, children: Vec<NewBlock>) -> Self {
        Self { children, ..self }
    }

    /// A table of plain text whose first `header_rows` rows are headers.
    pub fn table(rows: &[Vec<String>], header_rows: usize) -> Self {
        let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
        let cell = |r: usize, text: &str| {
            Arc::new(Block {
                id: "".into(),
                kind: if r < header_rows { Kind::TableHeader } else { Kind::TableCell },
                props: Props::default(),
                text: RichText::plain(text),
                table: None,
                children: Vec::new(),
            })
        };
        let row = |(r, row): (usize, &Vec<String>)| {
            (0..columns).map(|c| cell(r, row.get(c).map_or("", String::as_str))).collect()
        };
        let table = Table {
            rows: rows.iter().enumerate().map(row).collect(),
            widths: vec![None; columns],
            header_rows,
            header_cols: 0,
        };
        Self { table: Some(Arc::new(table)), ..Self::new(Kind::Table) }
    }
}

impl From<&Block> for NewBlock {
    fn from(block: &Block) -> Self {
        Self {
            kind: block.kind.clone(),
            props: block.props.clone(),
            text: block.text.clone(),
            table: block.table.clone(),
            children: block.children.iter().map(|child| child.as_ref().into()).collect(),
        }
    }
}

/// Where dragged blocks land.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Drop {
    Before(BlockId),
    After(BlockId),
    /// First among what is nested in it.
    Inside(BlockId),
    /// In a column of their own to the left of it, or of the column it's in.
    LeftOf(BlockId),
    RightOf(BlockId),
}

impl Drop {
    pub fn target(&self) -> &BlockId {
        match self {
            Self::Before(id)
            | Self::After(id)
            | Self::Inside(id)
            | Self::LeftOf(id)
            | Self::RightOf(id) => id,
        }
    }
}

/// A detached copy of part of the tree. Yjs can't move a node, only delete it and insert its like.
#[derive(Clone)]
pub(crate) enum Node {
    Element { tag: Arc<str>, attrs: Vec<(Arc<str>, Any)>, children: Vec<Node> },
    Text(Vec<(String, Option<Attrs>)>),
}

impl Node {
    pub fn element(tag: &str, children: Vec<Node>) -> Self {
        Node::Element { tag: tag.into(), attrs: Vec::new(), children }
    }

    pub fn with(mut self, name: &str, value: Any) -> Self {
        if let Node::Element { attrs, .. } = &mut self {
            attrs.retain(|(key, _)| key.as_ref() != name);
            attrs.push((name.into(), value));
        }
        self
    }

    pub fn read<T: ReadTxn>(txn: &T, node: &XmlOut) -> Option<Self> {
        match node {
            XmlOut::Element(element) => Some(Node::Element {
                tag: tag_of(element).into(),
                attrs: element
                    .attributes(txn)
                    .filter_map(|(name, value)| match value {
                        Out::Any(any) => Some((name.into(), any)),
                        _ => None,
                    })
                    .collect(),
                children: element.children(txn).filter_map(|c| Node::read(txn, &c)).collect(),
            }),
            XmlOut::Text(text) => Some(Node::Text(chunks(txn, text))),
            XmlOut::Fragment(_) => None,
        }
    }

    fn id(&self) -> Option<BlockId> {
        match self {
            Node::Element { attrs, .. } => attrs.iter().find_map(|(name, value)| match value {
                Any::String(id) if name.as_ref() == "id" => Some(id.clone()),
                _ => None,
            }),
            Node::Text(_) => None,
        }
    }

    /// Gives every block in it an id of its own, for a second copy on the page.
    fn renew(&mut self) {
        if let Node::Element { tag, attrs, children } = self {
            if matches!(tag.as_ref(), CONTAINER | COLUMN | COLUMN_LIST) {
                attrs.retain(|(name, _)| name.as_ref() != "id");
                attrs.push(("id".into(), new_id().into()));
            }
            children.iter_mut().for_each(Node::renew);
        }
    }

    pub fn insert(&self, txn: &mut TransactionMut, parent: &impl XmlFragment, at: u32) {
        match self {
            Node::Element { tag, attrs, children } => {
                let element = parent.insert(txn, at, XmlElementPrelim::empty(tag.clone()));
                for (name, value) in attrs {
                    element.insert_attribute(txn, name.clone(), value.clone());
                }
                for (i, child) in children.iter().enumerate() {
                    child.insert(txn, &element, i as u32);
                }
            }
            Node::Text(chunks) => {
                let text = parent.insert(txn, at, XmlTextPrelim::new(""));
                write_chunks(txn, &text, 0, chunks);
            }
        }
    }
}

fn chunks<T: ReadTxn>(txn: &T, text: &XmlTextRef) -> Vec<(String, Option<Attrs>)> {
    text.diff(txn, YChange::identity)
        .into_iter()
        .filter_map(|chunk| match chunk.insert {
            Out::Any(Any::String(value)) => {
                Some((value.to_string(), chunk.attributes.map(|attrs| *attrs)))
            }
            _ => None,
        })
        .collect()
}

fn write_chunks(
    txn: &mut TransactionMut,
    text: &XmlTextRef,
    mut at: u32,
    chunks: &[(String, Option<Attrs>)],
) {
    for (value, attrs) in chunks {
        text.insert_with_attributes(txn, at, value, attrs.clone().unwrap_or_default());
        at += utf16_len(value);
    }
}

pub(crate) fn any(value: &Value) -> Any {
    match value {
        Value::Null => Any::Null,
        Value::Bool(value) => (*value).into(),
        Value::Number(value) => value.as_f64().unwrap_or(0.0).into(),
        Value::String(value) => value.as_str().into(),
        Value::Array(list) => Any::Array(list.iter().map(any).collect::<Vec<_>>().into()),
        Value::Object(map) => Any::from(
            map.iter().map(|(key, value)| (key.clone(), any(value))).collect::<HashMap<_, _>>(),
        ),
    }
}

/// A mark that is on holds an empty object: y-prosemirror stores each mark's attributes.
fn on() -> Any {
    Any::from(HashMap::<String, Any>::new())
}

fn link_value(href: &str) -> Any {
    any(&serde_json::json!({
        "href": href, "target": "_blank", "rel": "noopener noreferrer nofollow",
        "class": null, "title": null,
    }))
}

fn attrs(marks: &Marks) -> Attrs {
    let mut out = Attrs::new();
    for mark in Mark::ALL {
        if marks.has(mark) {
            out.insert(mark.name().into(), on());
        }
    }
    for (name, value) in [("textColor", &marks.color), ("backgroundColor", &marks.background)] {
        if let Some(value) = value {
            out.insert(name.into(), any(&serde_json::json!({ "stringValue": value })));
        }
    }
    if let Some(href) = &marks.link {
        out.insert("link".into(), link_value(href));
    }
    out
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub(crate) fn position<T: ReadTxn>(
    txn: &T,
    parent: &impl XmlFragment,
    node: &XmlElementRef,
) -> Option<u32> {
    parent
        .children(txn)
        .position(|child| matches!(&child, XmlOut::Element(element) if element == node))
        .map(|i| i as u32)
}

/// The element a block sits in (a `blockGroup` or a `column`) and its place there.
fn place<T: ReadTxn>(txn: &T, container: &XmlElementRef) -> Option<(XmlElementRef, u32)> {
    let parent = container.parent()?.into_xml_element()?;
    let at = position(txn, &parent, container)?;
    Some((parent, at))
}

fn group_of<T: ReadTxn>(txn: &T, container: &XmlElementRef) -> Option<XmlElementRef> {
    elements(txn, container).into_iter().find(|child| tag_of(child) == GROUP)
}

fn build(block: &NewBlock) -> Node {
    let with_props = |node: Node, skip: &str| {
        block.props.0.iter().fold(node, |node, (name, value)| {
            if name == skip || value.is_null() { node } else { node.with(name, any(value)) }
        })
    };
    let children = block.children.iter().map(build).collect::<Vec<_>>();
    if matches!(block.kind, Kind::ColumnList | Kind::Column) {
        let node = with_props(Node::element(block.kind.name(), children), "id");
        return node.with("id", new_id().into());
    }
    let content = match &block.table {
        Some(table) => table.rows.iter().map(|row| build_row(row)).collect(),
        None => inline_nodes(&block.text, &block.kind),
    };
    let mut inside = vec![with_props(Node::element(block.kind.name(), content), "")];
    if !children.is_empty() {
        inside.push(Node::element(GROUP, children));
    }
    Node::element(CONTAINER, inside).with("id", new_id().into())
}

fn build_row(row: &[Arc<Block>]) -> Node {
    let cell = |cell: &Arc<Block>| {
        let node = new_cell(cell.kind == Kind::TableHeader, inline_nodes(&cell.text, &cell.kind));
        cell.props
            .0
            .iter()
            .filter(|(_, value)| !value.is_null())
            .fold(node, |node, (name, v)| node.with(name, any(v)))
    };
    Node::element("tableRow", row.iter().map(cell).collect())
}

/// A line as a block's children: line breaks are elements, except in code, which has no styles
/// either.
fn inline_nodes(text: &RichText, kind: &Kind) -> Vec<Node> {
    if !kind.has_text() || text.is_empty() {
        return Vec::new();
    }
    if kind.is_code() {
        return vec![Node::Text(vec![(text.readable(0..text.len()), None)])];
    }
    let mut out = Vec::new();
    let mut run: Vec<(String, Option<Attrs>)> = Vec::new();
    let flush = |run: &mut Vec<_>, out: &mut Vec<Node>| {
        if !run.is_empty() {
            out.push(Node::Text(std::mem::take(run)));
        }
    };
    for (range, marks, atom) in text.pieces() {
        if let Some(atom) = atom {
            flush(&mut run, &mut out);
            out.push(atom_node(&atom.name, &atom.props));
            continue;
        }
        let marks = Some(attrs(marks)).filter(|attrs| !attrs.is_empty());
        for (i, line) in text.text[range].split('\n').enumerate() {
            if i > 0 {
                flush(&mut run, &mut out);
                out.push(Node::element(HARD_BREAK, Vec::new()));
            }
            if !line.is_empty() {
                run.push((line.to_string(), marks.clone()));
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

fn atom_node(name: &str, props: &Props) -> Node {
    (props.0.iter())
        .fold(Node::element(name, Vec::new()), |node, (name, value)| node.with(name, any(value)))
}

impl PageDoc {
    pub(crate) fn edit<R>(&mut self, change: impl FnOnce(&mut TransactionMut) -> R) -> R {
        let doc = self.doc.clone();
        let mut txn = doc.transact_mut_with(LOCAL);
        change(&mut txn)
    }

    pub(crate) fn content(&self, id: &str) -> Option<XmlElementRef> {
        self.index.get(id)?.content.clone()
    }

    pub(crate) fn container(&self, id: &str) -> Option<XmlElementRef> {
        Some(self.index.get(id)?.container.clone())
    }

    /// Makes a cell's text one line of the tree, as every other block's is.
    fn ready(&mut self, id: &str) {
        if self.table_of(id).is_none() {
            return;
        }
        let Some(cell) = self.container(id) else {
            return;
        };
        let lines = elements(&self.doc.transact(), &cell);
        if lines.len() == 1 {
            return;
        }
        self.edit(|txn| {
            let mut all = Vec::new();
            for (i, line) in lines.iter().enumerate() {
                if i > 0 {
                    all.push(Node::element(HARD_BREAK, Vec::new()));
                }
                all.extend(line.children(txn).filter_map(|child| Node::read(txn, &child)));
            }
            let count = cell.len(txn);
            if count > 0 {
                cell.remove_range(txn, 0, count);
            }
            Node::element(CELL_LINE, all).insert(txn, &cell, 0);
        });
        self.refresh();
    }

    /// Types `text` at `offset`. `marks` are the styles to give it; `None` continues those around
    /// it, comments included.
    pub fn insert_text(&mut self, id: &str, offset: usize, text: &str, marks: Option<&Marks>) {
        self.ready(id);
        let (Some(content), Some(block)) = (self.content(id), self.block(id)) else {
            return;
        };
        if text.is_empty() || !block.kind.has_text() {
            return;
        }
        let text = text.replace("\r\n", "\n").replace('\r', "\n");
        let offset = block.text.snap(offset);
        let inherits = marks.is_none()
            && block.text.spans.iter().any(|span| {
                span.range.start < offset
                    && (offset < span.range.end
                        || (offset == span.range.end
                            && span.marks.link.is_none()
                            && span.marks.comments.is_empty()))
            });
        let explicit = (!inherits).then(|| attrs(marks.unwrap_or(&block.text.marks_at(offset))));
        self.edit(|txn| insert_inline(txn, &content, &block, offset, &text, explicit));
        self.refresh();
    }

    /// Puts a mention or an inline equation at `offset`. Returns how much text it became.
    pub fn insert_atom(
        &mut self,
        id: &str,
        offset: usize,
        name: &str,
        props: &Props,
    ) -> Option<usize> {
        self.ready(id);
        let (content, block) = (self.content(id)?, self.block(id)?);
        if !block.kind.has_text() || block.kind.is_code() {
            return None;
        }
        let offset = block.text.snap(offset);
        self.edit(|txn| {
            let within = block.text.segments.iter().find(|s| {
                s.kind == SegmentKind::Text && s.range.start < offset && offset < s.range.end
            });
            let at = match within {
                Some(segment) => {
                    let Some(XmlOut::Text(run)) = content.get(txn, segment.child) else {
                        return;
                    };
                    let units = utf16_len(&block.text.text[segment.range.start..offset]);
                    let rest = split_chunks(txn, &run, units);
                    Node::Text(rest).insert(txn, &content, segment.child + 1);
                    segment.child + 1
                }
                None => (block.text.segments.iter())
                    .find(|s| s.range.start >= offset)
                    .map_or_else(|| content.len(txn), |s| s.child),
            };
            atom_node(name, props).insert(txn, &content, at);
        });
        self.refresh();
        Some(self.block(id)?.text.len() - block.text.len())
    }

    /// Changes what the mention or equation at `offset` holds.
    pub fn set_atom(&mut self, id: &str, offset: usize, props: &[(&str, Value)]) {
        self.ready(id);
        let (Some(content), Some(block)) = (self.content(id), self.block(id)) else {
            return;
        };
        let segment = (block.text.segments.iter())
            .find(|s| s.kind == SegmentKind::Atom && s.range.contains(&offset));
        self.edit(|txn| {
            let atom = segment.and_then(|s| content.get(txn, s.child));
            if let Some(atom) = atom.and_then(XmlOut::into_xml_element) {
                for (name, value) in props {
                    atom.insert_attribute(txn, name.to_string(), any(value));
                }
            }
        });
        self.refresh();
    }

    pub fn delete_range(&mut self, id: &str, range: Range<usize>) {
        self.ready(id);
        let (Some(content), Some(block)) = (self.content(id), self.block(id)) else {
            return;
        };
        if range.is_empty() {
            return;
        }
        self.edit(|txn| delete_inline(txn, &content, &block.text, range));
        self.refresh();
    }

    /// Turns a style on or off over a range.
    pub fn set_mark(&mut self, id: &str, range: Range<usize>, mark: Mark, enable: bool) {
        self.format(id, range, mark.name(), if enable { on() } else { Any::Null });
    }

    /// Links a range, or unlinks it with `None`.
    pub fn set_link(&mut self, id: &str, range: Range<usize>, href: Option<&str>) {
        self.format(id, range, "link", href.map_or(Any::Null, link_value));
    }

    /// `name` is `textColor` or `backgroundColor`; `None` goes back to the default.
    pub fn set_color(&mut self, id: &str, range: Range<usize>, name: &str, color: Option<&str>) {
        let value =
            color.map_or(Any::Null, |color| any(&serde_json::json!({ "stringValue": color })));
        self.format(id, range, name, value);
    }

    fn format(&mut self, id: &str, range: Range<usize>, name: &str, value: Any) {
        self.ready(id);
        let (Some(content), Some(block)) = (self.content(id), self.block(id)) else {
            return;
        };
        self.edit(|txn| {
            for segment in &block.text.segments {
                let start = segment.range.start.max(range.start);
                let end = segment.range.end.min(range.end);
                if segment.kind != SegmentKind::Text || start >= end {
                    continue;
                }
                let Some(XmlOut::Text(text)) = content.get(txn, segment.child) else {
                    continue;
                };
                let at = utf16_len(&block.text.text[segment.range.start..start]);
                let len = utf16_len(&block.text.text[start..end]);
                let attrs = Attrs::from([(name.into(), value.clone())]);
                text.format(txn, at, len, attrs);
            }
        });
        self.refresh();
    }

    pub fn set_prop(&mut self, id: &str, name: &str, value: impl Into<Value>) {
        let content = self.content(id).filter(|_| self.table_of(id).is_none());
        let Some(content) = content.or_else(|| self.container(id)) else {
            return;
        };
        let value = any(&value.into());
        self.edit(|txn| {
            content.insert_attribute(txn, name.to_string(), value);
        });
        self.refresh();
    }

    /// Turns a block into another kind, keeping its text, colours and nested blocks.
    pub fn set_kind(&mut self, id: &str, kind: Kind, props: &[(&str, Value)]) {
        let (Some(content), Some(block)) = (self.content(id), self.block(id)) else {
            return;
        };
        self.edit(|txn| {
            if block.kind == kind {
                for (name, value) in props {
                    content.insert_attribute(txn, name.to_string(), any(value));
                }
                return;
            }
            let Some((container, at)) = place(txn, &content) else {
                return;
            };
            let children = if !kind.has_text() {
                Vec::new()
            } else if kind.is_code() || block.kind.is_code() {
                inline_nodes(&block.text, &kind)
            } else {
                content.children(txn).filter_map(|c| Node::read(txn, &c)).collect()
            };
            let mut node = Node::element(kind.name(), children);
            for name in ["textColor", "backgroundColor", "textAlignment"] {
                if let Some(value) = block.props.0.get(name) {
                    node = node.with(name, any(value));
                }
            }
            for (name, value) in props {
                node = node.with(name, any(value));
            }
            container.remove(txn, at);
            node.insert(txn, &container, at);
        });
        self.refresh();
    }

    /// Splits a block at the caret. The text after it, and anything nested, moves to a new block of
    /// `kind` below, whose id comes back.
    pub fn split(&mut self, id: &str, offset: usize, kind: Kind) -> Option<BlockId> {
        let (container, content, block) = (self.container(id)?, self.content(id)?, self.block(id)?);
        let offset = block.text.snap(offset);
        let new = new_id();
        self.edit(|txn| {
            let (parent, at) = place(txn, &container)?;
            let tail = inline_from(txn, &content, &block.text, offset);
            delete_inline(txn, &content, &block.text, offset..block.text.len());
            let mut children = vec![Node::element(kind.name(), tail)];
            // Nested blocks follow the text they were under.
            if offset > 0
                && let Some(group) = group_of(txn, &container)
            {
                children.extend(Node::read(txn, &XmlOut::Element(group.clone())));
                if let Some(group_at) = position(txn, &container, &group) {
                    container.remove(txn, group_at);
                }
            }
            Node::element(CONTAINER, children).with("id", new.as_str().into()).insert(
                txn,
                &parent,
                at + 1,
            );
            Some(())
        })?;
        self.refresh();
        Some(new.into())
    }

    /// Inserts blocks straight after `id` (at the end of the page without one).
    pub fn insert_after(&mut self, id: Option<&str>, blocks: &[NewBlock]) -> Vec<BlockId> {
        self.insert_nodes(id, blocks.iter().map(build).collect())
    }

    /// Puts copies of blocks straight after the last of them.
    pub fn duplicate(&mut self, ids: &[BlockId]) -> Vec<BlockId> {
        let containers: Vec<_> = ids.iter().filter_map(|id| self.container(id)).collect();
        let txn = self.doc.transact();
        let nodes: Vec<Node> = (containers.into_iter())
            .filter_map(|container| {
                let mut node = Node::read(&txn, &XmlOut::Element(container))?;
                node.renew();
                Some(node)
            })
            .collect();
        drop(txn);
        self.insert_nodes(ids.last().map(AsRef::as_ref), nodes)
    }

    fn insert_nodes(&mut self, id: Option<&str>, nodes: Vec<Node>) -> Vec<BlockId> {
        let ids = nodes.iter().filter_map(Node::id).collect();
        let container = id.and_then(|id| self.container(id));
        let root = self.root.clone();
        self.edit(|txn| {
            let target = container.and_then(|container| place(txn, &container));
            let (parent, at) = match target {
                Some((parent, at)) => (parent, at + 1),
                None => match elements(txn, &root).into_iter().find(|e| tag_of(e) == GROUP) {
                    Some(group) => {
                        let len = group.len(txn);
                        (group, len)
                    }
                    None => (root.insert(txn, 0, XmlElementPrelim::empty(GROUP)), 0),
                },
            };
            for (i, node) in nodes.iter().enumerate() {
                node.insert(txn, &parent, at + i as u32);
            }
        });
        self.refresh();
        ids
    }

    /// Removes blocks along with everything nested in them.
    pub fn remove(&mut self, ids: &[BlockId]) {
        let containers: Vec<_> = ids.iter().filter_map(|id| self.container(id)).collect();
        let root = self.root.clone();
        self.edit(|txn| {
            for container in &containers {
                take_out(txn, container, false);
            }
            keep_a_line(txn, &root);
        });
        self.refresh();
    }

    /// Joins `id` onto the end of `into`; what was nested in it takes its place. Returns where the
    /// two meet.
    pub fn merge(&mut self, into: &str, id: &str) -> Option<usize> {
        let end = self.block(into)?.text.len();
        self.delete_across(into, end, id, 0);
        Some(end)
    }

    /// Deletes from `from` in the block `first` to `to` in `last`, a later block, joining what is
    /// left of the two. Blocks between go; anything nested in them that comes after `last` stays.
    pub fn delete_across(&mut self, first: &str, from: usize, last: &str, to: usize) {
        let order = self.order();
        let place_of = |id: &str| order.iter().position(|b| b.id.as_ref() == id);
        let (Some(start), Some(end)) = (place_of(first), place_of(last)) else {
            return;
        };
        if start >= end {
            return;
        }
        let (head, tail) = (order[start].clone(), order[end].clone());
        let (Some(head_content), tail_content) = (self.content(first), self.content(last)) else {
            return;
        };
        let doomed: Vec<_> = order[start + 1..=end]
            .iter()
            .rev()
            .filter(|b| !matches!(b.kind, Kind::ColumnList | Kind::Column))
            .filter_map(|b| self.container(&b.id))
            .collect();
        let root = self.root.clone();
        self.edit(|txn| {
            let rest = match &tail_content {
                Some(content) if tail.kind.has_text() => {
                    if head.kind.is_code() != tail.kind.is_code() {
                        inline_nodes(
                            &tail.text.slice(tail.text.snap(to)..tail.text.len()),
                            &head.kind,
                        )
                    } else {
                        inline_from(txn, content, &tail.text, tail.text.snap(to))
                    }
                }
                _ => Vec::new(),
            };
            if head.kind.has_text() {
                delete_inline(
                    txn,
                    &head_content,
                    &head.text,
                    head.text.snap(from)..head.text.len(),
                );
                for node in &rest {
                    let at = head_content.len(txn);
                    node.insert(txn, &head_content, at);
                }
                join_texts(txn, &head_content);
            }
            for container in &doomed {
                take_out(txn, container, true);
            }
            keep_a_line(txn, &root);
        });
        self.refresh();
    }

    /// Nests a block under the one above it. False if there is nothing to nest it under.
    pub fn indent(&mut self, id: &str) -> bool {
        let Some(container) = self.container(id) else {
            return false;
        };
        let done = self
            .edit(|txn| {
                let (parent, at) = place(txn, &container)?;
                let above = parent.get(txn, at.checked_sub(1)?)?.into_xml_element()?;
                if tag_of(&above) != CONTAINER {
                    return None;
                }
                let node = Node::read(txn, &XmlOut::Element(container.clone()))?;
                parent.remove(txn, at);
                let group = match group_of(txn, &above) {
                    Some(group) => group,
                    None => {
                        let len = above.len(txn);
                        above.insert(txn, len, XmlElementPrelim::empty(GROUP))
                    }
                };
                let len = group.len(txn);
                node.insert(txn, &group, len);
                Some(())
            })
            .is_some();
        self.refresh();
        done
    }

    /// Moves a nested block out beside its parent. The blocks after it, which were its siblings,
    /// become nested in it, so nothing changes order on screen.
    pub fn outdent(&mut self, id: &str) -> bool {
        let Some(container) = self.container(id) else {
            return false;
        };
        let done = self
            .edit(|txn| {
                let (group, at) = place(txn, &container)?;
                let outer = group.parent()?.into_xml_element()?;
                if tag_of(&group) != GROUP || tag_of(&outer) != CONTAINER {
                    return None;
                }
                let (target, outer_at) = place(txn, &outer)?;
                let following: Vec<Node> = group
                    .children(txn)
                    .skip(at as usize + 1)
                    .filter_map(|child| Node::read(txn, &child))
                    .collect();
                let mut node = Node::read(txn, &XmlOut::Element(container.clone()))?;
                if let Node::Element { children, .. } = &mut node
                    && !following.is_empty()
                {
                    match children.iter_mut().find_map(|child| match child {
                        Node::Element { tag, children, .. } if tag.as_ref() == GROUP => {
                            Some(children)
                        }
                        _ => None,
                    }) {
                        Some(nested) => nested.extend(following),
                        None => children.push(Node::element(GROUP, following)),
                    }
                }
                let count = group.len(txn) - at;
                group.remove_range(txn, at, count);
                drop_if_empty(txn, &group);
                node.insert(txn, &target, outer_at + 1);
                Some(())
            })
            .is_some();
        self.refresh();
        done
    }

    /// Moves a block, and what is nested in it, to just before or after another.
    pub fn move_beside(&mut self, id: &str, target: &str, after: bool) -> bool {
        let to = if after { Drop::After(target.into()) } else { Drop::Before(target.into()) };
        self.move_blocks(&[id.into()], &to)
    }

    /// Moves blocks, each with what is nested in it, to where they were dropped. False, having
    /// done nothing, if that is inside one of them.
    pub fn move_blocks(&mut self, ids: &[BlockId], to: &Drop) -> bool {
        let target = to.target();
        let Some(beside) = self.container(target) else {
            return false;
        };
        let blocks: Vec<_> = ids.iter().filter_map(|id| self.block(id)).collect();
        if blocks.is_empty() || blocks.iter().any(|block| contains(block, target)) {
            return false;
        }
        // What is nested in another of them moves along with it.
        let inner = |id: &BlockId| blocks.iter().any(|b| b.id != *id && contains(b, id));
        let moving: Vec<_> = (blocks.iter())
            .filter(|block| !inner(&block.id))
            .filter_map(|block| self.container(&block.id))
            .collect();
        let done = self
            .edit(|txn| {
                let nodes: Vec<Node> = (moving.iter())
                    .filter_map(|c| Node::read(txn, &XmlOut::Element(c.clone())))
                    .collect();
                place(txn, &beside)?;
                let mut left = Vec::new();
                for container in &moving {
                    let (from, at) = place(txn, container)?;
                    from.remove(txn, at);
                    if tag_of(&from) == COLUMN {
                        left.push(from);
                    } else {
                        // At once: `beside` is about to be copied if it's to be put in a column.
                        drop_if_empty(txn, &from);
                    }
                }
                drop_nodes(txn, &nodes, &beside, to)?;
                for column in left {
                    close_column(txn, &column);
                }
                Some(())
            })
            .is_some();
        self.refresh();
        done
    }

    /// Every block in reading order, nested ones after the block they are in.
    pub fn order(&self) -> Vec<Arc<Block>> {
        fn walk(list: &[Arc<Block>], out: &mut Vec<Arc<Block>>) {
            for block in list {
                out.push(block.clone());
                walk(&block.children, out);
            }
        }
        let mut out = Vec::new();
        walk(&self.blocks, &mut out);
        out
    }
}

fn contains(block: &Block, id: &str) -> bool {
    block.id.as_ref() == id || block.children.iter().any(|child| contains(child, id))
}

fn drop_nodes(
    txn: &mut TransactionMut,
    nodes: &[Node],
    beside: &XmlElementRef,
    to: &Drop,
) -> Option<()> {
    let insert = |txn: &mut TransactionMut, parent: &XmlElementRef, at: u32| {
        for (i, node) in nodes.iter().enumerate() {
            node.insert(txn, parent, at + i as u32);
        }
    };
    let (parent, at) = place(txn, beside)?;
    let left = match to {
        Drop::Before(_) => {
            insert(txn, &parent, at);
            return Some(());
        }
        Drop::After(_) => {
            insert(txn, &parent, at + 1);
            return Some(());
        }
        Drop::Inside(_) => {
            let group = group_of(txn, beside).unwrap_or_else(|| {
                let len = beside.len(txn);
                beside.insert(txn, len, XmlElementPrelim::empty(GROUP))
            });
            insert(txn, &group, 0);
            return Some(());
        }
        Drop::LeftOf(_) => true,
        Drop::RightOf(_) => false,
    };
    let column = |nodes: Vec<Node>| {
        Node::element(COLUMN, nodes).with("id", new_id().into()).with("width", 1.0.into())
    };
    if tag_of(&parent) != COLUMN {
        let own = Node::read(txn, &XmlOut::Element(beside.clone()))?;
        let mut columns = vec![column(vec![own])];
        columns.insert(usize::from(!left), column(nodes.to_vec()));
        parent.remove(txn, at);
        Node::element(COLUMN_LIST, columns).with("id", new_id().into()).insert(txn, &parent, at);
        return Some(());
    }
    let (list, at) = place(txn, &parent)?;
    // A new column is 1 wide, so the others have to average that for it to get its share.
    let columns = elements(txn, &list);
    let width = |txn: &TransactionMut, column: &XmlElementRef| {
        crate::read::props(txn, column).number("width").unwrap_or(1.)
    };
    let average = columns.iter().map(|c| width(txn, c)).sum::<f64>() / columns.len() as f64;
    if !(0.99..=1.01).contains(&average) && average > 0. {
        for column in &columns {
            let width = width(txn, column) / average;
            column.insert_attribute(txn, "width", Any::from(width));
        }
    }
    column(nodes.to_vec()).insert(txn, &list, at + u32::from(!left));
    Some(())
}

/// After the last block was dragged out of a column: the column goes, and so do the columns
/// themselves once there is only one.
fn close_column(txn: &mut TransactionMut, column: &XmlElementRef) {
    if column.len(txn) > 0 {
        return;
    }
    let Some((list, at)) = place(txn, column) else {
        return;
    };
    list.remove(txn, at);
    let columns = elements(txn, &list);
    if columns.len() > 1 {
        return;
    }
    let Some((parent, at)) = place(txn, &list) else {
        return;
    };
    let rest: Vec<Node> = (columns.iter().flat_map(|column| column.children(txn)))
        .filter_map(|child| Node::read(txn, &child))
        .collect();
    parent.remove(txn, at);
    for (i, node) in rest.iter().enumerate() {
        node.insert(txn, &parent, at + i as u32);
    }
}

/// Removes a block. With `hoist`, what is nested in it moves up into its place first.
fn take_out(txn: &mut TransactionMut, container: &XmlElementRef, hoist: bool) {
    let Some((parent, at)) = place(txn, container) else {
        return;
    };
    let nested: Vec<Node> = if hoist {
        group_of(txn, container)
            .map(|group| group.children(txn).filter_map(|c| Node::read(txn, &c)).collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    parent.remove(txn, at);
    for (i, node) in nested.iter().enumerate() {
        node.insert(txn, &parent, at + i as u32);
    }
    drop_if_empty(txn, &parent);
}

/// A nested `blockGroup` with nothing in it isn't valid ProseMirror, and nor is a bare column.
fn drop_if_empty(txn: &mut TransactionMut, parent: &XmlElementRef) {
    if parent.len(txn) > 0 {
        return;
    }
    if tag_of(parent) == COLUMN {
        build(&NewBlock::paragraph("")).insert(txn, parent, 0);
    } else if let Some(outer) = parent.parent().and_then(XmlOut::into_xml_element)
        && let Some(at) = position(txn, &outer, parent)
    {
        outer.remove(txn, at);
    }
}

fn keep_a_line(txn: &mut TransactionMut, root: &yrs::XmlFragmentRef) {
    let group = match elements(txn, root).into_iter().find(|e| tag_of(e) == GROUP) {
        Some(group) => group,
        None => root.insert(txn, 0, XmlElementPrelim::empty(GROUP)),
    };
    if group.len(txn) == 0 {
        build(&NewBlock::paragraph("")).insert(txn, &group, 0);
    }
}

fn insert_inline(
    txn: &mut TransactionMut,
    content: &XmlElementRef,
    block: &Block,
    offset: usize,
    text: &str,
    explicit: Option<Attrs>,
) {
    let segments = &block.text.segments;
    let within = |s: &&crate::text::Segment| {
        s.kind == SegmentKind::Text && s.range.start <= offset && offset <= s.range.end
    };
    let (mut child, mut node, mut at) = match segments.iter().find(within) {
        Some(segment) => match content.get(txn, segment.child) {
            Some(XmlOut::Text(node)) => {
                let at = utf16_len(&block.text.text[segment.range.start..offset]);
                (segment.child, node, at)
            }
            _ => return,
        },
        // Between two elements, or in an empty line: a run of its own.
        None => {
            let child = segments
                .iter()
                .find(|s| s.range.start >= offset)
                .map_or_else(|| content.len(txn), |s| s.child);
            (child, content.insert(txn, child, XmlTextPrelim::new("")), 0)
        }
    };
    let lines: Vec<&str> =
        if block.kind.is_code() { vec![text] } else { text.split('\n').collect() };
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            // Whatever follows the caret goes below the break.
            let rest = split_chunks(txn, &node, at);
            content.insert(txn, child + 1, XmlElementPrelim::empty(HARD_BREAK));
            node = content.insert(txn, child + 2, XmlTextPrelim::new(""));
            write_chunks(txn, &node, 0, &rest);
            child += 2;
            at = 0;
        }
        if line.is_empty() {
            continue;
        }
        match &explicit {
            Some(attrs) => node.insert_with_attributes(txn, at, line, attrs.clone()),
            None => node.insert(txn, at, line),
        }
        at += utf16_len(line);
    }
}

/// Cuts a run at `at` and hands back what came after.
fn split_chunks(
    txn: &mut TransactionMut,
    node: &XmlTextRef,
    at: u32,
) -> Vec<(String, Option<Attrs>)> {
    let rest = chunks_from(chunks(txn, node), at);
    let len = node.len(txn);
    if len > at {
        node.remove_range(txn, at, len - at);
    }
    rest
}

fn chunks_from(list: Vec<(String, Option<Attrs>)>, at: u32) -> Vec<(String, Option<Attrs>)> {
    let mut seen = 0;
    let mut out = Vec::new();
    for (value, attrs) in list {
        let len = utf16_len(&value);
        if seen + len > at {
            let cut = byte_offset(&value, at.saturating_sub(seen));
            out.push((value[cut..].to_string(), attrs));
        }
        seen += len;
    }
    out
}

/// A copy of a line's content from `offset` on.
fn inline_from<T: ReadTxn>(
    txn: &T,
    content: &XmlElementRef,
    text: &RichText,
    offset: usize,
) -> Vec<Node> {
    let mut out = Vec::new();
    for segment in text.segments.iter().filter(|s| s.range.end > offset) {
        let Some(node) = content.get(txn, segment.child) else {
            continue;
        };
        match (&node, segment.kind) {
            (XmlOut::Text(run), SegmentKind::Text) if segment.range.start < offset => {
                let at = utf16_len(&text.text[segment.range.start..offset]);
                out.push(Node::Text(chunks_from(chunks(txn, run), at)));
            }
            _ => out.extend(Node::read(txn, &node)),
        }
    }
    out
}

fn delete_inline(
    txn: &mut TransactionMut,
    content: &XmlElementRef,
    text: &RichText,
    range: Range<usize>,
) {
    let mut removed_node = false;
    for segment in text.segments.iter().rev() {
        let start = segment.range.start.max(range.start);
        let end = segment.range.end.min(range.end);
        if start >= end {
            continue;
        }
        if segment.kind != SegmentKind::Text {
            content.remove(txn, segment.child);
            removed_node = true;
            continue;
        }
        if let Some(XmlOut::Text(run)) = content.get(txn, segment.child) {
            let at = utf16_len(&text.text[segment.range.start..start]);
            run.remove_range(txn, at, utf16_len(&text.text[start..end]));
        }
    }
    if removed_node {
        join_texts(txn, content);
    }
}

/// ProseMirror keeps a stretch of text in one run; two side by side become one.
fn join_texts(txn: &mut TransactionMut, content: &XmlElementRef) {
    let mut at = content.len(txn);
    while at > 1 {
        at -= 1;
        let (Some(XmlOut::Text(left)), Some(XmlOut::Text(right))) =
            (content.get(txn, at - 1), content.get(txn, at))
        else {
            continue;
        };
        let moved = chunks(txn, &right);
        let end = left.len(txn);
        write_chunks(txn, &left, end, &moved);
        content.remove(txn, at);
    }
}
