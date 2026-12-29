//! Reading and editing documents the web app wrote (scripts/doc-fixtures.ts).
//!
//! With `PHOENIX_DOC_OUT=<dir>` set, every edited document is also written there for the web app's
//! own reader to check.

use phoenix_doc::*;
use serde_json::json;
use std::path::Path;
use std::sync::Arc;

const RICH: &[u8] = include_bytes!("fixtures/rich.bin");
const RICH_TEXT: &str = include_str!("fixtures/rich.txt");

fn rich() -> PageDoc {
    PageDoc::from_state(RICH).unwrap()
}

/// The same outline as the fixture script's.
fn outline(blocks: &[Arc<Block>]) -> String {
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
    fn walk(blocks: &[Arc<Block>], depth: usize, out: &mut String) {
        for block in blocks {
            let mut line = format!("{}{}#{} ", "  ".repeat(depth), block.kind.name(), block.id);
            if block.kind.has_text() {
                let mut at = 0;
                for span in &block.text.spans {
                    line += &block.text.text[at..span.range.start];
                    at = span.range.end;
                    let text = &block.text.text[span.range.clone()];
                    let names = styles(&span.marks);
                    line += &match &span.marks.link {
                        Some(href) => format!("[{names}@{href}|{text}]"),
                        None if names.is_empty() => text.to_string(),
                        None => format!("[{names}|{text}]"),
                    };
                }
                line += &block.text.text[at..];
            }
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
fn done(name: &str, page: &PageDoc) -> String {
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

fn at(page: &PageDoc, id: &str, needle: &str) -> usize {
    page.block(id).unwrap().text.text.find(needle).unwrap()
}

fn text(page: &PageDoc, id: &str) -> String {
    page.block(id).unwrap().text.text.to_string()
}

#[test]
fn reads_what_the_web_app_writes() {
    let page = rich();
    assert_eq!(done("rich", &page), RICH_TEXT);
    let table = page.block("block-12").unwrap().table.clone().unwrap();
    assert_eq!((table.header_rows, table.header_cols, table.rows.len()), (1, 0, 2));
    assert_eq!(table.widths, vec![Some(120.0), None]);
    assert_eq!(table.rows[1][1].text.text.as_ref(), "two\nlines");
    assert_eq!(page.block("block-9").unwrap().props.str("icon"), "💡");
}

#[test]
fn the_rest_snapshot_reads_the_same_as_the_live_document() {
    let blocks =
        blocks_from_json(&serde_json::from_str(include_str!("fixtures/rich.json")).unwrap());
    assert_eq!(outline(&blocks), RICH_TEXT);
}

#[test]
fn types_with_the_styles_around_the_caret() {
    let mut page = rich();
    page.insert_text("block-2", at(&page, "block-2", "rld"), "XX", None);
    let end = at(&page, "block-2", " docs") + " docs".len();
    page.insert_text("block-2", end, "!", None);
    page.insert_text("block-2", 0, "é👋 ", None);
    let end = text(&page, "block-2").len();
    page.insert_text("block-2", end, " end\nthird", None);
    let shown = done("typing", &page);
    assert!(
        shown.contains(
            "é👋 Hello [bold,italic|woXXrld], see [@https://example.com/a|the docs]! 👩‍👩‍👧 naïve⏎second line end⏎third"
        ),
        "{shown}"
    );
}

#[test]
fn breaks_a_line_in_the_middle_of_a_style() {
    let mut page = rich();
    page.insert_text("block-2", at(&page, "block-2", "rld"), "\n", None);
    page.insert_text("block-10", 3, "\n", None);
    let shown = done("break", &page);
    assert!(shown.contains("[bold,italic|wo]⏎[bold,italic|rld]"), "{shown}");
    assert!(shown.contains("let⏎ a = 1;"), "{shown}");
}

#[test]
fn deletes_within_a_line() {
    let mut page = rich();
    let start = at(&page, "block-2", "naïve");
    page.delete_range("block-2", start..start + "naïve\nsecond".len());
    let shown = done("delete", &page);
    assert!(shown.contains("👩‍👩‍👧  line"), "{shown}");
    page.undo();
    assert_eq!(outline(page.blocks()), RICH_TEXT);
}

#[test]
fn styles_and_links() {
    let mut page = rich();
    let all = 0..text(&page, "block-2").len();
    page.set_mark("block-2", all.clone(), Mark::Underline, true);
    assert!(page.block("block-2").unwrap().text.all_marked(all.clone(), Mark::Underline));
    page.set_mark("block-2", all.clone(), Mark::Bold, false);
    page.set_link("block-2", all.clone(), None);
    page.set_link("block-2", 0..5, Some("https://easel.test/"));
    page.set_color("block-2", 0..5, "backgroundColor", Some("yellow"));
    let shown = done("styles", &page);
    assert!(
        shown.contains("[backgroundColor=yellow,underline@https://easel.test/|Hello]"),
        "{shown}"
    );
}

#[test]
fn splits_and_merges_back() {
    let mut page = rich();
    let caret = at(&page, "block-2", "rld");
    let new = page.split("block-2", caret, Kind::Paragraph).unwrap();
    assert!(text(&page, "block-2").ends_with("wo"));
    assert!(text(&page, &new).starts_with("rld, see the docs"));
    done("split", &page);
    assert_eq!(page.merge("block-2", &new), Some(caret));
    assert_eq!(done("merge", &page), RICH_TEXT);
}

#[test]
fn splitting_a_parent_takes_its_children_along() {
    let mut page = rich();
    let new = page.split("block-7", 3, Kind::BulletListItem).unwrap();
    assert_eq!(page.block("block-7").unwrap().children.len(), 0);
    assert_eq!(page.block(&new).unwrap().children.len(), 3);
    // Enter at the very start opens a line above and leaves the item whole.
    let mut page = rich();
    let new = page.split("block-7", 0, Kind::BulletListItem).unwrap();
    assert_eq!(text(&page, &new), "One");
    done("split-parent", &page);
}

#[test]
fn changes_a_blocks_kind() {
    let mut page = rich();
    page.set_kind("block-7", Kind::Heading, &[("level", json!(3))]);
    page.set_kind("block-2", Kind::CodeBlock, &[]);
    page.set_kind("block-10", Kind::Paragraph, &[]);
    page.set_kind("block-9", Kind::Quote, &[]);
    page.set_prop("block-8", "checked", false);
    let shown = done("kinds", &page);
    assert!(shown.contains("heading#block-7 One\n  bulletListItem#block-3"), "{shown}");
    assert!(shown.contains("paragraph#block-10 let a = 1;⏎let b = 2;"), "{shown}");
    assert!(shown.contains("quote#block-9 [textColor=red|Careful]"), "{shown}");
    assert_eq!(page.block("block-7").unwrap().props.level(), 3);
    assert_eq!(page.block("block-9").unwrap().props.str("backgroundColor"), "blue");
    assert!(!page.block("block-8").unwrap().props.bool("checked"));
}

#[test]
fn deletes_across_blocks() {
    let mut page = rich();
    // From inside the first line to inside a nested one: what is nested deeper stays.
    page.delete_across("block-2", 5, "block-5", 7);
    let shown = done("across", &page);
    assert!(shown.contains("paragraph#block-2 Hellob\nparagraph#block-4 Deep\n"), "{shown}");
    assert!(shown.contains("bulletListItem#block-6 Nested c\ncheckListItem"), "{shown}");
    page.undo();
    assert_eq!(outline(page.blocks()), RICH_TEXT);
}

#[test]
fn deletes_across_columns_and_everything() {
    let mut page = rich();
    page.delete_across("block-10", 3, "block-15", 1);
    let shown = done("across-columns", &page);
    assert!(shown.contains("codeBlock#block-10 letnd\n"), "{shown}");
    assert!(!shown.contains("table") && !shown.contains("divider"), "{shown}");

    let mut page = rich();
    let top: Vec<_> = page.blocks().iter().map(|b| b.id.clone()).collect();
    page.remove(&top);
    assert_eq!(page.blocks().len(), 1);
    assert!(page.blocks()[0].is_blank());
    done("empty", &page);
}

#[test]
fn indents_and_outdents() {
    let mut page = rich();
    assert!(!page.indent("block-1"));
    assert!(page.indent("block-8"));
    assert_eq!(page.block("block-7").unwrap().children.last().unwrap().id.as_ref(), "block-8");
    assert!(page.outdent("block-8"));
    assert_eq!(outline(page.blocks()), RICH_TEXT);
    // What followed it stays below it, nested.
    assert!(page.outdent("block-3"));
    let shown = done("outdent", &page);
    assert!(
        shown.contains("#block-7 One\nbulletListItem#block-3 Nested a\n  numberedListItem#block-5"),
        "{shown}"
    );
    assert!(!page.outdent("block-3"));
}

#[test]
fn moves_and_inserts() {
    let mut page = rich();
    assert!(!page.move_beside("block-7", "block-4", true));
    assert!(page.move_beside("block-14", "block-1", false));
    let ids = page.insert_after(
        Some("block-1"),
        &[
            NewBlock::paragraph("a\nb"),
            NewBlock::new(Kind::Divider),
            NewBlock::new(Kind::CheckListItem).prop("checked", true),
        ],
    );
    let shown = done("moves", &page);
    assert!(shown.starts_with("paragraph#block-14 Right\nheading#block-1"), "{shown}");
    assert!(shown.contains(&format!("paragraph#{} a⏎b\ndivider#{}\n", ids[0], ids[1])), "{shown}");
    assert!(page.block(&ids[2]).unwrap().props.bool("checked"));
}

#[test]
fn typing_undoes_in_one_step() {
    let mut page = rich();
    for (i, c) in ["a", "b", "c"].iter().enumerate() {
        page.insert_text("block-15", 3 + i, c, None);
    }
    page.end_undo_group();
    page.insert_text("block-15", 6, "d", None);
    page.undo();
    assert_eq!(text(&page, "block-15"), "Endabc");
    page.undo();
    assert_eq!(outline(page.blocks()), RICH_TEXT);
    page.redo();
    assert_eq!(text(&page, "block-15"), "Endabc");
}

/// Hands every queued frame from one document to the other.
fn deliver(from: &mut PageDoc, to: &mut PageDoc) {
    for frame in from.take_outgoing() {
        to.receive(&frame);
    }
}

#[test]
fn two_people_edit_at_once() {
    let (mut a, mut b) = (rich(), rich());
    a.take_outgoing();
    b.take_outgoing();
    let caret = b.anchor(&"block-15".into(), 3);
    a.insert_text("block-15", 0, "The ", None);
    a.insert_text("block-15", 7, "!", None);
    b.insert_text("block-15", 1, "-", None);
    deliver(&mut a, &mut b);
    deliver(&mut b, &mut a);
    assert_eq!(text(&a, "block-15"), "The E-nd!");
    assert_eq!(outline(a.blocks()), outline(b.blocks()));
    assert_eq!(b.resolve(&caret), Some(("block-15".into(), 8)));
    // Undo takes back only your own.
    b.undo();
    assert_eq!(text(&b, "block-15"), "The End!");
}

#[test]
fn an_empty_document_catches_up_over_the_wire() {
    let (mut server, mut client) = (rich(), PageDoc::new());
    server.take_outgoing();
    server.receive(&client.hello());
    let mut synced = false;
    for frame in server.take_outgoing() {
        if let Incoming::Document { synced: done, .. } = client.receive(&frame) {
            synced |= done;
        }
    }
    assert!(synced);
    assert_eq!(outline(client.blocks()), RICH_TEXT);
    assert!(client.take_outgoing().is_empty(), "applying the server's edits must not echo them");
}

#[test]
fn unchanged_blocks_keep_their_identity() {
    let mut page = rich();
    let before = page.blocks().to_vec();
    page.insert_text("block-15", 0, "x", None);
    let after = page.blocks();
    assert!(before.iter().zip(after).rev().skip(1).all(|(a, b)| Arc::ptr_eq(a, b)));
    let revision = page.revision();
    page.receive(&[0, 2, 2, 0, 0]);
    assert_eq!(page.revision(), revision);
}
