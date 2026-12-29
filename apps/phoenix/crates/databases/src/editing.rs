//! Typing in a table: the box over a cell while it's edited, the keyboard, and the clipboard.

use crate::data::Edit;
use crate::grid::{self, Area, At, Editing, Spotted, Step};
use crate::pickers;
use crate::surface::Surface;
use crate::value::{self, Shown};
use crate::{number, tsv};
use gpui_kit::base::input::{self, InputEvent, Textarea, TextareaState};
use gpui_kit::{
    AnyElement, App, AppContext, Bounds, ClipboardItem, Context, Entity, FontWeight,
    InteractiveElement, IntoElement, KeyDownEvent, MouseButton, ParentElement, Pixels, Styled,
    Window, div, point, prelude::FluentBuilder, px, size,
};
use phoenix_model::database::{Id, Property};
use phoenix_ui::{ActiveTheme, Place, Toast};
use serde_json::{Map, Value, json};

/// More than this many rows at once is an import, not a paste.
const PASTE: usize = 500;

/// The box over a cell that's being typed in. It grows downwards as the words need it to.
/// `title` is what's before a row's name, which stays put while it's typed in.
pub fn frame(
    state: &Entity<TextareaState>,
    height: f32,
    title: Option<Option<AnyElement>>,
    cx: &Context<Surface>,
) -> AnyElement {
    let theme = cx.theme();
    div()
        .w_full()
        .min_h(px(height))
        .px(px(6.))
        .py(px((height - 21.).min(14.) / 2. - 2.))
        .rounded(px(2.))
        .border_2()
        .border_color(theme.accent)
        .bg(theme.bg_primary)
        .shadow(theme.shadow_popover.clone())
        .line_height(px(21.))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .capture_action(cx.listener(|this, enter: &input::Enter, window, cx| {
            if !enter.shift {
                cx.stop_propagation();
                this.enter_done(window, cx);
            }
        }))
        .capture_action(cx.listener(|this, _: &input::Escape, window, cx| {
            cx.stop_propagation();
            this.grid.editing = None;
            window.focus(&this.focus, cx);
            cx.notify();
        }))
        .capture_action(cx.listener(|this, _: &input::IndentInline, window, cx| {
            cx.stop_propagation();
            this.finish_edit(window, cx);
            this.step(Step::Next, false, false, cx);
        }))
        .capture_action(cx.listener(|this, _: &input::OutdentInline, window, cx| {
            cx.stop_propagation();
            this.finish_edit(window, cx);
            this.step(Step::Back, false, false, cx);
        }))
        .flex()
        .items_start()
        .gap(px(6.))
        .when_some(title, |this, picture| {
            this.font_weight(FontWeight::MEDIUM)
                .children(picture.map(|picture| div().flex_none().pt(px(2.5)).child(picture)))
        })
        .child(div().min_w_0().flex_1().child(Textarea::new(state)))
        .into_any_element()
}

impl Surface {
    /// Starts naming a row that's just been added.
    pub fn edit_title(&mut self, row: &Id, window: &mut Window, cx: &mut Context<Self>) {
        self.lay_out_again(window, cx);
        let data = self.data.read(cx);
        let (Some(rows), Some(title)) = (&data.rows, data.title_property()) else {
            return;
        };
        let section = self
            .grid
            .lines
            .sections
            .iter()
            .find(|section| section.rows(rows).iter().any(|other| other.id == *row));
        let Some(section) = section else {
            return;
        };
        let at = At { section: section.key.clone(), row: row.clone(), column: title.id.clone() };
        let spotted = self.grid.find(&at, rows);
        self.grid.pick(Some(at.clone()));
        self.grid.ticked.clear();
        if let Some(spotted) = spotted {
            self.reveal(spotted, cx);
        }
        self.edit_cell(&at, None, window, cx);
    }

    /// Where a cell is in the window.
    fn cell_bounds(&self, at: &At, cx: &App) -> Option<Bounds<Pixels>> {
        let at = self.grid.find(at, self.data.read(cx).rows.as_ref()?)?;
        let (x, y, width, height) = self.grid.place(at);
        let corner = self.grid.origin + point(px(x), px(y));
        Some(Bounds { origin: corner, size: size(px(width), px(height)) })
    }

    /// Opens whatever changes a cell. `typed` is the letter that opened it, which replaces what
    /// was there.
    pub fn edit_cell(
        &mut self,
        at: &At,
        typed: Option<&str>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let data = self.data.read(cx);
        let (Some(row), Some(property)) = (data.row(&at.row), data.property(&at.column)) else {
            return;
        };
        let kind = property.kind.clone();
        if typed.is_some() && !grid::can_type_into(&kind) {
            return;
        }
        if !data.can_change(row) {
            return;
        }
        if !grid::is_typed(&kind) {
            let Some(bounds) = self.cell_bounds(at, cx) else {
                return;
            };
            let place = Place::around(bounds).gap(px(1.));
            pickers::open(&self.data, &at.row, &at.column, place, typed, window, cx);
            return;
        }
        let before = data.value_of(&at.row, &at.column);
        let mut words = value::draft(property, &before);
        if words.is_empty() && &*kind == "title" {
            words = row.title.to_string();
        }
        let fresh = typed.map(str::to_string);
        let state = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 12)
                .default_value(fresh.clone().unwrap_or_else(|| words.clone()))
        });
        state.update(cx, |state, cx| {
            let end = state.value().len();
            state.set_selections(vec![(end..end, false)], cx);
            state.focus(window, cx);
        });
        let subscription = cx.subscribe_in(&state, window, |this, state, event, window, cx| {
            // Clicking anywhere else keeps what was typed, as it does everywhere in Easel.
            if matches!(event, InputEvent::Blur)
                && this.grid.editing.as_ref().is_some_and(|editing| editing.state == *state)
                && window.is_window_active()
            {
                this.commit_edit(cx);
            }
            cx.notify();
        });
        self.grid.editing = Some(Editing { at: at.clone(), state, _subscription: subscription });
        cx.notify();
    }

    fn commit_edit(&mut self, cx: &mut Context<Self>) {
        let Some(Editing { at, state, .. }) = self.grid.editing.take() else {
            return;
        };
        let text = state.read(cx).value().to_string();
        self.data.update(cx, |data, cx| {
            let Some(property) = data.property(&at.column).cloned() else {
                return;
            };
            let before = data.value_of(&at.row, &at.column);
            if text == value::draft(&property, &before) {
                return;
            }
            adopt_format(data, &property, &text, cx);
            match value::parse(&property, &text, &data.named) {
                Some(value) => {
                    let edit = Edit { row: at.row, property: at.column, value };
                    data.edit(vec![edit], cx);
                }
                None => Toast::new(format!("“{}” isn’t a number", text.trim())).error().show(cx),
            }
        });
        cx.notify();
    }

    /// Keeps what's being typed, if anything is, and gives the keyboard back to the table.
    pub fn finish_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.grid.editing.is_some() {
            self.commit_edit(cx);
            window.focus(&self.focus, cx);
        }
    }

    /// Enter keeps the words. On the last title of a list it also starts the next row.
    fn enter_done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(editing) = &self.grid.editing else {
            return;
        };
        let named = !editing.state.read(cx).value().trim().is_empty();
        let at = editing.at.clone();
        let data = self.data.read(cx);
        let title = data.title_property().is_some_and(|property| property.id == at.column);
        let last = data.rows.as_ref().and_then(|rows| {
            let found = self.grid.find(&at, rows)?;
            let section = &self.grid.lines.sections[found.section];
            (found.row + 1 == section.count).then(|| section.group_key(rows))
        });
        let more = data.rows.as_ref().is_some_and(|rows| rows.next_cursor.is_some());
        self.finish_edit(window, cx);
        if let Some(group) = last.filter(|_| title && named && !more) {
            self.new_row_at(group.as_deref(), None, Map::new(), window, cx);
        }
    }

    pub fn step(&mut self, step: Step, extend: bool, jump: bool, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(rows) = &data.rows else {
            return;
        };
        let from = if extend { &self.grid.focus } else { &self.grid.anchor };
        let Some(from) = from.as_ref().and_then(|at| self.grid.find(at, rows)) else {
            return;
        };
        let mut to = self.grid.step(from, step, jump);
        if extend && to.section != from.section {
            to = from;
        }
        let name = self.grid.name(to, rows);
        if extend {
            self.grid.focus = name;
        } else {
            self.grid.pick(name);
        }
        self.reveal(to, cx);
    }

    /// Picks the first cell, for someone who starts with the keyboard.
    fn enter_grid(&mut self, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(rows) = &data.rows else {
            return;
        };
        let Some(section) = self.grid.lines.sections.iter().position(|s| s.count > 0) else {
            return;
        };
        let at = Spotted { section, row: 0, column: 0 };
        self.grid.pick(self.grid.name(at, rows));
        self.reveal(at, cx);
    }

    pub fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let layout = self.data.read(cx).view().map(|view| view.layout.clone());
        if self.grid.editing.is_some() || !self.focus.is_focused(window) {
            return;
        }
        let stroke = &event.keystroke;
        let (key, shift) = (stroke.key.as_str(), stroke.modifiers.shift);
        let command = stroke.modifiers.secondary(cx);
        if command && key == "z" && !shift {
            self.data.update(cx, |data, cx| data.undo(cx));
            return cx.stop_propagation();
        }
        if layout.as_deref() != Some("table") {
            if self.card_keys(layout.as_deref(), key, command, window, cx) {
                cx.stop_propagation();
            }
            return;
        }
        let step = match key {
            "up" => Some(Step::Up),
            "down" => Some(Step::Down),
            "left" => Some(Step::Left),
            "right" => Some(Step::Right),
            "home" => Some(Step::Start),
            "end" => Some(Step::End),
            "tab" if shift => Some(Step::Back),
            "tab" => Some(Step::Next),
            _ => None,
        };
        let picked = self.grid.anchor.clone();
        let can_edit = self.data.read(cx).can_edit();
        match (key, picked) {
            ("a", _) if command => {
                if let Some(rows) = &self.data.read(cx).rows {
                    self.grid.ticked = self.grid.row_ids(rows).into_iter().collect();
                }
                self.grid.pick(None);
            }
            ("c", _) if command => self.copy(cx),
            ("x", _) if command => {
                self.copy(cx);
                if can_edit && self.grid.ticked.is_empty() {
                    self.clear_picked(cx);
                }
            }
            ("v", Some(at)) if command && can_edit => self.paste(&at, cx),
            ("backspace" | "delete", _) if !self.grid.ticked.is_empty() && can_edit => {
                self.delete_ticked(cx);
            }
            ("backspace" | "delete", Some(_)) if can_edit => self.clear_picked(cx),
            ("escape", Some(at)) => {
                let alone = self.grid.focus.as_ref() == Some(&at);
                self.grid.pick((!alone).then_some(at));
            }
            ("escape", None) if !self.grid.ticked.is_empty() => self.grid.ticked.clear(),
            ("f10", _) if shift => self.menu_from_keyboard(window, cx),
            ("enter", Some(at)) if !command && !shift && can_edit => {
                self.edit_cell(&at, None, window, cx);
            }
            ("space", Some(at)) if shift => {
                if let Some(rows) = &self.data.read(cx).rows {
                    self.grid.tick(&at.row, false, rows);
                }
                self.grid.pick(None);
            }
            ("space", Some(at)) if !command => {
                let data = self.data.read(cx);
                let kind = data.property(&at.column).map(|property| property.kind.clone());
                if kind.is_some_and(|kind| grid::is_pressed(&kind)) {
                    self.edit_cell(&at, None, window, cx);
                } else {
                    self.open_row(&at.row, cx);
                }
            }
            (_, Some(_)) if step.is_some() => {
                let Some(step) = step else { return };
                let extend = shift && key != "tab";
                self.step(step, extend, command, cx);
            }
            ("up" | "down" | "left" | "right" | "enter", None) if !command => self.enter_grid(cx),
            (_, Some(at)) if !command && !stroke.modifiers.alt && can_edit => {
                let Some(typed) = stroke
                    .key_char
                    .clone()
                    .filter(|typed| !typed.is_empty() && !typed.chars().any(char::is_control))
                else {
                    return;
                };
                self.edit_cell(&at, Some(&typed), window, cx);
            }
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    // ----- many cells at once ---------------------------------------------------------------------

    fn area(&self, cx: &App) -> Option<Area> {
        self.grid.area(self.data.read(cx).rows.as_ref()?)
    }

    fn copy(&mut self, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some(rows) = &data.rows else {
            return;
        };
        let columns = &self.grid.columns.list;
        let words = |row, column: &grid::Column| match &*data.cell(row, &column.property) {
            // Numbers as they'd be typed, so a spreadsheet can add them up.
            Shown::Number(_) | Shown::Meter { .. } => {
                value::draft(&column.property, &data.value_of(&row.id, &column.property.id))
            }
            shown => shown.words(),
        };
        let cells: Vec<Vec<String>> = if let Some(area) = self.grid.area(rows) {
            let list = self.grid.lines.sections[area.section].rows(rows);
            let each = list[area.rows].iter();
            each.map(|row| columns[area.columns.clone()].iter().map(|c| words(row, c)).collect())
                .collect()
        } else {
            let ticked = self.grid.row_ids(rows).into_iter();
            ticked
                .filter(|id| self.grid.ticked.contains(id))
                .filter_map(|id| rows.find(&id))
                .map(|row| columns.iter().map(|column| words(row, column)).collect())
                .collect()
        };
        if !cells.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(tsv::write(&cells)));
        }
    }

    fn clear_picked(&mut self, cx: &mut Context<Self>) {
        let Some(area) = self.area(cx) else {
            return;
        };
        let data = self.data.read(cx);
        let Some(rows) = &data.rows else {
            return;
        };
        let list = self.grid.lines.sections[area.section].rows(rows);
        let edits: Vec<Edit> = list[area.rows]
            .iter()
            .flat_map(|row| {
                self.grid.columns.list[area.columns.clone()].iter().map(move |c| (row, c))
            })
            .filter(|(_, column)| {
                let kind = &*column.property.kind;
                !crate::kind::kind_of(kind).computed && kind != "button"
            })
            .map(|(row, column)| Edit {
                row: row.id.clone(),
                property: column.property.id.clone(),
                value: value::cleared(&column.property.kind),
            })
            .collect();
        self.data.update(cx, |data, cx| data.edit(edits, cx));
    }

    /// Keys on views made of cards and lines. Says whether it meant anything.
    fn card_keys(
        &mut self,
        layout: Option<&str>,
        key: &str,
        command: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        if !command && layout == Some("board") && self.board_key(key, window, cx) {
            return true;
        }
        // Lines go up and down; a gallery's cards go across as well.
        let across = if layout == Some("gallery") { self.gallery.across.max(1) } else { 1 };
        let by = match key {
            "up" => -(across as isize),
            "down" => across as isize,
            "left" if across > 1 => -1,
            "right" if across > 1 => 1,
            _ => 0,
        };
        let order = &self.grid.order;
        let at = self.board.at.as_ref().and_then(|at| order.iter().position(|id| id == at));
        match key {
            _ if by != 0 && !command && matches!(layout, Some("list" | "gallery")) => {
                let to = match at {
                    Some(at) => at.checked_add_signed(by).filter(|to| *to < order.len()),
                    None => Some(0),
                };
                if let Some(to) = to.and_then(|to| order.get(to)) {
                    self.board.at = Some(to.clone());
                }
            }
            "enter" | "space" if at.is_some() => {
                if let Some(id) = self.board.at.clone() {
                    self.open_row(&id, cx);
                }
            }
            "a" if command => {
                if let Some(rows) = &self.data.read(cx).rows {
                    self.grid.ticked = self.grid.row_ids(rows).into_iter().collect();
                }
            }
            "backspace" | "delete"
                if !self.grid.ticked.is_empty() && self.data.read(cx).can_edit() =>
            {
                self.delete_ticked(cx);
            }
            "escape" if !self.grid.ticked.is_empty() => self.grid.ticked.clear(),
            _ => return false,
        }
        cx.notify();
        true
    }

    pub fn delete_ticked(&mut self, cx: &mut Context<Self>) {
        let ids: Vec<Id> = self.grid.ticked.drain().collect();
        self.data.update(cx, |data, cx| data.delete_rows(ids, cx));
    }

    fn paste(&mut self, at: &At, cx: &mut Context<Self>) {
        let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) else {
            return;
        };
        let mut cells = tsv::read(&text);
        if cells.len() > PASTE {
            let words = format!("Only the first {PASTE} rows were pasted. Import a CSV for more.");
            Toast::new(words).warning().show(cx);
            cells.truncate(PASTE);
        }
        let Some(area) = self.area(cx).filter(|_| !cells.is_empty()) else {
            return;
        };
        // One value over many cells goes in all of them, and a small block repeats to fill.
        let wide = cells.iter().map(Vec::len).max().unwrap_or(1).max(1);
        let (picked_down, picked_across) = (
            area.rows.end() - area.rows.start() + 1,
            area.columns.end() - area.columns.start() + 1,
        );
        let fill = |picked: usize, have: usize| {
            if picked.is_multiple_of(have) { picked.max(have) } else { have }
        };
        let (down, across) = (fill(picked_down, cells.len()), fill(picked_across, wide));
        let columns: Vec<Property> = self
            .grid
            .columns
            .list
            .iter()
            .skip(*area.columns.start())
            .take(across)
            .map(|column| column.property.clone())
            .collect();
        let start = *area.rows.start();
        let group = self
            .data
            .read(cx)
            .rows
            .as_ref()
            .and_then(|rows| self.grid.lines.sections[area.section].group_key(rows));
        let ids: Vec<Id> = {
            let data = self.data.read(cx);
            let Some(rows) = &data.rows else { return };
            let list = self.grid.lines.sections[area.section].rows(rows).iter();
            list.skip(start).take(down).map(|row| row.id.clone()).collect()
        };
        let mut skipped = 0;
        self.data.update(cx, |data, cx| {
            for (ix, property) in columns.iter().enumerate() {
                if let Some(first) = cells.iter().find_map(|row| row.get(ix % wide)) {
                    adopt_format(data, property, first, cx);
                }
            }
            let mut edits = Vec::new();
            let mut fresh = Vec::new();
            for line in 0..down {
                let words = &cells[line % cells.len()];
                let mut values = Map::new();
                for (ix, property) in columns.iter().enumerate() {
                    let Some(text) = words.get(ix % wide) else {
                        continue;
                    };
                    match value::parse(property, text, &data.named) {
                        Some(value) => drop(values.insert(property.id.to_string(), value)),
                        None => skipped += usize::from(!text.trim().is_empty()),
                    }
                }
                if let Some(row) = ids.get(line) {
                    edits.extend(values.into_iter().map(|(property, value)| Edit {
                        row: row.clone(),
                        property: property.into(),
                        value,
                    }));
                } else {
                    let by = data.view().and_then(|view| view.group.as_ref());
                    let by = by.and_then(|by| data.property(&by.property_id));
                    if let (Some(by), Some(key)) = (by, group.as_deref().filter(|k| !k.is_empty()))
                    {
                        let value = crate::data::group_value(by, key);
                        values.entry(by.id.to_string()).or_insert(value);
                    }
                    fresh.push(values);
                }
            }
            data.edit(edits, cx);
            if !fresh.is_empty() {
                data.add_rows(fresh, cx);
            }
        });
        if skipped > 0 {
            let cells = if skipped == 1 { "1 cell" } else { &format!("{skipped} cells") };
            Toast::new(format!("{cells} didn’t fit its column and stayed as it was"))
                .warning()
                .show(cx);
        }
        // What was pasted into stays picked, to be seen and undone.
        let last_row = ids.last().cloned().unwrap_or_else(|| at.row.clone());
        if let Some(last) = columns.last() {
            let section = at.section.clone();
            let from = self.data.read(cx).rows.as_ref().and_then(|rows| {
                let corner =
                    Spotted { section: area.section, row: start, column: *area.columns.start() };
                self.grid.name(corner, rows)
            });
            self.grid.anchor = from;
            self.grid.focus = Some(At { section, row: last_row, column: last.id.clone() });
        }
    }

    fn menu_from_keyboard(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let first = self.data.read(cx).rows.as_ref().and_then(|rows| {
            self.grid.row_ids(rows).into_iter().find(|id| self.grid.ticked.contains(id))
        });
        let place = self.grid.anchor.as_ref().and_then(|at| self.cell_bounds(at, cx));
        let Some(id) = self.grid.anchor.as_ref().map(|at| at.row.clone()).or(first) else {
            return;
        };
        let at = place.map_or_else(|| self.grid.corner(), |bounds| bounds.bottom_left());
        self.row_menu(&id, at, window, cx);
    }

    /// The lines as they'll be once what just changed is drawn.
    fn lay_out_again(&mut self, window: &Window, cx: &Context<Self>) {
        let data = self.data.read(cx);
        self.grid.layout_lines(data, |shown, property, width| {
            crate::cells::measure(shown, &*property.kind == "title", width, window)
        });
    }
}

/// "45%" typed into a column nobody has given a format makes it one of percentages.
fn adopt_format(
    data: &mut crate::data::Data,
    property: &Property,
    text: &str,
    cx: &mut Context<crate::data::Data>,
) {
    let plain =
        property.text("format").is_none_or(|format| format == "plain" || format == "number");
    if &*property.kind != "number" || !plain || !data.complete() || !data.can_shape() {
        return;
    }
    let untouched = data.rows.as_ref().is_some_and(|rows| {
        rows.each().all(|row| row.values.get(&property.id).is_none_or(Value::is_null))
    });
    if let Some(format) = number::typed_format(text).filter(|_| untouched) {
        data.change_property(&property.id, &json!({ "config": { "format": format } }), cx);
    }
}
