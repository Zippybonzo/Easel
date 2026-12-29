//! Blocks from the JSON snapshot `GET /api/pages/:id/document` answers with, so a page can be
//! drawn before its live document has arrived.

use crate::block::{Block, BlockId, Kind, Props};
use crate::table::Table;
use crate::text::{Builder, Mark, Marks, RichText};
use serde_json::{Value, json};
use std::sync::Arc;

pub fn blocks_from_json(blocks: &Value) -> Vec<Arc<Block>> {
    blocks
        .as_array()
        .map(|list| list.iter().filter_map(block).map(Arc::new).collect())
        .unwrap_or_default()
}

fn block(value: &Value) -> Option<Block> {
    let kind = Kind::from_name(value.get("type")?.as_str()?);
    let content = value.get("content").unwrap_or(&Value::Null);
    let id: BlockId = value.get("id").and_then(Value::as_str).unwrap_or("").into();
    let table = (kind == Kind::Table).then(|| Arc::new(table(&id, content)));
    Some(Block {
        id,
        text: if table.is_none() { inline(content) } else { RichText::default() },
        props: props(value.get("props")),
        children: blocks_from_json(value.get("children").unwrap_or(&Value::Null)),
        table,
        kind,
    })
}

fn props(value: Option<&Value>) -> Props {
    let mut out = Props::default();
    if let Some(map) = value.and_then(Value::as_object) {
        for (key, value) in map {
            out.0.insert(key.clone(), value.clone());
        }
    }
    out
}

pub(crate) fn set_style(marks: &mut Marks, name: &str, value: &Value) {
    if matches!(value, Value::Null | Value::Bool(false)) {
        return;
    }
    let text = || -> Option<Arc<str>> {
        let value = value.get("stringValue").unwrap_or(value).as_str()?;
        (!value.is_empty() && value != "default").then(|| value.into())
    };
    match name {
        "bold" => marks.bold = true,
        "italic" => marks.italic = true,
        "underline" => marks.underline = true,
        "strike" => marks.strike = true,
        "code" => marks.code = true,
        "textColor" => marks.color = text(),
        "backgroundColor" => marks.background = text(),
        "comment" => {
            let id = value.get("threadId").and_then(Value::as_str).unwrap_or("");
            // An orphan's thread was resolved or deleted; nothing marks its text any more.
            if !value.get("orphan").and_then(Value::as_bool).unwrap_or(false) {
                marks.comments.push(id.into());
                marks.comments.sort_unstable();
            }
        }
        _ => {}
    }
}

fn inline(content: &Value) -> RichText {
    let mut out = Builder::default();
    push(content, None, &mut out);
    out.finish()
}

fn push(node: &Value, link: Option<&str>, out: &mut Builder) {
    match node {
        Value::String(text) => {
            let marks = Marks { link: link.map(Into::into), ..Default::default() };
            out.push_text(text, marks);
        }
        Value::Array(list) => list.iter().for_each(|child| push(child, link, out)),
        Value::Object(map) => match map.get("type").and_then(Value::as_str) {
            Some("text") => {
                let mut marks = Marks { link: link.map(Into::into), ..Default::default() };
                if let Some(styles) = map.get("styles").and_then(Value::as_object) {
                    for (name, value) in styles {
                        set_style(&mut marks, name, value);
                    }
                }
                // Line breaks are never styled in the live document.
                let text = map.get("text").and_then(Value::as_str).unwrap_or("");
                for (i, line) in text.split('\n').enumerate() {
                    if i > 0 {
                        out.push_text("\n", Marks::default());
                    }
                    out.push_text(line, marks.clone());
                }
            }
            Some("link") => {
                let href = map.get("href").and_then(Value::as_str);
                push(map.get("content").unwrap_or(&Value::Null), href.or(link), out);
            }
            Some("hardBreak") => out.push_text("\n", Marks::default()),
            Some(name) => out.push_atom(name, props(map.get("props"))),
            None => {}
        },
        _ => {}
    }
}

fn table(id: &str, content: &Value) -> Table {
    let count = |name: &str| content.get(name).and_then(Value::as_u64).unwrap_or(0) as usize;
    let list = |value: &Value, name: &str| {
        value.get(name).and_then(Value::as_array).cloned().unwrap_or_default()
    };
    let (header_rows, header_cols) = (count("headerRows"), count("headerCols"));
    let cell = |r: usize, c: usize, cell: &Value| {
        let header = r < header_rows || c < header_cols;
        Arc::new(Block {
            // Until the live document says which they are.
            id: format!("{id}/{r}/{c}").into(),
            kind: if header { Kind::TableHeader } else { Kind::TableCell },
            text: inline(cell.get("content").unwrap_or(cell)),
            props: props(cell.get("props")),
            table: None,
            children: Vec::new(),
        })
    };
    let rows = list(content, "rows");
    Table {
        rows: (rows.iter().enumerate())
            .map(|(r, row)| {
                list(row, "cells").iter().enumerate().map(|(c, value)| cell(r, c, value)).collect()
            })
            .collect(),
        widths: list(content, "columnWidths")
            .iter()
            .map(|w| w.as_f64().map(|w| w as f32))
            .collect(),
        header_rows,
        header_cols,
    }
}

fn styles(marks: &Marks) -> Value {
    let mut out = serde_json::Map::new();
    for mark in Mark::ALL {
        if marks.has(mark) {
            out.insert(mark.name().into(), true.into());
        }
    }
    for (name, value) in [("textColor", &marks.color), ("backgroundColor", &marks.background)] {
        if let Some(value) = value {
            out.insert(name.into(), value.as_ref().into());
        }
    }
    Value::Object(out)
}

fn inline_json(text: &RichText) -> Value {
    let pieces = text.pieces().map(|(range, marks, atom)| match atom {
        Some(atom) => json!({ "type": atom.name.as_ref(), "props": atom.props.0 }),
        None => {
            let run = json!({ "type": "text", "text": &text.text[range], "styles": styles(marks) });
            match &marks.link {
                Some(href) => json!({ "type": "link", "href": href.as_ref(), "content": [run] }),
                None => run,
            }
        }
    });
    Value::Array(pieces.collect())
}

/// The other way: what [`blocks_from_json`] reads. Comments stay behind, as they do when the web
/// app copies.
pub fn blocks_to_json(blocks: &[Arc<Block>]) -> Value {
    let block = |block: &Arc<Block>| {
        let content = match &block.table {
            Some(table) => json!({
                "type": "tableContent",
                "columnWidths": table.widths,
                "headerRows": table.header_rows,
                "headerCols": table.header_cols,
                "rows": table.rows.iter().map(|row| json!({
                    "cells": row.iter().map(|cell| json!({
                        "type": "tableCell", "props": cell.props.0, "content": inline_json(&cell.text),
                    })).collect::<Vec<_>>()
                })).collect::<Vec<_>>(),
            }),
            None => inline_json(&block.text),
        };
        json!({
            "id": block.id.as_ref(),
            "type": block.kind.name(),
            "props": block.props.0,
            "content": content,
            "children": blocks_to_json(&block.children),
        })
    };
    Value::Array(blocks.iter().map(block).collect())
}
