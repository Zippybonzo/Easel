//! What the document tests share.
#![allow(dead_code)]

use phoenix_doc::*;
use std::path::Path;
use std::sync::Arc;

pub const RICH: &[u8] = include_bytes!("../fixtures/rich.bin");
pub const RICH_TEXT: &str = include_str!("../fixtures/rich.txt");

pub fn rich() -> PageDoc {
    PageDoc::from_state(RICH).unwrap()
}

/// The same outline as the fixture script's.
pub fn outline(blocks: &[Arc<Block>]) -> String {
    fn styles(marks: &Marks) -> String {
        let mut names: Vec<String> = Mark::ALL
            .iter()
            .filter(|m| marks.has(**m))
            .map(|m| m.name().to_string())
            .chain(marks.color.iter().map(|c| format!("textColor={c}")))
            .chain(marks.background.iter().map(|c| format!("backgroundColor={c}")))
            .collect();
        names.sort();
        names.join(",")
    }
    fn inline(text: &RichText) -> String {
        let piece = |(range, marks, atom): (std::ops::Range<usize>, &Marks, Option<&Atom>)| {
            if let Some(atom) = atom {
                return format!("<{}>", atom.name);
            }
            let (text, names) = (&text.text[range], styles(marks));
            match &marks.link {
                Some(href) => format!("[{names}@{href}|{text}]"),
                None if names.is_empty() => text.to_string(),
                None => format!("[{names}|{text}]"),
            }
        };
        text.pieces().map(piece).collect()
    }
    fn rows(table: &Table) -> String {
        let width = |width: &Option<f32>| width.map_or("-".into(), |width| width.to_string());
        let widths = table.widths.iter().map(width).collect::<Vec<_>>().join(",");
        let cell = |cell: &Arc<Block>| {
            let span = |name| cell.props.number(name).unwrap_or(1.);
            format!("{}x{}:{}", span("colspan"), span("rowspan"), inline(&cell.text))
        };
        let row = |row: &Vec<Arc<Block>>| row.iter().map(cell).collect::<Vec<_>>().join("|");
        let rows = table.rows.iter().map(row).collect::<Vec<_>>().join("/");
        format!("{},{} {widths} {rows}", table.header_rows, table.header_cols)
    }
    fn walk(blocks: &[Arc<Block>], depth: usize, out: &mut String) {
        for block in blocks {
            let content = match &block.table {
                Some(table) => rows(table),
                None => inline(&block.text),
            };
            let line =
                format!("{}{}#{} {content}", "  ".repeat(depth), block.kind.name(), block.id);
            *out += line.replace('\n', "⏎").trim_end();
            out.push('\n');
            walk(&block.children, depth + 1, out);
        }
    }
    let mut out = String::new();
    walk(blocks, 0, &mut out);
    out
}

/// Checks that what is shown is what is stored, and leaves the document for the web app to read.
pub fn done(name: &str, page: &PageDoc) -> String {
    let shown = outline(page.blocks());
    let stored = PageDoc::from_state(&page.state()).unwrap();
    assert_eq!(shown, outline(stored.blocks()), "{name}: shown and stored differ");
    if let Ok(dir) = std::env::var("PHOENIX_DOC_OUT") {
        let dir = Path::new(&dir);
        std::fs::write(dir.join(format!("{name}.bin")), page.state()).unwrap();
        std::fs::write(dir.join(format!("{name}.txt")), &shown).unwrap();
    }
    shown
}

pub fn at(page: &PageDoc, id: &str, needle: &str) -> usize {
    page.block(id).unwrap().text.text.find(needle).unwrap()
}

pub fn text(page: &PageDoc, id: &str) -> String {
    page.block(id).unwrap().text.text.to_string()
}

