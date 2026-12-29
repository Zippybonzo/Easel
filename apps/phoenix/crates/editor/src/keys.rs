//! The keyboard. Bindings follow each platform; what they do is in `edit.rs`.

use crate::catalog::TURN_INTO;
use crate::edit::{step, step_word};
use crate::editor::{Caret, Editor, Selection, TITLE};
use crate::popup::MenuKey;
use gpui_kit::{
    App, Context, Div, InteractiveElement, KeyBinding, Pixels, Stateful, Window, actions, point, px,
};
use phoenix_doc::{BlockId, Mark};
use phoenix_ui::keys;

pub(crate) const CONTEXT: &str = "PageEditor";

/// Turns the blocks in hand into the entry of the "Turn into" menu with this digit; 9 is a page.
#[derive(Clone, Debug, Default, PartialEq, gpui_kit::Action)]
#[action(namespace = page_editor, no_json)]
pub(crate) struct TurnInto(pub char);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Arrow {
    Up,
    Down,
    Left,
    Right,
}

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
        Duplicate,
        CopyLink,
        Nest,
        Unnest,
        BlockMenu,
        Link,
        MoveUp,
        MoveDown,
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
        "mod-d" => Duplicate,
        "alt-shift-l" => CopyLink,
        "mod-]" => Nest,
        "mod-[" => Unnest,
        "mod-/" => BlockMenu,
        "mod-k" => Link,
        "mod-shift-up" => MoveUp,
        "mod-shift-down" => MoveDown,
    };
    macro_rules! digits {
        ($held:literal, $($digit:literal)*) => {
            cx.bind_keys([$(KeyBinding::new(concat!($held, $digit), TurnInto($digit), on)),*])
        };
    }
    if mac {
        digits!("cmd-alt-", '0' '1' '2' '3' '4' '5' '6' '7' '8' '9');
    } else {
        digits!("ctrl-shift-", '0' '1' '2' '3' '4' '5' '6' '7' '8' '9');
    }
    if mac {
        bind! {
            "cmd-left" => LineStart,
            "cmd-right" => LineEnd,
            "cmd-up" => PageStart,
            "cmd-down" => PageEnd,
            "cmd-shift-left" => SelectLineStart,
            "cmd-shift-right" => SelectLineEnd,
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
    pub(crate) fn listen(&self, root: Stateful<Div>, cx: &mut Context<Self>) -> Stateful<Div> {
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
                |this: This, window: &mut Window, cx: Cx| this.travel($step, $extend, window, cx)
            };
        }
        macro_rules! run {
            ($this:ident, $cx:ident, $body:expr) => {
                |$this: This, _: &mut Window, $cx: Cx| $body
            };
        }
        let root = root.on_action(cx.listener(|this, turn: &TurnInto, _, cx| {
            this.turn_by_digit(turn.0, cx);
        }));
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
            Enter => |this: This, window: &mut Window, cx: Cx| {
                if !this.menu_key(MenuKey::Enter, window, cx) && !this.enter_block(cx) {
                    this.enter(cx);
                }
            },
            SoftBreak => run!(this, cx, this.soft_break(cx)),
            Indent => |this: This, window: &mut Window, cx: Cx| {
                if !this.menu_key(MenuKey::Tab, window, cx) {
                    this.indent(false, cx);
                }
            },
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
                match block.filter(|b| b.kind == phoenix_doc::Kind::CheckListItem) {
                    Some(block) => this.toggle_check(&block.id, cx),
                    // For whatever it's part of, such as sending a message.
                    None => cx.propagate(),
                }
            }),
            Escape => |this: This, window: &mut Window, cx: Cx| {
                if !this.menu_key(MenuKey::Escape, window, cx) {
                    this.escape(window, cx);
                }
            },
            Duplicate => run!(this, cx, {
                let ids = this.blocks_in_hand();
                this.duplicate_blocks(&ids, cx);
            }),
            CopyLink => run!(this, cx, {
                if let Some(id) = this.blocks_in_hand().first() {
                    this.copy_link(id, cx);
                }
            }),
            Nest => run!(this, cx, {
                let ids = this.blocks_in_hand();
                this.nest(&ids, false, cx);
            }),
            Unnest => run!(this, cx, {
                let ids = this.blocks_in_hand();
                this.nest(&ids, true, cx);
            }),
            BlockMenu => |this: This, window: &mut Window, cx: Cx| this.open_menu_here(window, cx),
            Link => |this: This, window: &mut Window, cx: Cx| this.edit_link(window, cx),
            MoveUp => run!(this, cx, this.nudge(false, cx)),
            MoveDown => run!(this, cx, this.nudge(true, cx)),
        )
    }

    fn turn_by_digit(&mut self, digit: char, cx: &mut Context<Self>) {
        let ids = self.blocks_in_hand();
        if ids.is_empty() || !self.can_edit() {
            return;
        }
        if digit == '9' {
            if let [id] = &ids[..] {
                self.turn_into_page(id, cx);
            }
        } else if let Some(turn) = TURN_INTO.iter().find(|turn| turn.digit == Some(digit)) {
            self.turn_into(&ids, &turn.kind, &(turn.props)(), cx);
        }
    }

    fn travel(&mut self, step: Move, extend: bool, window: &mut Window, cx: &mut Context<Self>) {
        let arrow = match step {
            Move::Vertical(false) => Some(Arrow::Up),
            Move::Vertical(true) => Some(Arrow::Down),
            Move::Character(false) => Some(Arrow::Left),
            Move::Character(true) => Some(Arrow::Right),
            _ => None,
        };
        if let Some(arrow) = arrow {
            let key = match arrow {
                Arrow::Up => Some(MenuKey::Up),
                Arrow::Down => Some(MenuKey::Down),
                _ => None,
            };
            if !extend && key.is_some_and(|key| self.menu_key(key, window, cx)) {
                return;
            }
            let by = match arrow {
                Arrow::Up => (-1, 0),
                Arrow::Down => (1, 0),
                Arrow::Left => (0, -1),
                Arrow::Right => (0, 1),
            };
            if self.arrow_blocks(arrow, extend, cx) || self.step_cells(by, extend, cx) {
                return;
            }
        }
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
        if extend && head.block != selection.head.block && self.extend_out(&selection, &head, cx) {
            return;
        }
        let anchor = if extend { selection.anchor } else { head.clone() };
        self.select(Selection { anchor, head }, cx);
        self.goal = x;
    }

    /// Shift and an arrow past the end of a block: whole blocks from there on, or whole cells.
    fn extend_out(&mut self, from: &Selection, to: &Caret, cx: &mut Context<Self>) -> bool {
        if from.anchor.block.as_ref() == TITLE || to.block.as_ref() == TITLE {
            // The title isn't one of the blocks. Stay where we are.
            return true;
        }
        let place = |id: &str| self.cell_place(id).map(|(table, _, area)| (table, area));
        if let (Some((a, first)), Some((b, last))) = (place(&from.anchor.block), place(&to.block))
            && a == b
        {
            self.pick_cells(a, (first.top, first.left), (last.top, last.left), cx);
            return true;
        }
        let (from, to) = (self.outer(&from.anchor.block), self.outer(&to.block));
        self.pick_between(&from, &to, cx);
        self.show_block(&to);
        true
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
                let first = self.text_at(0).or_else(|| self.rows.texts.first().cloned())?;
                Some((Caret { block: first, offset: 0 }, None))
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
                // In a table, up and down keep to the column.
                let cell = self.cell_place(&from.block).map(|(table, ..)| {
                    self.cell_beside(&from.block, down).or_else(|| self.past_table(&table, down))
                });
                let next = match cell {
                    Some(next) => next.map(|block| {
                        let offset =
                            if down { 0 } else { self.text_of(&block).unwrap_or_default().len() };
                        Caret { block, offset }
                    }),
                    None => beside(down).map(|(next, _)| next),
                };
                let Some(next) = next else {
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

    /// The first text after a table, or the last before it.
    fn past_table(&self, table: &str, down: bool) -> Option<BlockId> {
        let table = self.block(table)?;
        let cells = table.table.as_ref()?;
        let orders = cells.cells().filter_map(|cell| self.order_of(&cell.id));
        self.text_at(if down { orders.max()? + 1 } else { orders.min()?.checked_sub(1)? })
    }

    fn erase(&mut self, by: Move, cx: &mut Context<Self>) {
        if !self.picked.is_empty() {
            let ids = self.picked.clone();
            return self.remove_blocks(&ids, cx);
        }
        if self.clear_picked_cells(cx) {
            return;
        }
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

    /// The block's text first, then every block on the page.
    fn select_all(&mut self, cx: &mut Context<Self>) {
        let Some(caret) = self.caret() else {
            return self.pick_all(cx);
        };
        let len = self.text_of(&caret.block).map_or(0, |text| text.len());
        let whole = Selection {
            anchor: Caret { block: caret.block.clone(), offset: 0 },
            head: Caret { block: caret.block.clone(), offset: len },
        };
        let title = caret.block.as_ref() == TITLE;
        if !title && (len == 0 || self.selection.as_ref() == Some(&whole)) {
            return self.pick_all(cx);
        }
        self.select(whole, cx);
        self.reveal = false;
    }
}
