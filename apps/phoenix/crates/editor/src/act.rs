//! What picking something from a menu does: making blocks, turning them into others, mentions,
//! and what a pasted link becomes.

use crate::catalog::{ITEMS, Make, TURN_INTO};
use crate::editor::{Caret, Editor, EditorEvent, Selection, TITLE};
use crate::host::{Create, Created};
use crate::labels::{self, Called};
use crate::popup::{Badge, Entry, Menu};
use crate::suggest::{Suggest, Trigger, mention_props};
use crate::{dates, embed, float};
use gpui_kit::{AsyncApp, Context, SharedString, Window};
use phoenix_doc::{Block, BlockId, Kind, NewBlock, Props};
use phoenix_ui::Toast;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone, Debug, Default)]
pub(crate) enum Act {
    #[default]
    Nothing,
    /// An entry of [`ITEMS`].
    Make(usize),
    /// Someone to tell about it, if it's a person other than the one writing.
    Mention(Props, Option<Arc<str>>),
    Text(SharedString),
    NewPage(SharedString),
    /// What the link that was just pasted there should be.
    Paste(PasteAs, Pasted),
}

impl Act {
    pub fn mention(props: Value, person: Option<Arc<str>>) -> Self {
        Self::Mention(mention_props(props), person)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PasteAs {
    Mention,
    Url,
    Bookmark,
    Image,
    Embed,
}

#[derive(Clone, Debug)]
pub(crate) struct Pasted {
    pub url: String,
    pub block: BlockId,
    pub start: usize,
    /// How much text it is now.
    pub len: usize,
    /// It became a mention of one of our pages as it was pasted.
    pub page: Option<String>,
}

/// Something to ask for, beside the block it's about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Ask {
    Equation(BlockId),
    /// The equation within a line that starts at this offset.
    Inline(BlockId, usize),
    /// A link or a file for a picture, a bookmark and the like.
    Address(BlockId),
    Page(BlockId),
    Caption(BlockId),
    /// A tab's title.
    Title(BlockId),
}

impl Ask {
    pub fn block(&self) -> &BlockId {
        match self {
            Self::Equation(id)
            | Self::Inline(id, _)
            | Self::Address(id)
            | Self::Page(id)
            | Self::Caption(id)
            | Self::Title(id) => id,
        }
    }
}

impl Editor {
    pub(crate) fn run(
        &mut self,
        act: Act,
        suggest: Option<Suggest>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if matches!(act, Act::Nothing) || !self.can_edit() {
            return;
        }
        if let Act::Paste(kind, pasted) = act {
            return self.paste_as(kind, pasted, cx);
        }
        // What was typed to find it goes first.
        let Some(caret) = self.caret() else {
            return;
        };
        let (block, start) = match &suggest {
            Some(suggest) => (suggest.block.clone(), suggest.start),
            None => (caret.block.clone(), caret.offset),
        };
        if caret.block == block && start < caret.offset {
            self.change(cx, |doc| {
                doc.end_undo_group();
                doc.delete_range(&block, start..caret.offset);
            });
        }
        self.move_to(block.clone(), start, cx);
        match act {
            Act::Make(ix) => self.make(&ITEMS[ix].make, block, start, window, cx),
            Act::Mention(props, person) => {
                self.put_atom(&block, start, "mention", props, cx);
                if let Some(person) = person {
                    self.around.picked.retain(|id| *id != person);
                    self.around.picked.insert(0, person.clone());
                    self.host.clone().mentioned(&person, &block, cx);
                }
            }
            Act::Text(text) => self.replace(start..start, &text, cx),
            Act::NewPage(title) => {
                let making = self.host.clone().create(Create::page(&title), cx);
                self.once_made("page", making, cx, move |this, page, cx| {
                    let props = json!({ "kind": "page", "id": page.id, "label": page.title });
                    let at = this.caret().filter(|caret| caret.block == block);
                    let at = at.map_or(start, |caret| caret.offset);
                    this.put_atom(&block, at, "mention", mention_props(props), cx);
                });
            }
            Act::Nothing | Act::Paste(..) => {}
        }
    }

    /// A mention or an equation in the text, and a space to go on after.
    fn put_atom(
        &mut self,
        block: &BlockId,
        at: usize,
        name: &str,
        props: Props,
        cx: &mut Context<Self>,
    ) {
        if props.str("kind") == "page"
            && labels::page(props.str("id")).is_none()
            && !props.str("label").is_empty()
        {
            let title = props.str("label").to_string();
            labels::learn_page(props.str("id"), Called { title, icon: None });
        }
        let end = self.change(cx, |doc| {
            let len = doc.insert_atom(block, at, name, &props)?;
            doc.insert_text(block, at + len, " ", None);
            Some(at + len + 1)
        });
        if let Some(end) = end {
            self.move_to(block.clone(), end, cx);
        }
    }

    fn make(
        &mut self,
        make: &Make,
        at: BlockId,
        start: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let blank = || NewBlock::paragraph("");
        match make {
            Make::Block(kind, props) => {
                let Value::Object(props) = props.clone() else {
                    return;
                };
                let props = Props(props.into_iter().collect());
                let new = self.put(&at, NewBlock { props, ..NewBlock::new(kind.clone()) }, cx);
                self.asking = new.and_then(|id| match kind {
                    Kind::Equation => Some(Ask::Equation(id)),
                    Kind::Bookmark | Kind::Embed => Some(Ask::Address(id)),
                    Kind::LinkToPage => Some(Ask::Page(id)),
                    _ => None,
                });
            }
            Make::File(kind) => {
                self.asking = self.put(&at, NewBlock::new(kind.clone()), cx).map(Ask::Address);
            }
            Make::Table => {
                let rows = vec![vec![String::new(); 3]; 3];
                self.put(&at, NewBlock::table(&rows, 1), cx);
            }
            Make::Columns(count) => {
                let column =
                    || NewBlock::new(Kind::Column).prop("width", 1).children(vec![blank()]);
                let columns = (0..*count).map(|_| column()).collect();
                self.put(&at, NewBlock::new(Kind::ColumnList).children(columns), cx);
            }
            Make::Tabs => {
                let tab = |title: &str| {
                    NewBlock::new(Kind::Tab).prop("title", title).children(vec![blank()])
                };
                let tabs = vec![tab("Tab 1"), tab("Tab 2")];
                self.put(&at, NewBlock::new(Kind::Tabs).children(tabs), cx);
            }
            Make::Synced => {
                self.put(&at, NewBlock::new(Kind::SyncedBlock).children(vec![blank()]), cx);
            }
            Make::Page => {
                let making = self.host.clone().create(Create::page(""), cx);
                self.once_made("page", making, cx, move |this, page, cx| {
                    let new = NewBlock::new(Kind::ChildPage)
                        .prop("pageId", page.id)
                        .prop("title", "Untitled");
                    this.put(&at, new, cx);
                });
            }
            Make::Database { layout, inline } => {
                let (layout, inline) = (*layout, *inline);
                let making = self.host.clone().create(Create::Database { layout, inline }, cx);
                self.once_made("database", making, cx, move |this, made, cx| {
                    let new = if !inline {
                        NewBlock::new(Kind::ChildPage)
                            .prop("pageId", made.id)
                            .prop("title", "Untitled database")
                    } else {
                        let kind =
                            if layout == "chart" { Kind::Chart } else { Kind::ChildDatabase };
                        NewBlock::new(kind).prop("databaseId", made.id).prop("viewId", made.view)
                    };
                    this.put(&at, new, cx);
                });
            }
            Make::Base => {
                let making = self.host.clone().create(Create::Base, cx);
                self.once_made("base", making, cx, move |this, made, cx| {
                    let new = NewBlock::new(Kind::LinkedBase)
                        .prop("baseId", made.id)
                        .prop("title", made.title);
                    this.put(&at, new, cx);
                });
            }
            Make::Trigger(text) => {
                self.replace(start..start, text, cx);
                let trigger = match *text {
                    "[[" => Trigger::Pages,
                    ":" => Trigger::Emoji,
                    _ => Trigger::At,
                };
                self.start_suggest(trigger, at, start, true, cx);
            }
            Make::Today => {
                let today = dates::today();
                let props = json!({
                    "kind": "date", "date": dates::iso(today), "label": dates::long(today),
                });
                self.put_atom(&at, start, "mention", mention_props(props), cx);
            }
            Make::InlineEquation => {
                let props = Props([("latex".to_string(), json!("x^2"))].into());
                self.put_atom(&at, start, "inlineEquation", props, cx);
                self.asking = Some(Ask::Inline(at, start));
            }
            Make::Turn(ix) => {
                let turn = &TURN_INTO[*ix];
                self.turn_into(std::slice::from_ref(&at), &turn.kind, &(turn.props)(), cx);
                self.move_to(at, start, cx);
            }
        }
        let _ = window;
    }

    /// Waits for the server to make something, then puts it on the page.
    fn once_made(
        &mut self,
        what: &'static str,
        making: gpui_kit::Task<Result<Created, SharedString>>,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Self, Created, &mut Context<Self>) + 'static,
    ) {
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let made = making.await;
            let _ = this.update(cx, |this, cx| match made {
                Ok(made) => {
                    then(this, made, cx);
                    cx.emit(EditorEvent::PagesChanged);
                }
                Err(why) => {
                    tracing::warn!("couldn't create a {what}: {why}");
                    let text =
                        format!("Couldn’t create the {what}. Check your connection and try again.");
                    Toast::new(text).error().show(cx);
                }
            });
        })
        .detach();
    }

    /// The block that holds a table's cell, or the block itself.
    pub(crate) fn outer(&self, id: &BlockId) -> BlockId {
        self.doc.as_ref().and_then(|doc| doc.table_of(id)).unwrap_or_else(|| id.clone())
    }

    /// Puts a block where the caret is, in place of an empty line or after one that isn't, and the
    /// caret in it.
    pub(crate) fn put(
        &mut self,
        at: &BlockId,
        new: NewBlock,
        cx: &mut Context<Self>,
    ) -> Option<BlockId> {
        let at = self.outer(at);
        let current = self.block(&at)?;
        let empty = current.kind.has_text() && current.text.is_empty();
        let simple = new.kind.has_text() && new.text.is_empty() && new.children.is_empty();
        let id = self.change(cx, |doc| {
            if empty && simple {
                // The same block, so what's nested in it stays.
                let props: Vec<(&str, Value)> = new
                    .props
                    .0
                    .iter()
                    .map(|(name, value)| (name.as_str(), value.clone()))
                    .collect();
                doc.set_kind(&at, new.kind, &props);
                return Some(at);
            }
            let id = doc.insert_after(Some(&at), &[new]).first().cloned();
            if empty && current.children.is_empty() {
                doc.remove(&[at]);
            }
            id
        })?;
        self.caret_into(&id, cx);
        Some(id)
    }

    /// Puts the caret in a new block, or in the line below one that holds no text.
    pub(crate) fn caret_into(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        fn first(block: &Block) -> Option<(BlockId, usize)> {
            if block.kind.has_text() {
                return Some((block.id.clone(), block.text.len()));
            }
            let cell = block.table.as_ref().and_then(|table| table.cells().next());
            let cell = cell.map(|cell| (cell.id.clone(), 0));
            cell.or_else(|| block.children.iter().find_map(|child| first(child)))
        }
        let Some(block) = self.block(id) else {
            return;
        };
        if let Some((id, offset)) = first(&block) {
            return self.move_to(id, offset, cx);
        }
        let next = self.after(id).filter(|next| next.is_blank()).map(|next| next.id.clone());
        let next = next.or_else(|| {
            self.change(cx, |doc| doc.insert_after(Some(id), &[NewBlock::paragraph("")]).pop())
        });
        if let Some(next) = next {
            self.move_to(next, 0, cx);
        }
    }

    /// The next block at the same level.
    pub(crate) fn after(&self, id: &str) -> Option<Arc<Block>> {
        let at = *self.rows.at.get(id)?;
        let parent = self.rows.flat[at].parent;
        let next = self.rows.flat[at + 1..].iter().find(|flat| flat.parent == parent)?;
        self.block(&next.id)
    }

    pub(crate) fn turn_into(
        &mut self,
        ids: &[BlockId],
        kind: &Kind,
        props: &[(&str, Value)],
        cx: &mut Context<Self>,
    ) {
        let ids: Vec<BlockId> = ids
            .iter()
            .filter(|id| {
                self.block(id).is_some_and(|block| block.kind.has_text() && !block.kind.is_cell())
            })
            .cloned()
            .collect();
        let selection = self.selection.clone();
        self.change(cx, |doc| {
            doc.end_undo_group();
            for id in &ids {
                doc.set_kind(id, kind.clone(), props);
            }
            doc.end_undo_group();
        });
        self.keep(selection, cx);
    }

    /// Puts the selection back after an edit that didn't move any text.
    pub(crate) fn keep(&mut self, selection: Option<Selection>, cx: &mut Context<Self>) {
        if let Some(selection) = selection {
            let there =
                |caret: &Caret| caret.block.as_ref() == TITLE || self.block(&caret.block).is_some();
            if there(&selection.anchor) && there(&selection.head) {
                self.set_selection(selection, cx);
                self.reveal = false;
            }
        }
    }

    /// An equation in place of a line of LaTeX, keeping what's nested in it.
    pub(crate) fn turn_into_equation(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        let Some(block) = self.block(id) else {
            return;
        };
        let latex = block.text.readable(0..block.text.len());
        let children = block.children.iter().map(|child| NewBlock::from(&**child)).collect();
        let new = NewBlock::new(Kind::Equation).prop("latex", latex.trim()).children(children);
        self.swap(id, new, cx);
    }

    pub(crate) fn turn_into_synced(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        if let Some(block) = self.block(id) {
            let inside = vec![NewBlock::from(&*block)];
            self.swap(id, NewBlock::new(Kind::SyncedBlock).children(inside), cx);
        }
    }

    /// Moves a block and what's nested in it to a page of its own.
    pub(crate) fn turn_into_page(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        let Some(block) = self.block(id) else {
            return;
        };
        let title: String =
            block.text.readable(0..block.text.len()).trim().chars().take(2000).collect();
        let inside = phoenix_doc::blocks_to_json(&block.children);
        let making = self.host.clone().create(Create::Page { title: title.clone(), inside }, cx);
        let id = id.clone();
        self.once_made("page", making, cx, move |this, page, cx| {
            let title = if title.is_empty() { "Untitled".into() } else { title };
            let link = NewBlock::new(Kind::ChildPage).prop("pageId", page.id).prop("title", title);
            this.swap(&id, link, cx);
        });
    }

    fn swap(&mut self, id: &BlockId, new: NewBlock, cx: &mut Context<Self>) {
        let new = self.change(cx, |doc| {
            doc.end_undo_group();
            let new = doc.insert_after(Some(id), &[new]).pop();
            doc.remove(std::slice::from_ref(id));
            doc.end_undo_group();
            new
        });
        if let Some(new) = new {
            self.caret_into(&new, cx);
        }
    }

    /// Offers what a link that was pasted on its own could be instead.
    pub(crate) fn offer_paste(&mut self, pasted: Pasted, cx: &mut Context<Self>) {
        let url = embed::web_address(&pasted.url);
        let ours = self.host.page_at(&pasted.url, cx).is_some();
        let picture = !ours && url.as_ref().is_some_and(is_picture);
        let embeds = !ours && url.as_ref().is_some_and(|url| embed::source(url).is_some());
        let entry = |icon, label: &str, kind| {
            Entry::new(Badge::Icon(icon), label.to_string(), Act::Paste(kind, pasted.clone()))
                .group("Paste as")
        };
        let mention = if ours { "Mention page" } else { "Mention" };
        let mut entries =
            vec![entry("AtSign", mention, PasteAs::Mention), entry("Link2", "URL", PasteAs::Url)];
        if !ours {
            entries.push(entry("Bookmark", "Bookmark", PasteAs::Bookmark));
        }
        if picture {
            entries.push(entry("Image", "Image", PasteAs::Image));
        }
        if embeds {
            entries.push(entry("PanelTop", "Embed", PasteAs::Embed));
        }
        // What's already there, or the likeliest next step, is the one Enter takes.
        let lit = match (pasted.page.is_some(), picture) {
            (true, _) => 0,
            (_, true) => 3,
            _ => 1,
        };
        let place = float::Place::Text(pasted.block.clone(), pasted.start..pasted.start);
        let mut menu = Menu::new("Paste as", place, 220., 300.);
        menu.refill(entries);
        menu.lit = Some(lit);
        self.menu = Some(menu);
        cx.notify();
    }

    fn paste_as(&mut self, kind: PasteAs, pasted: Pasted, cx: &mut Context<Self>) {
        let Pasted { url, block, start, len, page } = pasted;
        let there = self.text_of(&block).is_some_and(|text| match &page {
            Some(page) => {
                text.atoms.iter().any(|a| a.range.start == start && a.props.str("id") == page)
            }
            None => text.text.get(start..start + len) == Some(&url),
        });
        let already = if page.is_some() { PasteAs::Mention } else { PasteAs::Url };
        if !there || kind == already {
            return;
        }
        let take_out = |this: &mut Self, cx: &mut Context<Self>| {
            this.change(cx, |doc| {
                doc.end_undo_group();
                doc.delete_range(&block, start..start + len);
            });
            this.move_to(block.clone(), start, cx);
        };
        match kind {
            PasteAs::Url => {
                take_out(self, cx);
                self.put_link(&block, start, &url, cx);
            }
            PasteAs::Mention => {
                if let Some(page) = self.host.page_at(&url, cx) {
                    take_out(self, cx);
                    let props = mention_props(json!({ "kind": "page", "id": page }));
                    return self.put_atom(&block, start, "mention", props, cx);
                }
                let named = self.host.clone().describe_link(&url, cx);
                cx.spawn(async move |this, cx: &mut AsyncApp| {
                    let wait = cx.background_executor().timer(Duration::from_millis(2500));
                    let title = futures::future::select(named, wait).await;
                    let title = match title {
                        futures::future::Either::Left((Some(found), _)) => found.title,
                        _ => String::new(),
                    };
                    let title = if title.is_empty() || title == url {
                        embed::link_label(&url)
                    } else {
                        title
                    };
                    let _ = this.update(cx, |this, cx| {
                        let text = this.text_of(&block).unwrap_or_default();
                        if text.text.get(start..start + len) != Some(&url) {
                            return;
                        }
                        this.change(cx, |doc| {
                            doc.end_undo_group();
                            doc.delete_range(&block, start..start + len);
                        });
                        let props = json!({ "kind": "link", "label": title, "url": url });
                        this.put_atom(&block, start, "mention", mention_props(props), cx);
                    });
                })
                .detach();
            }
            PasteAs::Bookmark | PasteAs::Image | PasteAs::Embed => {
                take_out(self, cx);
                let kind = match kind {
                    PasteAs::Bookmark => Kind::Bookmark,
                    PasteAs::Image => Kind::Image,
                    _ => Kind::Embed,
                };
                let new = self.put(&block, NewBlock::new(kind), cx);
                if let Some(id) = new {
                    self.set_address(&id, &url, cx);
                }
            }
        }
    }

    /// Text that links to itself.
    pub(crate) fn put_link(
        &mut self,
        block: &BlockId,
        at: usize,
        url: &str,
        cx: &mut Context<Self>,
    ) {
        self.change(cx, |doc| {
            doc.insert_text(block, at, url, None);
            doc.set_link(block, at..at + url.len(), Some(url));
        });
        self.move_to(block.clone(), at + url.len(), cx);
    }

    /// Gives a picture, bookmark or embed its link, and finds out what's needed to show it.
    pub(crate) fn set_address(&mut self, id: &BlockId, url: &str, cx: &mut Context<Self>) {
        let Some(block) = self.block(id) else {
            return;
        };
        let provider = embed::web_address(url)
            .filter(|url| embed::source(url).is_some())
            .map(|url| (embed::provider_of(&url).map_or("", |p| p.id), url));
        let video = matches!(block.kind, Kind::Video | Kind::Audio);
        let embeds = block.kind == Kind::Embed || video;
        match provider.filter(|(name, _)| embeds && (!video || !name.is_empty())) {
            Some((name, address)) => {
                let height = embed::height(address.as_str(), name);
                self.change(cx, |doc| {
                    let props =
                        [("url", json!(url)), ("provider", json!(name)), ("height", json!(height))];
                    doc.set_kind(id, Kind::Embed, &props);
                });
            }
            None => self.change(cx, |doc| doc.set_prop(id, "url", url)),
        }
        if block.kind == Kind::Bookmark {
            self.describe_bookmark(id.clone(), url.to_string(), cx);
        }
    }

    fn describe_bookmark(&mut self, id: BlockId, url: String, cx: &mut Context<Self>) {
        let details = self.host.clone().describe_link(&url, cx);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Some(found) = details.await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                if this.block(&id).is_none_or(|block| block.props.str("url") != url) {
                    return;
                }
                let props = [
                    ("title", json!(found.title)),
                    ("description", json!(found.description)),
                    ("imageUrl", json!(found.image)),
                    ("favicon", json!(found.favicon)),
                ];
                this.change(cx, |doc| doc.set_kind(&id, Kind::Bookmark, &props));
            });
        })
        .detach();
    }
}

fn is_picture(url: &url::Url) -> bool {
    let path = url.path().to_lowercase();
    url.scheme() == "https"
        && [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"].iter().any(|end| path.ends_with(end))
}
