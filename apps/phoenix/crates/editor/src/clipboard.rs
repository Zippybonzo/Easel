//! Copying and pasting. Text goes out as Markdown other apps can read, with the blocks themselves
//! alongside, so nothing is lost between two pages of Easel.

use crate::act::Pasted;
use crate::editor::{Caret, Editor, TITLE};
use crate::suggest::mention_props;
use gpui_kit::{AsyncApp, ClipboardEntry, ClipboardItem, Context, Task};
use phoenix_doc::{
    Block, BlockId, Kind, NewBlock, PageDoc, RichText, blocks_from_json, blocks_to_json,
};
use phoenix_ui::Toast;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;

/// What goes on the clipboard beside the text.
#[derive(Serialize, Deserialize)]
struct Copied {
    easel: Value,
    /// Part of one line, to join the line it's pasted in.
    inline: bool,
}

impl Editor {
    pub(crate) fn copy(&mut self, cut: bool, cx: &mut Context<Self>) {
        if !self.picked.is_empty() {
            let ids = self.picked.clone();
            self.copy_blocks(&ids, cx);
            if cut {
                self.remove_blocks(&ids, cx);
            }
            return;
        }
        if self.copy_cells(cut, cx) || !self.has_range() {
            return;
        }
        let parts = self.selected_blocks();
        let text = match &parts[..] {
            [one] => one.text.readable(0..one.text.len()),
            _ => markdown(&parts),
        };
        let copied = Copied { easel: blocks_to_json(&parts), inline: parts.len() == 1 };
        cx.write_to_clipboard(ClipboardItem::new_string_with_json_metadata(text, copied));
        if cut {
            self.delete_selection(cx);
        }
    }

    pub(crate) fn copy_blocks(&self, ids: &[BlockId], cx: &mut Context<Self>) {
        let blocks: Vec<_> = ids.iter().filter_map(|id| self.block(id)).collect();
        let copied = Copied { easel: blocks_to_json(&blocks), inline: false };
        let item = ClipboardItem::new_string_with_json_metadata(markdown(&blocks), copied);
        cx.write_to_clipboard(item);
    }

    /// Copies a block that follows this one, for pasting on any page.
    pub(crate) fn copy_synced(&self, block: &Block, cx: &mut Context<Self>) {
        let props = json!({
            "sourcePageId": self.host.here(), "sourceBlockId": block.id.as_ref(),
        });
        let easel = json!([{ "type": "syncedBlock", "props": props, "children": [] }]);
        let link = self.host.link_to(&block.id, cx).unwrap_or_default();
        let copied = Copied { easel, inline: false };
        cx.write_to_clipboard(ClipboardItem::new_string_with_json_metadata(link, copied));
        Toast::new("Copied. Paste anywhere to add a synced copy").show(cx);
    }

    /// The selected part of each line, nested as they are on the page.
    fn selected_blocks(&self) -> Vec<Arc<Block>> {
        let mut out: Vec<(usize, Block)> = Vec::new();
        for (id, range) in self.ranges() {
            let Some(block) = self.block(&id).filter(|block| !block.kind.is_cell()) else {
                if id.as_ref() == TITLE {
                    let text = self.title.slice(range);
                    let kind = Kind::Paragraph;
                    let blank = NewBlock::new(kind.clone());
                    let block = Block {
                        id,
                        kind,
                        props: blank.props,
                        text,
                        table: None,
                        children: Vec::new(),
                    };
                    out.push((0, block));
                }
                continue;
            };
            let depth = self.depth_of(&id);
            let text = block.text.slice(range);
            out.push((depth, Block { text, children: Vec::new(), ..(*block).clone() }));
        }
        nest(&out)
    }

    /// How many blocks this one is within.
    pub(crate) fn depth_of(&self, id: &str) -> usize {
        let at = self.rows.at.get(id).copied();
        std::iter::successors(at, |at| self.rows.flat[*at].parent).count().saturating_sub(1)
    }

    pub(crate) fn paste(&mut self, plain: bool, cx: &mut Context<Self>) {
        let Some(item) = cx.read_from_clipboard().filter(|_| self.setup.can_edit) else {
            return;
        };
        let title = self.caret().is_some_and(|caret| caret.block.as_ref() == TITLE);
        if !title && !plain && self.can_edit() {
            let own = item.entries().iter().find_map(|entry| match entry {
                ClipboardEntry::String(text) => text.metadata_json::<Copied>(),
                _ => None,
            });
            if let Some(copied) = own {
                return self.paste_blocks(copied, cx);
            }
            if self.paste_files(&item, cx) {
                return;
            }
        }
        let Some(text) = item.text() else {
            return;
        };
        self.paste_text(&text.replace("\r\n", "\n"), plain, cx);
    }

    fn paste_blocks(&mut self, copied: Copied, cx: &mut Context<Self>) {
        let blocks = blocks_from_json(&copied.easel);
        let Some(first) = blocks.first() else {
            return;
        };
        self.leave_blocks(cx);
        self.delete_selection(cx);
        let Some(caret) = self.caret() else {
            return;
        };
        let here = self.block(&caret.block);
        let line = here.as_ref().is_some_and(|here| here.kind.is_code() || here.kind.is_cell());
        if copied.inline || line {
            let text = match copied.inline {
                true => first.text.clone(),
                false => RichText::plain(&markdown(&blocks)),
            };
            let end = self.change(cx, |doc| {
                doc.end_undo_group();
                insert_rich(doc, &caret.block, caret.offset, &text)
            });
            return self.move_to(caret.block, end, cx);
        }
        let new: Vec<NewBlock> = blocks.iter().map(|block| NewBlock::from(&**block)).collect();
        self.insert_at_caret(&caret, new, cx);
    }

    /// Whole blocks where the caret is, in place of an empty line or splitting one that isn't.
    fn insert_at_caret(&mut self, caret: &Caret, new: Vec<NewBlock>, cx: &mut Context<Self>) {
        let Some(here) = self.block(&caret.block) else {
            return;
        };
        let ids = self.change(cx, |doc| {
            doc.end_undo_group();
            if !here.text.is_empty() && caret.offset < here.text.len() && caret.offset > 0 {
                doc.split(&caret.block, caret.offset, here.kind.clone());
            }
            let ids = doc.insert_after(Some(&caret.block), &new);
            if here.is_blank() {
                doc.remove(std::slice::from_ref(&caret.block));
            } else if caret.offset == 0 && !here.text.is_empty() {
                doc.move_beside(&caret.block, ids.last().unwrap_or(&caret.block), true);
            }
            ids
        });
        let last = ids.last().map(|last| self.last_text(last).unwrap_or_else(|| last.clone()));
        if let Some(last) = last {
            match self.block(&last).filter(|block| block.kind.has_text()) {
                Some(block) => self.move_to(last, block.text.len(), cx),
                None => self.caret_into(&last, cx),
            }
        }
    }

    /// The last line in a block, itself or nested.
    fn last_text(&self, id: &BlockId) -> Option<BlockId> {
        fn last(block: &Block) -> Option<BlockId> {
            let nested = block.children.iter().rev().find_map(|child| last(child));
            let cell = || block.table.as_ref()?.cells().next_back().map(|cell| cell.id.clone());
            nested.or_else(cell).or_else(|| block.kind.has_text().then(|| block.id.clone()))
        }
        last(&*self.block(id)?)
    }

    /// Pictures and files copied from elsewhere become blocks of their own.
    fn paste_files(&mut self, item: &ClipboardItem, cx: &mut Context<Self>) -> bool {
        let mut sent: Vec<(Kind, String, Task<_>)> = Vec::new();
        let host = self.host.clone();
        for entry in item.entries() {
            match entry {
                ClipboardEntry::Image(image) => {
                    let end = image.format.mime_type().rsplit(['/', '+']).next().unwrap_or("png");
                    let name = format!("image.{end}");
                    let task = host.upload_bytes(name.clone(), image.bytes.clone(), cx);
                    sent.push((Kind::Image, name, task));
                }
                ClipboardEntry::ExternalPaths(paths) => {
                    for path in paths.paths() {
                        sent.push(self.sending(path.clone(), cx));
                    }
                }
                ClipboardEntry::String(_) => {}
            }
        }
        let any = !sent.is_empty();
        if let Some(caret) = self.caret().filter(|_| any) {
            self.add_files(caret.block, sent, cx);
        }
        any
    }

    fn sending(
        &self,
        path: PathBuf,
        cx: &mut Context<Self>,
    ) -> (Kind, String, Task<Result<crate::host::Upload, gpui_kit::SharedString>>) {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        (kind_of_file(&name), name, self.host.clone().upload(path, cx))
    }

    /// Files dropped on the page, after `at`.
    pub(crate) fn drop_files(&mut self, at: BlockId, paths: &[PathBuf], cx: &mut Context<Self>) {
        let sent = paths.iter().map(|path| self.sending(path.clone(), cx)).collect();
        self.add_files(at, sent, cx);
    }

    fn add_files(
        &mut self,
        mut at: BlockId,
        sent: Vec<(Kind, String, Task<Result<crate::host::Upload, gpui_kit::SharedString>>)>,
        cx: &mut Context<Self>,
    ) {
        for (kind, name, sending) in sent {
            let new = NewBlock::new(kind).prop("name", name.as_str());
            let Some(id) = self.put(&at, new, cx) else {
                return;
            };
            at = id.clone();
            self.fill(id, sending, cx);
        }
    }

    /// Gives a block its file once that has been sent.
    pub(crate) fn fill(
        &mut self,
        id: BlockId,
        sending: Task<Result<crate::host::Upload, gpui_kit::SharedString>>,
        cx: &mut Context<Self>,
    ) {
        self.sending.insert(id.clone());
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let sent = sending.await;
            let _ = this.update(cx, |this, cx| {
                this.sending.remove(&id);
                match sent {
                    Ok(file) => this.change(cx, |doc| {
                        if let Some(block) = doc.block(&id) {
                            let props = [
                                ("url", json!(file.url)),
                                ("name", json!(file.name)),
                                ("size", json!(file.size)),
                                ("mimeType", json!(file.mime)),
                            ];
                            let known = |name: &str| match block.kind {
                                Kind::File | Kind::Pdf => true,
                                _ => matches!(name, "url" | "name"),
                            };
                            let props: Vec<_> =
                                props.into_iter().filter(|(name, _)| known(name)).collect();
                            doc.set_kind(&id, block.kind.clone(), &props);
                        }
                    }),
                    Err(why) => {
                        Toast::new(why).error().show(cx);
                        cx.notify();
                    }
                }
            });
        })
        .detach();
    }

    pub(crate) fn paste_text(&mut self, text: &str, plain: bool, cx: &mut Context<Self>) {
        self.leave_blocks(cx);
        let link = text.trim();
        if self.has_range() && !plain && is_link(link) && self.can_edit() {
            // An address over some words links them.
            let ranges = self.ranges();
            if ranges.iter().all(|(id, _)| id.as_ref() != TITLE) {
                return self.change(cx, |doc| {
                    for (id, range) in &ranges {
                        doc.set_link(id, range.clone(), Some(link));
                    }
                });
            }
        }
        if self.paste_cells(text, cx) {
            return;
        }
        self.delete_selection(cx);
        let Some(caret) = self.caret() else {
            return;
        };
        let here = self.block(&caret.block);
        let line = here.as_ref().is_some_and(|here| here.kind.is_code() || here.kind.is_cell());
        let code = here.is_some_and(|here| here.kind.is_code());
        if caret.block.as_ref() == TITLE || line || !text.trim_end_matches('\n').contains('\n') {
            if !plain && is_link(link) && !code && caret.block.as_ref() != TITLE {
                return self.paste_address(&caret, link, cx);
            }
            let text = text.trim_end_matches('\n');
            if plain || line || caret.block.as_ref() == TITLE {
                return self.replace(caret.offset..caret.offset, text, cx);
            }
            let text = styled_text(text);
            let end = self.change(cx, |doc| insert_rich(doc, &caret.block, caret.offset, &text));
            return self.move_to(caret.block, end, cx);
        }
        let blocks = if plain {
            text.trim_end_matches('\n').split('\n').map(NewBlock::paragraph).collect()
        } else {
            from_markdown(text)
        };
        self.paste_lines(&caret, blocks, cx);
    }

    /// A link on its own: a mention if it's one of our pages, and a menu of what else it could be.
    fn paste_address(&mut self, caret: &Caret, link: &str, cx: &mut Context<Self>) {
        let plain = url::Url::parse(link)
            .is_ok_and(|url| url.query().is_none() && url.fragment().is_none());
        let page = self.host.page_at(link, cx).filter(|_| plain);
        self.put_link(&caret.block, caret.offset, link, cx);
        let mut pasted = Pasted {
            url: link.to_string(),
            block: caret.block.clone(),
            start: caret.offset,
            len: link.len(),
            page: None,
        };
        if let Some(page) = page {
            // A step of its own, so undo gives the address back.
            let props = mention_props(json!({ "kind": "page", "id": page }));
            let end = self.change(cx, |doc| {
                doc.end_undo_group();
                doc.delete_range(&pasted.block, pasted.start..pasted.start + pasted.len);
                doc.insert_atom(&pasted.block, pasted.start, "mention", &props)
            });
            pasted.len = end.unwrap_or(0);
            pasted.page = Some(page);
            self.move_to(pasted.block.clone(), pasted.start + pasted.len, cx);
        }
        if link.starts_with("http") {
            self.offer_paste(pasted, cx);
        }
    }

    /// Several lines become several blocks, starting in the one the caret is in.
    fn paste_lines(&mut self, caret: &Caret, mut blocks: Vec<NewBlock>, cx: &mut Context<Self>) {
        if blocks.is_empty() {
            return;
        }
        let blank = self.block(&caret.block).is_some_and(|block| block.is_blank());
        if blank || blocks[0].kind != Kind::Paragraph || caret.offset == 0 {
            return self.insert_at_caret(caret, blocks, cx);
        }
        // The rest of the line the caret was in follows what was pasted.
        let first = blocks.remove(0);
        let last = self.change(cx, |doc| {
            doc.end_undo_group();
            let tail = doc.split(&caret.block, caret.offset, Kind::Paragraph);
            let end = insert_rich(doc, &caret.block, caret.offset, &first.text);
            let ids = doc.insert_after(Some(&caret.block), &blocks);
            let last = ids.last().cloned();
            let end = last.as_ref().and_then(|last| doc.block(last)).map_or(end, |b| b.text.len());
            let last = last.unwrap_or_else(|| caret.block.clone());
            if let Some(tail) = tail
                && doc.block(&last).is_some_and(|block| block.kind.has_text())
            {
                doc.merge(&last, &tail);
            }
            Some((last, end))
        });
        if let Some((last, end)) = last {
            self.move_to(last, end, cx);
        }
    }
}

/// Styled text in the middle of a line. Gives where it ends.
pub(crate) fn insert_rich(doc: &mut PageDoc, id: &BlockId, at: usize, text: &RichText) -> usize {
    let mut end = at;
    for (range, marks, atom) in text.pieces() {
        match atom {
            Some(atom) => end += doc.insert_atom(id, end, &atom.name, &atom.props).unwrap_or(0),
            None => {
                let mut marks = marks.clone();
                // Comments stay with the words they were made on.
                marks.comments.clear();
                doc.insert_text(id, end, &text.text[range.clone()], Some(&marks));
                end += range.len();
            }
        }
    }
    end
}

/// Lines with how deep each is, as a tree.
fn nest(lines: &[(usize, Block)]) -> Vec<Arc<Block>> {
    let mut out = Vec::new();
    let mut rest = lines;
    while let Some(((depth, block), after)) = rest.split_first() {
        let inside = after.iter().take_while(|(at, _)| at > depth).count();
        let children = nest(&after[..inside]);
        out.push(Arc::new(Block { children, ..block.clone() }));
        rest = &after[inside..];
    }
    out
}

/// Blocks as Markdown.
pub(crate) fn markdown(blocks: &[Arc<Block>]) -> String {
    fn walk(blocks: &[Arc<Block>], depth: usize, out: &mut Vec<String>) {
        let mut number = 0;
        for block in blocks {
            number = if block.kind == Kind::NumberedListItem {
                block.props.number("start").map_or(number + 1, |start| start as usize)
            } else {
                0
            };
            let pad = "  ".repeat(depth);
            let text = to_markdown(&block.text);
            let url = block.props.str("url");
            let line = match &block.kind {
                Kind::BulletListItem | Kind::ToggleListItem => format!("- {text}"),
                Kind::NumberedListItem => format!("{number}. {text}"),
                Kind::CheckListItem if block.props.bool("checked") => format!("- [x] {text}"),
                Kind::CheckListItem => format!("- [ ] {text}"),
                Kind::Heading | Kind::ToggleHeading => {
                    format!("{} {text}", "#".repeat(block.props.level().into()))
                }
                Kind::Quote | Kind::Callout => format!("> {text}"),
                Kind::CodeBlock => {
                    let language = match block.props.str("language") {
                        "text" => "",
                        language => language,
                    };
                    format!("```{language}\n{}\n```", block.text.text)
                }
                Kind::Divider | Kind::PageBreak => "---".into(),
                Kind::Equation => format!("$$\n{}\n$$", block.props.str("latex")),
                Kind::Image => format!("![{}]({url})", block.props.str("caption")),
                Kind::Table => block.table.as_ref().map_or_else(String::new, |table| {
                    let row = |row: &Vec<Arc<Block>>| {
                        let cells = row.iter().map(|cell| {
                            to_markdown(&cell.text).replace('\n', " ").replace('|', "\\|")
                        });
                        format!("| {} |", cells.collect::<Vec<_>>().join(" | "))
                    };
                    let mut rows: Vec<String> = table.rows.iter().map(row).collect();
                    let columns = table.rows.first().map_or(0, Vec::len);
                    rows.insert(1.min(rows.len()), format!("|{}", " --- |".repeat(columns)));
                    rows.join("\n")
                }),
                kind if !kind.has_text() => {
                    let title = ["title", "name"].iter().map(|name| block.props.str(name));
                    let title = title.into_iter().find(|text| !text.is_empty()).unwrap_or("");
                    match (title, url) {
                        ("", "") => String::new(),
                        (title, "") => title.into(),
                        ("", url) => url.into(),
                        (title, url) => format!("[{title}]({url})"),
                    }
                }
                _ => text,
            };
            if !line.is_empty() || block.kind == Kind::Paragraph {
                out.push(
                    line.split('\n')
                        .map(|line| format!("{pad}{line}"))
                        .collect::<Vec<_>>()
                        .join("\n"),
                );
            }
            let box_ = matches!(
                block.kind,
                Kind::ColumnList | Kind::Column | Kind::Tabs | Kind::Tab | Kind::SyncedBlock
            );
            walk(&block.children, if box_ { depth } else { depth + 1 }, out);
        }
    }
    let mut out = Vec::new();
    walk(blocks, 0, &mut out);
    out.join("\n")
}

fn to_markdown(text: &RichText) -> String {
    let mut out = String::new();
    for (range, marks, atom) in text.pieces() {
        let piece = match atom {
            Some(atom) if atom.name.as_ref() == "inlineEquation" => {
                format!("${}$", atom.props.str("latex"))
            }
            _ => text.readable(range),
        };
        let words = piece.trim();
        if words.is_empty() {
            out += &piece;
            continue;
        }
        let (start, end) = piece.split_once(words).unwrap_or(("", ""));
        let mut said = words.to_string();
        if marks.code {
            said = format!("`{said}`");
        }
        for (on, sign) in [(marks.italic, "*"), (marks.bold, "**"), (marks.strike, "~~")] {
            if on {
                said = format!("{sign}{said}{sign}");
            }
        }
        if let Some(link) = marks.link.as_deref().filter(|link| *link != words) {
            said = format!("[{said}]({link})");
        }
        out += &format!("{start}{said}{end}");
    }
    out
}

pub(crate) fn is_link(text: &str) -> bool {
    !text.contains(char::is_whitespace)
        && url::Url::parse(text)
            .is_ok_and(|url| matches!(url.scheme(), "http" | "https" | "mailto"))
}

pub(crate) fn kind_of_file(name: &str) -> Kind {
    let end = name.rsplit('.').next().unwrap_or("").to_lowercase();
    match end.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg" | "bmp" => Kind::Image,
        "mp4" | "webm" | "mov" | "m4v" | "ogv" => Kind::Video,
        "mp3" | "wav" | "m4a" | "ogg" | "aac" | "flac" => Kind::Audio,
        "pdf" => Kind::Pdf,
        _ => Kind::File,
    }
}

/// `**bold**`, `` `code` ``, `[words](address)` and the like within a line.
fn styled_text(line: &str) -> RichText {
    use phoenix_doc::{Builder, Mark, Marks};
    fn read(mut rest: &str, marks: &Marks, out: &mut Builder) {
        const SIGNS: [(&str, Mark); 7] = [
            ("**", Mark::Bold),
            ("__", Mark::Bold),
            ("~~", Mark::Strike),
            ("`", Mark::Code),
            ("*", Mark::Italic),
            ("_", Mark::Italic),
            ("~", Mark::Strike),
        ];
        let mut plain = String::new();
        while let Some(c) = rest.chars().next() {
            let word_before = plain.chars().next_back().is_some_and(char::is_alphanumeric);
            let found = SIGNS.iter().find_map(|(sign, mark)| {
                let after = rest.strip_prefix(sign)?;
                let end = after.find(sign).filter(|end| *end > 0)?;
                let inside = &after[..end];
                let blank = inside.starts_with(char::is_whitespace)
                    || inside.ends_with(char::is_whitespace);
                let after = &after[end + sign.len()..];
                let joined = after.starts_with(char::is_alphanumeric) || word_before;
                (!blank && !(joined && *sign != "`" && *sign != "**"))
                    .then_some((*mark, inside, after))
            });
            if let Some((mark, inside, after)) = found {
                out.push_text(&std::mem::take(&mut plain), marks.clone());
                let mut marks = marks.clone();
                marks.set(mark, true);
                if mark == Mark::Code {
                    out.push_text(inside, marks);
                } else {
                    read(inside, &marks, out);
                }
                rest = after;
                continue;
            }
            let link = rest.strip_prefix('[').and_then(|after| {
                let (words, after) = after.split_once("](")?;
                let (address, after) = after.split_once(')')?;
                (!words.is_empty() && is_link(address)).then_some((words, address, after))
            });
            if let Some((words, address, after)) = link {
                out.push_text(&std::mem::take(&mut plain), marks.clone());
                read(words, &Marks { link: Some(address.into()), ..marks.clone() }, out);
                rest = after;
                continue;
            }
            plain.push(c);
            rest = &rest[c.len_utf8()..];
        }
        out.push_text(&plain, marks.clone());
    }
    let mut out = Builder::default();
    read(line, &Marks::default(), &mut out);
    out.finish()
}

/// Lines of Markdown as blocks, nested by how far they're indented.
fn from_markdown(text: &str) -> Vec<NewBlock> {
    let mut found: Vec<(usize, NewBlock)> = Vec::new();
    let mut lines = text.trim_end_matches('\n').split('\n').peekable();
    let step = |line: &str| {
        let spaces = |c: char| if c == '\t' { 4 } else { 1 };
        line.chars().take_while(|c| matches!(c, ' ' | '\t')).map(spaces).sum::<usize>()
    };
    while let Some(line) = lines.next() {
        let trimmed = line.trim();
        if let Some(language) = trimmed.strip_prefix("```") {
            let language = language.trim().split(' ').next().unwrap_or("").to_string();
            let inside: Vec<&str> =
                std::iter::from_fn(|| lines.next().filter(|line| line.trim() != "```")).collect();
            let mut code = NewBlock::new(Kind::CodeBlock).text(inside.join("\n"));
            if !language.is_empty() {
                code = code.prop("language", language);
            }
            found.push((step(line), code));
        } else if trimmed.starts_with('|')
            && lines.peek().is_some_and(|next| is_table_rule(next.trim()))
        {
            lines.next();
            let mut rows = vec![table_row(trimmed)];
            while let Some(next) = lines.next_if(|next| next.trim().starts_with('|')) {
                rows.push(table_row(next.trim()));
            }
            found.push((0, NewBlock::table(&rows, 1)));
        } else if !trimmed.is_empty() {
            found.push((step(line), block_from_line(line)));
        }
    }
    // Nests only in list items and the like; an indented paragraph is just a paragraph.
    fn build(
        lines: &mut std::iter::Peekable<std::vec::IntoIter<(usize, NewBlock)>>,
        least: usize,
    ) -> Vec<NewBlock> {
        let mut out: Vec<NewBlock> = Vec::new();
        while let Some((deep, mut block)) = lines.next_if(|(deep, _)| *deep >= least) {
            if block.kind.is_list_item() || block.kind == Kind::Quote {
                block.children = build(lines, deep + 1);
            }
            out.push(block);
        }
        out
    }
    build(&mut found.into_iter().peekable(), 0)
}

fn is_table_rule(line: &str) -> bool {
    line.starts_with('|') && line.contains('-') && line.chars().all(|c| "|-: ".contains(c))
}

fn table_row(line: &str) -> Vec<String> {
    let line = line.trim_matches('|');
    line.split('|').map(|cell| cell.trim().to_string()).collect()
}

/// A pasted line, by its Markdown marker if it has one.
fn block_from_line(line: &str) -> NewBlock {
    let line = line.trim();
    let new = |kind, text: &str| NewBlock { text: styled_text(text), ..NewBlock::new(kind) };
    if matches!(line, "---" | "***" | "___") {
        return NewBlock::new(Kind::Divider);
    }
    let hashes = line.bytes().take_while(|b| *b == b'#').count();
    if (1..=6).contains(&hashes)
        && let Some(text) = line[hashes..].strip_prefix(' ')
    {
        return new(Kind::Heading, text).prop("level", hashes.min(4));
    }
    let item = ["- ", "* ", "+ ", "• "].iter().find_map(|marker| line.strip_prefix(marker));
    if let Some(item) = item {
        for (box_, checked) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] {
            if let Some(text) = item.strip_prefix(box_) {
                return new(Kind::CheckListItem, text).prop("checked", checked);
            }
        }
        return new(Kind::BulletListItem, item);
    }
    if let Some((number, text)) = line.split_once(". ")
        && number.len() < 4
        && number.bytes().all(|b| b.is_ascii_digit())
        && !number.is_empty()
    {
        return new(Kind::NumberedListItem, text);
    }
    match line.strip_prefix("> ") {
        Some(text) => new(Kind::Quote, text),
        None => new(Kind::Paragraph, line),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pasted_markers() {
        assert_eq!(block_from_line("## Two").kind, Kind::Heading);
        assert_eq!(block_from_line("- [x] Done").kind, Kind::CheckListItem);
        assert_eq!(block_from_line("12. Twelve").text.text.as_ref(), "Twelve");
        assert_eq!(block_from_line("3.14 is pi").kind, Kind::Paragraph);
        assert_eq!(block_from_line("#hashtag").kind, Kind::Paragraph);
        assert_eq!(block_from_line("---").kind, Kind::Divider);
    }

    #[test]
    fn markdown_comes_back_as_it_went() {
        let text = "# Plan\n- one **bold** and `code`\n  - inner [link](https://a.com/x)\n- two\n```rust\nfn a() {}\n```\n| a | b |\n| --- | --- |\n| 1 | 2 |";
        let blocks = from_markdown(text);
        assert_eq!(blocks.len(), 5);
        assert_eq!(blocks[1].children.len(), 1);
        fn own(block: &NewBlock) -> Arc<Block> {
            Arc::new(Block {
                id: "".into(),
                kind: block.kind.clone(),
                props: block.props.clone(),
                text: block.text.clone(),
                table: block.table.clone(),
                children: block.children.iter().map(own).collect(),
            })
        }
        assert_eq!(markdown(&blocks.iter().map(own).collect::<Vec<_>>()), text);
    }

    #[test]
    fn leaves_signs_in_words_alone() {
        assert_eq!(styled_text("snake_case_name * 2 * 3").text.as_ref(), "snake_case_name * 2 * 3");
        assert_eq!(styled_text("a **b *c* d** e").text.as_ref(), "a b c d e");
    }
}
