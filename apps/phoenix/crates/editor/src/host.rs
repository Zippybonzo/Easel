//! What the editor asks of the app around it. Everything but the first two has an answer that
//! simply leaves the feature out, so a preview or a test needs nothing more.

use gpui_kit::{AnyElement, App, SharedString, Task, Window};
use phoenix_doc::{Block, BlockId};
use phoenix_ui::PageIcon;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;

pub trait Host {
    /// The page behind an id, for links to pages. `None` until it's known.
    fn page(&self, id: &str, cx: &App) -> Option<PageRef>;
    /// What goes above the title: cover, icon, breadcrumbs.
    fn header(&self, window: &mut Window, cx: &mut App) -> AnyElement;
    /// What goes between the title and the body, such as a row's properties.
    fn below_title(&self, _: &mut Window, _: &mut App) -> Option<AnyElement> {
        None
    }

    /// The person writing.
    fn me(&self, _: &App) -> Option<Person> {
        None
    }

    /// Everyone who could be mentioned here.
    fn people(&self, _: &mut App) -> Task<People> {
        Task::ready(People::default())
    }

    /// Someone was picked in the `@` menu. They hear about it if it's still there in a while.
    fn mentioned(&self, _person: &str, _block: &BlockId, _: &mut App) {}

    /// Pages by title, best first; the recent ones when nothing's been typed.
    fn find_pages(&self, _query: &str, _most: usize, _: &mut App) -> Task<Vec<PageHit>> {
        Task::ready(Vec::new())
    }

    /// Makes something under this page.
    fn create(&self, _: Create, _: &mut App) -> Task<Result<Created, SharedString>> {
        Task::ready(Err("That can’t be made here.".into()))
    }

    /// Sends a file from this computer. Gives its address in Easel.
    fn upload(&self, _: PathBuf, _: &mut App) -> Task<Result<Upload, SharedString>> {
        Task::ready(Err("Files can’t be added here.".into()))
    }

    /// The same for something that was copied rather than saved.
    fn upload_bytes(
        &self,
        _name: String,
        _bytes: Vec<u8>,
        _: &mut App,
    ) -> Task<Result<Upload, SharedString>> {
        Task::ready(Err("Files can’t be added here.".into()))
    }

    /// A page's title, picture and so on, for a bookmark.
    fn describe_link(&self, _url: &str, _: &mut App) -> Task<Option<LinkDetails>> {
        Task::ready(None)
    }

    /// Whether a site lets itself be shown inside another.
    fn can_frame(&self, _url: &str, _: &mut App) -> Task<bool> {
        Task::ready(true)
    }

    /// What a synced block's original holds, and how many places it's in. No page means this one.
    fn synced(&self, _page: &str, _block: &str, _: &mut App) -> Task<Synced> {
        Task::ready(Synced::Failed)
    }

    /// Something to fill an embed's box with that shows the site at `source`. `None` where web
    /// pages can't be shown, for a card with a link instead.
    fn web_box(
        &self,
        _block: &BlockId,
        _source: &str,
        _title: SharedString,
        _: &mut Window,
        _: &mut App,
    ) -> Option<AnyElement> {
        None
    }

    /// Draws a block that belongs to another part of the app, such as a database.
    fn draw(&self, _: &Arc<Block>, _: &mut Window, _: &mut App) -> Option<AnyElement> {
        None
    }

    /// The pages this one is in, from the outermost.
    fn trail(&self, _: &App) -> Vec<(SharedString, SharedString)> {
        Vec::new()
    }

    /// The id of the page this is.
    fn here(&self) -> Arc<str> {
        "".into()
    }

    /// The address of a block, for someone else to open.
    fn link_to(&self, _: &BlockId, _: &App) -> Option<String> {
        None
    }

    /// The id of the page an address leads to, if it's one of ours.
    fn page_at(&self, _url: &str, _: &App) -> Option<String> {
        None
    }

    /// An address the way the outside world would open it: files in Easel are kept relative.
    fn whole_address(&self, url: &str, _: &App) -> String {
        url.to_string()
    }
}

#[derive(Clone)]
pub struct PageRef {
    pub title: SharedString,
    pub icon: Option<PageIcon>,
    pub standing: Standing,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Standing {
    #[default]
    Fine,
    Trashed,
    /// Deleted, or not shared with this person. Its title isn't theirs to see.
    Private,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person {
    pub id: Arc<str>,
    pub name: SharedString,
    pub username: SharedString,
    pub picture: Option<SharedString>,
    /// Their cursor's colour, as `#rrggbb`.
    pub color: SharedString,
}

/// Who could be mentioned, and who around this page is likeliest.
#[derive(Clone, Debug, Default)]
pub struct People {
    pub all: Vec<Person>,
    /// Already mentioned in the page, or commenting on it.
    pub involved: Vec<Arc<str>>,
    pub shared_with: Vec<Arc<str>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PageHit {
    pub id: Arc<str>,
    pub title: SharedString,
    pub icon: Option<PageIcon>,
    pub database: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Create {
    /// `inside` is what to put on it, as the web app's blocks; null for nothing.
    Page {
        title: String,
        inside: Value,
    },
    Database {
        layout: &'static str,
        inline: bool,
    },
    Base,
}

impl Create {
    pub fn page(title: &str) -> Self {
        Self::Page { title: title.into(), inside: Value::Null }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Created {
    pub id: String,
    /// A database's first view.
    pub view: String,
    pub title: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Upload {
    pub url: String,
    pub name: String,
    pub size: u64,
    pub mime: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Synced {
    Found {
        blocks: Value,
        places: u32,
    },
    /// The original was deleted.
    Missing,
    /// It's on a page this person can't open.
    Denied,
    Failed,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LinkDetails {
    pub title: String,
    pub description: String,
    pub image: String,
    pub favicon: String,
}

/// Lets a test or a preview draw an editor on its own.
pub struct NoHost;

impl Host for NoHost {
    fn page(&self, _: &str, _: &App) -> Option<PageRef> {
        None
    }

    fn header(&self, _: &mut Window, _: &mut App) -> AnyElement {
        use gpui_kit::{IntoElement, Styled};
        gpui_kit::div().h(gpui_kit::px(80.)).into_any_element()
    }
}
