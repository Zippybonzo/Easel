//! Whole blocks: picking them, with the pointer or the keyboard, and what's done to what's picked.

use crate::editor::{Editor, TITLE};
use crate::keys::Arrow;
use gpui_kit::{App, Bounds, Context, Pixels, Window};
use phoenix_doc::{BlockId, Drop, Kind, NewBlock};
use phoenix_ui::Toast;

impl Editor {
    /// Picks blocks in place of whatever text was selected.
    pub(crate) fn pick_blocks(&mut self, ids: Vec<BlockId>, cx: &mut Context<Self>) {
        if self.picked == ids {
            return;
        }
        self.close_popups(cx);
        if let Some(doc) = &mut self.doc {
            doc.end_undo_group();
        }
        self.composing = None;
        self.pending = None;
        self.cells = None;
        self.selection = None;
        self.picked = ids;
        self.say_moved(cx);
        cx.notify();
    }

    /// Everything from one block to another. The second is the end that moves.
    pub(crate) fn pick_between(&mut self, from: &BlockId, to: &BlockId, cx: &mut Context<Self>) {
        let ids = self.rows.between(from, to);
        self.pick_blocks(ids, cx);
        self.pick_ends = Some((from.clone(), to.clone()));
    }

    pub(crate) fn drop_picks(&mut self, cx: &mut Context<Self>) {
        self.pick_ends = None;
        if !std::mem::take(&mut self.picked).is_empty() {
            cx.notify();
        }
    }

    /// Steps from picked blocks back into the text, on a new line after them.
    pub(crate) fn leave_blocks(&mut self, cx: &mut Context<Self>) {
        let Some(last) = self.picked.last().cloned() else {
            return;
        };
        self.drop_picks(cx);
        let new = self.change(cx, |doc| {
            doc.end_undo_group();
            doc.insert_after(Some(&last), &[NewBlock::paragraph("")]).pop()
        });
        if let Some(new) = new {
            self.move_to(new, 0, cx);
        }
    }

    /// Escape, first in the text and then with blocks picked.
    pub(crate) fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.picked.is_empty() {
            self.drop_picks(cx);
            return window.blur(cx);
        }
        if self.cells.take().is_some() {
            return cx.notify();
        }
        let Some(caret) = self.caret() else {
            return;
        };
        if caret.block.as_ref() == TITLE {
            return window.blur(cx);
        }
        let block = self.outer(&caret.block);
        self.pick_between(&block, &block, cx);
    }

    /// A key while blocks are picked. True if that's all it means.
    pub(crate) fn arrow_blocks(
        &mut self,
        arrow: Arrow,
        extend: bool,
        cx: &mut Context<Self>,
    ) -> bool {
        if self.picked.is_empty() {
            return false;
        }
        let first = self.picked[0].clone();
        let (from, to) = self.pick_ends.clone().unwrap_or((first.clone(), first));
        let by = match arrow {
            Arrow::Up | Arrow::Left => -1,
            Arrow::Down | Arrow::Right => 1,
        };
        let at = self.rows.at.get(if extend || by > 0 { &to } else { &from }).copied();
        let next =
            at.and_then(|at| at.checked_add_signed(by)).and_then(|at| self.rows.flat.get(at));
        let Some(next) = next.map(|flat| flat.id.clone()) else {
            return true;
        };
        if extend {
            self.pick_between(&from, &next, cx);
        } else {
            self.pick_between(&next, &next, cx);
        }
        self.show_block(&next);
        true
    }

    /// Scrolls just enough to see a block.
    pub(crate) fn show_block(&mut self, id: &BlockId) {
        if let Some(row) = self.rows.row_of(id) {
            self.list.scroll_to_reveal_item(row + 1);
        }
    }

    pub(crate) fn pick_all(&mut self, cx: &mut Context<Self>) {
        let ends = self.rows.flat.first().zip(self.rows.flat.last());
        if let Some((first, last)) = ends.map(|(a, b)| (a.id.clone(), b.id.clone())) {
            self.pick_between(&first, &last, cx);
        }
    }

    /// Enter with blocks picked goes back to typing at the end of the first of them.
    pub(crate) fn enter_block(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(id) = self.picked.first().cloned() else {
            return false;
        };
        self.drop_picks(cx);
        match self.block(&id).filter(|block| block.kind.has_text()) {
            Some(block) => self.move_to(id, block.text.len(), cx),
            None => self.caret_into(&id, cx),
        }
        true
    }

    pub(crate) fn remove_blocks(&mut self, ids: &[BlockId], cx: &mut Context<Self>) {
        if !self.can_edit() || ids.is_empty() {
            return;
        }
        // The line above gets the caret, or the one that takes its place.
        let first = ids.iter().filter_map(|id| self.rows.at.get(id)).min().copied().unwrap_or(0);
        let above = self.rows.flat[..first]
            .iter()
            .rfind(|flat| self.block(&flat.id).is_some_and(|block| block.kind.has_text()))
            .map(|flat| flat.id.clone());
        let had_caret = !self.picked.is_empty()
            || self.caret().is_some_and(|caret| {
                ids.iter().any(|id| self.rows.is_within(&self.outer(&caret.block), id))
            });
        self.drop_picks(cx);
        self.change(cx, |doc| {
            doc.end_undo_group();
            doc.remove(ids);
            doc.end_undo_group();
        });
        if self.blocks().is_empty() {
            self.change(cx, |doc| doc.insert_after(None, &[NewBlock::paragraph("")]));
        }
        if had_caret {
            let to = above.or_else(|| self.rows.texts.first().cloned());
            if let Some(to) = to {
                let end = self.text_of(&to).map_or(0, |text| text.len());
                self.move_to(to, end, cx);
            }
        }
    }

    pub(crate) fn duplicate_blocks(&mut self, ids: &[BlockId], cx: &mut Context<Self>) {
        if !self.can_edit() || ids.is_empty() {
            return;
        }
        let new = self.change(cx, |doc| {
            doc.end_undo_group();
            let new = doc.duplicate(ids);
            doc.end_undo_group();
            new
        });
        let caret = self.caret();
        if let (Some(first), Some(last)) = (new.first(), new.last()) {
            // A caret stays a caret, in the same place in the copy.
            match (caret, self.block(first)) {
                (Some(caret), Some(copy)) if new.len() == 1 && copy.kind.has_text() => {
                    self.move_to(first.clone(), copy.text.snap(caret.offset), cx);
                }
                _ => {
                    self.pick_between(first, last, cx);
                    self.show_block(last);
                }
            }
        }
    }

    /// What a command about blocks is for: those picked, or those the selection is in.
    pub(crate) fn blocks_in_hand(&self) -> Vec<BlockId> {
        if !self.picked.is_empty() {
            return self.picked.clone();
        }
        let Some((start, end)) = self.ends().filter(|(start, _)| start.block.as_ref() != TITLE)
        else {
            return Vec::new();
        };
        self.rows.between(&self.outer(&start.block), &self.outer(&end.block))
    }

    /// Moves blocks to where they were dropped.
    pub(crate) fn move_to_drop(&mut self, ids: &[BlockId], to: &Drop, cx: &mut Context<Self>) {
        let moved = self.change(cx, |doc| {
            doc.end_undo_group();
            let moved = doc.move_blocks(ids, to);
            doc.end_undo_group();
            moved
        });
        if moved {
            if let Drop::Inside(id) = to
                && self.block(id).is_some_and(|block| !self.shown.inside(&block))
            {
                self.shown.flipped.insert(id.clone());
                self.update_rows(cx);
            }
            self.pick_blocks(ids.to_vec(), cx);
            self.pick_ends = ids.first().cloned().zip(ids.last().cloned());
        }
    }

    /// ⌘⇧↑ and ⌘⇧↓: past the block above or below, as Notion does.
    pub(crate) fn nudge(&mut self, down: bool, cx: &mut Context<Self>) {
        let ids = self.blocks_in_hand();
        if !self.can_edit() {
            return;
        }
        let beside = if down { ids.last() } else { ids.first() };
        let beside = beside.and_then(|id| if down { self.after(id) } else { self.before(id) });
        let Some(beside) = beside else {
            return;
        };
        let to =
            if down { Drop::After(beside.id.clone()) } else { Drop::Before(beside.id.clone()) };
        let selection = self.selection.clone();
        self.change(cx, |doc| {
            doc.end_undo_group();
            doc.move_blocks(&ids, &to);
            doc.end_undo_group();
        });
        self.keep(selection, cx);
        if let Some(id) = ids.first() {
            self.show_block(id);
        }
    }

    pub(crate) fn copy_link(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        if let Some(link) = self.host.link_to(id, cx) {
            cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(link));
            Toast::new("Link to block copied").show(cx);
        }
    }

    /// The block under a point, the innermost one, and otherwise the nearest above or below. The
    /// margins count as part of the block beside them.
    pub(crate) fn block_near(
        &self,
        at: gpui_kit::Point<Pixels>,
    ) -> Option<(BlockId, Bounds<Pixels>)> {
        let gap =
            |v: Pixels, low: Pixels, high: Pixels| (low - v).max(v - high).max(gpui_kit::px(0.));
        let mut best: Option<((i64, i64, i64), BlockId, Bounds<Pixels>)> = None;
        for (id, bounds) in self.lines.blocks() {
            let Some(flat) = self.rows.at.get(&id) else {
                continue;
            };
            let key = (
                (f32::from(gap(at.y, bounds.top(), bounds.bottom())) * 4.) as i64,
                (f32::from(gap(at.x, bounds.left(), bounds.right())) * 4.) as i64,
                // Later ones are further in.
                -(*flat as i64),
            );
            if best.as_ref().is_none_or(|(found, ..)| key < *found) {
                best = Some((key, id, bounds));
            }
        }
        best.map(|(_, id, bounds)| (id, bounds))
    }

    /// Where blocks let go of at `at` would land, and the line that shows it.
    pub(crate) fn drop_at(
        &self,
        ids: &[BlockId],
        at: gpui_kit::Point<Pixels>,
        cx: &App,
    ) -> Option<(Drop, Bounds<Pixels>)> {
        use gpui_kit::{point, px, size};
        let _ = cx;
        let (id, area) = self.block_near(at)?;
        if ids.iter().any(|dragged| self.rows.is_within(&id, dragged)) {
            return None;
        }
        let block = self.block(&id)?;
        let thick = px(4.);
        let side = area.size.width * 0.1;
        let across = at.y >= area.top() && at.y <= area.bottom();
        let columns = !matches!(block.kind, Kind::ColumnList) && ids.len() < 5;
        if across && columns {
            let line = |x: Pixels| Bounds {
                origin: point(x - thick / 2., area.top()),
                size: size(thick, area.size.height),
            };
            if at.x >= area.left() && at.x < area.left() + side {
                return Some((Drop::LeftOf(id), line(area.left() - px(4.))));
            }
            if at.x > area.right() - side {
                return Some((Drop::RightOf(id), line(area.right() + px(4.))));
            }
        }
        let line = |y: Pixels, inset: Pixels| Bounds {
            origin: point(area.left() + inset, y - thick / 2.),
            size: size(area.size.width - inset, thick),
        };
        if at.y < area.center().y {
            return Some((Drop::Before(id), line(area.top(), px(0.))));
        }
        let open = block.is_toggle() && self.shown.inside(&block);
        if open {
            return Some((Drop::Inside(id), line(area.bottom(), px(24.))));
        }
        // Below something with blocks nested in it is after all of those.
        Some((Drop::After(id), line(area.bottom(), px(0.))))
    }
}
