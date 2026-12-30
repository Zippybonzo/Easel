//! One Mail screen: which view it's on and what narrows it, the lines that makes, which are
//! picked and which is open, and everything done to them. The sidebar, the list and the reader
//! are all drawn from this.

// Some of this is for what Mail doesn't draw yet: filter chips, moving a whole conversation.
#![allow(dead_code)]

use crate::line::{self, Folder, Line, Switches};
use crate::mailbox::{MailEvent, Mailbox, mailbox};
use crate::search::{Chip, narrowing};
use crate::types::{Boot, Conversation, Info, Patch};
use gpui_kit::{App, Context, Entity, EventEmitter, SharedString, Subscription};
use phoenix_databases::{Data, DataEvent, Edit, Phase, fits, me};
use phoenix_model::database::{FilterGroup, Id, Row, Rows, View};
use phoenix_ui::{Toast, dates};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::rc::Rc;

/// Lines under one heading.
#[derive(Clone, Debug, Default)]
pub struct Section {
    pub key: SharedString,
    /// Empty for a list without headings.
    pub label: SharedString,
    /// Set when the heading is a tag, in that colour.
    pub color: Option<SharedString>,
    pub lines: Vec<Line>,
    pub folded: bool,
    /// The server has more under this heading.
    pub more: bool,
}

pub enum DeskEvent {
    /// Another view, or another way of narrowing it: start from the top.
    Top,
    /// Bring this line into sight.
    Reveal(Id),
    /// Another email is open, or none.
    Opened,
    /// Find mail, starting with these words.
    Search(SharedString),
}

pub struct Desk {
    pub mailbox: Entity<Mailbox>,
    pub data: Option<Entity<Data>>,
    /// The one account whose mail shows.
    pub source: Option<Id>,
    pub label: Option<Id>,
    pub chips: Vec<Chip>,
    pub sections: Rc<Vec<Section>>,
    pub selected: HashSet<Id>,
    /// Where the keyboard is.
    pub cursor: Option<Id>,
    anchor: Option<Id>,
    pub open: Option<Id>,
    /// The view the lines were last laid out for.
    laid: Id,
    shown: bool,
    data_watch: Vec<Subscription>,
    _mailbox_watch: Vec<Subscription>,
}

impl EventEmitter<DeskEvent> for Desk {}

impl Desk {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let mailbox = mailbox(cx);
        let watch = vec![
            cx.subscribe(&mailbox, |this: &mut Self, _, event, cx| match event {
                MailEvent::Booted => this.booted(cx),
                MailEvent::Changed => {
                    if let Some(data) = &this.data {
                        data.update(cx, |data, cx| data.query(cx));
                    }
                }
                MailEvent::Shown => this.lay_out(cx),
            }),
            cx.observe(&mailbox, |_, _, cx| cx.notify()),
        ];
        let mut this = Self {
            mailbox,
            data: None,
            source: None,
            label: None,
            chips: Vec::new(),
            sections: Rc::default(),
            selected: HashSet::new(),
            cursor: None,
            anchor: None,
            open: None,
            laid: "".into(),
            shown: false,
            data_watch: Vec::new(),
            _mailbox_watch: watch,
        };
        this.booted(cx);
        this
    }

    /// On screen or not.
    pub fn show(&mut self, on: bool, cx: &mut Context<Self>) {
        // Said again once someone's signed in: a screen restored at start is shown before there's
        // a session to ask the server with.
        let again = self.shown == on;
        if again && !on {
            return;
        }
        self.shown = on;
        self.mailbox.update(cx, |mailbox, cx| {
            if again {
                mailbox.wake(cx);
            } else {
                mailbox.show(on, cx);
            }
        });
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.show(on, cx));
        }
    }

    pub fn boot(&self, cx: &App) -> Option<Rc<Boot>> {
        self.mailbox.read(cx).boot.clone()
    }

    fn booted(&mut self, cx: &mut Context<Self>) {
        let boot = self.boot(cx);
        let Some(info) = boot.as_ref().and_then(|boot| boot.database.as_ref()) else {
            return;
        };
        let known = self.data.as_ref().is_some_and(|data| data.read(cx).id == info.id);
        if !known {
            let data = Data::open(info.id.clone(), cx);
            self.data_watch = vec![
                cx.observe(&data, |this, _, cx| this.lay_out(cx)),
                cx.subscribe(&data, |_, _, event, cx| match event {
                    DataEvent::Trouble(words) => Toast::new(words.clone()).error().show(cx),
                }),
            ];
            if self.shown {
                data.update(cx, |data, cx| data.show(true, cx));
            }
            self.data = Some(data);
            self.narrow(cx);
        }
        self.lay_out(cx);
    }

    // ----- views ----------------------------------------------------------------------------

    pub fn view<'a>(&self, cx: &'a App) -> Option<&'a View> {
        self.data.as_ref()?.read(cx).view()
    }

    pub fn views<'a>(&self, cx: &'a App) -> &'a [View] {
        self.data.as_ref().map_or(&[], |data| &data.read(cx).database.views)
    }

    pub fn folder(&self, cx: &App) -> Option<Folder> {
        Folder::of(self.view(cx)?)
    }

    pub fn go_to_folder(&mut self, folder: Folder, cx: &mut Context<Self>) {
        let found = self.views(cx).iter().find(|view| Folder::of(view) == Some(folder));
        if let Some(id) = found.map(|view| view.id.clone()) {
            self.go_to_view(&id, cx);
        }
    }

    pub fn go_to_view(&mut self, id: &Id, cx: &mut Context<Self>) {
        self.close(cx);
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.go_to_view(id, cx));
        }
        if self.label.take().is_some() {
            self.narrow(cx);
        }
        cx.emit(DeskEvent::Top);
        cx.notify();
    }

    pub fn set_source(&mut self, account: Option<Id>, cx: &mut Context<Self>) {
        self.source = account;
        self.narrow(cx);
    }

    pub fn set_label(&mut self, label: Option<Id>, cx: &mut Context<Self>) {
        self.label = label;
        self.narrow(cx);
    }

    pub fn set_chips(&mut self, chips: Vec<Chip>, cx: &mut Context<Self>) {
        self.chips = chips;
        self.narrow(cx);
    }

    /// Back to the view as it is.
    pub fn widen(&mut self, cx: &mut Context<Self>) {
        self.source = None;
        self.label = None;
        self.chips.clear();
        self.narrow(cx);
    }

    pub fn is_narrowed(&self) -> bool {
        self.source.is_some() || self.label.is_some() || !self.chips.is_empty()
    }

    fn narrowing(&self, cx: &App) -> Option<FilterGroup> {
        let boot = self.boot(cx)?;
        let info = boot.database.as_ref()?;
        narrowing(self.source.as_ref(), self.label.as_ref(), &self.chips, info)
    }

    fn narrow(&mut self, cx: &mut Context<Self>) {
        let extra = self.narrowing(cx);
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.set_extra_filter(extra, cx));
        }
        self.selected.clear();
        cx.emit(DeskEvent::Top);
        cx.notify();
    }

    pub fn search(&mut self, words: SharedString, cx: &mut Context<Self>) {
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.set_search(words, cx));
        }
    }

    pub fn searched(&self, cx: &App) -> SharedString {
        self.data.as_ref().map_or_else(SharedString::default, |data| data.read(cx).search.clone())
    }

    // ----- lines ----------------------------------------------------------------------------

    /// Works out the lines again. Cheap enough to do whenever anything it goes by has changed.
    fn lay_out(&mut self, cx: &mut Context<Self>) {
        let (Some(boot), Some(data)) = (self.boot(cx), self.data.clone()) else {
            return cx.notify();
        };
        let Some(info) = &boot.database else {
            return;
        };
        let held = data.read(cx);
        if held.view_id != self.laid {
            self.laid = held.view_id.clone();
            self.selected.clear();
            self.cursor = None;
        }
        let sections = match (held.view(), &held.rows) {
            (Some(view), Some(rows)) => self.sections(view, rows, info, held, cx),
            _ => Vec::new(),
        };
        self.sections = Rc::new(sections);
        if !self.selected.is_empty() {
            let here: HashSet<Id> = self.lines().map(|line| line.id.clone()).collect();
            self.selected.retain(|id| here.contains(id));
        }
        cx.notify();
    }

    fn sections(
        &self,
        view: &View,
        rows: &Rows,
        info: &Info,
        data: &Data,
        cx: &App,
    ) -> Vec<Section> {
        let changes = &self.mailbox.read(cx).changes;
        let narrowing = self.narrowing(cx);
        let mine = me(cx);
        let through = |row: &Row| {
            [view.filter.as_ref(), narrowing.as_ref()]
                .into_iter()
                .flatten()
                .all(|filter| fits(row, filter, data, mine.as_ref()))
        };
        let folding = view.flag("mailThreads") != Some(false);
        let read = |rows: &[Row]| {
            let lines = rows.iter().filter_map(|row| match changes.over(row) {
                None => Some(line::read(row, info)),
                // Gone if it's the change that takes it out. One that never seemed to belong is
                // for the server to say.
                Some(changed) => {
                    let leaves = changes.may_leave(&row.id) && through(row) && !through(&changed);
                    (!leaves).then(|| line::read(&changed, info))
                }
            });
            if folding { line::fold(lines.collect()) } else { lines.collect() }
        };
        let list = |value: Option<&Value>| -> Vec<SharedString> {
            let list = value.and_then(Value::as_array).into_iter().flatten();
            list.filter_map(Value::as_str).map(|key| SharedString::from(key.to_string())).collect()
        };
        if let Some(groups) = &rows.groups {
            let by = view.group.as_ref().and_then(|group| data.property(&group.property_id));
            let tags = by.is_some_and(|p| matches!(&*p.kind, "select" | "multi_select" | "status"));
            let none = match by {
                Some(property) if tags => format!("No {}", property.name.to_lowercase()),
                _ => "None".into(),
            };
            let folded = view.group.as_ref().and_then(|group| group.collapsed.clone());
            let folded = folded.unwrap_or_default();
            let sections = groups.iter().filter(|group| group.count > 0 || !group.rows.is_empty());
            return sections
                .map(|group| Section {
                    key: group.key.clone().into(),
                    label: if group.label.is_empty() {
                        none.clone().into()
                    } else {
                        group.label.clone().into()
                    },
                    color: (tags && !group.key.is_empty())
                        .then(|| group.color.clone().unwrap_or_else(|| "gray".into()).into()),
                    lines: read(&group.rows),
                    folded: folded.contains(&group.key),
                    more: group.next_cursor.is_some(),
                })
                // One whose emails have all just left goes with them.
                .filter(|section| !section.lines.is_empty() || section.more || section.folded)
                .collect();
        }
        let lines = read(&rows.rows);
        let by_date = view.sorts.first().is_none_or(|sort| sort.property == info.props.date);
        if !by_date || view.flag("mailSections") == Some(false) {
            return vec![Section { key: "all".into(), lines, ..Section::default() }];
        }
        let (today, folded) = (dates::today(), list(view.options.get("mailCollapsed")));
        let mut sections: Vec<Section> = Vec::new();
        for line in lines {
            let (key, label) = line::section(line.at.as_ref(), today);
            match sections.last_mut() {
                Some(last) if last.key == key => last.lines.push(line),
                _ => sections.push(Section {
                    folded: folded.iter().any(|one| *one == key),
                    key: key.into(),
                    label: label.into(),
                    lines: vec![line],
                    ..Section::default()
                }),
            }
        }
        sections
    }

    /// The lines on show, top to bottom.
    pub fn lines(&self) -> impl DoubleEndedIterator<Item = &Line> {
        self.sections.iter().filter(|section| !section.folded).flat_map(|section| &section.lines)
    }

    pub fn line(&self, id: &str) -> Option<&Line> {
        self.sections.iter().flat_map(|section| &section.lines).find(|line| &*line.id == id)
    }

    /// Whether there's still nothing to say about what's in the view.
    pub fn is_loading(&self, cx: &App) -> bool {
        self.data.as_ref().is_none_or(|data| {
            let data = data.read(cx);
            data.phase == Phase::Loading
                || (data.phase == Phase::Ready
                    && data.rows.is_none()
                    && data.query_trouble.is_none())
        })
    }

    pub fn load_more(&mut self, cx: &mut Context<Self>) {
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.load_more(cx));
        }
    }

    pub fn load_more_in(&mut self, key: &str, cx: &mut Context<Self>) {
        if let Some(data) = &self.data {
            data.update(cx, |data, cx| data.load_more_in(key, cx));
        }
    }

    pub fn fold(&mut self, key: &SharedString, cx: &mut Context<Self>) {
        let Some(data) = self.data.clone() else {
            return;
        };
        let mut folded: Vec<SharedString> = self
            .sections
            .iter()
            .filter(|section| section.folded)
            .map(|section| section.key.clone())
            .collect();
        match folded.iter().position(|one| one == key) {
            Some(at) => drop(folded.remove(at)),
            None => folded.push(key.clone()),
        }
        let folded: Vec<&str> = folded.iter().map(|key| key.as_ref()).collect();
        data.update(cx, |data, cx| {
            let grouped = data.rows.as_ref().is_some_and(|rows| rows.groups.is_some());
            match data.view().and_then(|view| view.group.as_ref()).filter(|_| grouped) {
                // Grouped views keep it with the group, as they do in a database.
                Some(group) => {
                    let mut group = json!(group);
                    group["collapsed"] = json!(folded);
                    data.change_view(json!({ "group": group }), cx);
                }
                None => data.set_option("mailCollapsed", json!(folded), cx),
            }
        });
    }

    // ----- picking --------------------------------------------------------------------------

    pub fn pick(&mut self, id: &Id, range: bool, cx: &mut Context<Self>) {
        let anchor = self.anchor.clone().filter(|_| range);
        let lines: Vec<Id> = self.lines().map(|line| line.id.clone()).collect();
        let place = |id: &Id| lines.iter().position(|one| one == id);
        let on = !self.selected.contains(id);
        let picked = match (anchor.as_ref().and_then(place), place(id)) {
            (Some(from), Some(to)) => &lines[from.min(to)..=from.max(to)],
            _ => std::slice::from_ref(id),
        };
        for id in picked {
            if on {
                self.selected.insert(id.clone());
            } else {
                self.selected.remove(id);
            }
        }
        self.anchor = Some(id.clone());
        cx.notify();
    }

    pub fn pick_all(
        &mut self,
        ids: impl IntoIterator<Item = Id>,
        on: bool,
        cx: &mut Context<Self>,
    ) {
        for id in ids {
            if on {
                self.selected.insert(id);
            } else {
                self.selected.remove(&id);
            }
        }
        cx.notify();
    }

    pub fn pick_none(&mut self, cx: &mut Context<Self>) {
        self.selected.clear();
        cx.notify();
    }

    pub fn picked(&self) -> Vec<Line> {
        self.lines().filter(|line| self.selected.contains(&line.id)).cloned().collect()
    }

    /// What a key acts on: the picked lines, or the one the keyboard is on.
    pub fn targets(&self) -> Vec<Line> {
        let picked = self.picked();
        if !picked.is_empty() {
            return picked;
        }
        let cursor = self.cursor.as_ref().and_then(|id| self.line(id));
        cursor.cloned().into_iter().collect()
    }

    // ----- opening --------------------------------------------------------------------------

    pub fn open(&mut self, id: &Id, cx: &mut Context<Self>) {
        self.cursor = Some(id.clone());
        if self.open.as_ref() != Some(id) {
            self.open = Some(id.clone());
            cx.emit(DeskEvent::Opened);
        }
        cx.notify();
    }

    pub fn close(&mut self, cx: &mut Context<Self>) {
        if self.open.take().is_some() {
            cx.emit(DeskEvent::Opened);
            cx.notify();
        }
    }

    /// To the next line or the one before, taking the reader along if it's open.
    pub fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let from = self.open.as_ref().or(self.cursor.as_ref());
        let lines: Vec<&Line> = self.lines().collect();
        if lines.is_empty() {
            return;
        }
        let at = from.and_then(|id| lines.iter().position(|line| line.is_open(Some(id))));
        let next = match at {
            Some(at) => at.saturating_add_signed(by).min(lines.len() - 1),
            None => 0,
        };
        let next = lines[next].id.clone();
        self.cursor = Some(next.clone());
        cx.emit(DeskEvent::Reveal(next.clone()));
        if self.open.is_some() {
            self.open(&next, cx);
        }
        cx.notify();
    }

    /// The open email is on its way out of the view: on to the next one, or the one above at the
    /// end, or none.
    fn move_on(&mut self, leaving: &HashSet<Id>, cx: &mut Context<Self>) {
        let Some(open) = self.open.clone().filter(|open| leaving.contains(open)) else {
            return;
        };
        let lines: Vec<&Line> = self.lines().collect();
        let at = lines.iter().position(|line| line.is_open(Some(&open)));
        let stays = |line: &&&Line| {
            !line.is_open(Some(&open)) && !line.rows.iter().all(|id| leaving.contains(id))
        };
        let next = at.and_then(|at| {
            lines[at + 1..].iter().find(stays).or_else(|| lines[..at].iter().rev().find(stays))
        });
        match next.map(|line| line.id.clone()) {
            Some(next) => {
                cx.emit(DeskEvent::Reveal(next.clone()));
                self.open(&next, cx);
            }
            None => self.close(cx),
        }
    }

    // ----- doing things to mail -------------------------------------------------------------

    fn row<'a>(&self, id: &str, cx: &'a App) -> Option<&'a Row> {
        self.data.as_ref()?.read(cx).row(id)
    }

    /// A cell as it shows here, with whatever's still being saved.
    fn cell(&self, row: &Row, property: &Id, cx: &App) -> Value {
        let changed = self.mailbox.read(cx).changes.over(row);
        let row = changed.as_deref().unwrap_or(row);
        row.values.get(property).cloned().unwrap_or(Value::Null)
    }

    /// Of these changes, the rows they take out of the view.
    fn leaving(&self, edits: &[Edit], cx: &App) -> HashSet<Id> {
        let (Some(data), Some(view)) = (&self.data, self.view(cx)) else {
            return HashSet::new();
        };
        let (data, mine, narrowing) = (data.read(cx), me(cx), self.narrowing(cx));
        let through = |row: &Row| {
            [view.filter.as_ref(), narrowing.as_ref()]
                .into_iter()
                .flatten()
                .all(|filter| fits(row, filter, data, mine.as_ref()))
        };
        let leaves = |edit: &&Edit| {
            data.row(&edit.row).is_some_and(|row| {
                let mut after = row.clone();
                after.values.insert(edit.property.clone(), edit.value.clone());
                through(row) && !through(&after)
            })
        };
        edits.iter().filter(leaves).map(|edit| edit.row.clone()).collect()
    }

    /// Flips switches in the State of every email on these lines. `done` is what to say, with a
    /// way back.
    pub fn set_states(
        &mut self,
        lines: &[Line],
        change: &Switches,
        done: Option<String>,
        cx: &mut Context<Self>,
    ) {
        let Some(boot) = self.boot(cx) else {
            return;
        };
        let Some(info) = &boot.database else {
            return;
        };
        let property = &info.props.state;
        self.change(lines, property, done, cx, |now| line::with_states(now, info, change));
    }

    pub fn set_label_on(&mut self, lines: &[Line], label: &Id, on: bool, cx: &mut Context<Self>) {
        let Some(boot) = self.boot(cx) else {
            return;
        };
        let Some(info) = &boot.database else {
            return;
        };
        let label = std::slice::from_ref(label);
        let (add, remove): (&[Id], &[Id]) = if on { (label, &[]) } else { (&[], label) };
        self.change(lines, &info.props.labels, None, cx, |now| line::with_labels(now, add, remove));
    }

    fn change(
        &mut self,
        lines: &[Line],
        property: &Id,
        done: Option<String>,
        cx: &mut Context<Self>,
        to: impl Fn(&Value) -> Value,
    ) {
        let Some(database) = self.data.as_ref().map(|data| data.read(cx).id.clone()) else {
            return;
        };
        let (mut edits, mut before) = (Vec::new(), Vec::new());
        for id in lines.iter().flat_map(|line| &line.rows) {
            let Some(row) = self.row(id, cx) else {
                continue;
            };
            let now = self.cell(row, property, cx);
            let edit = |value: Value| Edit { row: id.clone(), property: property.clone(), value };
            let next = to(&now);
            if next != now {
                edits.push(edit(next));
                before.push(edit(now));
            }
        }
        if edits.is_empty() {
            return;
        }
        let leaving = self.leaving(&edits, cx);
        self.move_on(&leaving, cx);
        self.mailbox.update(cx, |mailbox, cx| {
            mailbox.change_cells(&database, edits, cx, say_if_wrong);
        });
        if let Some(done) = done {
            let mailbox = self.mailbox.clone();
            Toast::new(done)
                .action("Undo", move |_, cx| {
                    let before = before.clone();
                    mailbox.update(cx, |mailbox, cx| {
                        mailbox.change_cells(&database, before, cx, say_if_wrong);
                    });
                })
                .show(cx);
        }
    }

    pub fn archive(&mut self, lines: &[Line], cx: &mut Context<Self>) {
        let done = many(lines.len(), "Archived");
        self.set_states(lines, &vec![("Inbox", false), ("Archived", true)], Some(done), cx);
    }

    pub fn back_to_inbox(&mut self, lines: &[Line], cx: &mut Context<Self>) {
        let change =
            vec![("Inbox", true), ("Archived", false), ("Deleted", false), ("Spam", false)];
        self.set_states(lines, &change, Some(many(lines.len(), "Moved to Inbox")), cx);
    }

    pub fn trash(&mut self, lines: &[Line], on: bool, cx: &mut Context<Self>) {
        let done = many(lines.len(), if on { "Moved to Trash" } else { "Restored" });
        self.set_states(lines, &vec![("Deleted", on)], Some(done), cx);
    }

    pub fn not_spam(&mut self, lines: &[Line], cx: &mut Context<Self>) {
        let done = many(lines.len(), "Moved to Inbox");
        self.set_states(lines, &vec![("Spam", false), ("Inbox", true)], Some(done), cx);
    }

    pub fn mark_read(&mut self, lines: &[Line], read: bool, cx: &mut Context<Self>) {
        self.set_states(lines, &vec![("Unread", !read)], None, cx);
    }

    pub fn star(&mut self, lines: &[Line], on: bool, cx: &mut Context<Self>) {
        self.set_states(lines, &vec![("Starred", on)], None, cx);
    }

    /// The rows of an email's conversation that this view has.
    fn rows_of(&self, email: &Id, cx: &App) -> Vec<Row> {
        let Some(line) =
            self.sections.iter().flat_map(|s| &s.lines).find(|l| l.is_open(Some(email)))
        else {
            return self.row(email, cx).cloned().into_iter().collect();
        };
        line.rows.iter().filter_map(|id| self.row(id, cx).cloned()).collect()
    }

    fn edits_for(&self, email: &Id, patch: &Patch, cx: &App) -> Vec<Edit> {
        let boot = self.boot(cx);
        let Some(info) = boot.as_ref().and_then(|boot| boot.database.as_ref()) else {
            return Vec::new();
        };
        let changes = &self.mailbox.read(cx).changes;
        let mut edits = Vec::new();
        for row in self.rows_of(email, cx) {
            let shown = changes.over(&row);
            for (property, value) in line::after(shown.as_deref().unwrap_or(&row), info, patch) {
                edits.push(Edit { row: row.id.clone(), property, value });
            }
        }
        edits
    }

    /// Changes the open conversation. The list shows it at once, and the reader moves on if that
    /// takes it out of the view. `failed` is for putting the reader back.
    pub fn change_conversation(
        &mut self,
        email: &Id,
        conversation: &Conversation,
        patch: Patch,
        done: Option<&'static str>,
        undo: Option<Patch>,
        cx: &mut Context<Self>,
        failed: impl FnOnce(&mut App) + 'static,
    ) {
        let edits = self.edits_for(email, &patch, cx);
        let shown = |edit: &Edit| {
            let value = self.cell(self.row(&edit.row, cx)?, &edit.property, cx);
            Some(Edit { value, ..edit.clone() })
        };
        let before: Vec<Edit> = edits.iter().filter_map(shown).collect();
        let leaving = self.leaving(&edits, cx);
        let thread = conversation.thread.id.clone();
        self.move_on(&leaving, cx);
        self.mailbox.update(cx, |mailbox, cx| {
            mailbox.change_conversation(&thread, patch, &edits, cx, |wrong, cx| {
                if wrong.is_some() {
                    failed(cx);
                }
                say_if_wrong(wrong, cx);
            });
        });
        let Some(done) = done else {
            return;
        };
        let mut toast = Toast::new(done);
        if let Some(undo) = undo {
            let mailbox = self.mailbox.clone();
            toast = toast.action("Undo", move |_, cx| {
                mailbox.update(cx, |mailbox, cx| {
                    mailbox.change_conversation(&thread, undo.clone(), &before, cx, say_if_wrong);
                });
            });
        }
        toast.show(cx);
    }

    /// An email was opened, which reads it on the server: its line catches up without a reload.
    pub fn was_read(&mut self, email: &Id, cx: &mut Context<Self>) {
        let unread = self
            .sections
            .iter()
            .flat_map(|section| &section.lines)
            .any(|line| line.is_open(Some(email)) && line.unread);
        if !unread {
            return;
        }
        let patch = Patch { unread: Some(false), ..Patch::default() };
        let mut edits = self.edits_for(email, &patch, cx);
        edits.retain(|edit| {
            self.row(&edit.row, cx)
                .is_some_and(|row| row.values.get(&edit.property) != Some(&edit.value))
        });
        self.mailbox.update(cx, |mailbox, cx| {
            mailbox.lay_over(&edits, cx);
            mailbox.refresh_boot(cx);
        });
    }
}

fn say_if_wrong(wrong: Option<SharedString>, cx: &mut App) {
    if let Some(why) = wrong {
        Toast::new(why).error().show(cx);
    }
}

/// "Archived", or "3 conversations archived".
fn many(count: usize, done: &str) -> String {
    match count {
        1 => done.to_string(),
        count => format!("{count} conversations {}", done.to_lowercase()),
    }
}
