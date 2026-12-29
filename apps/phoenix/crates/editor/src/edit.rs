//! Changing the document. Everything here ends with the caret where the person expects it.

use crate::act::Ask;
use crate::editor::{Caret, Editor, EditorEvent, Selection, TITLE};
use crate::embed;
use gpui_kit::{Context, SharedString};
use phoenix_doc::{Anchor, BlockId, Drop, Kind, Mark, NewBlock, PageDoc, RichText, SegmentKind};
use serde_json::json;
use std::ops::Range;

impl Editor {
    /// Runs one edit on the document, then redraws and says so.
    pub(crate) fn change<R>(
        &mut self,
        cx: &mut Context<Self>,
        edit: impl FnOnce(&mut PageDoc) -> R,
    ) -> R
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
    pub(crate) fn change_text(
        &mut self,
        id: &str,
        cx: &mut Context<Self>,
        edit: impl FnOnce(&mut PageDoc),
    ) {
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

    pub(crate) fn move_to(&mut self, block: BlockId, offset: usize, cx: &mut Context<Self>) {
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
        self.typing = true;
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
        if !self.shortcut(text, cx) && !self.style_shortcut(text, cx) {
            self.maybe_suggest(text, cx);
        }
    }

    /// `**bold**`, `` `code` `` and the like, as the last of it is typed.
    fn style_shortcut(&mut self, typed: &str, cx: &mut Context<Self>) -> bool {
        if !matches!(typed, "*" | "_" | "~" | "`" | " ") {
            return false;
        }
        let Some(caret) = self.caret().filter(|caret| caret.block.as_ref() != TITLE) else {
            return false;
        };
        let Some(block) = self.block(&caret.block).filter(|block| !block.kind.is_code()) else {
            return false;
        };
        let before = &block.text.text[..caret.offset];
        if typed == " " {
            // An address links itself once it's finished.
            let word = before.trim_end().rsplit(char::is_whitespace).next().unwrap_or("");
            let word = word.trim_end_matches(['.', ',', ';', ':', '!', '?']);
            let link = (word.contains("://") || word.starts_with("www."))
                .then(|| embed::web_address(word))
                .flatten();
            if let Some(link) = link {
                let start = before.rfind(word).unwrap_or(0);
                let marks = block.text.marks_at(start + 1);
                if marks.link.is_none() && !marks.code {
                    self.change_text(&caret.block, cx, |doc| {
                        doc.end_undo_group();
                        doc.set_link(&caret.block, start..start + word.len(), Some(link.as_str()));
                    });
                }
            }
            return false;
        }
        let Some((mark, open, inside, width)) = styled(before) else {
            return false;
        };
        if block.text.marks_at(open + 1).code {
            return false;
        }
        let end = open + inside.len();
        self.change_text(&caret.block, cx, |doc| {
            // Undo gives back what was typed.
            doc.end_undo_group();
            doc.delete_range(&caret.block, caret.offset - width..caret.offset);
            doc.delete_range(&caret.block, open..open + width);
            doc.set_mark(&caret.block, open..end, mark, true);
        });
        self.move_to(caret.block.clone(), end, cx);
        // What's typed next is plain again.
        let mut marks = self.text_of(&caret.block).unwrap_or_default().marks_at(end);
        marks.set(mark, false);
        self.pending = Some(marks);
        true
    }

    /// `# `, `- `, `1. ` and the rest, at the start of a paragraph. True if that's what it was.
    fn shortcut(&mut self, last: &str, cx: &mut Context<Self>) -> bool {
        if !matches!(last, " " | "-" | "_" | "*") {
            return false;
        }
        let Some(caret) = self.caret() else {
            return false;
        };
        let Some(block) = self.block(&caret.block).filter(|b| b.kind == Kind::Paragraph) else {
            return false;
        };
        let typed = &block.text.text[..caret.offset];
        if matches!(typed, "---" | "—-" | "–-" | "___" | "***") && typed.len() == block.text.len()
        {
            self.change(cx, |doc| {
                doc.end_undo_group();
                doc.delete_range(&caret.block, 0..caret.offset);
            });
            self.put(&caret.block, NewBlock::new(Kind::Divider), cx);
            return true;
        }
        if last != " " {
            return false;
        }
        let (kind, props): (Kind, Vec<(&str, serde_json::Value)>) = match typed.trim_end() {
            "#" => (Kind::Heading, vec![("level", json!(1))]),
            "##" => (Kind::Heading, vec![("level", json!(2))]),
            "###" => (Kind::Heading, vec![("level", json!(3))]),
            "####" => (Kind::Heading, vec![("level", json!(4))]),
            "-" | "*" | "+" => (Kind::BulletListItem, vec![]),
            "[]" | "[ ]" => (Kind::CheckListItem, vec![("checked", json!(false))]),
            "[x]" | "[X]" => (Kind::CheckListItem, vec![("checked", json!(true))]),
            ">" => (Kind::ToggleListItem, vec![]),
            "\"" | "“" | "”" => (Kind::Quote, vec![]),
            "```" => (Kind::CodeBlock, vec![]),
            "$$" => {
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    doc.delete_range(&caret.block, 0..caret.offset);
                });
                let new = NewBlock::new(Kind::Equation).prop("latex", "");
                self.asking = self.put(&caret.block, new, cx).map(Ask::Equation);
                return true;
            }
            other => match other.strip_suffix('.').and_then(|n| n.parse::<u32>().ok()) {
                Some(1) => (Kind::NumberedListItem, vec![]),
                Some(n) if n < 10_000 => (Kind::NumberedListItem, vec![("start", json!(n))]),
                _ => return false,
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
        true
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
        if block.kind.is_code() || block.kind.is_cell() {
            // Code goes on at the same depth.
            let line = block.text.text[..caret.offset].rsplit('\n').next().unwrap_or("");
            let deep: String = match block.kind.is_code() {
                true => line.chars().take_while(|c| matches!(c, ' ' | '\t')).collect(),
                false => String::new(),
            };
            return self.replace(caret.offset..caret.offset, &format!("\n{deep}"), cx);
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
        if self.shown.inside(&block) && block.is_toggle() && caret.offset == block.text.len() {
            // Under an open toggle the next line belongs inside it.
            let new = self.change(cx, |doc| {
                let new = doc.insert_after(Some(&caret.block), &[NewBlock::paragraph("")]).pop()?;
                doc.move_blocks(std::slice::from_ref(&new), &Drop::Inside(caret.block.clone()));
                Some(new)
            });
            if let Some(new) = new {
                self.move_to(new, 0, cx);
            }
            return;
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
        if block.kind.is_cell() {
            return;
        }
        if block.kind != Kind::Paragraph {
            self.change(cx, |doc| doc.set_kind(&caret.block, Kind::Paragraph, &[]));
            return self.move_to(caret.block, 0, cx);
        }
        if self.change(cx, |doc| doc.outdent(&caret.block)) {
            return self.move_to(caret.block, 0, cx);
        }
        let above = self.above(&caret.block);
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
        let cell = |id: &BlockId| self.block(id).is_some_and(|block| block.kind.is_cell());
        if cell(&caret.block) {
            return;
        }
        if let Some(next) = next.filter(|next| !cell(next)) {
            self.change(cx, |doc| doc.merge(&caret.block, &next));
            self.move_to(caret.block, caret.offset, cx);
        }
    }

    pub(crate) fn indent(&mut self, out: bool, cx: &mut Context<Self>) {
        if !self.picked.is_empty() && self.can_edit() {
            let (ids, ends) = (self.picked.clone(), self.pick_ends.clone());
            self.nest(&ids, out, cx);
            self.pick_blocks(ids, cx);
            self.pick_ends = ends;
            return;
        }
        if self.tab_cell(out, cx) {
            return;
        }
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
        // Only the outermost: what's nested in them moves along.
        let ids = self.rows.between(&self.outer(&start.block), &self.outer(&end.block));
        self.nest(&ids, out, cx);
    }

    /// Nests blocks under the one above them, or lifts them out of what they're in.
    pub(crate) fn nest(&mut self, ids: &[BlockId], out: bool, cx: &mut Context<Self>) {
        let selection = self.selection.clone();
        let mut ids = ids.to_vec();
        if out {
            ids.reverse();
        }
        // They can't vanish into a closed toggle.
        let into = ids.first().filter(|_| !out).and_then(|first| self.before(first));
        let moved = self.change(cx, |doc| {
            ids.iter().filter(|id| if out { doc.outdent(id) } else { doc.indent(id) }).count()
        });
        if moved == 0 {
            return;
        }
        if let Some(into) = into.filter(|block| !self.shown.inside(block)) {
            self.shown.flipped.insert(into.id.clone());
            self.update_rows(cx);
        }
        self.keep(selection, cx);
    }

    /// The block at the same level before this one.
    pub(crate) fn before(&self, id: &str) -> Option<std::sync::Arc<phoenix_doc::Block>> {
        let at = *self.rows.at.get(id)?;
        let parent = self.rows.flat[at].parent;
        let same = self.rows.flat[..at].iter().rfind(|flat| flat.parent == parent)?;
        self.block(&same.id)
    }

    /// What's drawn right above a block, unless it starts a column or the like.
    fn above(&self, id: &str) -> Option<std::sync::Arc<phoenix_doc::Block>> {
        let at = self.rows.at.get(id)?.checked_sub(1)?;
        self.block(&self.rows.flat[at].id)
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
        let Some(block) = self.block(id) else {
            return;
        };
        if block.kind == Kind::ToggleHeading && self.can_edit() {
            // The older kind keeps it on the page.
            let open = self.shown.inside(&block);
            return self.change(cx, |doc| doc.set_prop(id, "collapsed", open));
        }
        if !self.shown.flipped.remove(id) {
            self.shown.flipped.insert(id.clone());
        }
        self.update_rows(cx);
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

/// What a style's closing mark just finished: the style, where its opening mark is, what's between
/// them, and how long each mark is.
fn styled(before: &str) -> Option<(Mark, usize, &str, usize)> {
    const MARKS: [(&str, Mark); 7] = [
        ("**", Mark::Bold),
        ("__", Mark::Bold),
        ("~~", Mark::Strike),
        ("`", Mark::Code),
        ("~", Mark::Strike),
        ("*", Mark::Italic),
        ("_", Mark::Italic),
    ];
    MARKS.iter().find_map(|(sign, mark)| {
        let line = before.strip_suffix(sign)?;
        let open = line.rfind(sign)?;
        let inside = &line[open + sign.len()..];
        let one = &sign[..1];
        let blank = |c: Option<char>| c.is_none_or(char::is_whitespace);
        let fits = !blank(inside.chars().next())
            && !blank(inside.chars().next_back())
            && !inside.contains(one)
            && !inside.contains('\n')
            && line[..open].chars().next_back().is_none_or(|c| c.is_whitespace() || c == '(');
        fits.then_some((*mark, open, inside, sign.len()))
    })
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
    fn styles_as_its_typed() {
        assert_eq!(styled("a **bold**"), Some((Mark::Bold, 2, "bold", 2)));
        assert_eq!(styled("*it*"), Some((Mark::Italic, 0, "it", 1)));
        assert_eq!(styled("`x y`"), Some((Mark::Code, 0, "x y", 1)));
        assert_eq!(styled("~gone~"), Some((Mark::Strike, 0, "gone", 1)));
        assert_eq!(styled("**bold*"), None);
        assert_eq!(styled("snake_case_"), None);
        assert_eq!(styled("2 * 3 *"), None);
    }
}
