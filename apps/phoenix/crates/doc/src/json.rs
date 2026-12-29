//! Blocks from the JSON snapshot `GET /api/pages/:id/document` answers with, so a page can be
//! drawn before its live document has arrived.

use crate::block::{Block, Kind, Props, Table, TableCell};
use crate::text::{Builder, Marks, RichText};
use serde_json::Value;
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
    let table = (kind == Kind::Table).then(|| Arc::new(table(content)));
    Some(Block {
        id: value.get("id").and_then(Value::as_str).unwrap_or("").into(),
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
        "comment" => marks.comment = true,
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
                out.push_text(map.get("text").and_then(Value::as_str).unwrap_or(""), marks);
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

fn table(content: &Value) -> Table {
    let count = |name: &str| content.get(name).and_then(Value::as_u64).unwrap_or(0) as usize;
    let list = |value: &Value, name: &str| {
        value.get(name).and_then(Value::as_array).cloned().unwrap_or_default()
    };
    Table {
        rows: list(content, "rows")
            .iter()
            .map(|row| {
                list(row, "cells")
                    .iter()
                    .map(|cell| TableCell {
                        text: inline(cell.get("content").unwrap_or(cell)),
                        props: props(cell.get("props")),
                    })
                    .collect()
            })
            .collect(),
        widths: list(content, "columnWidths")
            .iter()
            .map(|w| w.as_f64().map(|w| w as f32))
            .collect(),
        header_rows: count("headerRows"),
        header_cols: count("headerCols"),
    }
}
