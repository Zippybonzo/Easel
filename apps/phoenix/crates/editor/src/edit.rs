//! Changing the document. Everything here ends with the caret where the person expects it.

use crate::editor::{Caret, Editor, EditorEvent, Selection, TITLE};
use crate::rows::is_toggle;
use gpui_kit::{ClipboardItem, Context, SharedString};
use phoenix_doc::{Anchor, BlockId, Kind, Mark, NewBlock, PageDoc, RichText, SegmentKind};
use serde_json::json;
use std::ops::Range;

impl Editor {
    /// Runs one edit on the document, then redraws and says so.
    fn change<R>(&mut self, cx: &mut Context<Self>, edit: impl FnOnce(&mut PageDoc) -> R) -> R
    where
        R: Default,
    {
        let Some(doc) = self.doc.as_mut() else {
            return R::default();
        };
        let result = edit(doc);
        self.update_rows(cx);
        cx.emit(EditorEvent::Edited);
        result
    }

    /// Like [`Editor::change`], for an edit to one block's own text.
    fn change_text(&mut self, id: &str, cx: &mut Context<Self>, edit: impl FnOnce(&mut PageDoc)) {
        if let Some(doc) = self.doc.as_mut() {
            edit(doc);
            self.update_block(id, cx);
            cx.emit(EditorEvent::Edited);
        }
    }

    fn set_title_text(&mut self, text: String, caret: usize, cx: &mut Context<Self>) {
        // One line, however it was pasted.
        self.title = RichText::plain(&text.replace(['\n', '\r'], " "));
        self.list.remeasure_items(0..1);
        self.move_to(TITLE.into(), caret, cx);
        cx.emit(EditorEvent::TitleChanged(SharedString::from(self.title.text.clone())));
    }

    fn move_to(&mut self, block: BlockId, offset: usize, cx: &mut Context<Self>) {
        let caret = Caret { block, offset };
        self.set_selection(Selection { anchor: caret.clone(), head: caret }, cx);
        self.goal = None;
    }

    pub(crate) fn caret(&self) -> Option<Caret> {
        self.selection.as_ref().map(|s| s.head.clone())
    }

    pub(crate) fn has_range(&self) -> bool {
        self.selection.as_ref().is_some_and(|s| s.anchor != s.head)
    }

    /// Whether edits at the caret would go anywhere.
    fn can_edit_at(&self, block: &str) -> bool {
        if block == TITLE { self.setup.can_edit } else { self.can_edit() }
    }

    /// Replaces `range` of the caret's block with text, as typing and input methods do.
    pub(crate) fn replace(&mut self, range: Range<usize>, text: &str, cx: &mut Context<Self>) {
        let Some(caret) = self.caret() else {
            return;
        };
        if !self.can_edit_at(&caret.block) {
            return;
        }
        let end = range.start + text.len();
        if caret.block.as_ref() == TITLE {
            let mut title = self.title.text.to_string();
            title.replace_range(range, text);
            return self.set_title_text(title, end, cx);
        }
        let marks = self.pending.take();
        self.change_text(&caret.block, cx, |doc| {
            if !range.is_empty() {
                doc.delete_range(&caret.block, range.clone());
            }
            doc.insert_text(&caret.block, range.start, text, marks.as_ref());
        });
        self.move_to(caret.block, end, cx);
    }

    /// Deletes what's selected. True if there was anything.
    pub(crate) fn delete_selection(&mut self, cx: &mut Context<Self>) -> bool {
        let Some((start, end)) = self.ends().filter(|(start, end)| start != end) else {
            return false;
        };
        if !self.can_edit_at(&start.block) || !self.can_edit_at(&end.block) {
            return true;
        }
        if start.block == end.block {
            self.move_to(start.block.clone(), start.offset, cx);
            self.replace(start.offset..end.offset, "", cx);
        } else if start.block.as_ref() == TITLE {
            // The body's first text joins the title, and everything between goes.
            let rest = self.text_of(&end.block).unwrap_or_default();
            let title = format!("{}{}", &self.title.text[..start.offset], &rest.text[end.offset..]);
            let first = self.rows.texts.first().cloned().unwrap_or_else(|| end.block.clone());
            self.change(cx, |doc| {
                if first != end.block {
                    doc.delete_across(&first, 0, &end.block, rest.len());
                }
                doc.remove(&[first]);
            });
            self.set_title_text(title, start.offset, cx);
        } else {
            self.change(cx, |doc| {
                doc.delete_across(&start.block, start.offset, &end.block, end.offset);
            });
            self.move_to(start.block, start.offset, cx);
        }
        true
    }

    /// Text from the keyboard, wherever the selection is.
    pub(crate) fn type_text(&mut self, text: &str, cx: &mut Context<Self>) {
        if self.has_range() {
            let marks = self.ends().and_then(|(start, _)| {
                Some(self.text_of(&start.block)?.marks_at(start.offset + 1))
            });
            self.delete_selection(cx);
            self.pending = marks;
        }
        let Some(caret) = self.caret() else {
            return;
        };
        self.replace(caret.offset..caret.offset, text, cx);
        if text == " " {
            self.shortcut(cx);
        }
    }

    /// `# `, `- `, `1. ` and the rest, at the start of a paragraph.
    fn shortcut(&mut self, cx: &mut Context<Self>) {
        let Some(caret) = self.caret() else {
            return;
        };
        let Some(block) = self.block(&caret.block).filter(|b| b.kind == Kind::Paragraph) else {
            return;
        };
        let typed = &block.text.text[..caret.offset];
        let (kind, props): (Kind, Vec<(&str, serde_json::Value)>) = match typed.trim_end() {
            "#" => (Kind::Heading, vec![("level", json!(1))]),
            "##" => (Kind::Heading, vec![("level", json!(2))]),
            "###" => (Kind::Heading, vec![("level", json!(3))]),
            "-" | "*" | "+" => (Kind::BulletListItem, vec![]),
            "[]" | "[ ]" => (Kind::CheckListItem, vec![("checked", json!(false))]),
            "[x]" => (Kind::CheckListItem, vec![("checked", json!(true))]),
            ">" => (Kind::ToggleListItem, vec![]),
            "\"" => (Kind::Quote, vec![]),
            "```" => (Kind::CodeBlock, vec![]),
            other => match other.strip_suffix('.').and_then(|n| n.parse::<u32>().ok()) {
                Some(1) => (Kind::NumberedListItem, vec![]),
                Some(n) if n < 10_000 => (Kind::NumberedListItem, vec![("start", json!(n))]),
                _ => return,
            },
        };
        let end = caret.offset;
        self.change(cx, |doc| {
            // Undo takes back the change of kind first, leaving what was typed.
            doc.end_undo_group();
            doc.delete_range(&caret.block, 0..end);
            doc.set_kind(&caret.block, kind, &props);
        });
        self.move_to(caret.block, 0, cx);
    }

    pub(crate) fn enter(&mut self, cx: &mut Context<Self>) {
        self.delete_selection(cx);
        let Some(caret) = self.caret() else {
            return;
        };
        if caret.block.as_ref() == TITLE {
            return self.enter_from_title(caret.offset, cx);
        }
        let Some(block) = self.block(&caret.block).filter(|_| self.can_edit()) else {
            return;
        };
        if block.kind.is_code() {
            return self.replace(caret.offset..caret.offset, "\n", cx);
        }
        if block.text.is_empty() && block.kind != Kind::Paragraph {
            // Enter on an empty item steps out of the list.
            if !self.change(cx, |doc| doc.outdent(&caret.block)) {
                self.change(cx, |doc| doc.set_kind(&caret.block, Kind::Paragraph, &[]));
            }
            return self.move_to(caret.block, 0, cx);
        }
        let next = match &block.kind {
            kind if kind.is_list_item() => kind.clone(),
            Kind::Quote => Kind::Quote,
            _ if caret.offset < block.text.len() => block.kind.clone(),
            _ => Kind::Paragraph,
        };
        if is_toggle(&block.kind) && self.open.contains(&caret.block) {
            // Under an open toggle the next line belongs inside it.
            self.open.remove(&caret.block);
        }
        let new = self.change(cx, |doc| doc.split(&caret.block, caret.offset, next));
        if let Some(new) = new {
            self.move_to(new, 0, cx);
        }
    }

    fn enter_from_title(&mut self, offset: usize, cx: &mut Context<Self>) {
        if !self.can_edit() {
            return;
        }
        let rest = self.title.text[offset..].trim_start().to_string();
        let first = self.blocks().first().map(|block| block.id.clone());
        let new = self.change(cx, |doc| {
            let added = doc.insert_after(first.as_deref(), &[NewBlock::paragraph(rest)]);
            if let (Some(new), Some(first)) = (added.first(), &first) {
                doc.move_beside(new, first, false);
            }
            added
        });
        let title = self.title.text[..offset].to_string();
        if title.len() != self.title.len() {
            self.set_title_text(title, offset, cx);
        }
        if let Some(new) = new.first() {
            self.move_to(new.clone(), 0, cx);
        }
    }

    /// A line break without a new block.
    pub(crate) fn soft_break(&mut self, cx: &mut Context<Self>) {
        self.delete_selection(cx);
        if let Some(caret) = self.caret().filter(|c| c.block.as_ref() != TITLE) {
            self.replace(caret.offset..caret.offset, "\n", cx);
        }
    }

    /// Backspace, having already worked out where the deletion starts.
    pub(crate) fn delete_back(&mut self, from: usize, cx: &mut Context<Self>) {
        if self.delete_selection(cx) {
            return;
        }
        let Some(caret) = self.caret() else {
            return;
        };
        if caret.offset > 0 {
            return self.replace(from..caret.offset, "", cx);
        }
        let Some(block) = self.block(&caret.block).filter(|_| self.can_edit()) else {
            return;
        };
        if block.kind != Kind::Paragraph {
            self.change(cx, |doc| doc.set_kind(&caret.block, Kind::Paragraph, &[]));
            return self.move_to(caret.block, 0, cx);
        }
        if self.change(cx, |doc| doc.outdent(&caret.block)) {
            return self.move_to(caret.block, 0, cx);
        }
        let row = self.place_of(&caret.block).map_or(0, |place| place.row);
        let above = row.checked_sub(1).map(|row| self.rows.list[row].block.clone());
        match above {
            Some(above) if matches!(above.kind, Kind::Divider | Kind::PageBreak) => {
                self.change(cx, |doc| doc.remove(std::slice::from_ref(&above.id)));
                self.move_to(caret.block, 0, cx);
            }
            Some(above) if above.kind.has_text() => {
                let end = self.change(cx, |doc| doc.merge(&above.id, &caret.block));
                self.move_to(above.id.clone(), end.unwrap_or(0), cx);
            }
            // A picture or the like above: only an empty line goes, and the caret moves up.
            above => {
                let to = self.order_of(&caret.block).and_then(|order| self.text_at(order - 1));
                if block.text.is_empty() && block.children.is_empty() && self.blocks().len() > 1 {
                    self.change(cx, |doc| doc.remove(&[caret.block]));
                } else if above.is_some() {
                    return;
                }
                if let Some(to) = to {
                    let end = self.text_of(&to).map_or(0, |text| text.len());
                    self.move_to(to, end, cx);
                }
            }
        }
    }

    pub(crate) fn delete_forward(&mut self, to: usize, cx: &mut Context<Self>) {
        if self.delete_selection(cx) {
            return;
        }
        let Some(caret) = self.caret() else {
            return;
        };
        let len = self.text_of(&caret.block).map_or(0, |text| text.len());
        if caret.offset < len {
            return self.replace(caret.offset..to, "", cx);
        }
        if caret.block.as_ref() == TITLE || !self.can_edit() {
            return;
        }
        let next = self.order_of(&caret.block).and_then(|order| self.text_at(order + 1));
        if let Some(next) = next {
            self.change(cx, |doc| doc.merge(&caret.block, &next));
            self.move_to(caret.block, caret.offset, cx);
        }
    }

    pub(crate) fn indent(&mut self, out: bool, cx: &mut Context<Self>) {
        let Some((start, end)) = self.ends().filter(|_| self.can_edit()) else {
            return;
        };
        let code = self.block(&start.block).is_some_and(|block| block.kind.is_code());
        if code && start.block == end.block {
            if !out {
                self.type_text("  ", cx);
            }
            return;
        }
        let orders =
            self.order_of(&start.block).unwrap_or(0)..=self.order_of(&end.block).unwrap_or(0);
        let ids: Vec<BlockId> =
            orders.filter_map(|i| self.text_at(i)).filter(|id| id.as_ref() != TITLE).collect();
        // Only the outermost: what's nested in them moves along.
        let depth = |id: &BlockId| self.place_of(id).map(|place| self.rows.list[place.row].depth);
        let least = ids.iter().filter_map(depth).min();
        let ids: Vec<BlockId> = ids.iter().filter(|id| depth(id) == least).cloned().collect();
        let selection = self.selection.clone();
        let parents = self.change(cx, |doc| {
            let mut ids = ids;
            if out {
                ids.reverse();
            }
            ids.iter().filter(|id| if out { doc.outdent(id) } else { doc.indent(id) }).count()
        });
        if parents > 0
            && let Some(selection) = selection
        {
            self.set_selection(selection, cx);
        }
    }

    pub(crate) fn toggle_mark(&mut self, mark: Mark, cx: &mut Context<Self>) {
        let Some((start, end)) = self.ends().filter(|_| self.can_edit()) else {
            return;
        };
        if start.block.as_ref() == TITLE {
            return;
        }
        if start == end {
            let Some(text) = self.text_of(&start.block) else {
                return;
            };
            let mut marks = self.pending.clone().unwrap_or_else(|| text.marks_at(start.offset));
            marks.set(mark, !marks.has(mark));
            self.pending = Some(marks);
            return cx.notify();
        }
        let ranges = self.ranges();
        let on = !ranges.iter().filter(|(_, range)| !range.is_empty()).all(|(id, range)| {
            self.text_of(id).is_some_and(|text| text.all_marked(range.clone(), mark))
        });
        self.change(cx, |doc| {
            for (id, range) in &ranges {
                doc.set_mark(id, range.clone(), mark, on);
            }
        });
        self.reveal = false;
    }

    /// What's selected in each block with text.
    pub(crate) fn ranges(&self) -> Vec<(BlockId, Range<usize>)> {
        let Some((start, end)) = self.ends() else {
            return Vec::new();
        };
        let (Some(first), Some(last)) = (self.order_of(&start.block), self.order_of(&end.block))
        else {
            return Vec::new();
        };
        (first..=last)
            .filter_map(|order| {
                let id = self.text_at(order)?;
                let from = if order == first { start.offset } else { 0 };
                let to = if order == last { end.offset } else { self.text_of(&id)?.len() };
                Some((id, from..to))
            })
            .collect()
    }

    pub(crate) fn step_history(&mut self, redo: bool, cx: &mut Context<Self>) {
        if !self.can_edit() {
            return;
        }
        let caret = self.caret().filter(|caret| caret.block.as_ref() != TITLE);
        let moved = self.change(cx, |doc| {
            let anchor: Option<Anchor> = caret.map(|c| doc.anchor(&c.block, c.offset));
            let done = if redo { doc.redo() } else { doc.undo() };
            (done, anchor.and_then(|anchor| doc.resolve(&anchor)))
        });
        if let (true, Some((block, offset))) = moved {
            self.move_to(block, offset, cx);
        }
    }

    pub(crate) fn toggle_check(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        if !self.can_edit() {
            return;
        }
        let checked = self.block(id).is_some_and(|block| block.props.bool("checked"));
        self.change_text(id, cx, |doc| {
            doc.end_undo_group();
            doc.set_prop(id, "checked", !checked);
        });
    }

    pub(crate) fn toggle_open(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        if !self.open.remove(id) {
            self.open.insert(id.clone());
        }
        self.update_rows(cx);
    }

    /// What's selected as text: a line a block, list markers and all.
    pub(crate) fn selected_text(&self) -> String {
        let ranges = self.ranges();
        let whole = ranges.len() > 1;
        let mut out = String::new();
        for (i, (id, range)) in ranges.into_iter().enumerate() {
            let Some(text) = self.text_of(&id) else {
                continue;
            };
            if i > 0 {
                out.push('\n');
            }
            if whole && let Some(row) = self.place_of(&id).map(|place| &self.rows.list[place.row]) {
                out.push_str(&"  ".repeat(row.depth));
                match row.block.kind {
                    Kind::BulletListItem | Kind::ToggleListItem => out.push_str("- "),
                    Kind::NumberedListItem => out += &format!("{}. ", row.number.unwrap_or(1)),
                    Kind::CheckListItem if row.block.props.bool("checked") => out += "- [x] ",
                    Kind::CheckListItem => out += "- [ ] ",
                    Kind::Heading => {
                        out += &format!("{} ", "#".repeat(row.block.props.level().into()))
                    }
                    Kind::Quote => out.push_str("> "),
                    _ => {}
                }
            }
            out.push_str(&text.text[range]);
        }
        out
    }

    pub(crate) fn copy(&mut self, cut: bool, cx: &mut Context<Self>) {
        if !self.has_range() {
            return;
        }
        cx.write_to_clipboard(ClipboardItem::new_string(self.selected_text()));
        if cut {
            self.delete_selection(cx);
        }
    }

    pub(crate) fn paste(&mut self, plain: bool, cx: &mut Context<Self>) {
        let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) else {
            return;
        };
        let text = text.replace("\r\n", "\n");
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
        self.delete_selection(cx);
        let Some(caret) = self.caret() else {
            return;
        };
        let code = self.block(&caret.block).is_some_and(|block| block.kind.is_code());
        if caret.block.as_ref() == TITLE || code || !text.trim_end_matches('\n').contains('\n') {
            let at = caret.offset;
            self.replace(at..at, text.trim_end_matches('\n'), cx);
            if !plain && is_link(link) && !code && caret.block.as_ref() != TITLE {
                let start = at + text.find(link).unwrap_or(0);
                self.change(cx, |doc| {
                    doc.set_link(&caret.block, start..start + link.len(), Some(link));
                });
            }
            return;
        }
        self.paste_lines(&caret, &text, plain, cx);
    }

    /// Several lines become several blocks, starting in the one the caret is in.
    fn paste_lines(&mut self, caret: &Caret, text: &str, plain: bool, cx: &mut Context<Self>) {
        let mut blocks: Vec<NewBlock> = Vec::new();
        let mut code: Option<Vec<&str>> = None;
        for line in text.trim_end_matches('\n').split('\n') {
            if line.trim_start().starts_with("```") && !plain {
                match code.take() {
                    Some(lines) => blocks.push(NewBlock {
                        text: lines.join("\n"),
                        ..NewBlock::new(Kind::CodeBlock)
                    }),
                    None => code = Some(Vec::new()),
                }
            } else if let Some(lines) = &mut code {
                lines.push(line);
            } else if plain {
                blocks.push(NewBlock::paragraph(line));
            } else if !line.trim().is_empty() {
                blocks.push(block_from_line(line));
            }
        }
        if let Some(lines) = code {
            blocks.push(NewBlock { text: lines.join("\n"), ..NewBlock::new(Kind::CodeBlock) });
        }
        if blocks.is_empty() {
            return;
        }
        let blank = self.block(&caret.block).is_some_and(|block| block.is_blank());
        let ids = self.change(cx, |doc| {
            doc.end_undo_group();
            if blank {
                let ids = doc.insert_after(Some(&caret.block), &blocks);
                doc.remove(std::slice::from_ref(&caret.block));
                return ids;
            }
            // The rest of the line the caret was in follows what was pasted.
            let first = blocks.remove(0);
            let tail = doc.split(&caret.block, caret.offset, Kind::Paragraph);
            doc.insert_text(&caret.block, caret.offset, &first.text, None);
            let ids = doc.insert_after(Some(&caret.block), &blocks);
            if let (Some(tail), Some(last)) = (tail, ids.last()) {
                if doc.block(last).is_some_and(|block| block.kind.has_text()) {
                    doc.merge(last, &tail);
                }
            }
            ids
        });
        if let Some(last) = ids.last() {
            let end = blocks.last().map_or(0, |block| block.text.len());
            self.move_to(last.clone(), end, cx);
        }
    }

    /// Puts the caret in the last line, adding one if the page doesn't end in an empty one.
    pub(crate) fn click_below(&mut self, cx: &mut Context<Self>) {
        let last = self.blocks().last().cloned();
        if let Some(last) = last.as_ref().filter(|block| block.is_blank() || !self.can_edit()) {
            return self.move_to(last.id.clone(), 0, cx);
        }
        if self.can_edit() {
            let after = last.map(|block| block.id.clone());
            let new = self
                .change(cx, |doc| doc.insert_after(after.as_deref(), &[NewBlock::paragraph("")]));
            if let Some(new) = new.first() {
                self.move_to(new.clone(), 0, cx);
            }
        }
    }
}

fn is_link(text: &str) -> bool {
    !text.contains(char::is_whitespace)
        && url::Url::parse(text)
            .is_ok_and(|url| matches!(url.scheme(), "http" | "https" | "mailto"))
}

/// A pasted line, by its Markdown marker if it has one.
fn block_from_line(line: &str) -> NewBlock {
    let line = line.trim();
    let new = |kind, text: &str| NewBlock { text: text.into(), ..NewBlock::new(kind) };
    if matches!(line, "---" | "***" | "___") {
        return NewBlock::new(Kind::Divider);
    }
    let hashes = line.bytes().take_while(|b| *b == b'#').count();
    if (1..=6).contains(&hashes)
        && let Some(text) = line[hashes..].strip_prefix(' ')
    {
        return new(Kind::Heading, text).prop("level", hashes);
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

/// The offset one character (or a whole mention) before or after.
pub(crate) fn step(text: &RichText, offset: usize, forward: bool) -> usize {
    use unicode_segmentation::GraphemeCursor;
    let atom = text.segments.iter().find(|s| {
        s.kind == SegmentKind::Atom
            && if forward { s.range.start == offset } else { s.range.end == offset }
    });
    if let Some(atom) = atom {
        return if forward { atom.range.end } else { atom.range.start };
    }
    let mut cursor = GraphemeCursor::new(offset, text.len(), true);
    let next = if forward {
        cursor.next_boundary(&text.text, 0)
    } else {
        cursor.prev_boundary(&text.text, 0)
    };
    text.snap(next.ok().flatten().unwrap_or(offset))
}

/// The end of the word in either direction, over any space before it.
pub(crate) fn step_word(text: &RichText, offset: usize, forward: bool) -> usize {
    use unicode_segmentation::UnicodeSegmentation;
    let is_word = |word: &str| word.chars().any(char::is_alphanumeric);
    let mut words = text.text.split_word_bound_indices().filter(|(_, word)| is_word(word));
    let target = if forward {
        words.map(|(at, word)| at + word.len()).find(|end| *end > offset).unwrap_or(text.len())
    } else {
        words.rfind(|(at, _)| *at < offset).map_or(0, |(at, _)| at)
    };
    text.snap(target)
}

/// The word (or run of space) at `offset`.
pub(crate) fn word_at(text: &RichText, offset: usize) -> Range<usize> {
    use unicode_segmentation::UnicodeSegmentation;
    text.text
        .split_word_bound_indices()
        .map(|(at, word)| at..at + word.len())
        .find(|range| range.start <= offset && (offset < range.end || range.end == text.len()))
        .map_or(0..0, |range| text.snap(range.start)..text.snap(range.end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_by_what_people_see() {
        let text = RichText::plain("a👩‍👩‍👧é b");
        let family = "👩‍👩‍👧".len();
        assert_eq!(step(&text, 1, true), 1 + family);
        assert_eq!(step(&text, 1 + family, false), 1);
        assert_eq!(step(&text, 0, false), 0);
        let text = RichText::plain("one two, three");
        assert_eq!(step_word(&text, 0, true), 3);
        assert_eq!(step_word(&text, 3, true), 7);
        assert_eq!(step_word(&text, 9, false), 4);
        assert_eq!(word_at(&text, 5), 4..7);
        assert_eq!(word_at(&text, 14), 9..14);
    }

    #[test]
    fn reads_pasted_markers() {
        assert_eq!(block_from_line("## Two").kind, Kind::Heading);
        assert_eq!(block_from_line("- [x] Done").kind, Kind::CheckListItem);
        assert_eq!(block_from_line("12. Twelve").text, "Twelve");
        assert_eq!(block_from_line("3.14 is pi").kind, Kind::Paragraph);
        assert_eq!(block_from_line("#hashtag").kind, Kind::Paragraph);
        assert_eq!(block_from_line("---").kind, Kind::Divider);
    }
}
