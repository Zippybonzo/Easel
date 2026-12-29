//! Tables. Cells can span rows and columns, so everything here goes through a [`Grid`], which
//! knows what cell is at each place.

use crate::block::{Block, BlockId, Kind, Props};
use crate::page::PageDoc;
use crate::read::{elements, tag_of};
use crate::write::{Node, any, position};
use serde_json::{Value, json};
use std::sync::Arc;
use yrs::{Any, ReadTxn, TransactionMut, Xml, XmlElementRef, XmlFragment, XmlOut};

const ROW: &str = "tableRow";
const CELL: &str = "tableCell";
const HEADER: &str = "tableHeader";
pub(crate) const CELL_LINE: &str = "tableParagraph";

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Table {
    /// Each row's cells, which are blocks of text of kind `tableCell` or `tableHeader`. One that
    /// spans rows is only in the first of them.
    pub rows: Vec<Vec<Arc<Block>>>,
    pub widths: Vec<Option<f32>>,
    pub header_rows: usize,
    pub header_cols: usize,
}

/// A block of cells: rows `top..bottom`, columns `left..right`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub top: usize,
    pub left: usize,
    pub bottom: usize,
    pub right: usize,
}

impl Rect {
    pub fn contains(&self, row: usize, column: usize) -> bool {
        (self.top..self.bottom).contains(&row) && (self.left..self.right).contains(&column)
    }

    fn union(&self, other: &Rect) -> Rect {
        Rect {
            top: self.top.min(other.top),
            left: self.left.min(other.left),
            bottom: self.bottom.max(other.bottom),
            right: self.right.max(other.right),
        }
    }

    fn overlaps(&self, other: &Rect) -> bool {
        self.top < other.bottom
            && other.top < self.bottom
            && self.left < other.right
            && other.left < self.right
    }
}

/// Which cell is at each place of a table.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Grid {
    pub rows: usize,
    pub columns: usize,
    /// Every cell's row, place in that row's list, and the area it covers.
    pub cells: Vec<(usize, usize, Rect)>,
    at: Vec<Option<usize>>,
}

impl Grid {
    fn new(spans: &[Vec<(usize, usize)>]) -> Self {
        let rows = spans.len();
        let columns = spans.first().map_or(0, |row| row.iter().map(|(across, _)| across).sum());
        let mut grid = Self { rows, columns, cells: Vec::new(), at: vec![None; rows * columns] };
        for (r, row) in spans.iter().enumerate() {
            let mut column = 0;
            for (i, (across, down)) in row.iter().enumerate() {
                while column < columns && grid.at[r * columns + column].is_some() {
                    column += 1;
                }
                let area = Rect {
                    top: r,
                    left: column.min(columns),
                    bottom: (r + down).min(rows),
                    right: (column + across).min(columns),
                };
                for y in area.top..area.bottom {
                    for x in area.left..area.right {
                        grid.at[y * columns + x].get_or_insert(grid.cells.len());
                    }
                }
                grid.cells.push((r, i, area));
                column = area.right;
            }
        }
        grid
    }

    /// The cell covering a place: its row, its place in the row's list and its area.
    pub fn at(&self, row: usize, column: usize) -> Option<(usize, usize, Rect)> {
        if column >= self.columns {
            return None;
        }
        self.at.get(row * self.columns + column).copied().flatten().map(|i| self.cells[i])
    }

    /// Where in a row's list of cells one starting at `column` goes.
    fn slot(&self, row: usize, column: usize) -> usize {
        self.cells.iter().filter(|(r, _, area)| *r == row && area.left < column).count()
    }

    /// Grows an area until no cell is half in it.
    pub fn whole(&self, mut area: Rect) -> Rect {
        loop {
            let grown = (self.cells.iter())
                .filter(|(.., cell)| cell.overlaps(&area))
                .fold(area, |area, (.., cell)| area.union(cell));
            if grown == area {
                return area;
            }
            area = grown;
        }
    }
}

impl Props {
    pub(crate) fn span(&self, name: &str) -> usize {
        self.number(name).map_or(1, |n| n.clamp(1., 1000.) as usize)
    }
}

impl Table {
    pub fn grid(&self) -> Grid {
        let spans = |row: &Vec<Arc<Block>>| {
            row.iter().map(|c| (c.props.span("colspan"), c.props.span("rowspan"))).collect()
        };
        Grid::new(&self.rows.iter().map(spans).collect::<Vec<_>>())
    }

    pub fn cell(&self, row: usize, column: usize) -> Option<&Arc<Block>> {
        let (row, i, _) = self.grid().at(row, column)?;
        self.rows.get(row)?.get(i)
    }

    /// The area a cell covers.
    pub fn place(&self, id: &str) -> Option<Rect> {
        let (row, i) = self.rows.iter().enumerate().find_map(|(r, row)| {
            Some((r, row.iter().position(|cell| cell.id.as_ref() == id)?))
        })?;
        (self.grid().cells.iter()).find(|(r, c, _)| (*r, *c) == (row, i)).map(|(.., area)| *area)
    }

    pub fn cells(&self) -> impl DoubleEndedIterator<Item = &Arc<Block>> {
        self.rows.iter().flatten()
    }

    /// Header rows and columns aren't stored as such, only which cells are headers.
    pub(crate) fn count_headers(&mut self) {
        let header = |cell: &Arc<Block>| cell.kind == Kind::TableHeader;
        self.header_rows =
            self.rows.iter().take_while(|row| !row.is_empty() && row.iter().all(header)).count();
        let columns = self.rows.first().map_or(0, Vec::len);
        self.header_cols = (0..columns)
            .take_while(|&i| self.rows.iter().all(|row| row.get(i).is_some_and(header)))
            .count();
        if self.header_rows == self.rows.len() && self.header_cols == columns {
            self.header_cols = 0;
        }
    }
}

pub(crate) fn new_cell(header: bool, children: Vec<Node>) -> Node {
    Node::element(if header { HEADER } else { CELL }, vec![Node::element(CELL_LINE, children)])
        .with("colspan", 1.0.into())
        .with("rowspan", 1.0.into())
        .with("backgroundColor", "default".into())
        .with("textColor", "default".into())
        .with("textAlignment", "left".into())
}

/// A table as it was before an edit to its shape, over the elements to change.
struct Shape {
    element: XmlElementRef,
    rows: Vec<(XmlElementRef, Vec<XmlElementRef>)>,
    grid: Grid,
    header_rows: usize,
    header_cols: usize,
}

impl Shape {
    fn cell(&self, row: usize, column: usize) -> Option<(&XmlElementRef, Rect)> {
        let (r, i, area) = self.grid.at(row, column)?;
        Some((self.rows.get(r)?.1.get(i)?, area))
    }
}

fn set_span(txn: &mut TransactionMut, cell: &XmlElementRef, name: &str, span: usize) {
    cell.insert_attribute(txn, name.to_string(), Any::from(span as f64));
}

fn cell_props<T: ReadTxn>(txn: &T, cell: &XmlElementRef) -> Props {
    crate::read::props(txn, cell)
}

/// Column widths are kept on each cell, one for every column it covers.
fn set_width(txn: &mut TransactionMut, cell: &XmlElementRef, widths: Vec<Value>) {
    if widths.iter().all(Value::is_null) {
        cell.remove_attribute(txn, &"colwidth");
    } else {
        // ProseMirror has 0 for a column of a wide cell that has no width of its own.
        let widths = widths.into_iter().map(|w| if w.is_null() { json!(0) } else { w }).collect();
        cell.insert_attribute(txn, "colwidth", any(&Value::Array(widths)));
    }
}

fn widths(props: &Props) -> Vec<Value> {
    let span = props.span("colspan");
    let own = props.0.get("colwidth").and_then(Value::as_array).cloned().unwrap_or_default();
    (0..span)
        .map(|i| match own.get(i) {
            Some(width) if width.as_f64().is_some_and(|w| w > 0.) => width.clone(),
            _ => Value::Null,
        })
        .collect()
}

/// Makes the first `rows` rows and `columns` columns headers, and nothing else.
fn set_headers(txn: &mut TransactionMut, table: &XmlElementRef, rows: usize, columns: usize) {
    let list: Vec<Vec<XmlElementRef>> =
        elements(txn, table).iter().map(|row| elements(txn, row)).collect();
    let spans = |cell: &XmlElementRef| {
        let props = cell_props(txn, cell);
        (props.span("colspan"), props.span("rowspan"))
    };
    let grid = Grid::new(&list.iter().map(|r| r.iter().map(spans).collect()).collect::<Vec<_>>());
    for (r, i, area) in &grid.cells {
        let cell = &list[*r][*i];
        let tag = if area.top < rows || area.left < columns { HEADER } else { CELL };
        if tag_of(cell) == tag {
            continue;
        }
        // An element can't change its name, so another takes its place.
        let Some(Node::Element { attrs, children, .. }) =
            Node::read(txn, &XmlOut::Element(cell.clone()))
        else {
            continue;
        };
        let Some(row) = cell.parent().and_then(XmlOut::into_xml_element) else {
            continue;
        };
        row.remove(txn, *i as u32);
        Node::Element { tag: tag.into(), attrs, children }.insert(txn, &row, *i as u32);
    }
}

impl PageDoc {
    /// Runs a change to a table's shape. Afterwards its headers are the rows and columns
    /// `headers` says, given how many there were.
    fn reshape(
        &mut self,
        id: &str,
        change: impl FnOnce(&mut TransactionMut, &Shape) -> Option<()>,
        headers: impl FnOnce(usize, usize) -> (usize, usize),
    ) -> bool {
        let (Some(element), Some(table)) =
            (self.content(id), self.block(id).and_then(|block| block.table.clone()))
        else {
            return false;
        };
        let done = self.edit(|txn| {
            let rows = elements(txn, &element);
            let rows = rows.into_iter().map(|row| (row.clone(), elements(txn, &row))).collect();
            let shape = Shape {
                element,
                rows,
                grid: table.grid(),
                header_rows: table.header_rows,
                header_cols: table.header_cols,
            };
            change(txn, &shape)?;
            let (rows, columns) = headers(shape.header_rows, shape.header_cols);
            set_headers(txn, &shape.element, rows, columns);
            Some(())
        });
        self.refresh();
        done.is_some()
    }

    /// Adds an empty row, which ends up being row `at`.
    pub fn insert_row(&mut self, id: &str, at: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let grid = &shape.grid;
                let at = at.min(grid.rows);
                let mut cells = Vec::new();
                let mut column = 0;
                while column < grid.columns {
                    let spanning = shape.cell(at, column).filter(|(_, area)| area.top < at);
                    if let Some((cell, area)) = spanning {
                        set_span(txn, cell, "rowspan", area.bottom - area.top + 1);
                        column = area.right;
                        continue;
                    }
                    let mut cell = new_cell(false, Vec::new());
                    // Its columns are as wide as they were.
                    if let Some((beside, area)) = shape.cell(at.saturating_sub(1), column) {
                        let width = widths(&cell_props(txn, beside))
                            .get(column - area.left)
                            .cloned()
                            .unwrap_or_default();
                        if !width.is_null() {
                            cell = cell.with("colwidth", any(&json!([width])));
                        }
                    }
                    cells.push(cell);
                    column += 1;
                }
                Node::element(ROW, cells).insert(txn, &shape.element, at as u32);
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Adds an empty column, which ends up being column `at`.
    pub fn insert_column(&mut self, id: &str, at: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let grid = &shape.grid;
                let at = at.min(grid.columns);
                let mut row = 0;
                while row < grid.rows {
                    let spanning = shape.cell(row, at).filter(|(_, area)| area.left < at);
                    if let Some((cell, area)) = spanning {
                        let mut widths = widths(&cell_props(txn, cell));
                        widths.insert(at - area.left, Value::Null);
                        set_span(txn, cell, "colspan", widths.len());
                        set_width(txn, cell, widths);
                        row = area.bottom;
                        continue;
                    }
                    let slot = grid.slot(row, at);
                    new_cell(false, Vec::new()).insert(txn, &shape.rows[row].0, slot as u32);
                    row += 1;
                }
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Removes a row. The last one stays.
    pub fn remove_row(&mut self, id: &str, at: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let grid = &shape.grid;
                if grid.rows < 2 || at >= grid.rows {
                    return None;
                }
                let mut column = 0;
                let mut moved = 0;
                while column < grid.columns {
                    let (cell, area) = shape.cell(at, column)?;
                    column = area.right;
                    if area.bottom - area.top < 2 {
                        continue;
                    }
                    if area.top < at {
                        set_span(txn, cell, "rowspan", area.bottom - area.top - 1);
                        continue;
                    }
                    // It starts here and goes on below: that's where it starts now.
                    let node = Node::read(txn, &XmlOut::Element(cell.clone()))?
                        .with("rowspan", ((area.bottom - area.top - 1) as f64).into());
                    let slot = grid.slot(at + 1, area.left) + moved;
                    node.insert(txn, &shape.rows[at + 1].0, slot as u32);
                    moved += 1;
                }
                let place = position(txn, &shape.element, &shape.rows[at].0)?;
                shape.element.remove(txn, place);
                Some(())
            },
            |rows, columns| (if at < rows { rows - 1 } else { rows }, columns),
        )
    }

    /// Removes a column. The last one stays.
    pub fn remove_column(&mut self, id: &str, at: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let grid = &shape.grid;
                if grid.columns < 2 || at >= grid.columns {
                    return None;
                }
                let mut row = 0;
                while row < grid.rows {
                    let (cell, area) = shape.cell(row, at)?;
                    row = area.bottom;
                    if area.right - area.left > 1 {
                        let mut widths = widths(&cell_props(txn, cell));
                        widths.remove(at - area.left);
                        set_span(txn, cell, "colspan", widths.len());
                        set_width(txn, cell, widths);
                    } else {
                        let place = position(txn, &shape.rows[area.top].0, cell)?;
                        shape.rows[area.top].0.remove(txn, place);
                    }
                }
                Some(())
            },
            |rows, columns| (rows, if at < columns { columns - 1 } else { columns }),
        )
    }

    /// Moves a row to be row `to`. Not possible through a cell that spans rows.
    pub fn move_row(&mut self, id: &str, from: usize, to: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let tall = shape.grid.cells.iter().any(|(.., area)| area.bottom - area.top > 1);
                if tall || from == to || from.max(to) >= shape.grid.rows {
                    return None;
                }
                let node = Node::read(txn, &XmlOut::Element(shape.rows[from].0.clone()))?;
                shape.element.remove(txn, from as u32);
                node.insert(txn, &shape.element, to as u32);
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Moves a column to be column `to`. Not possible through a cell that spans columns.
    pub fn move_column(&mut self, id: &str, from: usize, to: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let merged = (shape.grid.cells.iter())
                    .any(|(.., a)| a.right - a.left > 1 || a.bottom - a.top > 1);
                if merged || from == to || from.max(to) >= shape.grid.columns {
                    return None;
                }
                for (row, cells) in &shape.rows {
                    let node = Node::read(txn, &XmlOut::Element(cells.get(from)?.clone()))?;
                    row.remove(txn, from as u32);
                    node.insert(txn, row, to as u32);
                }
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    pub fn set_table_headers(&mut self, id: &str, rows: usize, columns: usize) -> bool {
        self.reshape(id, |_, _| Some(()), |_, _| (rows, columns))
    }

    /// `None` lets a column take its usual width.
    pub fn set_column_width(&mut self, id: &str, column: usize, width: Option<f32>) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let mut row = 0;
                while row < shape.grid.rows {
                    let (cell, area) = shape.cell(row, column)?;
                    row = area.bottom;
                    let mut widths = widths(&cell_props(txn, cell));
                    widths[column - area.left] = width.map_or(Value::Null, |w| json!(w.round()));
                    set_width(txn, cell, widths);
                }
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Joins an area of cells into one holding all their text, a line each.
    pub fn merge_cells(&mut self, id: &str, area: Rect) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let area = shape.grid.whole(area);
                let inside: Vec<_> = (shape.grid.cells.iter())
                    .filter(|(.., cell)| area.contains(cell.top, cell.left))
                    .collect();
                let (&(r, i, _), rest) = inside.split_first()?;
                if rest.is_empty() {
                    return None;
                }
                let into = &shape.rows[*r].1[*i];
                let mut lines: Vec<Vec<Node>> = Vec::new();
                for (r, i, _) in &inside {
                    for line in elements(txn, &shape.rows[*r].1[*i]) {
                        let nodes: Vec<_> =
                            line.children(txn).filter_map(|c| Node::read(txn, &c)).collect();
                        if !nodes.is_empty() {
                            lines.push(nodes);
                        }
                    }
                }
                let mut all = Vec::new();
                for (i, line) in lines.into_iter().enumerate() {
                    if i > 0 {
                        all.push(Node::element(crate::read::HARD_BREAK, Vec::new()));
                    }
                    all.extend(line);
                }
                let mut wide = Vec::new();
                for column in area.left..area.right {
                    let (cell, own) = shape.cell(area.top, column)?;
                    wide.extend(
                        widths(&cell_props(txn, cell)).get(column - own.left).cloned(),
                    );
                }
                let count = into.len(txn);
                into.remove_range(txn, 0, count);
                Node::element(CELL_LINE, all).insert(txn, into, 0);
                set_span(txn, into, "colspan", area.right - area.left);
                set_span(txn, into, "rowspan", area.bottom - area.top);
                set_width(txn, into, wide);
                for (r, i, _) in rest {
                    let place = position(txn, &shape.rows[*r].0, &shape.rows[*r].1[*i])?;
                    shape.rows[*r].0.remove(txn, place);
                }
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Splits a cell that spans several places back into one for each.
    pub fn split_cell(&mut self, id: &str, row: usize, column: usize) -> bool {
        self.reshape(
            id,
            |txn, shape| {
                let (cell, area) = shape.cell(row, column)?;
                if area.right - area.left < 2 && area.bottom - area.top < 2 {
                    return None;
                }
                let own = widths(&cell_props(txn, cell));
                for y in area.top..area.bottom {
                    let slot = shape.grid.slot(y, area.left);
                    let first = usize::from(y == area.top);
                    for x in area.left + first..area.right {
                        let mut new = new_cell(false, Vec::new());
                        let width = own.get(x - area.left).cloned().unwrap_or_default();
                        if !width.is_null() {
                            new = new.with("colwidth", any(&json!([width])));
                        }
                        new.insert(txn, &shape.rows[y].0, (slot + x - area.left) as u32);
                    }
                }
                set_span(txn, cell, "colspan", 1);
                set_span(txn, cell, "rowspan", 1);
                set_width(txn, cell, own.into_iter().take(1).collect());
                Some(())
            },
            |rows, columns| (rows, columns),
        )
    }

    /// Sets an attribute (`backgroundColor`, `textColor`, `textAlignment`) on several cells.
    pub fn set_cells(&mut self, cells: &[BlockId], name: &str, value: &str) {
        let cells: Vec<_> = cells.iter().filter_map(|id| self.container(id)).collect();
        self.edit(|txn| {
            for cell in &cells {
                cell.insert_attribute(txn, name.to_string(), Any::from(value));
            }
        });
        self.refresh();
    }

    pub fn clear_cells(&mut self, cells: &[BlockId]) {
        let cells: Vec<_> = cells.iter().filter_map(|id| self.container(id)).collect();
        self.edit(|txn| {
            for cell in &cells {
                let lines = elements(txn, cell);
                if let [line] = lines.as_slice() {
                    let len = line.len(txn);
                    if len > 0 {
                        line.remove_range(txn, 0, len);
                    }
                    continue;
                }
                let count = cell.len(txn);
                cell.remove_range(txn, 0, count);
                Node::element(CELL_LINE, Vec::new()).insert(txn, cell, 0);
            }
        });
        self.refresh();
    }
}
