//! Text from the operating system: plain typing, dead keys, input methods, dictation. Offsets it
//! uses are UTF-16 units within the caret's block.

use crate::editor::{Caret, Editor, Selection};
use gpui_kit::{
    Bounds, ClipboardItem, Context, EntityInputHandler, Pixels, Point, UTF16Selection, Window,
};
use std::ops::Range;

fn to_units(text: &str, offset: usize) -> usize {
    text[..offset].encode_utf16().count()
}

fn from_units(text: &str, units: usize) -> usize {
    let mut seen = 0;
    for (at, c) in text.char_indices() {
        if seen >= units {
            return at;
        }
        seen += c.len_utf16();
    }
    text.len()
}

impl Editor {
    /// The caret's text and what of it is selected.
    fn here(&self) -> Option<(std::sync::Arc<str>, Range<usize>, bool)> {
        let selection = self.selection.as_ref()?;
        let text = self.text_of(&selection.head.block)?.text;
        let head = selection.head.offset.min(text.len());
        if selection.anchor.block != selection.head.block {
            return Some((text, head..head, false));
        }
        let anchor = selection.anchor.offset.min(text.len());
        Some((text, anchor.min(head)..anchor.max(head), head < anchor))
    }
}

impl EntityInputHandler for Editor {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted: &mut Option<Range<usize>>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<String> {
        let (text, ..) = self.here()?;
        let range = from_units(&text, range.start)..from_units(&text, range.end);
        *adjusted = Some(to_units(&text, range.start)..to_units(&text, range.end));
        Some(text[range].to_string())
    }

    fn selected_text_range(
        &mut self,
        _: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        let (text, range, reversed) = self.here()?;
        Some(UTF16Selection {
            range: to_units(&text, range.start)..to_units(&text, range.end),
            reversed,
        })
    }

    fn marked_text_range(&self, _: &mut Window, _: &mut Context<Self>) -> Option<Range<usize>> {
        let (text, ..) = self.here()?;
        let range = self.composing.clone()?;
        Some(to_units(&text, range.start)..to_units(&text, range.end))
    }

    fn unmark_text(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.composing = None;
        cx.notify();
    }

    fn paste(&mut self, _: ClipboardItem, _: &mut Window, cx: &mut Context<Self>) {
        Editor::paste(self, false, cx);
    }

    fn replace_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some((current, ..)) = self.here() else {
            return;
        };
        let range = range
            .map(|range| from_units(&current, range.start)..from_units(&current, range.end))
            .or(self.composing.take());
        match range {
            Some(range) => self.replace(range, text, cx),
            None => self.type_text(text, cx),
        }
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        selected: Option<Range<usize>>,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.here().is_none() {
            return;
        }
        let composing = self.composing.take();
        if range.is_none() && composing.is_none() && self.has_range() {
            self.delete_selection(cx);
        }
        let Some((current, at, _)) = self.here() else {
            return;
        };
        let range = range
            .map(|range| from_units(&current, range.start)..from_units(&current, range.end))
            .or(composing)
            .unwrap_or(at);
        let start = range.start;
        self.replace(range, text, cx);
        if let Some(selection) = &mut self.selection {
            let within = selected.unwrap_or(text.len()..text.len());
            let at = |units| Caret {
                block: selection.head.block.clone(),
                offset: start + from_units(text, units),
            };
            *selection = Selection { anchor: at(within.start), head: at(within.end) };
        }
        self.composing = (!text.is_empty()).then_some(start..start + text.len());
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        range: Range<usize>,
        _: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let (text, ..) = self.here()?;
        let block = &self.selection.as_ref()?.head.block;
        let start = self.lines.caret(block, from_units(&text, range.start))?;
        let end = self.lines.caret(block, from_units(&text, range.end))?;
        Some(if end.origin.y > start.origin.y { start } else { start.union(&end) })
    }

    fn character_index_for_point(
        &mut self,
        at: Point<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<usize> {
        let (text, ..) = self.here()?;
        let block = &self.selection.as_ref()?.head.block;
        let (bounds, shaped) = self.lines.get(block)?;
        Some(to_units(&text, shaped.offset(at - bounds.origin)))
    }
}
