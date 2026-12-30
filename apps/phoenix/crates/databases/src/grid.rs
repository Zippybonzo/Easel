//! What a table remembers while it's on screen, and where everything in it is: which cell is
//! picked, which rows are ticked, how wide the columns are. [`crate::table`] draws it.

use crate::data::Data;
use crate::kind::kind_of;
use crate::tiles::Offsets;
use gpui_kit::base::input::TextareaState;
use gpui_kit::{Entity, Pixels, Point, Subscription, Task, point, px};
use phoenix_model::database::{Id, Property, Row, Rows, View};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ops::RangeInclusive;
use std::rc::Rc;
use std::sync::Arc;

pub const GUTTER: f32 = 64.;
pub const HEADER: f32 = 34.;
pub const GROUP: f32 = 42.;
/// The "New" row and the totals.
pub const ACTION: f32 = 33.;
pub const ADD: f32 = 40.;
pub const NARROWEST: f32 = 80.;
const WIDEST: f32 = 1200.;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Line {
    /// A group's heading. The second is a group within it.
    Group(usize, Option<usize>),
    /// A row of a section.
    Row(usize, usize),
    New(usize),
    /// More rows are on their way.
    More,
    /// Nothing here yet, or nothing that matches.
    Nothing,
    Totals,
}

/// A run of rows: all of them, or a group's.
#[derive(Clone, Debug)]
pub struct Section {
    pub key: Arc<str>,
    pub group: Option<usize>,
    pub sub: Option<usize>,
    /// The line its first row is on.
    pub first: usize,
    pub count: usize,
}

impl Section {
    pub fn rows<'a>(&self, rows: &'a Rows) -> &'a [Row] {
        match self.group.and_then(|ix| rows.groups.as_ref()?.get(ix)) {
            Some(group) => match self.sub.and_then(|ix| group.sub_groups.get(ix)) {
                Some(sub) => &sub.rows,
                None => &group.rows,
            },
            None => &rows.rows,
        }
    }

    /// The group a row added here goes into.
    pub fn group_key(&self, rows: &Rows) -> Option<Arc<str>> {
        Some(rows.groups.as_ref()?.get(self.group?)?.key.clone())
    }
}

#[derive(Default)]
pub struct Lines {
    pub lines: Vec<Line>,
    pub sections: Vec<Section>,
    pub offsets: Offsets,
}

impl Lines {
    pub fn section(&self, key: &str) -> Option<usize> {
        self.sections.iter().position(|section| section.key.as_ref() == key)
    }
}

#[derive(Clone, Debug)]
pub struct Column {
    pub property: Property,
    pub x: f32,
    pub width: f32,
    pub wrap: bool,
}

/// The columns, the first `frozen` of which stay put.
#[derive(Default)]
pub struct Columns {
    pub list: Vec<Column>,
    pub offsets: Offsets,
    pub frozen: usize,
}

impl Columns {
    pub fn total(&self) -> f32 {
        self.offsets.total()
    }

    pub fn frozen_width(&self) -> f32 {
        self.offsets.start(self.frozen)
    }

    pub fn position(&self, id: &str) -> Option<usize> {
        self.list.iter().position(|column| column.property.id.as_ref() == id)
    }
}

/// A cell, by what it's of rather than where it is, so it stays picked as rows come and go.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct At {
    pub section: Arc<str>,
    pub row: Id,
    pub column: Id,
}

/// A cell by where it is now: section, row in it, column.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Spotted {
    pub section: usize,
    pub row: usize,
    pub column: usize,
}

/// A rectangle of cells in one section.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Area {
    pub section: usize,
    pub rows: RangeInclusive<usize>,
    pub columns: RangeInclusive<usize>,
}

impl Area {
    pub fn is_one(&self) -> bool {
        self.rows.start() == self.rows.end() && self.columns.start() == self.columns.end()
    }

    pub fn has(&self, at: Spotted) -> bool {
        at.section == self.section
            && self.rows.contains(&at.row)
            && self.columns.contains(&at.column)
    }
}

pub struct Editing {
    pub at: At,
    pub state: Entity<TextareaState>,
    pub _subscription: Subscription,
}

/// What a press landed on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hit {
    Cell(Spotted),
    Line(usize),
    Nothing,
}

#[derive(Default)]
pub struct Grid {
    pub lines: Rc<Lines>,
    pub columns: Rc<Columns>,
    made_for: Option<(u64, Id, bool)>,
    /// The picked cell, and the far corner when it's a range.
    pub anchor: Option<At>,
    pub focus: Option<At>,
    pub ticked: HashSet<Id>,
    /// Every row top to bottom, in the views that don't lay lines out.
    pub order: Vec<Id>,
    /// Where Shift ticks from.
    pub last_ticked: Option<Id>,
    /// The line under the pointer.
    pub hovered: Option<usize>,
    pub editing: Option<Editing>,
    /// Pressed on a cell that will open for editing if it's let go there.
    pub will_edit: bool,
    pub selecting: bool,
    /// A width being dragged, before it's saved.
    pub sizing: Option<(Id, f32)>,
    pub sizing_from: Option<Pixels>,
    /// Where a dragged column or row would go.
    pub column_to: Option<usize>,
    pub row_to: Option<usize>,
    /// Where the cells' own corner is in the window, and how far they're scrolled.
    pub origin: Point<Pixels>,
    pub across: f32,
    pub seen_width: f32,
    /// How tall wrapped cells came out, so they're only measured once.
    heights: RefCell<HashMap<(Id, Id), (Rc<crate::value::Shown>, f32, f32)>>,
    pub more: Option<Task<()>>,
}

/// The order a table's cells move in, for the keyboard.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Up,
    Down,
    Left,
    Right,
    Next,
    Back,
    Start,
    End,
}

pub fn row_height(view: &View) -> f32 {
    match view.text("rowHeight") {
        Some("medium") => 44.,
        Some("large") => 60.,
        _ => 33.,
    }
}

pub fn wraps(view: &View, property: &Property) -> bool {
    let own = view.options.get("wrapColumns").and_then(|w| w.get(&*property.id));
    own.and_then(serde_json::Value::as_bool).unwrap_or_else(|| {
        view.flag("wrap").unwrap_or(false)
            || property.config.get("multiline").and_then(serde_json::Value::as_bool) == Some(true)
    })
}

impl Grid {
    /// Nothing picked, ticked or measured, for when another view opens.
    pub fn forget(&mut self) {
        let across = std::mem::take(self);
        self.origin = across.origin;
    }

    pub fn layout_columns(&mut self, data: &Data, room: f32) {
        let Some(view) = data.view() else {
            return;
        };
        let widths = view.options.get("columnWidths");
        let columns: Vec<Column> = data
            .columns()
            .into_iter()
            .map(|property| {
                let usual = if &*property.kind == "title" { 280. } else { 180. };
                let saved = widths.and_then(|w| w.get(&*property.id)).and_then(|w| w.as_f64());
                let mut width = saved.map(|w| w as f32).or(property.width).unwrap_or(usual);
                if let Some((id, sizing)) = &self.sizing
                    && *id == property.id
                {
                    width = *sizing;
                }
                let width = width.clamp(NARROWEST, WIDEST).round();
                Column { property: property.clone(), x: 0., width, wrap: wraps(view, property) }
            })
            .collect();
        let offsets = Offsets::new(columns.iter().map(|column| column.width));
        let up_to = view
            .text("frozenPropertyId")
            .and_then(|id| columns.iter().position(|c| &*c.property.id == id));
        // Frozen columns never take more than half of what's seen, or nothing else would be.
        let frozen = up_to.map_or(0, |last| {
            (0..=last).take_while(|ix| offsets.start(ix + 1) <= room / 2.).count()
        });
        let list = columns
            .into_iter()
            .enumerate()
            .map(|(ix, column)| Column { x: offsets.start(ix), ..column })
            .collect();
        self.columns = Rc::new(Columns { list, offsets, frozen });
    }

    /// Works out the lines again if anything about them could have changed.
    pub fn layout_lines(
        &mut self,
        data: &Data,
        measure: impl Fn(&crate::value::Shown, &Property, f32) -> f32,
    ) {
        let (Some(view), Some(rows)) = (data.view(), &data.rows) else {
            return;
        };
        let any_wrap = self.columns.list.iter().any(|column| column.wrap);
        let made_for = (data.revision, view.id.clone(), any_wrap);
        // Widths change the height of wrapped rows without the data changing.
        if self.made_for.as_ref() == Some(&made_for) && !any_wrap {
            return;
        }
        let plain = row_height(view);
        let tall = |row: &Row| -> f32 {
            if !any_wrap {
                return plain;
            }
            let mut heights = self.heights.borrow_mut();
            let wrapped = self.columns.list.iter().filter(|column| column.wrap).map(|column| {
                let shown = data.cell(row, &column.property);
                let key = (row.id.clone(), column.property.id.clone());
                if let Some((was, width, height)) = heights.get(&key)
                    && Rc::ptr_eq(was, &shown)
                    && *width == column.width
                {
                    return *height;
                }
                let height = measure(&shown, &column.property, column.width - 17.) + 13.;
                heights.insert(key, (shown, column.width, height));
                height
            });
            wrapped.fold(plain, f32::max)
        };
        let made = lay_out(view, rows, data.can_edit(), tall);
        self.lines = Rc::new(made);
        self.made_for = Some(made_for);
    }

    pub fn find(&self, at: &At, rows: &Rows) -> Option<Spotted> {
        let section = self.lines.section(&at.section)?;
        let row = self.lines.sections[section].rows(rows).iter().position(|r| r.id == at.row)?;
        let column = self.columns.position(&at.column)?;
        (row < self.lines.sections[section].count).then_some(Spotted { section, row, column })
    }

    pub fn name(&self, at: Spotted, rows: &Rows) -> Option<At> {
        let section = self.lines.sections.get(at.section)?;
        Some(At {
            section: section.key.clone(),
            row: section.rows(rows).get(at.row)?.id.clone(),
            column: self.columns.list.get(at.column)?.property.id.clone(),
        })
    }

    pub fn area(&self, rows: &Rows) -> Option<Area> {
        let from = self.find(self.anchor.as_ref()?, rows)?;
        let to = self.focus.as_ref().and_then(|at| self.find(at, rows)).unwrap_or(from);
        let to = if to.section == from.section { to } else { from };
        Some(Area {
            section: from.section,
            rows: from.row.min(to.row)..=from.row.max(to.row),
            columns: from.column.min(to.column)..=from.column.max(to.column),
        })
    }

    pub fn pick(&mut self, at: Option<At>) {
        self.focus.clone_from(&at);
        self.anchor = at;
    }

    /// Where a cell is, measured from the cells' own corner.
    pub fn place(&self, at: Spotted) -> (f32, f32, f32, f32) {
        let line = self.lines.sections[at.section].first + at.row;
        let column = &self.columns.list[at.column];
        let x = if at.column < self.columns.frozen { column.x + self.across } else { column.x };
        (x, HEADER + self.lines.offsets.start(line), column.width, self.lines.offsets.size(line))
    }

    /// A place in the window, measured from the cells' corner and with frozen columns allowed for.
    fn within(&self, at: Point<Pixels>) -> (f32, f32) {
        let corner = at - self.origin;
        let (x, y) = (f32::from(corner.x), f32::from(corner.y));
        let from_edge = x - self.across;
        (if from_edge < self.columns.frozen_width() { from_edge } else { x }, y)
    }

    pub fn line_at(&self, at: Point<Pixels>) -> Option<usize> {
        let y = self.within(at).1 - HEADER;
        (y >= 0. && y < self.lines.offsets.total()).then(|| self.lines.offsets.at(y))
    }

    pub fn hit(&self, at: Point<Pixels>) -> Hit {
        let Some(line) = self.line_at(at) else {
            return Hit::Nothing;
        };
        let x = self.within(at).0;
        let inside =
            f32::from((at - self.origin).x) - self.across >= 0. && x < self.columns.total();
        match self.lines.lines[line] {
            Line::Row(section, row) if inside => {
                Hit::Cell(Spotted { section, row, column: self.columns.offsets.at(x) })
            }
            _ => Hit::Line(line),
        }
    }

    /// The gap between columns nearest to a place, for dropping one there.
    pub fn gap_at(&self, at: Point<Pixels>) -> usize {
        let x = self.within(at).0;
        (0..self.columns.list.len())
            .filter(|ix| self.columns.offsets.start(*ix) + self.columns.offsets.size(*ix) / 2. < x)
            .count()
    }

    /// The line a dragged row would go above.
    pub fn drop_line(&self, at: Point<Pixels>) -> Option<usize> {
        let y = self.within(at).1 - HEADER;
        let offsets = &self.lines.offsets;
        let near = offsets.at(y.clamp(0., (offsets.total() - 1.).max(0.)));
        let below = y > offsets.start(near) + offsets.size(near) / 2.;
        match self.lines.lines.get(near)? {
            Line::Row(..) => Some(near + usize::from(below)),
            Line::Group(..) => Some(near + 1),
            Line::New(_) => Some(near),
            _ => None,
        }
    }

    /// The section and place in it that a line stands for, counting the end of a section as in it.
    pub fn place_in(&self, line: usize) -> Option<(usize, usize)> {
        self.lines
            .sections
            .iter()
            .enumerate()
            .find(|(_, section)| (section.first..=section.first + section.count).contains(&line))
            .map(|(ix, section)| (ix, line - section.first))
    }

    pub fn step(&self, from: Spotted, step: Step, jump: bool) -> Spotted {
        let last_column = self.columns.list.len().saturating_sub(1);
        let count = |section: usize| self.lines.sections[section].count;
        let mut at = from;
        let next_section =
            || (from.section + 1..self.lines.sections.len()).find(|section| count(*section) > 0);
        let last_section = || (0..from.section).rev().find(|section| count(*section) > 0);
        let down = |at: &mut Spotted| {
            if at.row + 1 < count(at.section) {
                at.row += 1;
                return true;
            }
            next_section().inspect(|section| (at.section, at.row) = (*section, 0)).is_some()
        };
        let up = |at: &mut Spotted| {
            if at.row > 0 {
                at.row -= 1;
                return true;
            }
            last_section()
                .inspect(|section| (at.section, at.row) = (*section, count(*section) - 1))
                .is_some()
        };
        match step {
            Step::Up if jump => at.row = 0,
            Step::Down if jump => at.row = count(at.section).saturating_sub(1),
            Step::Up => drop(up(&mut at)),
            Step::Down => drop(down(&mut at)),
            Step::Left => at.column = if jump { 0 } else { at.column.saturating_sub(1) },
            Step::Right => {
                at.column = if jump { last_column } else { (at.column + 1).min(last_column) };
            }
            Step::Start => at.column = 0,
            Step::End => at.column = last_column,
            Step::Next if at.column < last_column => at.column += 1,
            Step::Next => {
                if down(&mut at) {
                    at.column = 0;
                }
            }
            Step::Back if at.column > 0 => at.column -= 1,
            Step::Back => {
                if up(&mut at) {
                    at.column = last_column;
                }
            }
        }
        at
    }

    /// Every row's id, top to bottom, once each.
    pub fn row_ids(&self, rows: &Rows) -> Vec<Id> {
        if !self.order.is_empty() {
            return self.order.clone();
        }
        let mut seen = HashSet::new();
        let each = self.lines.sections.iter().flat_map(|section| {
            section.rows(rows).iter().take(section.count).map(|row| row.id.clone())
        });
        each.filter(|id| seen.insert(id.clone())).collect()
    }

    /// Ticks or unticks a row; with Shift, everything from the last one ticked.
    pub fn tick(&mut self, id: &Id, from_last: bool, rows: &Rows) {
        let order = self.row_ids(rows);
        let place = |id: &Id| order.iter().position(|other| other == id);
        let last = self.last_ticked.as_ref().filter(|_| from_last).and_then(place);
        match (last, place(id)) {
            (Some(from), Some(to)) => {
                let on = !self.ticked.contains(id) || !self.ticked.contains(&order[from]);
                for id in &order[from.min(to)..=from.max(to)] {
                    if on {
                        self.ticked.insert(id.clone());
                    } else {
                        self.ticked.remove(id);
                    }
                }
            }
            _ if self.ticked.remove(id) => {}
            _ => drop(self.ticked.insert(id.clone())),
        }
        self.last_ticked = Some(id.clone());
    }

    pub fn corner(&self) -> Point<Pixels> {
        point(self.origin.x + px(self.across), self.origin.y)
    }
}

#[derive(Default)]
struct Making {
    lines: Vec<Line>,
    heights: Vec<f32>,
    sections: Vec<Section>,
}

impl Making {
    fn add(&mut self, line: Line, height: f32) {
        self.lines.push(line);
        self.heights.push(height);
    }

    fn section(
        &mut self,
        key: String,
        (group, sub): (Option<usize>, Option<usize>),
        list: &[Row],
        tall: &impl Fn(&Row) -> f32,
    ) {
        let ix = self.sections.len();
        let first = self.lines.len();
        self.sections.push(Section { key: key.into(), group, sub, first, count: list.len() });
        for (at, row) in list.iter().enumerate() {
            self.add(Line::Row(ix, at), tall(row));
        }
    }

    fn done(self) -> Lines {
        Lines { offsets: Offsets::new(self.heights), lines: self.lines, sections: self.sections }
    }
}

fn lay_out(view: &View, rows: &Rows, can_edit: bool, tall: impl Fn(&Row) -> f32) -> Lines {
    let mut made = Making::default();
    let Some(groups) = &rows.groups else {
        made.section(String::new(), (None, None), &rows.rows, &tall);
        if rows.next_cursor.is_some() {
            made.add(Line::More, ACTION);
        }
        if can_edit {
            made.add(Line::New(0), ACTION);
        }
        if rows.rows.is_empty() {
            made.add(Line::Nothing, 64.);
        } else {
            made.add(Line::Totals, ACTION);
        }
        return made.done();
    };
    let folded = view.group.as_ref().and_then(|group| group.collapsed.as_deref()).unwrap_or(&[]);
    for (ix, group) in groups.iter().enumerate() {
        made.add(Line::Group(ix, None), GROUP);
        if folded.contains(&group.key) {
            continue;
        }
        if group.sub_groups.is_empty() {
            made.section(format!("g:{}", group.key), (Some(ix), None), &group.rows, &tall);
            if can_edit {
                made.add(Line::New(made.sections.len() - 1), ACTION);
            }
        }
        for (sub_ix, sub) in group.sub_groups.iter().enumerate() {
            made.add(Line::Group(ix, Some(sub_ix)), GROUP);
            let key = format!("g:{}/{}", group.key, sub.key);
            made.section(key, (Some(ix), Some(sub_ix)), &sub.rows, &tall);
        }
    }
    if groups.iter().any(|group| group.next_cursor.is_some()) {
        made.add(Line::More, ACTION);
    }
    made.done()
}

/// Types that open their picker on the first press rather than being picked first.
pub fn opens_at_once(kind: &str) -> bool {
    matches!(
        kind,
        "select" | "multi_select" | "status" | "person" | "date" | "relation" | "files" | "place"
    )
}

/// Types a press does something to, rather than opening an editor.
pub fn is_pressed(kind: &str) -> bool {
    matches!(kind, "checkbox" | "button")
}

pub fn is_typed(kind: &str) -> bool {
    matches!(kind, "title" | "text" | "number" | "url" | "email" | "phone")
}

pub fn can_type_into(kind: &str) -> bool {
    is_typed(kind)
        || (!kind_of(kind).computed
            && matches!(kind, "select" | "multi_select" | "status" | "person" | "relation"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use phoenix_model::database::{Grouping, RowGroup};

    fn row(id: &str) -> Row {
        Row { id: id.into(), ..Row::default() }
    }

    fn grid(view: &View, rows: &Rows) -> Grid {
        let columns = ["title", "status"].map(|id| Column {
            property: Property { id: id.into(), kind: id.into(), ..Property::default() },
            x: 0.,
            width: 100.,
            wrap: false,
        });
        Grid {
            lines: Rc::new(lay_out(view, rows, true, |_| 33.)),
            columns: Rc::new(Columns {
                list: columns.to_vec(),
                offsets: Offsets::new([100., 100.]),
                frozen: 0,
            }),
            ..Grid::default()
        }
    }

    fn grouped() -> (View, Rows) {
        let group = |key: &str, rows: &[&str]| RowGroup {
            key: key.into(),
            rows: rows.iter().map(|id| row(id)).collect(),
            ..RowGroup::default()
        };
        let folded = Grouping { collapsed: Some(vec!["b".into()]), ..Grouping::default() };
        let view = View { group: Some(folded), ..View::default() };
        let groups = vec![group("a", &["1", "2"]), group("b", &["3"]), group("c", &["1", "4"])];
        (view, Rows { groups: Some(groups), ..Rows::default() })
    }

    #[test]
    fn folded_groups_keep_only_their_heading() {
        let (view, rows) = grouped();
        let grid = grid(&view, &rows);
        assert_eq!(
            grid.lines.lines,
            [
                Line::Group(0, None),
                Line::Row(0, 0),
                Line::Row(0, 1),
                Line::New(0),
                Line::Group(1, None),
                Line::Group(2, None),
                Line::Row(1, 0),
                Line::Row(1, 1),
                Line::New(1),
            ]
        );
        assert_eq!(grid.lines.sections[1].first, 6);
        assert_eq!(grid.row_ids(&rows).len(), 3);
        assert_eq!(grid.place_in(7), Some((1, 1)));
        assert_eq!(grid.place_in(8), Some((1, 2)));
    }

    #[test]
    fn moves_between_groups_and_wraps_at_the_ends() {
        let (view, rows) = grouped();
        let grid = grid(&view, &rows);
        let at = |section, row, column| Spotted { section, row, column };
        assert_eq!(grid.step(at(0, 1, 0), Step::Down, false), at(1, 0, 0));
        assert_eq!(grid.step(at(1, 0, 1), Step::Up, false), at(0, 1, 1));
        assert_eq!(grid.step(at(0, 0, 1), Step::Next, false), at(0, 1, 0));
        assert_eq!(grid.step(at(0, 0, 0), Step::Back, false), at(0, 0, 0));
        assert_eq!(grid.step(at(1, 1, 1), Step::Next, false), at(1, 1, 1));
    }

    #[test]
    fn a_picked_cell_follows_its_row() {
        let (view, mut rows) = grouped();
        let mut grid = grid(&view, &rows);
        let at = Spotted { section: 1, row: 1, column: 1 };
        grid.pick(grid.name(at, &rows));
        rows.groups.as_mut().unwrap()[2].rows.reverse();
        assert_eq!(grid.area(&rows).unwrap().rows, 0..=0);
    }

    #[test]
    fn shift_ticks_everything_between() {
        let rows = Rows { rows: ["1", "2", "3", "4"].map(row).to_vec(), ..Rows::default() };
        let mut grid = grid(&View::default(), &rows);
        grid.tick(&"2".into(), false, &rows);
        grid.tick(&"4".into(), true, &rows);
        assert_eq!(grid.ticked.len(), 3);
        grid.tick(&"2".into(), true, &rows);
        assert!(grid.ticked.is_empty());
    }
}
