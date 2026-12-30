//! Someone's mail, shared by every screen that shows it: their accounts, labels and counts, the
//! emails already fetched, and keeping up with what arrives.

use crate::changes::Changes;
use crate::types::{Boot, Detail, Draft};
use futures::StreamExt;
use gpui_kit::{
    App, AppContext, AsyncApp, Context, Entity, EntityId, EventEmitter, Global, SharedString, Task,
};
use phoenix_client::{Client, Error, Reply, Socket, SocketEvent};
use phoenix_core::{Store, StoreEvent, store, try_store};
use phoenix_model::database::Id;
use phoenix_ui::Toast;
use reqwest::Method;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::{Duration, Instant};

const CACHE: &str = "mail";
const SYNC_EVERY: Duration = Duration::from_secs(60);
/// How long it goes on listening after Mail has left the screen.
const LINGER: Duration = Duration::from_secs(5 * 60);
/// How old the unread count may get while someone is elsewhere in Easel.
const STALE: Duration = Duration::from_secs(2 * 60);
/// Emails kept ready to open again.
const KEEP: usize = 60;

pub enum MailEvent {
    /// The accounts, labels or counts are new.
    Booted,
    /// Mail arrived or changed: rows and open emails are out of date.
    Changed,
    /// Something was changed here, or a change was taken back.
    Shown,
}

/// How many emails in the inbox are unread, for the workspace's sidebar.
#[derive(Default)]
pub struct Unread(u32);

impl Unread {
    pub fn count(&self) -> u32 {
        self.0
    }
}

struct Kept {
    detail: Rc<Detail>,
    used: u64,
}

pub struct Mailbox {
    pub(crate) store: Entity<Store>,
    pub client: Client,
    pub boot: Option<Rc<Boot>>,
    /// Why it couldn't be loaded, when there's nothing older to show either.
    pub failed: Option<SharedString>,
    pub syncing: bool,
    unread: Entity<Unread>,
    booted: Option<Instant>,
    booting: bool,
    boot_again: bool,
    /// The first time Mail is opened it's asked to set itself up; after that only to say how
    /// things are.
    set_up: bool,
    /// How many screens are showing it.
    shown: usize,
    pub changes: Changes,
    /// Drafts as last written here, which may be newer than what's been read back.
    pub written: HashMap<Id, Draft>,
    emails: HashMap<Id, Kept>,
    peeking: HashSet<Id>,
    clock: u64,
    socket: Option<(Socket, Task<()>)>,
    live: bool,
    leave: Task<()>,
    ticks: u32,
    last_sync: Option<Instant>,
    tick: Task<()>,
    changed: Option<Task<()>>,
    counted: Option<Task<()>>,
}

impl EventEmitter<MailEvent> for Mailbox {}

struct Current(EntityId, Entity<Mailbox>);
impl Global for Current {}

pub fn mailbox(cx: &mut App) -> Entity<Mailbox> {
    let store = store(cx);
    if let Some(Current(id, mailbox)) = cx.try_global::<Current>()
        && *id == store.entity_id()
    {
        return mailbox.clone();
    }
    let mailbox = cx.new(|cx| Mailbox::new(store.clone(), cx));
    cx.set_global(Current(store.entity_id(), mailbox.clone()));
    mailbox
}

/// Counts the inbox's unread emails from now on, without setting Mail up.
pub fn unread(cx: &mut App) -> Entity<Unread> {
    let mailbox = mailbox(cx);
    let unread = mailbox.read(cx).unread.clone();
    mailbox.update(cx, |this, cx| this.keep_counting(cx));
    unread
}

impl Mailbox {
    fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        let held = store.read(cx);
        let (client, boot) = (held.client.clone(), held.cache.read_json::<Boot>(CACHE));
        let count = boot.as_ref().map_or(0, Boot::inbox_unread);
        Self {
            client,
            store,
            boot: boot.map(Rc::new),
            failed: None,
            syncing: false,
            unread: cx.new(|_| Unread(count)),
            booted: None,
            booting: false,
            boot_again: false,
            set_up: false,
            shown: 0,
            changes: Changes::default(),
            written: HashMap::new(),
            emails: HashMap::new(),
            peeking: HashSet::new(),
            clock: 0,
            socket: None,
            live: false,
            leave: Task::ready(()),
            ticks: 0,
            last_sync: None,
            tick: Task::ready(()),
            changed: None,
            counted: None,
        }
    }

    /// A screen showing it came or went.
    pub fn show(&mut self, on: bool, cx: &mut Context<Self>) {
        if !on {
            self.shown = self.shown.saturating_sub(1);
            if self.shown == 0 {
                self.leave = cx.spawn(async move |this, cx: &mut AsyncApp| {
                    cx.background_executor().timer(LINGER).await;
                    let _ = this.update(cx, |this, _| {
                        this.socket = None;
                        this.live = false;
                        this.tick = Task::ready(());
                    });
                });
            }
            return;
        }
        self.shown += 1;
        self.leave = Task::ready(());
        self.wake(cx);
    }

    /// Catches up and keeps up, if there's a session to do it with.
    pub fn wake(&mut self, cx: &mut Context<Self>) {
        if self.client.session().is_none() {
            return;
        }
        self.refresh_boot(cx);
        self.listen(cx);
        self.sync(false, cx);
        self.keep_syncing(cx);
    }

    // ----- how things are -------------------------------------------------------------------

    /// One request at a time: whatever is asked for during one is a single one after it.
    pub fn refresh_boot(&mut self, cx: &mut Context<Self>) {
        if self.booting {
            self.boot_again = true;
            return;
        }
        self.booting = true;
        // Only Mail itself sets Mail up.
        let set_up = !self.set_up && self.shown > 0;
        let path = if set_up { "/api/mail/bootstrap?setup=1" } else { "/api/mail/bootstrap" };
        let reply = self.client.get_bytes(path);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let reply = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.booting = false;
                match reply {
                    Ok(bytes) => match serde_json::from_slice::<Boot>(&bytes) {
                        Ok(boot) => {
                            this.set_up |= set_up;
                            this.take_boot(boot, cx);
                        }
                        Err(_) => this.boot_failed("Mail couldn’t be loaded".into(), cx),
                    },
                    Err(Error::SignedOut) => {
                        this.store.update(cx, |_, cx| cx.emit(StoreEvent::SignedOut));
                    }
                    Err(error) => this.boot_failed(error.to_string().into(), cx),
                }
                if std::mem::take(&mut this.boot_again) {
                    this.refresh_boot(cx);
                }
            });
        })
        .detach();
    }

    fn boot_failed(&mut self, why: SharedString, cx: &mut Context<Self>) {
        self.booted = Some(Instant::now());
        self.failed = Some(why);
        cx.notify();
    }

    fn take_boot(&mut self, boot: Boot, cx: &mut Context<Self>) {
        self.booted = Some(Instant::now());
        self.failed = None;
        if self.boot.as_deref() == Some(&boot) {
            return;
        }
        let first_accounts = self.boot.as_ref().is_none_or(|boot| boot.accounts.is_empty());
        self.store.read(cx).cache.write_json(CACHE, &boot);
        self.count(boot.inbox_unread(), cx);
        self.boot = Some(Rc::new(boot));
        cx.emit(MailEvent::Booted);
        cx.notify();
        if self.shown > 0 {
            self.listen(cx);
            if first_accounts {
                self.sync(false, cx);
            }
        }
    }

    fn count(&self, count: u32, cx: &mut Context<Self>) {
        self.unread.update(cx, |unread, cx| {
            if unread.0 != count {
                unread.0 = count;
                cx.notify();
            }
        });
    }

    /// Changes what's held here ahead of the server: a label's order, a count.
    pub fn change_boot(&mut self, change: impl FnOnce(&mut Boot), cx: &mut Context<Self>) {
        if let Some(boot) = &mut self.boot {
            change(Rc::make_mut(boot));
            let unread = boot.inbox_unread();
            self.count(unread, cx);
            cx.emit(MailEvent::Booted);
            cx.notify();
        }
    }

    fn keep_counting(&mut self, cx: &mut Context<Self>) {
        if self.counted.is_some() {
            return;
        }
        self.counted = Some(cx.spawn(async move |this, cx: &mut AsyncApp| {
            // Once the workspace itself has settled.
            cx.background_executor().timer(Duration::from_millis(1500)).await;
            loop {
                let going = this.update(cx, |this, cx| {
                    let stale = this.booted.is_none_or(|at| at.elapsed() >= STALE);
                    let looking = cx.active_window().is_some() || this.booted.is_none();
                    if stale && looking && this.shown == 0 && this.client.session().is_some() {
                        this.refresh_boot(cx);
                    }
                });
                if going.is_err() {
                    return;
                }
                cx.background_executor().timer(STALE / 4).await;
            }
        }));
    }

    // ----- keeping up -----------------------------------------------------------------------

    /// Mail changed. Whatever asks for this in quick succession is one reload.
    pub fn refresh_soon(&mut self, cx: &mut Context<Self>) {
        self.changed = Some(cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(200)).await;
            let _ = this.update(cx, |_, cx| cx.emit(MailEvent::Changed));
            cx.background_executor().timer(Duration::from_millis(200)).await;
            let _ = this.update(cx, |this, cx| {
                this.changed = None;
                this.refresh_boot(cx);
            });
        }));
    }

    fn listen(&mut self, cx: &mut Context<Self>) {
        if self.socket.is_some() {
            return;
        }
        let Some(info) = self.boot.as_ref().and_then(|boot| boot.database.as_ref()) else {
            return;
        };
        let path = format!("/ws/mail?ws={}", info.workspace_id);
        let (socket, mut events) = self.client.socket(&path);
        let task = cx.spawn(async move |this, cx: &mut AsyncApp| {
            while let Some(event) = events.next().await {
                let heard = this.update(cx, |this, cx| match event {
                    // Whatever was announced while there was nobody listening.
                    SocketEvent::Open => {
                        this.live = true;
                        this.refresh_soon(cx);
                    }
                    SocketEvent::Text(text) if text == "pong" => {}
                    SocketEvent::Text(_) | SocketEvent::Binary(_) => this.refresh_soon(cx),
                    SocketEvent::Lost | SocketEvent::Closed(_) => this.live = false,
                });
                if heard.is_err() {
                    return;
                }
            }
        });
        self.socket = Some((socket, task));
    }

    fn keep_syncing(&mut self, cx: &mut Context<Self>) {
        self.tick = cx.spawn(async move |this, cx: &mut AsyncApp| {
            loop {
                cx.background_executor().timer(SYNC_EVERY).await;
                let going = this.update(cx, |this, cx| {
                    if this.shown == 0 || cx.active_window().is_none() {
                        return;
                    }
                    this.sync(false, cx);
                    // Nothing is announced without a socket, so this is how it's noticed.
                    if !this.live && !this.syncing {
                        this.refresh_soon(cx);
                    }
                });
                if going.is_err() {
                    return;
                }
            }
        });
    }

    /// Has the server look for new mail in the accounts it isn't told about.
    pub fn sync(&mut self, asked: bool, cx: &mut Context<Self>) {
        let Some(boot) = self.boot.clone().filter(|_| !self.syncing) else {
            return;
        };
        if !asked && self.last_sync.is_some_and(|at| at.elapsed() < SYNC_EVERY / 2) {
            return;
        }
        // Google tells the server about new mail when it can. A look now and then is enough.
        let gmail = asked || !boot.gmail_push || self.ticks.is_multiple_of(5);
        self.ticks += 1;
        let accounts = boot.accounts.iter().filter(|account| {
            account.is_active()
                && !matches!(&*account.kind, "worker" | "retired")
                && (gmail || &*account.kind != "gmail")
        });
        let asking: Vec<Reply<Value>> = accounts
            .map(|account| {
                let path = format!("/api/mail/accounts/{}/sync", account.id);
                self.client.send(Method::POST, &path, &json!({}))
            })
            .collect();
        if asking.is_empty() {
            if asked {
                self.refresh_soon(cx);
            }
            return;
        }
        self.syncing = true;
        self.last_sync = Some(Instant::now());
        cx.notify();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            futures::future::join_all(asking).await;
            let _ = this.update(cx, |this, cx| {
                this.syncing = false;
                this.refresh_soon(cx);
                cx.notify();
            });
        })
        .detach();
    }

    // ----- emails ---------------------------------------------------------------------------

    pub fn email(&mut self, id: &Id) -> Option<Rc<Detail>> {
        self.clock += 1;
        let kept = self.emails.get_mut(id)?;
        kept.used = self.clock;
        Some(kept.detail.clone())
    }

    pub fn keep_email(&mut self, id: &Id, detail: Rc<Detail>) {
        self.clock += 1;
        self.emails.insert(id.clone(), Kept { detail, used: self.clock });
        if self.emails.len() > KEEP {
            let oldest = self.emails.iter().min_by_key(|(_, kept)| kept.used);
            if let Some(oldest) = oldest.map(|(id, _)| id.clone()) {
                self.emails.remove(&oldest);
            }
        }
    }

    /// Gets an email ready without reading it, for a line that's about to be opened.
    pub fn peek(&mut self, id: &Id, cx: &mut Context<Self>) {
        if self.emails.contains_key(id) || self.peeking.contains(id) {
            return;
        }
        if self.client.session().is_none() {
            return;
        }
        self.peeking.insert(id.clone());
        let reply = self.client.get::<Detail>(&format!("/api/mail/rows/{id}?peek=1"));
        let id = id.clone();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let detail = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.peeking.remove(&id);
                // Opening it for real may have got there first, and knows more.
                if let Ok(detail @ Detail::Message(_)) = detail
                    && !this.emails.contains_key(&id)
                {
                    this.keep_email(&id, Rc::new(detail));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// Saves something that already shows, and reads the mailbox again. `trouble` is said when
    /// the server gives no reason of its own.
    pub fn save(
        &mut self,
        method: Method,
        path: &str,
        body: Value,
        trouble: &'static str,
        cx: &mut Context<Self>,
    ) {
        let reply = self.client.send::<Value>(method, path, &body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| {
                if let Err(error) = done {
                    Toast::new(why(&error, trouble)).error().show(cx);
                }
                this.refresh_boot(cx);
            });
        })
        .detach();
    }
}

/// Whether anyone is signed in to have mail.
pub fn there(cx: &App) -> bool {
    try_store(cx).is_some()
}

/// What to tell someone about a request that failed.
pub fn why(error: &Error, otherwise: &'static str) -> SharedString {
    match error {
        Error::Refused { message, .. } if !message.is_empty() => message.into(),
        _ => otherwise.into(),
    }
}
