//! One open database: what it holds, what's on its way, and every change to it.
//!
//! A screen draws straight from here. Whatever was kept from last time is there in the first
//! frame, an edit shows before the server has it, and what other people do arrives through the
//! database's room.

use crate::date;
use crate::kind::kind_of;
use crate::room::{Delta, Reader};
use crate::value::{Named, Shown, rich, show};
use futures::StreamExt;
use gpui_kit::{App, AppContext, AsyncApp, Context, Entity, EventEmitter, SharedString, Task};
use phoenix_client::{Client, Error, Reply, Socket, SocketEvent};
use phoenix_core::{StoreEvent, store};
use phoenix_model::OpenDatabase;
use phoenix_model::database::{
    ChartData, Database, Filter, FilterGroup, Id, LinkedFile, LinkedPage, Person, Property, Row,
    Rows, View,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const PAGE: u32 = 50;
/// A month of a busy calendar.
const DATED: u32 = 1000;
const MOST: u32 = 10_000;
const TYPING: Duration = Duration::from_millis(220);
const SAVE_VIEW_AFTER: Duration = Duration::from_millis(350);
/// Changes come in bursts; one look covers them.
const SETTLE: Duration = Duration::from_millis(250);
/// Other views are fetched once the first is on screen, so switching to one is instant.
const WARM_AFTER: Duration = Duration::from_millis(600);
const WARM: usize = 8;
const UNDO: usize = 20;
/// More than this is slower to read back than to ask for.
const KEEP_ROWS: usize = 300;
/// How many cells the server changes in one go.
const BULK: usize = 500;
/// The server's own limit on ids in one lookup.
const LOOKUP: usize = 200;

/// Set once a server has said it can't open a database in one request, so it's asked only once.
static NO_OPEN: AtomicBool = AtomicBool::new(false);

pub enum DataEvent {
    /// Something didn't work, in words for whoever did it.
    Trouble(SharedString),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Phase {
    /// Nothing to draw yet.
    Loading,
    Ready,
    /// Deleted, or no longer shared with them.
    Gone,
    Failed(SharedString),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Edit {
    pub row: Id,
    pub property: Id,
    pub value: Value,
}

/// Which dates a calendar shows.
#[derive(Clone, Debug, PartialEq)]
pub struct Dates {
    pub property: Id,
    pub end: Option<Id>,
    pub from: String,
    pub to: String,
}

/// A view's rows, for coming back to it.
#[derive(Clone, Default)]
struct Kept {
    rows: Option<Rows>,
    chart: Option<ChartData>,
    dates: Option<Dates>,
    limit: u32,
}

pub struct Data {
    pub id: Id,
    /// Set when only this row is wanted, for its own page. No view is read then.
    only: Option<Id>,
    pub database: Database,
    pub phase: Phase,
    level: std::sync::Arc<str>,
    pub view_id: Id,
    /// `None` until this view's first rows arrive.
    pub rows: Option<Rows>,
    pub chart: Option<ChartData>,
    /// The dates `rows` were read for.
    pub dates: Option<Dates>,
    pub search: SharedString,
    /// Narrows every view further, for a screen built on one. Never saved.
    extra: Option<FilterGroup>,
    /// Fetching, with something older on screen meanwhile.
    pub busy: bool,
    /// Why the view's rows couldn't be fetched.
    pub query_trouble: Option<SharedString>,
    pub named: Named,
    /// Goes up whenever rows or columns could have moved, for screens that lay them out.
    pub revision: u64,
    limit: u32,
    kept: HashMap<Id, Kept>,
    shown: RefCell<HashMap<(Id, Id), Rc<Shown>>>,
    /// The latest edit of each cell that's still being saved.
    saving: HashMap<(Id, Id), u64>,
    sequence: u64,
    undo: VecDeque<Vec<Edit>>,
    /// Rows the server is still making, and what's been typed into them meanwhile.
    creating: HashMap<Id, Vec<Edit>>,
    /// Rows added here since the view was opened, kept in sight until a reload places them.
    added: Vec<Id>,
    view_changes: HashMap<Id, Map<String, Value>>,
    asked_for: HashSet<Id>,
    /// Groups whose next page is on its way.
    paging: HashSet<String>,
    fetch: Task<()>,
    reload: Option<Task<()>>,
    refetch_schema: bool,
    save_views: Task<()>,
    warm: Task<()>,
    room: Option<(Socket, Task<()>)>,
    leave: Task<()>,
}

impl EventEmitter<DataEvent> for Data {}

#[derive(Deserialize)]
struct Lookup {
    #[serde(default)]
    pages: Vec<LinkedPage>,
    #[serde(default)]
    files: Vec<LinkedFile>,
    #[serde(default)]
    users: Vec<Person>,
}

#[derive(Deserialize)]
struct OneRow {
    row: Row,
}

#[derive(Deserialize)]
struct ManyRows {
    #[serde(default)]
    rows: Vec<Row>,
}

impl Data {
    pub fn open(id: Id, cx: &mut App) -> Entity<Self> {
        Self::make(id, None, cx)
    }

    /// The database's properties and one of its rows.
    pub fn open_row(id: Id, row: Id, cx: &mut App) -> Entity<Self> {
        Self::make(id, Some(row), cx)
    }

    fn make(id: Id, only: Option<Id>, cx: &mut App) -> Entity<Self> {
        cx.new(|cx| {
            let mut this = Self {
                id,
                only,
                database: Database::default(),
                phase: Phase::Loading,
                level: "".into(),
                view_id: "".into(),
                rows: None,
                chart: None,
                dates: None,
                search: SharedString::default(),
                extra: None,
                busy: false,
                query_trouble: None,
                named: Named::default(),
                revision: 0,
                limit: 0,
                kept: HashMap::new(),
                shown: RefCell::default(),
                saving: HashMap::new(),
                sequence: 0,
                undo: VecDeque::new(),
                creating: HashMap::new(),
                added: Vec::new(),
                view_changes: HashMap::new(),
                asked_for: HashSet::new(),
                paging: HashSet::new(),
                fetch: Task::ready(()),
                reload: None,
                refetch_schema: false,
                save_views: Task::ready(()),
                warm: Task::ready(()),
                room: None,
                leave: Task::ready(()),
            };
            let kept = store(cx).read(cx).cache.read_json::<OpenDatabase>(&this.cache_name());
            if let Some(kept) = kept {
                this.take(kept, cx);
            }
            this.follow_dates(cx);
            // The last change to a view may still be waiting for the hand to stop.
            cx.on_app_quit(|this: &mut Self, cx| {
                let writing = this.send_view_changes(cx);
                async move {
                    futures::future::join_all(writing).await;
                }
            })
            .detach();
            this
        })
    }

    /// Dates read the way the person chose in Settings, which is asked for once.
    fn follow_dates(&self, cx: &mut Context<Self>) {
        static ASKED: AtomicBool = AtomicBool::new(false);
        let client = self.client(cx);
        if client.session().is_none() || ASKED.swap(true, Ordering::Relaxed) {
            return;
        }
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Ok(prefs) = client.get::<Value>("/api/me/prefs").await else {
                return ASKED.store(false, Ordering::Relaxed);
            };
            date::follow(&prefs["format"]);
            let _ = this.update(cx, |this, cx| {
                this.shown.borrow_mut().clear();
                this.touched(cx);
            });
        })
        .detach();
    }

    fn cache_name(&self) -> String {
        format!("db-{}", self.id)
    }

    fn client(&self, cx: &App) -> Client {
        store(cx).read(cx).client.clone()
    }

    /// On screen or not. Off screen it lets go of the room after a while.
    pub fn show(&mut self, on: bool, cx: &mut Context<Self>) {
        if on {
            self.leave = Task::ready(());
            if self.room.is_none() && self.client(cx).session().is_some() {
                self.listen(cx);
                self.load(cx);
            }
            return;
        }
        self.leave = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_secs(20)).await;
            let _ = this.update(cx, |this, _| this.room = None);
        });
    }

    // ----- reading ------------------------------------------------------------------------

    pub fn view(&self) -> Option<&View> {
        self.database.views.iter().find(|v| v.id == self.view_id)
    }

    /// The database the view's rows live in.
    pub fn source(&self) -> &Id {
        self.view()
            .map_or(&self.id, |v| if v.database_id.is_empty() { &self.id } else { &v.database_id })
    }

    pub fn properties(&self) -> &[Property] {
        self.database.properties_of(self.source())
    }

    pub fn property(&self, id: &str) -> Option<&Property> {
        self.properties().iter().find(|p| p.id.as_ref() == id)
    }

    pub fn title_property(&self) -> Option<&Property> {
        self.properties().iter().find(|p| p.kind.as_ref() == "title")
    }

    /// The columns of a table: what the view picked, in its order, and always the title.
    pub fn columns(&self) -> Vec<&Property> {
        let all = self.properties();
        let Some(picked) = self.view().and_then(|v| v.visible_properties.as_ref()) else {
            return all.iter().collect();
        };
        let place = |p: &Property| picked.iter().position(|id| *id == p.id).unwrap_or(usize::MAX);
        let mut shown: Vec<_> =
            all.iter().filter(|p| p.kind.as_ref() == "title" || picked.contains(&p.id)).collect();
        shown.sort_by_key(|p| place(p));
        shown
    }

    /// The properties on a card or beside a list's title: only what the view picked.
    pub fn card_properties(&self) -> Vec<&Property> {
        let picked = self.view().and_then(|v| v.visible_properties.as_ref());
        self.properties()
            .iter()
            .filter(|p| {
                p.kind.as_ref() != "title" && picked.is_some_and(|picked| picked.contains(&p.id))
            })
            .collect()
    }

    fn source_can_edit(&self) -> bool {
        let source = self.source();
        self.database.sources.iter().find(|s| s.id == *source).is_none_or(|s| s.can_edit)
    }

    /// Whether rows and values can be changed.
    pub fn can_edit(&self) -> bool {
        matches!(self.level.as_ref(), "full" | "edit") && self.source_can_edit()
    }

    /// Whether properties and views can be.
    pub fn can_shape(&self) -> bool {
        self.can_edit() && !self.database.locked && self.view().is_none_or(|view| !view.locked)
    }

    /// A cell, ready to draw.
    pub fn cell(&self, row: &Row, property: &Property) -> Rc<Shown> {
        let key = (row.id.clone(), property.id.clone());
        if let Some(shown) = self.shown.borrow().get(&key) {
            return shown.clone();
        }
        let value = row.values.get(&property.id).unwrap_or(&Value::Null);
        let mut shown = show(property, value, &self.named);
        if shown.is_empty() && property.kind.as_ref() == "title" && !row.title.is_empty() {
            shown = Shown::Text(SharedString::from(row.title.clone()));
        }
        let shown = Rc::new(shown);
        self.shown.borrow_mut().insert(key, shown.clone());
        shown
    }

    pub fn title(&self, row: &Row) -> SharedString {
        match self.title_property().map(|p| self.cell(row, p)).as_deref() {
            Some(Shown::Text(text)) => text.clone(),
            _ => SharedString::from(row.title.clone()),
        }
    }

    pub fn row(&self, id: &str) -> Option<&Row> {
        self.rows.as_ref()?.find(id)
    }

    /// Whether every row that matches is loaded.
    pub fn complete(&self) -> bool {
        self.rows.as_ref().is_some_and(|rows| {
            rows.next_cursor.is_none()
                && rows.groups.iter().flatten().all(|g| g.next_cursor.is_none())
        })
    }

    fn touched(&mut self, cx: &mut Context<Self>) {
        self.revision += 1;
        cx.notify();
    }

    fn forget_cells(&self, row: &Id) {
        self.shown.borrow_mut().retain(|(id, _), _| id != row);
    }

    // ----- loading ------------------------------------------------------------------------

    pub fn load(&mut self, cx: &mut Context<Self>) {
        let client = self.client(cx);
        if client.session().is_none() {
            // Drawn from disk before the keychain answered; it's shown again after.
            return;
        }
        if let Some(row) = self.only.clone() {
            self.load_row(row, cx);
            if self.named.people.is_empty() {
                self.load_people(cx);
            }
            return;
        }
        let id = self.id.clone();
        let view = (!self.view_id.is_empty()).then(|| self.view_id.clone());
        let (from, to) = match &self.dates {
            Some(dates) => (dates.from.clone(), dates.to.clone()),
            None => month_around(date::today()),
        };
        let started = std::time::Instant::now();
        let more = self.limit > self.base_limit();
        self.fetch = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let opened = fetch_open(&client, &id, view.as_deref(), &from, &to).await;
            tracing::debug!(us = started.elapsed().as_micros() as u64, "database fetched");
            let _ = this.update(cx, |this, cx| match opened {
                Ok(mut opened) => {
                    if this.extra.is_some() {
                        // These are the view's rows, not the ones asked for on top.
                        (opened.result, opened.chart) = (None, None);
                    }
                    let whole = opened.result.is_some() || opened.chart.is_some();
                    this.keep(&opened, cx);
                    this.take(opened, cx);
                    // A server that opens it in steps has said nothing about rows yet. Nor does
                    // this answer hold everything someone had asked to see more of.
                    if !whole || more {
                        this.query(cx);
                    }
                    this.warm_views(cx);
                }
                Err(error) => this.load_failed(&error, cx),
            });
        });
        if self.named.people.is_empty() {
            self.load_people(cx);
        }
    }

    fn load_row(&mut self, row: Id, cx: &mut Context<Self>) {
        let client = self.client(cx);
        let database = client.get::<Database>(&format!("/api/databases/{}", self.id));
        let one = client.get::<OneRow>(&format!("/api/rows/{row}"));
        self.fetch = cx.spawn(async move |this, cx: &mut AsyncApp| {
            // The row's own say on who may change it, which can differ from the database's.
            let level = client.page(&row).await.map(|page| page.permission);
            let (database, one) = futures::future::join(database, one).await;
            let _ = this.update(cx, |this, cx| {
                match (database, one) {
                    (Ok(database), Ok(one)) => {
                        this.level = level.unwrap_or_default();
                        this.take_schema(database);
                        this.phase = Phase::Ready;
                        let rows = Rows { rows: vec![one.row], ..Rows::default() };
                        this.take_rows(rows, cx);
                    }
                    (Err(error), _) | (_, Err(error)) => this.load_failed(&error, cx),
                }
                this.touched(cx);
            });
        });
    }

    fn load_failed(&mut self, error: &Error, cx: &mut Context<Self>) {
        match error {
            Error::SignedOut => store(cx).update(cx, |_, cx| cx.emit(StoreEvent::SignedOut)),
            Error::Refused { status: 403 | 404, .. } => {
                store(cx).read(cx).cache.remove(&self.cache_name());
                self.phase = Phase::Gone;
            }
            // Fine as long as there's something to look at.
            _ if self.phase == Phase::Ready => {}
            _ => self.phase = Phase::Failed(error.to_string().into()),
        }
        cx.notify();
    }

    /// Keeps the default view for next time, which is the one that will be opened.
    fn keep(&self, opened: &OpenDatabase, cx: &mut Context<Self>) {
        if self.only.is_some() {
            return;
        }
        let default = opened.database.view(None).map(|v| v.id.clone());
        let rows = opened.result.as_ref().map_or(0, |rows| rows.each().count());
        if default != opened.view_id || rows > KEEP_ROWS {
            return;
        }
        let (cache, name, copy) =
            (store(cx).read(cx).cache.clone(), self.cache_name(), opened.clone());
        cx.background_spawn(async move { cache.write_json(&name, &copy) }).detach();
    }

    fn take(&mut self, opened: OpenDatabase, cx: &mut Context<Self>) {
        self.named.people.extend(opened.users.into_iter().map(|p| (p.id.clone(), p)));
        self.named.pages.extend(opened.pages.into_iter().map(|p| (p.id.clone(), p)));
        self.named.files.extend(opened.files.into_iter().map(|f| (f.id.clone(), f)));
        self.shown.borrow_mut().clear();
        self.level = opened.level;
        self.take_schema(opened.database);
        self.phase = Phase::Ready;
        if let Some(view) = opened.view_id
            && (self.view_id.is_empty() || self.view().is_none())
        {
            self.view_id = view.clone();
        }
        if self.only.is_some() {
            // Kept from the whole database: its properties serve, its view's rows don't.
            self.view_id = "".into();
            let row = self.only.as_ref().and_then(|id| opened.result.as_ref()?.find(id)).cloned();
            self.rows = row.map(|row| Rows { rows: vec![row], ..Rows::default() });
            return self.touched(cx);
        }
        if self.view_id.is_empty()
            && let Some(view) = self.database.view(None)
        {
            self.view_id = view.id.clone();
        }
        if opened.result.is_some() {
            self.dates = opened.date_window.map(|w| Dates {
                property: w.property_id,
                end: w.end_property_id,
                from: w.from.to_string(),
                to: w.to.to_string(),
            });
            self.take_rows(opened.result.unwrap_or_default(), cx);
        } else if opened.chart.is_some() {
            self.chart = opened.chart;
        }
        self.touched(cx);
    }

    /// Changes made to views here that are still being saved win over what the server says.
    fn take_schema(&mut self, mut database: Database) {
        for (id, change) in &self.view_changes {
            if let Some(view) = database.views.iter_mut().find(|v| v.id == *id) {
                apply_to_view(view, change);
            }
        }
        self.database = database;
        if self.only.is_none() && self.view().is_none() {
            self.view_id = self.database.view(None).map(|v| v.id.clone()).unwrap_or_default();
        }
    }

    fn take_rows(&mut self, mut rows: Rows, cx: &mut Context<Self>) {
        if rows.groups.is_some() {
            // The same rows again, flat.
            rows.rows = Vec::new();
        }
        // What's typed here and still on its way is newer than what was just read.
        if let Some(old) = &self.rows {
            for row in rows.each_mut() {
                let pending = self.saving.keys().filter(|(id, _)| *id == row.id);
                for (_, property) in pending {
                    if let Some(value) = old.find(&row.id).and_then(|r| r.values.get(property)) {
                        row.values.insert(property.clone(), value.clone());
                    }
                }
            }
            for id in &self.added {
                if rows.find(id).is_none()
                    && let Some(row) = old.find(id)
                {
                    let row = row.clone();
                    match &mut rows.groups {
                        None => rows.rows.push(row),
                        Some(groups) => {
                            let home = old
                                .groups
                                .iter()
                                .flatten()
                                .find(|g| g.rows.iter().any(|r| r.id == *id));
                            let home = home.map(|g| g.key.clone());
                            if let Some(group) =
                                groups.iter_mut().find(|g| Some(&g.key) == home.as_ref())
                            {
                                group.rows.push(row);
                            }
                        }
                    }
                }
            }
        }
        let old = self.rows.replace(rows);
        self.busy = false;
        self.query_trouble = None;
        self.shown.borrow_mut().clear();
        // Thousands of rows take a moment to let go of.
        cx.background_spawn(async move { drop(old) }).detach();
        self.name_unknown(cx);
    }

    /// Fetches the names of people, pages and files that rows point at and nobody has told us.
    fn name_unknown(&mut self, cx: &mut Context<Self>) {
        let kinds: Vec<(Id, &'static str)> = self
            .properties()
            .iter()
            .filter_map(|p| match p.kind.as_ref() {
                "relation" => Some((p.id.clone(), "pages")),
                "files" => Some((p.id.clone(), "files")),
                _ => None,
            })
            .collect();
        let Some(rows) = self.rows.as_ref().filter(|_| !kinds.is_empty()) else {
            return;
        };
        let (mut pages, mut files) = (BTreeSet::new(), BTreeSet::new());
        for row in rows.each() {
            for (property, kind) in &kinds {
                let ids = row.values.get(property).and_then(Value::as_array).into_iter().flatten();
                for id in ids.filter_map(Value::as_str) {
                    if self.asked_for.contains(id) {
                        continue;
                    }
                    if *kind == "pages" && !self.named.pages.contains_key(id) {
                        pages.insert(id.to_string());
                    } else if *kind == "files" && !self.named.files.contains_key(id) {
                        files.insert(id.to_string());
                    }
                }
            }
        }
        for (kind, ids) in [("pages", pages), ("files", files)] {
            let ids: Vec<String> = ids.into_iter().collect();
            for some in ids.chunks(LOOKUP) {
                self.asked_for.extend(some.iter().map(|id| Id::from(id.as_str())));
                let reply = self
                    .client(cx)
                    .get::<Lookup>(&format!("/api/{kind}/lookup?ids={}", some.join(",")));
                self.take_names(reply, cx);
            }
        }
    }

    fn load_people(&mut self, cx: &mut Context<Self>) {
        let reply = self.client(cx).get::<Lookup>("/api/members");
        self.take_names(reply, cx);
    }

    fn take_names(&mut self, reply: Reply<Lookup>, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Ok(found) = reply.await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                this.name(found.users, found.pages, found.files, cx);
            });
        })
        .detach();
    }

    /// Learns who and what some ids are.
    pub fn name(
        &mut self,
        people: Vec<Person>,
        pages: Vec<LinkedPage>,
        files: Vec<LinkedFile>,
        cx: &mut Context<Self>,
    ) {
        self.named.people.extend(people.into_iter().map(|p| (p.id.clone(), p)));
        self.named.pages.extend(pages.into_iter().map(|p| (p.id.clone(), p)));
        self.named.files.extend(files.into_iter().map(|f| (f.id.clone(), f)));
        self.shown.borrow_mut().clear();
        cx.notify();
    }

    // ----- a view's rows --------------------------------------------------------------------

    pub fn go_to_view(&mut self, id: &Id, cx: &mut Context<Self>) {
        if self.view_id == *id || !self.database.views.iter().any(|v| v.id == *id) {
            return;
        }
        let left = Kept {
            rows: self.rows.take(),
            chart: self.chart.take(),
            dates: self.dates.take(),
            limit: self.limit,
        };
        if self.search.is_empty() {
            self.kept.insert(self.view_id.clone(), left);
        }
        self.view_id = id.clone();
        self.search = SharedString::default();
        self.added.clear();
        self.shown.borrow_mut().clear();
        let kept = self.kept.remove(id).unwrap_or_default();
        (self.rows, self.chart, self.dates, self.limit) =
            (kept.rows, kept.chart, kept.dates, kept.limit);
        self.query_trouble = None;
        self.touched(cx);
        self.query(cx);
    }

    fn base_limit(&self) -> u32 {
        self.view().and_then(|v| v.number("loadLimit")).map_or(PAGE, |n| n as u32)
    }

    /// The view's own filter, and whatever is asked for on top of it.
    fn filter_of(&self, view: &View) -> Option<FilterGroup> {
        match (&view.filter, &self.extra) {
            (Some(own), Some(extra)) => Some(FilterGroup {
                op: "and".into(),
                conditions: vec![Filter::Group(own.clone()), Filter::Group(extra.clone())],
            }),
            (own, extra) => own.clone().or_else(|| extra.clone()),
        }
    }

    /// Narrows every view by something that isn't saved with any of them.
    pub fn set_extra_filter(&mut self, extra: Option<FilterGroup>, cx: &mut Context<Self>) {
        if self.extra == extra {
            return;
        }
        self.extra = extra;
        self.kept.clear();
        self.added.clear();
        self.query(cx);
        if self.phase == Phase::Ready {
            self.warm_views(cx);
        }
        cx.notify();
    }

    fn query_body(&self, view: &View, search: &str, dates: Option<&Dates>, limit: u32) -> Value {
        let mut body = json!({
            "viewId": view.id,
            "sorts": view.sorts,
            "search": search,
            "limit": limit.clamp(1, MOST),
            "includeAggregations": true,
            "timezone": date::zone_name(),
        });
        if let Some(filter) = self.filter_of(view) {
            body["filter"] = json!(filter);
        }
        if let Some(group) = &view.group {
            body["groupBy"] = json!(group);
        }
        if let Some(group) = &view.sub_group {
            body["subGroupBy"] = json!(group);
        }
        if let Some(dates) = dates {
            body["dateWindow"] = json!({
                "propertyId": dates.property,
                "endPropertyId": dates.end,
                "from": dates.from,
                "to": dates.to,
            });
        }
        body
    }

    /// Gets the view's rows again. What's on screen stays until they come.
    pub fn query(&mut self, cx: &mut Context<Self>) {
        self.query_after(None, cx);
    }

    fn query_after(&mut self, wait: Option<Duration>, cx: &mut Context<Self>) {
        if let Some(row) = self.only.clone() {
            self.reload = None;
            return self.load_row(row, cx);
        }
        let Some(view) = self.view().cloned() else {
            return;
        };
        self.reload = None;
        self.busy = true;
        let client = self.client(cx);
        let source = self.source().clone();
        if view.layout.as_ref() == "chart" {
            let body = chart_body(&view).map(|mut body| {
                body["filter"] = json!(self.filter_of(&view));
                body
            });
            self.fetch = cx.spawn(async move |this, cx: &mut AsyncApp| {
                if let Some(wait) = wait {
                    cx.background_executor().timer(wait).await;
                }
                let chart = match body {
                    Some(body) => client
                        .send(Method::POST, &format!("/api/databases/{source}/aggregate"), &body)
                        .await
                        .map(Some),
                    None => Ok(None),
                };
                let _ = this.update(cx, |this, cx| {
                    this.busy = false;
                    match chart {
                        Ok(chart) => {
                            this.chart = chart;
                            this.query_trouble = None;
                        }
                        Err(error) => this.query_failed(&error, cx),
                    }
                    this.touched(cx);
                });
            });
            return;
        }
        if !crate::kind::LAYOUTS.contains(&view.layout.as_ref()) {
            self.busy = false;
            return;
        }
        let dates = self.dates.clone().filter(|_| view.layout.as_ref() == "calendar");
        let limit = if dates.is_some() { DATED } else { self.limit.max(self.base_limit()) };
        let body = self.query_body(&view, &self.search, dates.as_ref(), limit);
        let started = std::time::Instant::now();
        self.fetch = cx.spawn(async move |this, cx: &mut AsyncApp| {
            if let Some(wait) = wait {
                cx.background_executor().timer(wait).await;
            }
            let rows: Result<Rows, _> =
                client.send(Method::POST, &format!("/api/databases/{source}/query"), &body).await;
            tracing::debug!(us = started.elapsed().as_micros() as u64, "rows fetched");
            let _ = this.update(cx, |this, cx| {
                match rows {
                    Ok(rows) => this.take_rows(rows, cx),
                    Err(error) => this.query_failed(&error, cx),
                }
                this.touched(cx);
            });
        });
    }

    fn query_failed(&mut self, error: &Error, cx: &mut Context<Self>) {
        self.busy = false;
        if *error == Error::SignedOut {
            store(cx).update(cx, |_, cx| cx.emit(StoreEvent::SignedOut));
        } else if self.rows.is_none() && self.chart.is_none() {
            self.query_trouble = Some(error.to_string().into());
        }
    }

    pub fn set_search(&mut self, search: SharedString, cx: &mut Context<Self>) {
        if self.search != search {
            self.search = search;
            self.added.clear();
            self.query_after(Some(TYPING), cx);
            cx.notify();
        }
    }

    pub fn set_dates(&mut self, dates: Dates, cx: &mut Context<Self>) {
        if self.dates.as_ref() != Some(&dates) {
            self.dates = Some(dates);
            self.query(cx);
            cx.notify();
        }
    }

    /// The next page, wherever it's asked for: a group's rows load along with every group's.
    pub fn load_more(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let Some(rows) = &self.rows else {
            return;
        };
        let loaded = match &rows.groups {
            Some(groups) => groups.iter().map(|g| g.rows.len()).max().unwrap_or(0),
            None => rows.rows.len(),
        } as u32;
        // Twice as much each time: someone scrolling for a row wants to get there.
        let step = self.base_limit().max(loaded).min(1000);
        self.limit = (loaded + step).min(MOST);
        self.query(cx);
        cx.notify();
    }

    /// The next page of one group, leaving the others as they are.
    pub fn load_more_in(&mut self, group: &str, cx: &mut Context<Self>) {
        let cursor = self.rows.as_ref().and_then(|rows| {
            rows.groups.iter().flatten().find(|other| &*other.key == group)?.next_cursor.clone()
        });
        let (Some(cursor), Some(view)) = (cursor, self.view().cloned()) else {
            return;
        };
        if !self.paging.insert(group.to_string()) {
            return;
        }
        let mut body = self.query_body(&view, &self.search, None, self.base_limit());
        body["groupKey"] = json!(group);
        body["cursor"] = json!(cursor);
        let path = format!("/api/databases/{}/query", self.source());
        let reply = self.client(cx).send::<Rows>(Method::POST, &path, &body);
        let (group, view) = (group.to_string(), view.id);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let more = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.paging.remove(&group);
                if this.view_id != view {
                    return;
                }
                match more {
                    Ok(more) => this.add_page(&group, &cursor, more, cx),
                    Err(error) => this.trouble(&error, "Couldn’t load more", cx),
                }
                this.touched(cx);
            });
        })
        .detach();
        cx.notify();
    }

    pub fn is_paging(&self, group: &str) -> bool {
        self.paging.contains(group)
    }

    fn add_page(&mut self, key: &str, cursor: &str, more: Rows, cx: &mut Context<Self>) {
        let groups = self.rows.as_mut().and_then(|rows| rows.groups.as_mut());
        let Some(group) = groups.into_iter().flatten().find(|group| &*group.key == key) else {
            return;
        };
        // The view may have been read again meanwhile.
        if group.next_cursor.as_deref() != Some(cursor) {
            return;
        }
        let page = more.groups.into_iter().flatten().next().unwrap_or_default();
        let here: HashSet<Id> = group.rows.iter().map(|row| row.id.clone()).collect();
        group.rows.extend(page.rows.into_iter().filter(|row| !here.contains(&row.id)));
        group.next_cursor = page.next_cursor;
        if !page.sub_groups.is_empty() {
            group.sub_groups = page.sub_groups;
        }
        self.name_unknown(cx);
    }

    /// Looks again soon, without anyone waiting on it.
    fn look_again(&mut self, cx: &mut Context<Self>) {
        if self.reload.is_some() {
            return;
        }
        self.reload = Some(cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SETTLE).await;
            let _ = this.update(cx, |this, cx| {
                this.reload = None;
                if !this.saving.is_empty() || !this.creating.is_empty() {
                    // It would only be out of date. The last save asks again.
                    return;
                }
                let loaded = this.rows.as_ref().map_or(0, |rows| match &rows.groups {
                    Some(groups) => groups.iter().map(|g| g.rows.len()).max().unwrap_or(0),
                    None => rows.rows.len(),
                });
                this.limit = this.limit.max(loaded as u32);
                if std::mem::take(&mut this.refetch_schema) {
                    this.load_schema(cx);
                } else {
                    this.query(cx);
                }
            });
        }));
    }

    fn load_schema(&mut self, cx: &mut Context<Self>) {
        let reply = self.client(cx).get::<Database>(&format!("/api/databases/{}", self.id));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let database = reply.await;
            let _ = this.update(cx, |this, cx| match database {
                Ok(database) => {
                    this.take_schema(database);
                    this.shown.borrow_mut().clear();
                    this.touched(cx);
                    this.query(cx);
                }
                Err(error) => this.load_failed(&error, cx),
            });
        })
        .detach();
    }

    /// Everything again: the properties and views as well as the rows.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        self.refetch_schema = true;
        self.look_again(cx);
    }

    /// Fetches the views beside this one, so going to them is instant.
    fn warm_views(&mut self, cx: &mut Context<Self>) {
        if self.search.is_empty() {
            let client = self.client(cx);
            let waiting: Vec<_> = self
                .database
                .views
                .iter()
                .filter(|v| {
                    v.id != self.view_id
                        && !self.kept.contains_key(&v.id)
                        && matches!(v.layout.as_ref(), "table" | "board" | "list" | "gallery")
                })
                .take(WARM)
                .map(|v| {
                    let limit = v.number("loadLimit").map_or(PAGE, |n| n as u32).min(200);
                    let source = if v.database_id.is_empty() { &self.id } else { &v.database_id };
                    let path = format!("/api/databases/{source}/query");
                    (v.id.clone(), path, self.query_body(v, "", None, limit))
                })
                .collect();
            self.warm = cx.spawn(async move |this, cx: &mut AsyncApp| {
                cx.background_executor().timer(WARM_AFTER).await;
                for (id, path, body) in waiting {
                    let rows: Result<Rows, _> = client.send(Method::POST, &path, &body).await;
                    let Ok(mut rows) = rows else {
                        return;
                    };
                    if rows.groups.is_some() {
                        rows.rows = Vec::new();
                    }
                    let _ = this.update(cx, |this, _| {
                        if this.view_id != id {
                            this.kept.entry(id).or_default().rows = Some(rows);
                        }
                    });
                }
            });
        }
    }

    // ----- cells ----------------------------------------------------------------------------

    /// Changes cells: here at once, then on the server. What can't be saved goes back.
    pub fn edit(&mut self, edits: Vec<Edit>, cx: &mut Context<Self>) {
        let edits: Vec<Edit> = edits
            .into_iter()
            .filter(|edit| self.row(&edit.row).is_some_and(|row| self.can_change(row)))
            .filter(|edit| self.value_of(&edit.row, &edit.property) != edit.value)
            .collect();
        if edits.is_empty() {
            return;
        }
        let before = edits
            .iter()
            .map(|edit| Edit { value: self.value_of(&edit.row, &edit.property), ..edit.clone() });
        let before: Vec<Edit> = before.collect();
        if self.undo.len() == UNDO {
            self.undo.pop_front();
        }
        self.undo.push_back(before.clone());
        self.write(edits, before, cx);
    }

    pub fn undo(&mut self, cx: &mut Context<Self>) {
        if let Some(edits) = self.undo.pop_back() {
            let before = edits.iter().map(|edit| Edit {
                value: self.value_of(&edit.row, &edit.property),
                ..edit.clone()
            });
            let before = before.collect();
            self.write(edits, before, cx);
        }
    }

    pub fn can_change(&self, row: &Row) -> bool {
        self.can_edit() && row.restricted.as_ref().is_none_or(|r| r.member || &*r.mode != "comment")
    }

    pub fn value_of(&self, row: &str, property: &str) -> Value {
        self.row(row).and_then(|row| row.values.get(property)).cloned().unwrap_or(Value::Null)
    }

    fn put(&mut self, edits: &[Edit]) {
        let title = self.title_property().map(|p| p.id.clone());
        let mut by_row: HashMap<&Id, Vec<&Edit>> = HashMap::new();
        for edit in edits {
            by_row.entry(&edit.row).or_default().push(edit);
            self.shown.borrow_mut().remove(&(edit.row.clone(), edit.property.clone()));
        }
        for row in self.rows.iter_mut().flat_map(Rows::each_mut) {
            for edit in by_row.get(&row.id).into_iter().flatten() {
                if Some(&edit.property) == title.as_ref() {
                    row.title = crate::value::plain(&edit.value).into();
                }
                row.values.insert(edit.property.clone(), edit.value.clone());
            }
        }
    }

    fn write(&mut self, edits: Vec<Edit>, before: Vec<Edit>, cx: &mut Context<Self>) {
        self.put(&edits);
        self.touched(cx);
        // A row the server hasn't made yet: what's typed waits with it.
        let (waiting, ready): (Vec<_>, Vec<_>) =
            edits.into_iter().partition(|edit| self.creating.contains_key(&edit.row));
        for edit in waiting {
            self.creating.entry(edit.row.clone()).or_default().push(edit);
        }
        if !ready.is_empty() {
            self.save(ready, before, cx);
        }
    }

    fn save(&mut self, mut edits: Vec<Edit>, before: Vec<Edit>, cx: &mut Context<Self>) {
        while edits.len() > BULK {
            let rest = edits.split_off(BULK);
            let some = std::mem::replace(&mut edits, rest);
            self.save(some, before.clone(), cx);
        }
        self.sequence += 1;
        let sequence = self.sequence;
        for edit in &edits {
            self.saving.insert((edit.row.clone(), edit.property.clone()), sequence);
        }
        let rows: HashSet<&Id> = edits.iter().map(|edit| &edit.row).collect();
        let client = self.client(cx);
        let reply: Reply<ManyRows> = if rows.len() == 1 {
            let values: Map<String, Value> =
                edits.iter().map(|e| (e.property.to_string(), e.value.clone())).collect();
            let path = format!("/api/rows/{}/values", edits[0].row);
            let one = client.send::<OneRow>(Method::PATCH, &path, &json!({ "values": values }));
            Box::pin(async move { Ok(ManyRows { rows: vec![one.await?.row] }) })
        } else {
            let cells: Vec<Value> = edits
                .iter()
                .map(|e| json!({ "pageId": e.row, "propertyId": e.property, "value": e.value }))
                .collect();
            let path = format!("/api/databases/{}/rows/bulk", self.source());
            client.send(Method::POST, &path, &json!({ "cells": cells }))
        };
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let saved = reply.await;
            let _ = this.update(cx, |this, cx| {
                // Only what hasn't been changed again since.
                let ours: Vec<&Edit> = edits
                    .iter()
                    .filter(|e| {
                        this.saving.get(&(e.row.clone(), e.property.clone())) == Some(&sequence)
                    })
                    .collect();
                for edit in &ours {
                    this.saving.remove(&(edit.row.clone(), edit.property.clone()));
                }
                match saved {
                    Ok(saved) => {
                        for row in saved.rows {
                            this.settle_row(row);
                        }
                        let touched = edits.iter().any(|edit| this.moves_rows(&edit.property));
                        let new_option = edits.iter().any(|edit| names_new_option(&edit.value));
                        if new_option {
                            this.refetch_schema = true;
                        }
                        if touched || new_option {
                            this.look_again(cx);
                        }
                        this.name_unknown(cx);
                    }
                    Err(error) => {
                        let back: Vec<Edit> = before
                            .iter()
                            .filter(|b| {
                                ours.iter().any(|e| e.row == b.row && e.property == b.property)
                            })
                            .cloned()
                            .collect();
                        this.put(&back);
                        this.trouble(&error, "Couldn’t save that change", cx);
                    }
                }
                this.touched(cx);
            });
        })
        .detach();
    }

    /// Whether changing a property can change which rows a view shows, their order, or a total.
    fn moves_rows(&self, property: &str) -> bool {
        let Some(view) = self.view() else {
            return false;
        };
        let uses = |id: &str| {
            view.sorts.iter().any(|s| s.property.as_ref() == id)
                || view.filter.as_ref().is_some_and(|f| filters_on(f, id))
                || view.group.as_ref().is_some_and(|g| g.property_id.as_ref() == id)
                || view.sub_group.as_ref().is_some_and(|g| g.property_id.as_ref() == id)
                || view.aggregation(id).is_some()
        };
        uses(property)
            || !self.search.is_empty()
            // A formula or total over it could be what the view goes by.
            || self.properties().iter().any(|p| kind_of(&p.kind).computed && uses(&p.id))
    }

    /// The server's copy of a row, except for what's still being changed here.
    fn settle_row(&mut self, mut fresh: Row) {
        self.forget_cells(&fresh.id);
        let saving = &self.saving;
        for row in self.rows.iter_mut().flat_map(Rows::each_mut).filter(|r| r.id == fresh.id) {
            for ((_, property), _) in saving.iter().filter(|((id, _), _)| *id == fresh.id) {
                if let Some(value) = row.values.get(property) {
                    fresh.values.insert(property.clone(), value.clone());
                }
            }
            if row.sort_index != 0.0 {
                fresh.sort_index = row.sort_index;
            }
            fresh.restricted = fresh.restricted.take().or_else(|| row.restricted.clone());
            *row = fresh.clone();
        }
    }

    pub fn trouble(&mut self, error: &Error, what: &str, cx: &mut Context<Self>) {
        if *error == Error::SignedOut {
            store(cx).update(cx, |_, cx| cx.emit(StoreEvent::SignedOut));
            return;
        }
        let words = match error {
            Error::Refused { message, .. } => message.clone(),
            _ => format!("{what}. {error}"),
        };
        cx.emit(DataEvent::Trouble(words.into()));
    }

    // ----- rows -----------------------------------------------------------------------------

    /// Adds a row and returns its id. It's there to type into at once.
    pub fn add_row(
        &mut self,
        mut values: Map<String, Value>,
        group: Option<&str>,
        index: Option<usize>,
        title: &str,
        cx: &mut Context<Self>,
    ) -> Id {
        let id = Id::from(new_id());
        let grouped_by = self.view().and_then(|v| v.group.as_ref()).map(|g| g.property_id.clone());
        if let (Some(property), Some(key)) = (grouped_by.and_then(|p| self.property(&p)), group)
            && !key.is_empty()
        {
            values.insert(property.id.to_string(), group_value(property, key));
        }
        if !title.is_empty()
            && let Some(property) = self.title_property()
        {
            values.insert(property.id.to_string(), rich(title));
        }
        let mut row = Row { id: id.clone(), title: title.into(), ..Row::default() };
        row.values = values.iter().map(|(k, v)| (k.as_str().into(), v.clone())).collect();
        for property in self.properties() {
            if let Some(default) = property.config.get("defaultOptionId").filter(|v| v.is_string())
                && property.kind.as_ref() == "status"
            {
                row.values.entry(property.id.clone()).or_insert_with(|| default.clone());
            }
        }
        if let Some(rows) = &mut self.rows {
            rows.total += 1;
            let list = match (&mut rows.groups, group) {
                (Some(groups), key) => {
                    let key = key.unwrap_or("");
                    let at = groups.iter().position(|g| g.key.as_ref() == key).unwrap_or(0);
                    groups.get_mut(at).map(|group| {
                        group.count += 1;
                        &mut group.rows
                    })
                }
                (None, _) => Some(&mut rows.rows),
            };
            if let Some(list) = list {
                let at = index.unwrap_or(list.len()).min(list.len());
                row.sort_index = between(
                    at.checked_sub(1).and_then(|ix| list.get(ix)).map(|r| r.sort_index),
                    list.get(at).map(|r| r.sort_index),
                );
                list.insert(at, row);
            }
        }
        self.added.push(id.clone());
        self.creating.insert(id.clone(), Vec::new());
        self.touched(cx);

        let mut body = json!({ "id": id, "values": values });
        if let Some(index) = index.filter(|_| group.is_none()) {
            body["index"] = json!(index);
        }
        let path = format!("/api/databases/{}/rows", self.source());
        let reply = self.client(cx).send::<OneRow>(Method::POST, &path, &body);
        let new = id.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = reply.await;
            let _ = this.update(cx, |this, cx| {
                let typed = this.creating.remove(&new).unwrap_or_default();
                match made {
                    Ok(made) => {
                        this.settle_row(made.row);
                        if !typed.is_empty() {
                            this.put(&typed);
                            this.save(typed, Vec::new(), cx);
                        } else if this.view().is_some_and(|v| {
                            v.options.contains_key("aggregations") || !v.sorts.is_empty()
                        }) {
                            this.look_again(cx);
                        }
                    }
                    Err(error) => {
                        this.added.retain(|id| *id != new);
                        if let Some(rows) = &mut this.rows {
                            rows.remove(|row| row.id == new);
                        }
                        this.trouble(&error, "Couldn’t add the row", cx);
                    }
                }
                this.touched(cx);
            });
        })
        .detach();
        id
    }

    /// Adds filled in rows all at once, as a paste does. They show when the server has made them.
    pub fn add_rows(&mut self, rows: Vec<Map<String, Value>>, cx: &mut Context<Self>) {
        let path = format!("/api/databases/{}/rows/bulk", self.source());
        // The server counts a row as its cells, or as one when it's empty.
        let widest = rows.iter().map(Map::len).max().unwrap_or(0) + 1;
        let made: Vec<Reply<Value>> = rows
            .chunks((BULK / widest).max(1))
            .map(|some| self.client(cx).send(Method::POST, &path, &json!({ "creates": some })))
            .collect();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            for reply in made {
                if let Err(error) = reply.await {
                    let _ = this.update(cx, |this, cx| {
                        this.trouble(&error, "Couldn’t add every row", cx);
                    });
                    break;
                }
            }
            let _ = this.update(cx, |this, cx| {
                this.refetch_schema = true;
                this.look_again(cx);
            });
        })
        .detach();
    }

    /// Whether anything typed here is still on its way to the server.
    pub fn is_saving(&self) -> bool {
        !self.saving.is_empty() || !self.creating.is_empty()
    }

    pub fn is_creating(&self, row: &str) -> bool {
        self.creating.contains_key(row)
    }

    pub fn delete_rows(&mut self, ids: Vec<Id>, cx: &mut Context<Self>) {
        let before = self.rows.clone();
        if let Some(rows) = &mut self.rows {
            rows.remove(|row| ids.contains(&row.id));
        }
        self.added.retain(|id| !ids.contains(id));
        self.touched(cx);
        let path = format!("/api/databases/{}/delete-rows", self.source());
        let reply = self.client(cx).send::<Value>(Method::POST, &path, &json!({ "pageIds": ids }));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let deleted = reply.await;
            let _ = this.update(cx, |this, cx| match deleted {
                Ok(_) => this.look_again(cx),
                Err(error) => {
                    this.rows = before;
                    this.trouble(&error, "Couldn’t delete the rows", cx);
                    this.touched(cx);
                }
            });
        })
        .detach();
    }

    pub fn duplicate_rows(&mut self, ids: Vec<Id>, cx: &mut Context<Self>) {
        let path = format!("/api/databases/{}/duplicate-rows", self.source());
        let body = json!({ "pageIds": ids });
        self.change(Method::POST, &path, &body, "Couldn’t duplicate the rows", cx);
    }

    /// Moves a row between two others, and into another group if `to` is a different one.
    pub fn move_row(
        &mut self,
        id: &Id,
        from: Option<&str>,
        to: Option<&str>,
        index: usize,
        cx: &mut Context<Self>,
    ) {
        let grouped_by = self.view().and_then(|v| v.group.as_ref()).map(|g| g.property_id.clone());
        let sorted = self.view().is_some_and(|v| !v.sorts.is_empty());
        let property = grouped_by.and_then(|p| self.property(&p)).cloned();
        let crossing = from != to;
        let Some(rows) = &mut self.rows else {
            return;
        };
        let Some(row) = rows.find(id).cloned() else {
            return;
        };
        let value = match (&property, to) {
            (Some(property), Some(to)) if crossing => {
                Some(moved_value(property, row.values.get(&property.id), from.unwrap_or(""), to))
            }
            _ => None,
        };
        let mut row = row;
        if let (Some(property), Some(value)) = (&property, &value) {
            row.values.insert(property.id.clone(), value.clone());
        }
        let keys = property
            .as_ref()
            .filter(|_| crossing)
            .map(|p| group_keys(p, row.values.get(&p.id).unwrap_or(&Value::Null)));
        let place = |list: &mut Vec<Row>, mut row: Row| {
            list.retain(|r| r.id != *id);
            let at = index.min(list.len());
            let above = at.checked_sub(1).and_then(|ix| list.get(ix));
            let (above_id, below_id) =
                (above.map(|r| r.id.clone()), list.get(at).map(|r| r.id.clone()));
            if !sorted {
                row.sort_index =
                    between(above.map(|r| r.sort_index), list.get(at).map(|r| r.sort_index));
            }
            list.insert(at, row);
            (above_id, below_id)
        };
        let (after, before) = match &mut rows.groups {
            None => place(&mut rows.rows, row),
            Some(groups) => {
                let mut around = (None, None);
                for group in groups {
                    let had = group.rows.iter().any(|r| r.id == *id);
                    if Some(group.key.as_ref()) == to {
                        around = place(&mut group.rows, row.clone());
                        group.count += u32::from(!had);
                    } else if had
                        && keys.as_ref().is_some_and(|keys| !keys.contains(&group.key.to_string()))
                    {
                        group.rows.retain(|r| r.id != *id);
                        group.count = group.count.saturating_sub(1);
                    }
                }
                around
            }
        };
        self.forget_cells(id);
        self.touched(cx);

        let mut waiting: Vec<Reply<Value>> = Vec::new();
        let client = self.client(cx);
        if let (Some(property), Some(value)) = (&property, value) {
            let values = json!({ "values": { property.id.to_string(): value } });
            waiting.push(client.send(Method::PATCH, &format!("/api/rows/{id}/values"), &values));
        }
        if !sorted && (after.is_some() || before.is_some()) {
            let body = json!({
                "databaseId": self.source(), "pageId": id, "beforeId": before, "afterId": after,
                "groupKey": to, "viewId": self.view_id,
            });
            waiting.push(client.send(Method::POST, "/api/rows/reorder", &body));
        }
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            for reply in waiting {
                if let Err(error) = reply.await {
                    let _ = this.update(cx, |this, cx| {
                        this.trouble(&error, "Couldn’t move the row", cx);
                        this.look_again(cx);
                    });
                    return;
                }
            }
            let _ = this.update(cx, |this, cx| {
                if crossing {
                    this.look_again(cx);
                }
            });
        })
        .detach();
    }

    /// Presses a row's button and shows what it did.
    pub fn press(&mut self, row: &Id, property: &Id, cx: &mut Context<Self>) {
        let body = json!({ "propertyId": property });
        let path = format!("/api/rows/{row}/button");
        self.change(Method::POST, &path, &body, "The button could not finish", cx);
    }

    /// A change that's only worth showing once it's happened.
    pub fn change(
        &mut self,
        method: Method,
        path: &str,
        body: &Value,
        trouble: &'static str,
        cx: &mut Context<Self>,
    ) {
        let reply = self.client(cx).send::<Value>(method, path, body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| match done {
                Ok(_) => this.refresh(cx),
                Err(error) => this.trouble(&error, trouble, cx),
            });
        })
        .detach();
    }

    /// Shows values that something else is saving, until the next read brings the server's own.
    pub fn show_values(&mut self, edits: &[Edit], cx: &mut Context<Self>) {
        self.put(edits);
        self.touched(cx);
    }

    /// Changes a property's name, or part of its settings: here at once, then on the server.
    pub fn change_property(&mut self, id: &Id, change: &Value, cx: &mut Context<Self>) {
        let source = self.source().clone();
        let own = &mut self.database;
        let about = own
            .properties
            .iter_mut()
            .chain(
                own.sources.iter_mut().filter(|s| s.id == source).flat_map(|s| &mut s.properties),
            )
            .filter(|property| property.id == *id);
        for property in about {
            if let Some(name) = change["name"].as_str() {
                property.name = name.into();
            }
            for (key, value) in change["config"].as_object().into_iter().flatten() {
                property.config.insert(key.clone(), value.clone());
            }
        }
        self.shown.borrow_mut().clear();
        self.touched(cx);
        let path = format!("/api/properties/{id}");
        self.change(Method::PATCH, &path, change, "Couldn’t save the property", cx);
    }

    /// One the server has just made, shown before everything is read again.
    pub fn add_property(&mut self, property: Property) {
        let source = self.source().clone();
        let id = property.id.clone();
        let own = match self.database.sources.iter_mut().find(|s| s.id == source) {
            Some(source) if !source.properties.is_empty() => &mut source.properties,
            _ => &mut self.database.properties,
        };
        if !own.iter().any(|other| other.id == id) {
            own.push(property);
        }
    }

    /// Asks for something to be made, and hands over what the server says once it has.
    pub fn ask<T: serde::de::DeserializeOwned + Send + 'static>(
        &mut self,
        method: Method,
        path: &str,
        body: &Value,
        trouble: &'static str,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Self, T, &mut Context<Self>) + 'static,
    ) {
        let reply = self.client(cx).send::<T>(method, path, body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = reply.await;
            let _ = this.update(cx, |this, cx| match made {
                Ok(made) => {
                    done(this, made, cx);
                    this.refresh(cx);
                }
                Err(error) => this.trouble(&error, trouble, cx),
            });
        })
        .detach();
    }

    // ----- views ----------------------------------------------------------------------------

    /// Changes the view on screen. Someone who can't edit sees it for themselves only.
    pub fn change_view(&mut self, change: Value, cx: &mut Context<Self>) {
        let id = self.view_id.clone();
        self.change_a_view(&id, change, cx);
    }

    pub fn change_a_view(&mut self, id: &Id, change: Value, cx: &mut Context<Self>) {
        let Value::Object(change) = change else {
            return;
        };
        let Some(view) = self.database.views.iter_mut().find(|v| v.id == *id) else {
            return;
        };
        apply_to_view(view, &change);
        let asks = ["filter", "sorts", "group", "subGroup", "layout"];
        let in_options = [
            "aggregations",
            "loadLimit",
            "chartType",
            "xAxis",
            "yAxis",
            "groupBy",
            "dateProperty",
            "endDateProperty",
        ];
        let options = change.get("options").and_then(Value::as_object);
        let requery = *id == self.view_id
            && (asks.iter().any(|key| change.contains_key(*key))
                || options.is_some_and(|o| in_options.iter().any(|key| o.contains_key(*key))));
        self.kept.remove(id);
        if change.contains_key("layout") {
            (self.rows, self.chart, self.dates) = (None, None, None);
        }
        self.touched(cx);
        if requery {
            self.query_after(Some(Duration::from_millis(60)), cx);
        }
        if !self.can_shape() {
            return;
        }
        let waiting = self.view_changes.entry(id.clone()).or_default();
        for (key, value) in change {
            match (waiting.get_mut(&key), value) {
                (Some(Value::Object(old)), Value::Object(new)) if key == "options" => {
                    old.extend(new);
                }
                (_, value) => {
                    waiting.insert(key, value);
                }
            }
        }
        self.save_views = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(SAVE_VIEW_AFTER).await;
            let sent = this.update(cx, |this, cx| {
                let ids: Vec<Id> = this.view_changes.keys().cloned().collect();
                (ids, this.send_view_changes(cx))
            });
            let Ok((_, replies)) = sent else {
                return;
            };
            for saved in futures::future::join_all(replies).await {
                if let Err(error) = saved {
                    let _ = this.update(cx, |this, cx| {
                        this.trouble(&error, "Couldn’t save the view", cx);
                        this.refresh(cx);
                    });
                }
            }
        });
    }

    fn send_view_changes(&mut self, cx: &App) -> Vec<Reply<Value>> {
        let client = self.client(cx);
        std::mem::take(&mut self.view_changes)
            .into_iter()
            .map(|(id, change)| {
                client.send(Method::PATCH, &format!("/api/views/{id}"), &Value::Object(change))
            })
            .collect()
    }

    /// Sets one of the view's options.
    pub fn set_option(&mut self, key: &str, value: Value, cx: &mut Context<Self>) {
        self.change_view(json!({ "options": { key: value } }), cx);
    }

    pub fn add_view(&mut self, layout: &str, cx: &mut Context<Self>) {
        #[derive(Deserialize)]
        struct Made {
            view: View,
        }
        let path = format!("/api/databases/{}/views", self.id);
        let reply = self.client(cx).send::<Made>(Method::POST, &path, &json!({ "layout": layout }));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = reply.await;
            let _ = this.update(cx, |this, cx| match made {
                Ok(Made { view }) => {
                    let id = view.id.clone();
                    if !this.database.views.iter().any(|v| v.id == id) {
                        this.database.views.push(view);
                    }
                    this.go_to_view(&id, cx);
                }
                Err(error) => this.trouble(&error, "Couldn’t add the view", cx),
            });
        })
        .detach();
    }

    pub fn delete_view(&mut self, id: &Id, cx: &mut Context<Self>) {
        if self.database.views.len() < 2 {
            return;
        }
        if self.view_id == *id
            && let Some(next) = self.database.views.iter().find(|v| v.id != *id)
        {
            let next = next.id.clone();
            self.go_to_view(&next, cx);
        }
        self.database.views.retain(|v| v.id != *id);
        self.touched(cx);
        let path = format!("/api/views/{id}");
        self.change(Method::DELETE, &path, &json!({}), "Couldn’t delete the view", cx);
    }

    // ----- other people ---------------------------------------------------------------------

    fn listen(&mut self, cx: &mut Context<Self>) {
        let (socket, mut events) = self.client(cx).socket(&format!("/ws/room/db%3A{}", self.id));
        let listen = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let mut reader = Reader::default();
            let mut before = false;
            while let Some(event) = events.next().await {
                let delta = match event {
                    // What happened while it was down is only found by looking.
                    SocketEvent::Open if std::mem::replace(&mut before, true) => {
                        reader = Reader::default();
                        Some(Delta { kind: "resync".into(), ..Delta::default() })
                    }
                    SocketEvent::Binary(frame) => reader.read(&frame),
                    SocketEvent::Closed(_) => return,
                    _ => None,
                };
                if let Some(delta) = delta
                    && this.update(cx, |this, cx| this.hear(delta, cx)).is_err()
                {
                    return;
                }
            }
        });
        self.room = Some((socket, listen));
    }

    fn hear(&mut self, delta: Delta, cx: &mut Context<Self>) {
        match delta.kind.as_str() {
            "schema" | "views" | "resync" => {
                self.kept.clear();
                self.refresh(cx);
                return;
            }
            _ => {}
        }
        // Another view's rows may have changed: they're fetched again when it's opened anyway.
        if delta.scope != *self.source() {
            return;
        }
        let Some(rows) = &mut self.rows else {
            return;
        };
        match delta.kind.as_str() {
            "delete" => {
                if rows.remove(|row| delta.ids.contains(&row.id)) > 0 {
                    self.touched(cx);
                }
            }
            "reorder" => {
                if delta.records.iter().any(|r| id_of(r).is_some_and(|id| rows.find(id).is_some()))
                {
                    self.look_again(cx);
                }
            }
            "upsert" => {
                let mut again = false;
                let mut changed = false;
                for record in &delta.records {
                    let Some(id) = id_of(record) else {
                        continue;
                    };
                    let known = self.rows.as_ref().is_some_and(|rows| rows.find(id).is_some());
                    if !known {
                        // It could belong here now. Only the server can say where.
                        again = self.only.is_none();
                        continue;
                    }
                    let (did, moved) = self.hear_row(id, record);
                    changed |= did;
                    again |= moved;
                }
                if changed {
                    self.name_unknown(cx);
                    self.touched(cx);
                }
                if again {
                    self.look_again(cx);
                }
            }
            _ => {}
        }
    }

    /// Whether the row changed, and whether that could move it.
    fn hear_row(&mut self, id: &str, record: &Map<String, Value>) -> (bool, bool) {
        let mut changed = HashSet::new();
        let values = record.get("values").and_then(Value::as_object);
        let saving = &self.saving;
        for row in self.rows.iter_mut().flat_map(Rows::each_mut).filter(|r| r.id.as_ref() == id) {
            for (property, value) in values.into_iter().flatten() {
                let property = Id::from(property.as_str());
                let same = row.values.get(&property).unwrap_or(&Value::Null) == value;
                if !same && !saving.contains_key(&(row.id.clone(), property.clone())) {
                    row.values.insert(property.clone(), value.clone());
                    changed.insert(property);
                }
            }
            if let Some(title) = record.get("title").and_then(Value::as_str)
                && row.title.as_ref() != title
                && !saving.keys().any(|(row_id, _)| row_id.as_ref() == id)
            {
                row.title = title.into();
                changed.insert("".into());
            }
            if let Some(icon) = record.get("icon") {
                let icon = serde_json::from_value(icon.clone()).unwrap_or_default();
                if row.icon != icon {
                    row.icon = icon;
                    changed.insert("".into());
                }
            }
        }
        if changed.is_empty() {
            return (false, false);
        }
        self.forget_cells(&id.into());
        let moved = changed.iter().any(|property| self.moves_rows(property));
        (true, moved)
    }
}

fn id_of(record: &Map<String, Value>) -> Option<&str> {
    record.get("id")?.as_str()
}

fn names_new_option(value: &Value) -> bool {
    let new = |v: &Value| v.as_str().is_some_and(|s| s.starts_with("new:"));
    new(value) || value.as_array().is_some_and(|list| list.iter().any(new))
}

fn filters_on(filter: &FilterGroup, property: &str) -> bool {
    filter.conditions.iter().any(|node| match node {
        Filter::Group(group) => filters_on(group, property),
        Filter::Is(condition) => condition.property.as_ref() == property,
    })
}

/// Opens in one request, or in the two there were before the server could.
async fn fetch_open(
    client: &Client,
    id: &str,
    view: Option<&str>,
    from: &str,
    to: &str,
) -> Result<OpenDatabase, Error> {
    if !NO_OPEN.load(Ordering::Relaxed) {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query.append_pair("timezone", &date::zone_name());
        query.append_pair("from", from).append_pair("to", to);
        if let Some(view) = view {
            query.append_pair("view", view);
        }
        let path = format!("/api/databases/{id}/open?{}", query.finish());
        match client.get::<OpenDatabase>(&path).await {
            Err(Error::Refused { status: 404, .. } | Error::Unexpected(_)) => {}
            answer => return answer,
        }
    }
    // Either it isn't there or the server is older. This tells which.
    let database: Database = client.get(&format!("/api/databases/{id}")).await?;
    NO_OPEN.store(true, Ordering::Relaxed);
    let level = client.page(id).await.map(|page| page.permission).unwrap_or_default();
    Ok(OpenDatabase { database, level, ..OpenDatabase::default() })
}

/// Six weeks that hold a month, with a day to spare on each side for time zones.
pub fn month_around(day: jiff::civil::Date) -> (String, String) {
    let first = day.first_of_month();
    (date::iso_day(date::add_days(first, -8)), date::iso_day(date::add_days(first, 44)))
}

pub fn chart_body(view: &View) -> Option<Value> {
    let options = &view.options;
    options.get("chartType")?.as_str()?;
    options.get("xAxis")?.get("propertyId")?.as_str().filter(|id| !id.is_empty())?;
    Some(json!({ "filter": view.filter, "options": options }))
}

fn apply_to_view(view: &mut View, change: &Map<String, Value>) {
    let Ok(Value::Object(mut whole)) = serde_json::to_value(&*view) else {
        return;
    };
    for (key, value) in change {
        match (whole.get_mut(key), value) {
            (Some(Value::Object(old)), Value::Object(new)) if key == "options" => {
                old.extend(new.clone());
            }
            _ => {
                whole.insert(key.clone(), value.clone());
            }
        }
    }
    if let Ok(changed) = serde_json::from_value(Value::Object(whole)) {
        *view = changed;
    }
}

/// What a row needs in the grouped property to be in the group called `key`.
pub fn group_value(property: &Property, key: &str) -> Value {
    match property.kind.as_ref() {
        "multi_select" | "person" | "relation" => json!([key]),
        "checkbox" => json!(key == "true"),
        "date" => json!({ "start": date::parse_iso(key).map(date::iso) }),
        "number" => key.parse::<f64>().map_or(Value::Null, |n| json!(n)),
        "text" => rich(key),
        _ => json!(key),
    }
}

/// Whether rows can be dragged from one group to another.
pub fn can_move_between(kind: &str) -> bool {
    matches!(kind, "select" | "status" | "multi_select" | "person" | "checkbox")
}

fn moved_value(property: &Property, current: Option<&Value>, from: &str, to: &str) -> Value {
    match property.kind.as_ref() {
        "multi_select" | "person" => {
            let held = current.and_then(Value::as_array).into_iter().flatten();
            let mut kept: Vec<Value> = held
                .filter(|v| v.as_str() != Some(from) && v.as_str() != Some(to))
                .cloned()
                .collect();
            if !to.is_empty() {
                kept.push(json!(to));
            }
            json!(kept)
        }
        "checkbox" => json!(to == "true"),
        _ if to.is_empty() => Value::Null,
        _ => json!(to),
    }
}

fn group_keys(property: &Property, value: &Value) -> Vec<String> {
    match property.kind.as_ref() {
        "checkbox" => vec![value.as_bool().unwrap_or(false).to_string()],
        _ => match value.as_array() {
            Some(list) if !list.is_empty() => {
                list.iter().filter_map(Value::as_str).map(str::to_string).collect()
            }
            _ => vec![value.as_str().unwrap_or("").to_string()],
        },
    }
}

pub fn between(above: Option<f64>, below: Option<f64>) -> f64 {
    const GAP: f64 = 1024.0;
    match (above, below) {
        (None, None) => GAP,
        (None, Some(below)) => below - GAP,
        (Some(above), None) => above + GAP,
        (Some(above), Some(below)) => f64::midpoint(above, below),
    }
}

/// A ULID, which is what the server makes ids of.
pub fn new_id() -> String {
    const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let millis = jiff::Timestamp::now().as_millisecond() as u128;
    let random = rand::random::<u128>() >> 48;
    let bits = (millis << 80) | random;
    (0..26).rev().map(|ix| ALPHABET[(bits >> (ix * 5)) as usize & 31] as char).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_look_like_the_servers() {
        let (a, b) = (new_id(), new_id());
        assert_eq!(a.len(), 26);
        assert!(a.starts_with('0'));
        assert_ne!(a, b);
        assert!(!a.contains(['I', 'L', 'O', 'U']));
        assert_eq!(a[..6], b[..6]);
    }

    #[test]
    fn a_change_to_a_view_merges_its_options() {
        let mut view: View = serde_json::from_value(json!({
            "id": "v", "name": "All", "layout": "table", "options": { "wrap": true, "loadLimit": 50 }
        }))
        .unwrap();
        let change = json!({ "name": "Mine", "options": { "wrap": false }, "sorts": [
            { "property": "p", "direction": "desc" }
        ]});
        apply_to_view(&mut view, change.as_object().unwrap());
        assert_eq!(view.name.as_ref(), "Mine");
        assert_eq!((view.flag("wrap"), view.number("loadLimit")), (Some(false), Some(50.0)));
        assert_eq!(view.sorts.len(), 1);
    }

    #[test]
    fn moving_between_groups_keeps_the_other_tags() {
        let tags = Property { kind: "multi_select".into(), ..Property::default() };
        let value = json!(["a", "b"]);
        assert_eq!(moved_value(&tags, Some(&value), "a", "c"), json!(["b", "c"]));
        assert_eq!(moved_value(&tags, Some(&value), "a", ""), json!(["b"]));
        let status = Property { kind: "status".into(), ..Property::default() };
        assert_eq!(moved_value(&status, Some(&json!("x")), "x", ""), Value::Null);
        assert_eq!(group_keys(&tags, &json!([])), [""]);
    }

    #[test]
    fn finds_nested_filters() {
        let filter: FilterGroup = serde_json::from_value(json!({ "op": "and", "conditions": [
            { "op": "or", "conditions": [{ "property": "q", "operator": "is_empty" }] }
        ]}))
        .unwrap();
        assert!(filters_on(&filter, "q"));
        assert!(!filters_on(&filter, "p"));
    }
}
