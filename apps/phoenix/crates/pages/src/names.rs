//! What pages are called that aren't in the sidebar, for mentions of them and links to them.

use gpui_kit::{App, AppContext, Context, Entity, EventEmitter, Global, SharedString};
use phoenix_core::{StoreEvent, store};
use phoenix_editor::{PageRef, Standing};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Mentions are met one at a time while a page is read; ask about them all at once.
const GATHER: Duration = Duration::from_millis(10);
const MOST_AT_ONCE: usize = 100;
/// A name that may have changed is looked at again, but not over and over.
const FRESH: Duration = Duration::from_secs(20);

pub struct Names {
    found: HashMap<Arc<str>, (Option<PageRef>, Instant)>,
    /// When something in the workspace last changed.
    changed: Instant,
    /// Filled while drawing, when nothing can be changed.
    wanted: RefCell<HashSet<Arc<str>>>,
}

/// Some names arrived.
pub struct Learned;

impl EventEmitter<Learned> for Names {}

struct Shared(Entity<Names>);

impl Global for Shared {}

impl Names {
    pub fn shared(cx: &mut App) -> Entity<Self> {
        if let Some(shared) = cx.try_global::<Shared>() {
            return shared.0.clone();
        }
        let names = cx.new(|cx| {
            // Someone else signing in gets a store of their own, and other names with it.
            cx.observe_release(&store(cx), |_, _, cx| {
                if cx.has_global::<Shared>() {
                    cx.remove_global::<Shared>();
                }
            })
            .detach();
            cx.subscribe(&store(cx), |this: &mut Self, _, event, _| {
                if let StoreEvent::SidebarChanged = event {
                    this.changed = Instant::now();
                }
            })
            .detach();
            Self {
                found: HashMap::new(),
                changed: Instant::now(),
                wanted: RefCell::default(),
            }
        });
        cx.set_global(Shared(names.clone()));
        names
    }

    /// `None` until it's known, which the first question sees to.
    pub fn get(this: &Entity<Self>, id: &str, cx: &App) -> Option<PageRef> {
        let names = this.read(cx);
        let found = names.found.get(id);
        let old = found.is_none_or(|(_, asked)| *asked < names.changed && asked.elapsed() > FRESH);
        if old && !id.is_empty() {
            let mut wanted = names.wanted.borrow_mut();
            wanted.insert(id.into());
            if wanted.len() == 1 {
                let this = this.downgrade();
                cx.spawn(async move |cx| {
                    cx.background_executor().timer(GATHER).await;
                    let _ = this.update(cx, |this, cx| this.ask(cx));
                })
                .detach();
            }
        }
        found.and_then(|(page, _)| page.clone())
    }

    fn ask(&mut self, cx: &mut Context<Self>) {
        let wanted: Vec<_> = self.wanted.take().into_iter().collect();
        for ids in wanted.chunks(MOST_AT_ONCE) {
            let reply = store(cx).read(cx).client.look_up_pages(ids);
            let ids = ids.to_vec();
            let asked = Instant::now();
            for id in &ids {
                self.found.entry(id.clone()).or_insert((None, asked)).1 = asked;
            }
            cx.spawn(async move |this, cx| {
                let reply = reply.await;
                let _ = this.update(cx, |this, cx| match reply {
                    Ok(pages) => {
                        for page in pages {
                            let title: SharedString = match page.title.trim() {
                                "" => "Untitled".into(),
                                _ => page.title.clone().into(),
                            };
                            let standing = match (page.no_access, page.archived) {
                                (true, _) => Standing::Private,
                                (_, true) => Standing::Trashed,
                                _ => Standing::Fine,
                            };
                            let page_ref = PageRef { title, icon: page.icon, standing };
                            this.found.insert(page.id, (Some(page_ref), asked));
                        }
                        cx.emit(Learned);
                    }
                    // Asked again the next time they're drawn after something changes.
                    Err(error) => {
                        tracing::debug!(%error, "couldn't look up what some pages are called");
                        for id in ids {
                            if this.found.get(&id).is_some_and(|(page, _)| page.is_none()) {
                                this.found.remove(&id);
                            }
                        }
                    }
                });
            })
            .detach();
        }
    }
}
