//! Answers the editor's questions about the page around it.

use crate::header::header;
use crate::names::Names;
use gpui_kit::{
    AnyElement, App, AppContext, Entity, Global, IntoElement, SharedString, Task, Window,
};
use phoenix_client::{Error, Reply, Uploaded};
use phoenix_core::{Config, Route, store};
use phoenix_databases::Strip;
use phoenix_doc::BlockId;
use phoenix_editor::{
    Create, Created, Host, LinkDetails, PageHit, PageRef, People, Person, Standing, Synced, Upload,
};
use phoenix_webview::WebBox;
use serde_json::Value;
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

const DEFAULT_COLOR: &str = "#2383e2";
/// The `@` menu opens far more often than people join.
const KEEP_MEMBERS: Duration = Duration::from_secs(60);

pub struct PageHost {
    pub id: Arc<str>,
    pub names: Entity<Names>,
    /// A row's properties, once it's known to be one.
    pub strip: Rc<RefCell<Option<Entity<Strip>>>>,
}

/// Everyone in the workspace, whose workspace that is, and when they were asked for.
struct Everyone {
    workspace: Arc<str>,
    people: Vec<Person>,
    asked: Instant,
}

impl Global for Everyone {}

fn said<T>(result: Result<T, Error>) -> Result<T, SharedString> {
    result.map_err(|error| error.to_string().into())
}

fn sent(upload: Reply<Uploaded>, cx: &App) -> Task<Result<Upload, SharedString>> {
    cx.background_spawn(async move {
        let file = said(upload.await)?;
        Ok(Upload { url: file.path(), name: file.name, size: file.size, mime: file.mime })
    })
}

impl Host for PageHost {
    fn page(&self, id: &str, cx: &App) -> Option<PageRef> {
        match store(cx).read(cx).known(id) {
            Some((title, icon)) => Some(PageRef { title, icon, standing: Standing::Fine }),
            None => Names::get(&self.names, id, cx),
        }
    }

    fn below_title(&self, _: &mut Window, _: &mut App) -> Option<AnyElement> {
        self.strip.borrow().clone().map(IntoElement::into_any_element)
    }

    fn header(&self, window: &mut Window, cx: &mut App) -> AnyElement {
        header(&self.id, window, cx)
    }

    fn me(&self, cx: &App) -> Option<Person> {
        let user = &store(cx).read(cx).user;
        Some(Person {
            id: user.id.clone(),
            name: user.name.clone().into(),
            username: user.username.clone().into(),
            picture: user.avatar_url.clone().map(Into::into),
            color: user.color.clone().map_or(DEFAULT_COLOR.into(), Into::into),
        })
    }

    fn people(&self, cx: &mut App) -> Task<People> {
        let store = store(cx).read(cx);
        let (client, workspace) = (store.client.clone(), store.workspace.id.clone());
        let around = client.around_page(&self.id);
        let known = cx
            .try_global::<Everyone>()
            .filter(|all| all.workspace == workspace && all.asked.elapsed() < KEEP_MEMBERS)
            .map(|all| all.people.clone());
        let members = known.is_none().then(|| client.members());
        cx.spawn(async move |cx| {
            let all = match (known, members) {
                (Some(known), _) => known,
                (None, Some(members)) => {
                    let Ok(members) = members.await else {
                        return People::default();
                    };
                    let people: Vec<_> = members
                        .into_iter()
                        .map(|member| Person {
                            id: member.id,
                            name: member.name.into(),
                            username: member.username.into(),
                            picture: member.avatar_url.map(Into::into),
                            color: SharedString::default(),
                        })
                        .collect();
                    cx.update(|cx| {
                        let (people, asked) = (people.clone(), Instant::now());
                        cx.set_global(Everyone { workspace, people, asked });
                    });
                    people
                }
                (None, None) => Vec::new(),
            };
            // Only sorts the list, so it isn't worth failing over.
            let around = around.await.unwrap_or_default();
            People { all, involved: around.involved, shared_with: around.shared_with }
        })
    }

    fn mentioned(&self, person: &str, block: &BlockId, cx: &mut App) {
        let reply = store(cx).read(cx).client.mentioned(&self.id, person, block);
        cx.background_spawn(async move {
            if let Err(error) = reply.await {
                tracing::warn!(%error, "couldn't say that someone was mentioned");
            }
        })
        .detach();
    }

    fn find_pages(&self, query: &str, most: usize, cx: &mut App) -> Task<Vec<PageHit>> {
        let (client, here) = (store(cx).read(cx).client.clone(), self.id.clone());
        let query = query.trim();
        let found = match query {
            "" => client.recent_pages(),
            _ => client.pages_titled(query, most + 1),
        };
        cx.background_spawn(async move {
            let pages = found.await.unwrap_or_default().into_iter();
            pages
                .filter(|page| page.id != here)
                .take(most)
                .map(|page| PageHit {
                    id: page.id,
                    title: page.title.into(),
                    icon: page.icon,
                    database: page.kind.as_ref() == "database",
                })
                .collect()
        })
    }

    fn create(&self, what: Create, cx: &mut App) -> Task<Result<Created, SharedString>> {
        let client = store(cx).read(cx).client.clone();
        match what {
            Create::Page { title, inside } => {
                let made = client.create_page_in(&self.id, &title, inside);
                cx.background_spawn(async move {
                    let id = said(made.await)?.to_string();
                    Ok(Created { id, title, ..Default::default() })
                })
            }
            Create::Database { layout, inline } => {
                let made = client.create_database_in(&self.id, layout, inline);
                cx.background_spawn(async move {
                    let made = said(made.await)?;
                    let (id, view) = (made.database_id.to_string(), made.view_id.to_string());
                    Ok(Created { id, view, ..Default::default() })
                })
            }
            Create::Base => {
                let made = client.create_base_in(&self.id);
                cx.background_spawn(async move {
                    let made = said(made.await)?;
                    let (id, title) = (made.id.to_string(), made.name.to_string());
                    Ok(Created { id, title, ..Default::default() })
                })
            }
        }
    }

    fn upload(&self, path: PathBuf, cx: &mut App) -> Task<Result<Upload, SharedString>> {
        sent(store(cx).read(cx).client.upload_file(path), cx)
    }

    fn upload_bytes(
        &self,
        name: String,
        bytes: Vec<u8>,
        cx: &mut App,
    ) -> Task<Result<Upload, SharedString>> {
        sent(store(cx).read(cx).client.upload_bytes(name, bytes), cx)
    }

    fn describe_link(&self, url: &str, cx: &mut App) -> Task<Option<LinkDetails>> {
        let reply = store(cx).read(cx).client.link_preview(url);
        cx.background_spawn(async move {
            let found = reply.await.ok()?;
            Some(LinkDetails {
                title: found.title.unwrap_or_default(),
                description: found.description.unwrap_or_default(),
                image: found.image_url.unwrap_or_default(),
                favicon: found.favicon.unwrap_or_default(),
            })
        })
    }

    fn can_frame(&self, url: &str, cx: &mut App) -> Task<bool> {
        let reply = store(cx).read(cx).client.can_frame(url);
        // Not knowing isn't a no: the site gets to try.
        cx.background_spawn(async move { reply.await.ok().flatten().unwrap_or(true) })
    }

    fn synced(&self, page: &str, block: &str, cx: &mut App) -> Task<Synced> {
        let ours = page.is_empty();
        let page = if ours { &self.id } else { page };
        // The page's own original is already here; only how many copies there are isn't.
        let reply = store(cx).read(cx).client.synced_original(page, block, ours);
        cx.background_spawn(async move {
            match reply.await {
                Ok(found) if ours => Synced::Found { blocks: Value::Null, places: found.places },
                Ok(found) => match found.block {
                    Some(mut block) => {
                        let blocks = block["children"].take();
                        Synced::Found { blocks, places: found.places }
                    }
                    None => Synced::Missing,
                },
                Err(Error::Refused { status: 403 | 404, .. }) => Synced::Denied,
                Err(_) => Synced::Failed,
            }
        })
    }

    fn web_box(
        &self,
        block: &BlockId,
        source: &str,
        _: SharedString,
        _: &mut Window,
        cx: &mut App,
    ) -> Option<AnyElement> {
        let server = cx.global::<Config>().server.to_string();
        phoenix_webview::available(cx).then(|| {
            WebBox::url(format!("embed-{block}"), source)
                .referrer(server)
                .on_failed(|_, cx| cx.refresh_windows())
                .into_any_element()
        })
    }

    fn trail(&self, cx: &App) -> Vec<(SharedString, SharedString)> {
        let trail = store(cx).read(cx).trail(&self.id);
        let steps = trail.into_iter().flat_map(|trail| &trail.ancestors);
        steps.map(|step| (step.id.clone().into(), step.name().into())).collect()
    }

    fn here(&self) -> Arc<str> {
        self.id.clone()
    }

    fn link_to(&self, block: &BlockId, cx: &App) -> Option<String> {
        let mut url = cx.global::<Config>().server.join(&format!("/{}", self.id)).ok()?;
        url.set_fragment(Some(&format!("block-{block}")));
        Some(url.into())
    }

    fn page_at(&self, url: &str, cx: &App) -> Option<String> {
        let server = &cx.global::<Config>().server;
        let url = server.join(url).ok().filter(|url| url.origin() == server.origin())?;
        match Route::parse(url.path())? {
            Route::Page(id) => Some(id.to_string()),
            _ => None,
        }
    }

    fn whole_address(&self, url: &str, cx: &App) -> String {
        let server = &cx.global::<Config>().server;
        server.join(url).map_or_else(|_| url.to_string(), Into::into)
    }
}
