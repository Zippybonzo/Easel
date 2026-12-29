//! The keyboard. Bindings follow each platform; what they do is in `edit.rs`.

use crate::edit::{step, step_word};
use crate::editor::{Caret, Editor, Selection, TITLE};
use gpui_kit::{
    App, Context, Div, InteractiveElement, KeyBinding, Pixels, Window, actions, point, px,
};
use phoenix_doc::Mark;
use phoenix_ui::keys;

pub(crate) const CONTEXT: &str = "PageEditor";

actions!(
    page_editor,
    [
        Left,
        Right,
        Up,
        Down,
        WordLeft,
        WordRight,
        LineStart,
        LineEnd,
        PageStart,
        PageEnd,
        SelectLeft,
        SelectRight,
        SelectUp,
        SelectDown,
        SelectWordLeft,
        SelectWordRight,
        SelectLineStart,
        SelectLineEnd,
        SelectPageStart,
        SelectPageEnd,
        SelectAll,
        Backspace,
        Delete,
        DeleteWordBack,
        DeleteWordForward,
        DeleteLineBack,
        Enter,
        SoftBreak,
        Indent,
        Outdent,
        Escape,
        Bold,
        Italic,
        Underline,
        Strike,
        Code,
        Undo,
        Redo,
        Copy,
        Cut,
        Paste,
        PastePlain,
        ToggleCheck,
    ]
);

pub fn bind_keys(cx: &mut App) {
    let mac = cfg!(target_os = "macos");
    let on = Some(CONTEXT);
    cx.bind_keys([
        KeyBinding::new("left", Left, on),
        KeyBinding::new("right", Right, on),
        KeyBinding::new("up", Up, on),
        KeyBinding::new("down", Down, on),
        KeyBinding::new("home", LineStart, on),
        KeyBinding::new("end", LineEnd, on),
        KeyBinding::new("shift-left", SelectLeft, on),
        KeyBinding::new("shift-right", SelectRight, on),
        KeyBinding::new("shift-up", SelectUp, on),
        KeyBinding::new("shift-down", SelectDown, on),
        KeyBinding::new("shift-home", SelectLineStart, on),
        KeyBinding::new("shift-end", SelectLineEnd, on),
        KeyBinding::new("backspace", Backspace, on),
        KeyBinding::new("shift-backspace", Backspace, on),
        KeyBinding::new("delete", Delete, on),
        KeyBinding::new("enter", Enter, on),
        KeyBinding::new("shift-enter", SoftBreak, on),
        KeyBinding::new("tab", Indent, on),
        KeyBinding::new("shift-tab", Outdent, on),
        KeyBinding::new("escape", Escape, on),
    ]);
    macro_rules! bind {
        ($($keys:expr => $action:ident),* $(,)?) => {
            cx.bind_keys([$(KeyBinding::new(keys($keys), $action, on)),*])
        };
    }
    bind! {
        "word-left" => WordLeft,
        "word-right" => WordRight,
        "word-shift-left" => SelectWordLeft,
        "word-shift-right" => SelectWordRight,
        "word-backspace" => DeleteWordBack,
        "word-delete" => DeleteWordForward,
        "mod-a" => SelectAll,
        "mod-b" => Bold,
        "mod-i" => Italic,
        "mod-u" => Underline,
        "mod-shift-s" => Strike,
        "mod-e" => Code,
        "mod-z" => Undo,
        "mod-shift-z" => Redo,
        "mod-c" => Copy,
        "mod-x" => Cut,
        "mod-v" => Paste,
        "mod-shift-v" => PastePlain,
        "mod-enter" => ToggleCheck,
    };
    if mac {
        bind! {
            "cmd-left" => LineStart,
            "cmd-right" => LineEnd,
            "cmd-up" => PageStart,
            "cmd-down" => PageEnd,
            "cmd-shift-left" => SelectLineStart,
            "cmd-shift-right" => SelectLineEnd,
            "cmd-shift-up" => SelectPageStart,
            "cmd-shift-down" => SelectPageEnd,
            "cmd-backspace" => DeleteLineBack,
            "ctrl-a" => LineStart,
            "ctrl-e" => LineEnd,
        };
    } else {
        bind! {
            "ctrl-home" => PageStart,
            "ctrl-end" => PageEnd,
            "ctrl-shift-home" => SelectPageStart,
            "ctrl-shift-end" => SelectPageEnd,
            "ctrl-y" => Redo,
        };
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Move {
    Character(bool),
    Word(bool),
    Vertical(bool),
    Line(bool),
    Page(bool),
}

impl Editor {
    /// Hangs every action on the element that has the editor's focus.
    pub(crate) fn listen(&self, root: Div, cx: &mut Context<Self>) -> Div {
        macro_rules! on {
            ($root:expr, $($action:ident => $run:expr),* $(,)?) => {
                $root$(.on_action(cx.listener(|this: &mut Self, _: &$action, window, cx| {
                    #[allow(clippy::redundant_closure_call)]
                    ($run)(this, window, cx)
                })))*
            };
        }
        type This<'a> = &'a mut Editor;
        type Cx<'a, 'b> = &'a mut Context<'b, Editor>;
        macro_rules! go {
            ($step:expr, $extend:expr) => {
                |this: This, _: &mut Window, cx: Cx| this.travel($step, $extend, cx)
            };
        }
        macro_rules! run {
            ($this:ident, $cx:ident, $body:expr) => {
                |$this: This, _: &mut Window, $cx: Cx| $body
            };
        }
        on!(root,
            Left => go!(Move::Character(false), false),
            Right => go!(Move::Character(true), false),
            Up => go!(Move::Vertical(false), false),
            Down => go!(Move::Vertical(true), false),
            WordLeft => go!(Move::Word(false), false),
            WordRight => go!(Move::Word(true), false),
            LineStart => go!(Move::Line(false), false),
            LineEnd => go!(Move::Line(true), false),
            PageStart => go!(Move::Page(false), false),
            PageEnd => go!(Move::Page(true), false),
            SelectLeft => go!(Move::Character(false), true),
            SelectRight => go!(Move::Character(true), true),
            SelectUp => go!(Move::Vertical(false), true),
            SelectDown => go!(Move::Vertical(true), true),
            SelectWordLeft => go!(Move::Word(false), true),
            SelectWordRight => go!(Move::Word(true), true),
            SelectLineStart => go!(Move::Line(false), true),
            SelectLineEnd => go!(Move::Line(true), true),
            SelectPageStart => go!(Move::Page(false), true),
            SelectPageEnd => go!(Move::Page(true), true),
            SelectAll => run!(this, cx, this.select_all(cx)),
            Backspace => run!(this, cx, this.erase(Move::Character(false), cx)),
            Delete => run!(this, cx, this.erase(Move::Character(true), cx)),
            DeleteWordBack => run!(this, cx, this.erase(Move::Word(false), cx)),
            DeleteWordForward => run!(this, cx, this.erase(Move::Word(true), cx)),
            DeleteLineBack => run!(this, cx, this.erase(Move::Line(false), cx)),
            Enter => run!(this, cx, this.enter(cx)),
            SoftBreak => run!(this, cx, this.soft_break(cx)),
            Indent => run!(this, cx, this.indent(false, cx)),
            Outdent => run!(this, cx, this.indent(true, cx)),
            Bold => run!(this, cx, this.toggle_mark(Mark::Bold, cx)),
            Italic => run!(this, cx, this.toggle_mark(Mark::Italic, cx)),
            Underline => run!(this, cx, this.toggle_mark(Mark::Underline, cx)),
            Strike => run!(this, cx, this.toggle_mark(Mark::Strike, cx)),
            Code => run!(this, cx, this.toggle_mark(Mark::Code, cx)),
            Undo => run!(this, cx, this.step_history(false, cx)),
            Redo => run!(this, cx, this.step_history(true, cx)),
            Copy => run!(this, cx, this.copy(false, cx)),
            Cut => run!(this, cx, this.copy(true, cx)),
            Paste => run!(this, cx, this.paste(false, cx)),
            PastePlain => run!(this, cx, this.paste(true, cx)),
            ToggleCheck => run!(this, cx, {
                let block = this.caret().and_then(|caret| this.block(&caret.block));
                if let Some(block) = block.filter(|b| b.kind == phoenix_doc::Kind::CheckListItem) {
                    this.toggle_check(&block.id, cx);
                }
            }),
            Escape => run!(this, cx, {
                if let Some(caret) = this.caret() {
                    this.place_caret(caret, cx);
                }
            }),
        )
    }

    fn travel(&mut self, step: Move, extend: bool, cx: &mut Context<Self>) {
        let Some(selection) = self.selection.clone() else {
            return;
        };
        let goal = self.goal;
        // An arrow with something selected goes to that end of it.
        if !extend
            && self.has_range()
            && let Move::Character(forward) = step
            && let Some((start, end)) = self.ends()
        {
            self.goal = None;
            return self.place_caret(if forward { end } else { start }, cx);
        }
        let Some((head, x)) = self.moved(&selection.head, step, goal) else {
            return;
        };
        let anchor = if extend { selection.anchor } else { head.clone() };
        self.select(Selection { anchor, head }, cx);
        self.goal = x;
    }

    /// Where a caret ends up, and the column to keep to.
    fn moved(
        &self,
        from: &Caret,
        by: Move,
        goal: Option<Pixels>,
    ) -> Option<(Caret, Option<Pixels>)> {
        let text = self.text_of(&from.block)?;
        let order = self.order_of(&from.block)?;
        let within = |offset: usize| Some((Caret { block: from.block.clone(), offset }, None));
        let beside = |forward: bool| {
            let block = self.text_at(if forward { order + 1 } else { order.checked_sub(1)? })?;
            let offset = if forward { 0 } else { self.text_of(&block)?.len() };
            Some((Caret { block, offset }, None))
        };
        match by {
            Move::Character(true) | Move::Word(true) if from.offset == text.len() => {
                beside(true).or_else(|| within(from.offset))
            }
            Move::Character(false) | Move::Word(false) if from.offset == 0 => {
                beside(false).or_else(|| within(0))
            }
            Move::Character(forward) => within(step(&text, from.offset, forward)),
            Move::Word(forward) => within(step_word(&text, from.offset, forward)),
            Move::Page(false) => {
                within(0).map(|_| (Caret { block: self.text_at(0).unwrap(), offset: 0 }, None))
            }
            Move::Page(true) => {
                let block = self.text_at(self.rows.texts.len())?;
                let offset = self.text_of(&block)?.len();
                Some((Caret { block, offset }, None))
            }
            Move::Line(forward) => {
                let (bounds, shaped) = self.lines.get(&from.block)?;
                let at = self.lines.caret(&from.block, from.offset)?.center() - bounds.origin;
                let x = if forward { bounds.size.width + px(1000.) } else { px(-1.) };
                let mut offset = shaped.offset(point(x, at.y));
                // The end of a wrapped row is also the start of the next; stay on this one.
                if forward && offset < text.len() && offset > from.offset {
                    let next = self.lines.caret(&from.block, offset)?.center() - bounds.origin;
                    if next.y > at.y + px(1.) {
                        offset = step(&text, offset, false);
                    }
                }
                within(offset)
            }
            Move::Vertical(down) => {
                let caret = self.lines.caret(&from.block, from.offset)?;
                let (bounds, shaped) = self.lines.get(&from.block)?;
                let x = goal.unwrap_or(caret.origin.x);
                let y = caret.center().y + caret.size.height * if down { 1. } else { -1. };
                if y > bounds.top() && y < bounds.bottom() {
                    let offset = shaped.offset(point(x, y) - bounds.origin);
                    return Some((Caret { block: from.block.clone(), offset }, Some(x)));
                }
                let Some((next, _)) = beside(down) else {
                    return within(if down { text.len() } else { 0 });
                };
                let Some((bounds, shaped)) = self.lines.get(&next.block) else {
                    return Some((next, Some(x)));
                };
                let y = if down { px(1.) } else { bounds.size.height - px(1.) };
                let offset = shaped.offset(point(x - bounds.left(), y));
                Some((Caret { block: next.block, offset }, Some(x)))
            }
        }
    }

    fn erase(&mut self, by: Move, cx: &mut Context<Self>) {
        let Some(caret) = self.caret() else {
            return;
        };
        let to = self
            .moved(&caret, by, None)
            .filter(|(to, _)| to.block == caret.block)
            .map_or(caret.offset, |(to, _)| to.offset);
        if to > caret.offset || matches!(by, Move::Character(true) | Move::Word(true)) {
            self.delete_forward(to, cx);
        } else {
            self.delete_back(to, cx);
        }
    }

    /// The block's text first, then the whole page.
    fn select_all(&mut self, cx: &mut Context<Self>) {
        let Some(caret) = self.caret() else {
            return;
        };
        let block = |id: &phoenix_doc::BlockId, to| Selection {
            anchor: Caret { block: id.clone(), offset: 0 },
            head: Caret { block: id.clone(), offset: to },
        };
        let len = self.text_of(&caret.block).map_or(0, |text| text.len());
        let here = block(&caret.block, len);
        let body =
            self.rows.texts.first().zip(self.rows.texts.last()).map(|(first, last)| Selection {
                anchor: Caret { block: first.clone(), offset: 0 },
                head: Caret {
                    block: last.clone(),
                    offset: self.text_of(last).map_or(0, |text| text.len()),
                },
            });
        let next = if len == 0
            || self.selection.as_ref() == Some(&here)
            || self.ends().is_some_and(|(a, b)| a.block != b.block)
        {
            body.filter(|_| caret.block.as_ref() != TITLE).unwrap_or(here)
        } else {
            here
        };
        self.select(next, cx);
        self.reveal = false;
    }
}
