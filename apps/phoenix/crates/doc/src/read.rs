//! The Yjs tree, read into [`Block`]s.

use crate::block::{Block, BlockId, Kind, Props};
use crate::json::set_style;
use crate::table::Table;
use crate::text::{Builder, Marks, RichText, SegmentKind};
use serde_json::{Map as JsonMap, Value};
use std::collections::HashMap;
use std::sync::Arc;
use yrs::branch::Branch;
use yrs::types::Attrs;
use yrs::types::text::YChange;
use yrs::{
    Any, BranchID, Out, ReadTxn, Text, Xml, XmlElementRef, XmlFragment, XmlFragmentRef, XmlOut,
    XmlTextRef,
};

pub(crate) const CONTAINER: &str = "blockContainer";
pub(crate) const GROUP: &str = "blockGroup";
pub(crate) const HARD_BREAK: &str = "hardBreak";

/// Where a block lives in the tree.
#[derive(Clone)]
pub(crate) struct Handle {
    /// `blockContainer`, or the `columnList` / `column` element itself.
    pub container: XmlElementRef,
    pub content: Option<XmlElementRef>,
    /// The table, for one of its cells. Its `container` is then the cell and its `content` the
    /// cell's first paragraph.
    pub table: Option<BlockId>,
}

pub(crate) type Index = HashMap<BlockId, Handle>;

pub(crate) fn elements<T: ReadTxn>(txn: &T, parent: &impl XmlFragment) -> Vec<XmlElementRef> {
    parent.children(txn).filter_map(XmlOut::into_xml_element).collect()
}

pub(crate) fn tag_of(element: &XmlElementRef) -> &str {
    element.try_tag().map_or("", |tag| tag.as_ref())
}

pub(crate) fn json(any: &Any) -> Value {
    match any {
        Any::Null | Any::Undefined => Value::Null,
        Any::Bool(value) => Value::Bool(*value),
        Any::String(value) => Value::String(value.to_string()),
        Any::Array(list) => Value::Array(list.iter().map(json).collect()),
        Any::Map(map) => Value::Object(
            map.iter()
                .map(|(key, value)| (key.to_string(), json(value)))
                .collect::<JsonMap<_, _>>(),
        ),
        // Numbers of every width, and anything a later yrs adds.
        other => serde_json::to_value(other).unwrap_or(Value::Null),
    }
}

pub(crate) fn props<T: ReadTxn>(txn: &T, element: &XmlElementRef) -> Props {
    let mut out = Props::default();
    for (name, value) in element.attributes(txn) {
        if let Out::Any(any) = value {
            let value = json(&any);
            if !value.is_null() {
                out.0.insert(name.to_string(), value);
            }
        }
    }
    out
}

pub(crate) fn read_page<T: ReadTxn>(txn: &T, root: &XmlFragmentRef) -> (Vec<Arc<Block>>, Index) {
    let mut index = Index::default();
    let mut blocks = Vec::new();
    for element in elements(txn, root) {
        read_node(txn, &element, &mut blocks, &mut index);
    }
    (blocks, index)
}

fn read_node<T: ReadTxn>(
    txn: &T,
    node: &XmlElementRef,
    out: &mut Vec<Arc<Block>>,
    index: &mut Index,
) {
    match tag_of(node) {
        GROUP => {
            for child in elements(txn, node) {
                read_node(txn, &child, out, index);
            }
        }
        CONTAINER => read_container(txn, node, out, index),
        "columnList" | "column" => {
            let mut children = Vec::new();
            for child in elements(txn, node) {
                read_node(txn, &child, &mut children, index);
            }
            let id = id_of(txn, node);
            index
                .insert(id.clone(), Handle { container: node.clone(), content: None, table: None });
            out.push(Arc::new(Block {
                id,
                kind: Kind::from_name(tag_of(node)),
                props: props(txn, node),
                text: RichText::default(),
                table: None,
                children,
            }));
        }
        _ => {}
    }
}

pub(crate) fn id_of<T: ReadTxn>(txn: &T, element: &XmlElementRef) -> BlockId {
    match element.get_attribute(txn, "id") {
        Some(Out::Any(Any::String(id))) => id,
        _ => "".into(),
    }
}

fn read_container<T: ReadTxn>(
    txn: &T,
    container: &XmlElementRef,
    out: &mut Vec<Arc<Block>>,
    index: &mut Index,
) {
    let mut content = None;
    let mut children = Vec::new();
    for child in elements(txn, container) {
        if tag_of(&child) == GROUP {
            read_node(txn, &child, &mut children, index);
        } else if content.is_none() {
            content = Some(child);
        }
    }
    let Some(content) = content else {
        out.append(&mut children);
        return;
    };
    let id = id_of(txn, container);
    let handle = Handle { container: container.clone(), content: Some(content), table: None };
    out.push(Arc::new(read_block(txn, id.clone(), &handle, children, index)));
    index.insert(id, handle);
}

/// One block's own content, with `children` as given.
pub(crate) fn read_block<T: ReadTxn>(
    txn: &T,
    id: BlockId,
    handle: &Handle,
    children: Vec<Arc<Block>>,
    index: &mut Index,
) -> Block {
    let content = handle.content.as_ref().unwrap_or(&handle.container);
    let kind = Kind::from_name(tag_of(content));
    let is_table = kind == Kind::Table;
    Block {
        props: props(txn, content),
        text: if is_table { RichText::default() } else { read_inline(txn, content) },
        table: is_table.then(|| Arc::new(read_table(txn, &id, content, index))),
        id,
        kind,
        children,
    }
}

/// `comment--Ab3dE6gH` is y-prosemirror's name for the second of two overlapping comments.
fn mark_name(attribute: &str) -> &str {
    match attribute.rsplit_once("--") {
        Some((name, hash)) if hash.len() == 8 => name,
        _ => attribute,
    }
}

fn marks(attributes: Option<&Attrs>) -> Marks {
    let mut marks = Marks::default();
    for (attribute, value) in attributes.into_iter().flatten() {
        let name = mark_name(attribute);
        let value = json(value);
        if name == "link" {
            marks.link = value.get("href").unwrap_or(&value).as_str().map(Into::into);
        } else {
            set_style(&mut marks, name, &value);
        }
    }
    marks
}

pub(crate) fn read_inline<T: ReadTxn>(txn: &T, content: &XmlElementRef) -> RichText {
    let mut out = Builder::default();
    push_inline(txn, content, &mut out);
    out.finish()
}

fn push_inline<T: ReadTxn>(txn: &T, content: &XmlElementRef, out: &mut Builder) {
    for (child, node) in content.children(txn).enumerate() {
        let start = out.len();
        let kind = match node {
            XmlOut::Text(text) => {
                push_text(txn, &text, out);
                SegmentKind::Text
            }
            XmlOut::Element(element) if tag_of(&element) == HARD_BREAK => {
                out.push_text("\n", Marks::default());
                SegmentKind::Break
            }
            XmlOut::Element(element) => {
                out.push_atom(tag_of(&element), props(txn, &element));
                SegmentKind::Atom
            }
            XmlOut::Fragment(_) => continue,
        };
        out.segment(start, child as u32, kind);
    }
}

fn push_text<T: ReadTxn>(txn: &T, text: &XmlTextRef, out: &mut Builder) {
    for chunk in text.diff(txn, YChange::identity) {
        if let Out::Any(Any::String(value)) = &chunk.insert {
            out.push_text(value, marks(chunk.attributes.as_deref()));
        }
    }
}

/// One cell of a table. An older table can hold several paragraphs in one; they read as lines,
/// and become them the first time the cell is edited (`PageDoc::ready`).
pub(crate) fn read_cell<T: ReadTxn>(txn: &T, id: BlockId, cell: &XmlElementRef) -> Block {
    let paragraphs = elements(txn, cell);
    let mut text = Builder::default();
    for (i, paragraph) in paragraphs.iter().enumerate() {
        if i > 0 {
            text.push_text("\n", Marks::default());
        }
        push_inline(txn, paragraph, &mut text);
    }
    let mut text = text.finish();
    if paragraphs.len() > 1 {
        // They would point into different paragraphs.
        text.segments.clear();
    }
    Block {
        id,
        kind: Kind::from_name(tag_of(cell)),
        props: props(txn, cell),
        text,
        table: None,
        children: Vec::new(),
    }
}

/// Cells have no id of their own in the document. Where Yjs keeps them does as one: it's the same
/// for as long as the cell exists.
pub(crate) fn cell_id(cell: &XmlElementRef) -> BlockId {
    match AsRef::<Branch>::as_ref(cell).id() {
        BranchID::Nested(id) => format!("cell-{}-{}", id.client, id.clock).into(),
        BranchID::Root(name) => name.into(),
    }
}

fn read_table<T: ReadTxn>(
    txn: &T,
    id: &BlockId,
    table: &XmlElementRef,
    index: &mut Index,
) -> Table {
    let mut out = Table::default();
    for (row_index, row) in elements(txn, table).iter().enumerate() {
        let mut cells = Vec::new();
        for cell in elements(txn, row) {
            let block = read_cell(txn, cell_id(&cell), &cell);
            if row_index == 0 {
                let widths = block.props.0.get("colwidth").and_then(Value::as_array);
                for i in 0..block.props.span("colspan") {
                    let width = widths.and_then(|w| w.get(i)).and_then(Value::as_f64);
                    out.widths.push(width.map(|w| w as f32));
                }
            }
            let content = elements(txn, &cell).into_iter().next();
            let handle = Handle { container: cell, content, table: Some(id.clone()) };
            index.insert(block.id.clone(), handle);
            cells.push(Arc::new(block));
        }
        out.rows.push(cells);
    }
    out.count_headers();
    out
}
