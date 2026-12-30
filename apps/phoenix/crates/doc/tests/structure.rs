//! Tables, columns, mentions and other people's carets.

mod common;

use common::{done, rich, text};
use phoenix_doc::*;
use serde_json::json;

const TABLE: &str = "block-12";

fn table(page: &PageDoc) -> std::sync::Arc<Table> {
    page.block(TABLE).unwrap().table.clone().unwrap()
}

/// The table as text: `|` between cells, `#` before a header, `(2x1)` after one that spans.
fn grid(page: &PageDoc) -> String {
    let cell = |cell: &std::sync::Arc<Block>| {
        let mark = if cell.kind == Kind::TableHeader { "#" } else { "" };
        let span = |name| cell.props.number(name).unwrap_or(1.);
        let spans = match (span("colspan"), span("rowspan")) {
            (1., 1.) => String::new(),
            (across, down) => format!("({across}x{down})"),
        };
        format!("{mark}{}{spans}", cell.text.text.replace('\n', "⏎"))
    };
    let row = |row: &Vec<_>| row.iter().map(cell).collect::<Vec<_>>().join("|");
    table(page).rows.iter().map(row).collect::<Vec<_>>().join("\n")
}

fn cell(page: &PageDoc, row: usize, column: usize) -> BlockId {
    table(page).cell(row, column).unwrap().id.clone()
}

#[test]
fn types_in_a_cell() {
    let mut page = rich();
    let (a, d) = (cell(&page, 0, 0), cell(&page, 1, 1));
    page.insert_text(&a, 1, "ge", None);
    page.insert_text(&d, 3, "!\n", None);
    page.set_mark(&a, 0..1, Mark::Bold, true);
    assert_eq!(grid(&page), "#Age|#B\n1|two!⏎⏎lines");
    // The cells are the same ones they were.
    assert_eq!((cell(&page, 0, 0), cell(&page, 1, 1)), (a.clone(), d.clone()));
    assert_eq!(page.table_of(&a).as_deref(), Some(TABLE));
    let caret = page.anchor(&d, 4);
    page.insert_text(&d, 0, "x", None);
    assert_eq!(page.resolve(&caret), Some((d, 5)));
    done("cells", &page);
    while page.undo() {}
    assert_eq!(grid(&page), "#A|#B\n1|two⏎lines");
}

#[test]
fn changes_a_tables_shape() {
    let mut page = rich();
    assert!(page.insert_row(TABLE, 0));
    assert_eq!(grid(&page), "#|#\nA|B\n1|two⏎lines");
    assert!(page.move_row(TABLE, 1, 0));
    assert!(page.insert_column(TABLE, 1));
    assert_eq!(grid(&page), "#A|#|#B\n||\n1||two⏎lines");
    assert_eq!(table(&page).widths, vec![Some(120.), None, None]);
    assert!(page.move_column(TABLE, 2, 0));
    assert!(page.set_table_headers(TABLE, 1, 1));
    assert_eq!(grid(&page), "#B|#A|#\n#||\n#two⏎lines|1|");
    assert_eq!((table(&page).header_rows, table(&page).header_cols), (1, 1));
    assert!(page.set_column_width(TABLE, 2, Some(200.4)));
    assert_eq!(table(&page).widths, vec![None, Some(120.), Some(200.)]);
    done("table-shape", &page);
    assert!(page.remove_row(TABLE, 1));
    assert!(page.remove_column(TABLE, 2));
    assert!(page.remove_column(TABLE, 0));
    assert_eq!(grid(&page), "#A\n1");
    assert!(!page.remove_column(TABLE, 0));
    let id = cell(&page, 1, 0);
    page.set_cells(std::slice::from_ref(&id), "backgroundColor", "blue");
    page.clear_cells(&[id]);
    assert_eq!(table(&page).rows[1][0].props.str("backgroundColor"), "blue");
    assert_eq!(grid(&page), "#A\n");
    done("table-cut", &page);
}

#[test]
fn merges_and_splits_cells() {
    let mut page = rich();
    page.insert_row(TABLE, 2);
    page.insert_column(TABLE, 2);
    assert!(page.merge_cells(TABLE, Rect { top: 1, left: 0, bottom: 3, right: 2 }));
    assert_eq!(grid(&page), "#A|#B|#\n1⏎two⏎lines(2x2)|\n");
    done("table-merged", &page);
    // A row and a column added through the middle of it stretch it.
    assert!(page.insert_row(TABLE, 2));
    assert!(page.insert_column(TABLE, 1));
    assert_eq!(grid(&page), "#A|#|#B|#\n1⏎two⏎lines(3x3)|\n\n");
    assert!(!page.move_row(TABLE, 0, 1));
    // The row it starts in goes, and it carries on from the next.
    assert!(page.remove_row(TABLE, 1));
    assert_eq!(grid(&page), "#A|#|#B|#\n1⏎two⏎lines(3x2)|\n");
    assert!(page.remove_column(TABLE, 0));
    done("table-stretched", &page);
    assert!(page.split_cell(TABLE, 2, 1));
    assert_eq!(grid(&page), "#|#B|#\n1⏎two⏎lines||\n||");
    let place = table(&page).place(&cell(&page, 2, 1));
    assert_eq!(place, Some(Rect { top: 2, left: 1, bottom: 3, right: 2 }));
    done("table-split", &page);
}

fn kinds(blocks: &[std::sync::Arc<Block>]) -> String {
    let one = |block: &std::sync::Arc<Block>| {
        let inside = kinds(&block.children);
        let name = match block.kind {
            Kind::ColumnList => "cols",
            Kind::Column => "col",
            _ => block.id.as_ref(),
        };
        if inside.is_empty() { name.to_string() } else { format!("{name}({inside})") }
    };
    blocks.iter().map(one).collect::<Vec<_>>().join(" ")
}

#[test]
fn drags_blocks_into_columns_and_out() {
    let mut page = rich();
    let ids = |list: &[&str]| list.iter().map(|id| BlockId::from(*id)).collect::<Vec<_>>();
    // Beside a paragraph: the two become columns.
    assert!(page.move_blocks(&ids(&["block-15"]), &Drop::LeftOf("block-1".into())));
    assert!(kinds(page.blocks()).starts_with("cols(col(block-15) col(block-1)) block-2 "));
    // Beside a column: another one.
    assert!(page.move_blocks(&ids(&["block-2", "block-8"]), &Drop::RightOf("block-1".into())));
    assert!(
        kinds(page.blocks())
            .starts_with("cols(col(block-15) col(block-1) col(block-2 block-8)) block-7(")
    );
    done("columns", &page);
    // Emptied, a column goes, and the last one left is no column at all.
    assert!(page.move_blocks(&ids(&["block-15"]), &Drop::After("block-7".into())));
    assert!(kinds(page.blocks()).starts_with("cols(col(block-1) col(block-2 block-8)) block-7("));
    assert!(page.move_blocks(&ids(&["block-1"]), &Drop::Inside("block-9".into())));
    assert!(kinds(page.blocks()).starts_with("block-2 block-8 block-7("));
    assert!(kinds(page.blocks()).contains("block-9(block-1)"), "{}", kinds(page.blocks()));
    done("columns-out", &page);
}

#[test]
fn drags_a_nested_block_beside_its_parent() {
    let mut page = rich();
    // With its parent also selected, it just goes along.
    let both = ["block-7".into(), "block-3".into()];
    assert!(page.move_blocks(&both, &Drop::After("block-8".into())));
    assert!(kinds(page.blocks()).contains("block-8 block-7(block-3 block-5(block-4) block-6)"));
    assert!(!page.move_blocks(&["block-7".into()], &Drop::Before("block-4".into())));
    // The only thing nested in a block, dragged out to that block's side.
    assert!(page.move_blocks(&["block-4".into()], &Drop::RightOf("block-5".into())));
    assert!(kinds(page.blocks()).contains("cols(col(block-5) col(block-4))"));
    done("nested-out", &page);
}

#[test]
fn duplicates_with_new_ids() {
    let mut page = rich();
    let copies = page.duplicate(&["block-7".into(), TABLE.into()]);
    let (list, table) = (page.block(&copies[0]).unwrap(), page.block(&copies[1]).unwrap());
    assert_eq!(list.children.len(), 3);
    assert_ne!(list.children[0].id.as_ref(), "block-3");
    assert_eq!(table.table.as_ref().unwrap().rows.len(), 2);
    assert_ne!(table.table.as_ref().unwrap().rows[0][0].id, cell(&page, 0, 0));
    done("duplicate", &page);
}

#[test]
fn copies_through_json() {
    let mut page = rich();
    let blocks = blocks_from_json(&blocks_to_json(page.blocks()));
    let new: Vec<NewBlock> = blocks.iter().map(|block| block.as_ref().into()).collect();
    let before = page.blocks().len();
    page.insert_after(Some("block-15"), &new);
    let strip = |blocks: &[std::sync::Arc<Block>]| {
        let outline = common::outline(blocks);
        let line = |line: &str| {
            let (kind, rest) = line.split_once('#').unwrap();
            format!("{kind} {}", rest.split_once(' ').map_or("", |(_, text)| text))
        };
        outline.lines().map(line).collect::<Vec<_>>()
    };
    let (old, new) = page.blocks().split_at(before);
    assert_eq!(strip(old), strip(new));
    done("copied", &page);
}

#[test]
fn builds_what_the_slash_menu_inserts() {
    let mut page = rich();
    let column = || NewBlock::new(Kind::Column).children(vec![NewBlock::paragraph("")]);
    let rows = vec![vec![String::new(); 3]; 3];
    let ids = page.insert_after(
        Some("block-1"),
        &[
            NewBlock::new(Kind::ColumnList).children(vec![column(), column(), column()]),
            NewBlock::table(&rows, 1),
            NewBlock::new(Kind::Callout)
                .prop("icon", "💡")
                .children(vec![NewBlock::paragraph("in")]),
        ],
    );
    assert_eq!(page.block(&ids[0]).unwrap().children.len(), 3);
    assert_eq!(page.block(&ids[1]).unwrap().table.as_ref().unwrap().header_rows, 1);
    assert_eq!(page.block(&ids[2]).unwrap().children[0].text.text.as_ref(), "in");
    done("slash", &page);
}

fn mention(label: &str) -> Props {
    let mut props = Props::default();
    for (name, value) in [("kind", "user"), ("id", "u1"), ("label", label), ("date", "")] {
        props.0.insert(name.into(), json!(value));
    }
    props
}

#[test]
fn mentions_and_equations_in_a_line() {
    let mut page = rich();
    assert_eq!(page.insert_atom("block-15", 1, "mention", &mention("Ada")), Some(4));
    assert_eq!(text(&page, "block-15"), "E@Adand");
    page.insert_text("block-15", 5, " ", None);
    let mut latex = Props::default();
    latex.0.insert("latex".into(), json!("x^2"));
    assert_eq!(page.insert_atom("block-15", 0, "inlineEquation", &latex), Some(3));
    assert_eq!(text(&page, "block-15"), "x^2E@Ada nd");
    page.set_atom("block-15", 1, &[("latex", json!("y"))]);
    let line = page.block("block-15").unwrap().text.clone();
    assert_eq!(line.readable(0..line.len()), "$y$E@Ada nd");
    // In the middle of a styled run, and in a cell.
    let at = text(&page, "block-2").find("rld").unwrap();
    page.insert_atom("block-2", at, "mention", &mention("Bo"));
    let cell = cell(&page, 1, 0);
    page.insert_atom(&cell, 1, "mention", &mention("Cy"));
    assert_eq!(text(&page, &cell), "1@Cy");
    done("atoms", &page);
    // Taking one out joins the text around it back up.
    page.delete_range("block-2", at..at + 3);
    assert_eq!(page.block("block-2").unwrap().text.segments.len(), 3);
    done("atoms-out", &page);
}

#[test]
fn carets_cross_between_copies() {
    let mut page = rich();
    let other = rich();
    page.insert_atom("block-15", 0, "mention", &mention("Ada"));
    let blank = page.insert_after(Some("block-15"), &[NewBlock::paragraph("")]).remove(0);
    let mut copy = PageDoc::from_state(&page.state()).unwrap();
    for (block, offset) in [("block-2", 0), ("block-2", 9), ("block-15", 7), (&*blank, 0)] {
        let cursor = page.cursor(block, offset).unwrap();
        assert_eq!(copy.cursor_at(&cursor), Some((block.into(), offset)), "{cursor}");
    }
    // Text someone types before a caret pushes it along.
    let cursor = page.cursor("block-2", 9).unwrap();
    copy.insert_text("block-2", 0, "abc", None);
    assert_eq!(copy.cursor_at(&cursor), Some(("block-2".into(), 12)));
    assert_eq!(other.cursor_at(&page.cursor(&blank, 0).unwrap()), None);
}

#[test]
fn only_what_changed_is_read_again() {
    let (mut a, mut b) = (rich(), rich());
    a.take_outgoing();
    a.insert_text("block-4", 0, "x", None);
    a.insert_text(&cell(&a, 0, 0), 0, "y", None);
    let before = b.blocks().to_vec();
    for frame in a.take_outgoing() {
        b.receive(&frame);
    }
    assert_eq!(text(&b, "block-4"), "xDeep");
    assert_eq!(grid(&b), "#yA|#B\n1|two⏎lines");
    let same = |id: &str| {
        let at = before.iter().position(|block| block.id.as_ref() == id).unwrap();
        std::sync::Arc::ptr_eq(&before[at], &b.blocks()[at])
    };
    assert!(same("block-2") && same("block-15") && !same("block-7") && !same(TABLE));
}
