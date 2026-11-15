import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, ySyncPluginKey, yUndoPluginKey } from "y-prosemirror";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { liveView } from "../live-view";
import type { AiTarget } from "./context";
import {
  type InlineRun,
  type PartialBlock,
  isSingleParagraph,
  markdownToBlocks,
} from "./markdown-blocks";
import { AI_PENDING } from "./pending-style";
import { findBlock } from "./plugin";

/**
 * AI writing straight into the shared document, so everyone on the page watches it arrive.
 *
 *   - Each batch of streamed text (every ~90ms, not every token) re-parses the answer and
 *     touches only the blocks that changed: usually just the last one. A long answer is a few
 *     dozen Yjs updates.
 *   - Everything written carries the `aiPending` style with this session's key until the
 *     person keeps it, so others see what is not settled yet, and an abandoned half-result can
 *     be found and kept or removed by anyone who can edit (see `pendingSessions`).
 *   - Blocks are tracked by id, which survives concurrent edits anywhere else on the page.
 *   - The AI's caret travels on this client's awareness (`ai`), as a relative position, and is
 *     drawn for everyone (src/editor/ai/cursors.ts). Awareness is coalesced and not sent while
 *     alone by the provider, so a solo page stays quiet.
 *   - The whole session, from the first word to Keep or Replace, is one undo step: the undo
 *     manager's capture window is held open, and it only tracks this client's own changes, so
 *     other people's typing is never undone with it.
 */

export const AI_WRITER_NAME = "Easel AI";

export type AiAwareness = {
  key: string;
  name: string;
  /** Relative positions (Y.RelativePosition JSON) of the AI's caret; null between writes. */
  cursor: { anchor: unknown; head: unknown } | null;
  /** Writing right now (as opposed to waiting for a decision). */
  writing: boolean;
};

export const newSessionKey = () => `ai_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

function markRuns(runs: InlineRun[], key: string): InlineRun[] {
  return runs.map((run) =>
    run.type === "text"
      ? { ...run, styles: { ...run.styles, [AI_PENDING]: key } as any }
      : { ...run, content: markRuns(run.content, key) as any },
  );
}

/** The blocks with every run of text marked as pending under `key`. */
export function markBlocks(blocks: PartialBlock[], key: string): PartialBlock[] {
  return blocks.map((block) => {
    let content = block.content;
    if (Array.isArray(content)) content = markRuns(content, key);
    else if (content && content.type === "tableContent")
      content = {
        ...content,
        rows: content.rows.map((row) => ({ cells: row.cells.map((cell) => markRuns(cell, key)) })),
      };
    return {
      ...block,
      content,
      children: block.children?.length ? markBlocks(block.children, key) : [],
    };
  });
}

type Pending = { key: string; ranges: { from: number; to: number }[]; blockIds: string[] };

/** Inline content without the pending style (it may have been read before it was cleared). */
export function unmark(content: any[]): any[] {
  return content.map((node) => {
    if (node?.type === "text") {
      const { [AI_PENDING]: _gone, ...styles } = node.styles ?? {};
      return { ...node, styles };
    }
    if (node?.type === "link") return { ...node, content: unmark(node.content ?? []) };
    return node;
  });
}

/** Every pending AI session in the document, with its text ranges and the blocks it touches. */
export function pendingSessions(doc: PMNode): Map<string, Pending> {
  const out = new Map<string, Pending>();
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const mark = node.marks.find((m) => m.type.name === AI_PENDING);
    const key = mark?.attrs.stringValue as string | undefined;
    if (!key) return false;
    const entry = out.get(key) ?? { key, ranges: [], blockIds: [] };
    const last = entry.ranges[entry.ranges.length - 1];
    if (last && last.to === pos) last.to = pos + node.nodeSize;
    else entry.ranges.push({ from: pos, to: pos + node.nodeSize });
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
      const parent = $pos.node(depth);
      if (parent.type.name === "blockContainer") {
        const id = parent.attrs.id as string;
        if (!entry.blockIds.includes(id)) entry.blockIds.push(id);
        break;
      }
    }
    out.set(key, entry);
    return false;
  });
  return out;
}

/** Removes the pending style of one session (Keep). Runs inside `editor.transact`. */
export function clearPending(editor: any, key: string): void {
  editor.transact((tr: any) => {
    const markType = tr.doc.type.schema.marks[AI_PENDING];
    if (!markType) return;
    const session = pendingSessions(tr.doc).get(key);
    for (const range of session?.ranges ?? []) tr.removeMark(range.from, range.to, markType);
  });
}

/**
 * Removes what a session wrote (Discard), for a session whose writer is gone: blocks made only
 * of its text go, and its text inside other blocks is cut out.
 */
export function removePending(editor: any, key: string): void {
  editor.transact((tr: any) => {
    const session = pendingSessions(tr.doc).get(key);
    if (!session) return;
    const whole: string[] = [];
    const partial: { from: number; to: number }[] = [];
    for (const id of session.blockIds) {
      const block = findBlock(tr.doc, id);
      if (!block) continue;
      const content = block.node.firstChild;
      const text = content?.textContent ?? "";
      let pending = 0;
      content?.descendants((n) => {
        if (
          n.isText &&
          n.marks.some((m) => m.type.name === AI_PENDING && m.attrs.stringValue === key)
        )
          pending += n.text?.length ?? 0;
        return true;
      });
      if (pending >= text.length) whole.push(id);
    }
    for (const range of session.ranges) {
      const $from = tr.doc.resolve(range.from);
      const containerId = $from.node($from.depth - 1)?.attrs?.id as string | undefined;
      if (!containerId || !whole.includes(containerId)) partial.push(range);
    }
    for (const range of [...partial].reverse()) tr.delete(range.from, range.to);
    const present = whole.filter((id) => editor.getBlock(id));
    if (present.length) editor.removeBlocks(present);
  });
}

function undoManager(editor: any): Y.UndoManager | null {
  const view = liveView(editor);
  if (!view) return null;
  try {
    return (yUndoPluginKey.getState(view.state)?.undoManager as Y.UndoManager) ?? null;
  } catch {
    return null;
  }
}

/** End of the last text inside a block (its deepest last descendant), as a document position. */
function endOfBlock(doc: PMNode, id: string): number | null {
  const block = findBlock(doc, id);
  if (!block) return null;
  let end: number | null = null;
  block.node.descendants((node, pos) => {
    if (node.isTextblock) end = block.pos + 1 + pos + 1 + node.content.size;
    return true;
  });
  return end;
}

export type WriterOptions = {
  editor: any;
  awareness: Awareness | null;
  target: AiTarget;
  name?: string;
  /** Write into this block's children instead of beside the target (AI blocks). */
  container?: string;
};

export class LiveWriter {
  readonly key = newSessionKey();
  /** The blocks this session has written, in order. */
  ids: string[] = [];
  private sigs: string[] = [];
  /** An empty line the answer took over: restored, not removed, on discard. */
  private reused: string | null = null;
  private undoStart = -1;
  private savedTimeout: number | null = null;
  private wrote = false;
  private readonly editor: any;
  private readonly awareness: Awareness | null;
  private readonly target: AiTarget;
  private readonly name: string;
  private readonly container: string | null;

  constructor(options: WriterOptions) {
    this.editor = options.editor;
    this.awareness = options.awareness;
    this.target = options.target;
    this.name = options.name ?? AI_WRITER_NAME;
    this.container = options.container ?? null;
  }

  /** Opens the undo window: everything until `finish` or `discard` is one step. */
  begin(): void {
    const manager = undoManager(this.editor);
    if (!manager) return;
    manager.stopCapturing();
    this.undoStart = manager.undoStack.length;
    if (this.savedTimeout === null) this.savedTimeout = manager.captureTimeout;
    manager.captureTimeout = 2 ** 31;
  }

  private closeUndo(): void {
    const manager = undoManager(this.editor);
    if (!manager) return;
    manager.stopCapturing();
    this.mergeUndo(manager);
    if (this.savedTimeout !== null) manager.captureTimeout = this.savedTimeout;
    this.savedTimeout = null;
  }

  /**
   * Folds every undo step made since `begin` into one. The capture window usually does this
   * already, but anything that interrupts capturing (a transaction marked not for history,
   * say) would otherwise split the AI's work into several steps.
   */
  private mergeUndo(manager: Y.UndoManager): void {
    if (this.undoStart < 0 || manager.undoStack.length - this.undoStart < 2) return;
    const items = manager.undoStack.splice(this.undoStart);
    const first = items[0] as any;
    first.insertions = Y.mergeDeleteSets(items.map((item: any) => item.insertions));
    first.deletions = Y.mergeDeleteSets(items.map((item: any) => item.deletions));
    manager.undoStack.push(first);
  }

  get hasWritten(): boolean {
    return this.wrote && this.ids.some((id) => this.editor.getBlock(id));
  }

  /** The block the prompt and action bar sit under. */
  get lastId(): string | null {
    for (let i = this.ids.length - 1; i >= 0; i--)
      if (this.editor.getBlock(this.ids[i])) return this.ids[i] ?? null;
    return null;
  }

  /**
   * Brings the document in line with the answer so far. Returns false when the place it was
   * writing to has gone (deleted by someone else).
   */
  write(markdown: string): boolean {
    const parsed = markBlocks(markdownToBlocks(markdown), this.key);
    if (!parsed.length) return true;
    let ok = true;
    try {
      this.editor.transact(() => {
        if (!this.ids.length) ok = this.start(parsed[0] as PartialBlock);
        if (!ok) return;
        for (let i = 0; i < parsed.length; i++) {
          const block = parsed[i] as PartialBlock;
          const sig = JSON.stringify(block);
          if (i < this.ids.length) {
            if (this.sigs[i] === sig) continue;
            const id = this.ids[i] as string;
            if (!this.editor.getBlock(id)) {
              ok = false;
              return;
            }
            this.editor.updateBlock(id, {
              type: block.type,
              props: block.props ?? {},
              content: block.content ?? [],
              children: block.children ?? [],
            });
            this.sigs[i] = sig;
            continue;
          }
          const after = this.ids[this.ids.length - 1] as string;
          if (!this.editor.getBlock(after)) {
            ok = false;
            return;
          }
          const [inserted] = this.editor.insertBlocks([block], after, "after");
          if (!inserted) {
            ok = false;
            return;
          }
          this.ids.push(inserted.id);
          this.sigs.push(sig);
        }
        // The answer re-parsed into fewer blocks (a line became a table, say).
        if (this.ids.length > parsed.length) {
          const extra = this.ids.splice(parsed.length);
          this.sigs.splice(parsed.length);
          const present = extra.filter((id) => this.editor.getBlock(id));
          if (present.length) this.editor.removeBlocks(present);
        }
      });
    } catch {
      return false;
    }
    if (ok) this.wrote = true;
    return ok;
  }

  /** Places the first block: in an empty line, under the selection, or inside an AI block. */
  private start(first: PartialBlock): boolean {
    const editor = this.editor;
    if (this.container) {
      const host = editor.getBlock(this.container);
      if (!host) return false;
      editor.updateBlock(host.id, { children: [first] });
      const child = editor.getBlock(host.id)?.children?.[0];
      if (!child) return false;
      this.ids = [child.id];
      this.sigs = [JSON.stringify(first)];
      return true;
    }
    const target = this.target;
    if (target.kind === "caret") {
      const anchor = editor.getBlock(target.blockId);
      if (!anchor) return false;
      const blank =
        target.empty &&
        anchor.type === "paragraph" &&
        Array.isArray(anchor.content) &&
        !anchor.content.length &&
        !anchor.children?.length;
      if (blank) {
        this.reused = anchor.id;
        this.ids = [anchor.id];
        this.sigs = [""];
        return true;
      }
      const [inserted] = editor.insertBlocks([first], anchor.id, "after");
      if (!inserted) return false;
      this.ids = [inserted.id];
      this.sigs = [JSON.stringify(first)];
      return true;
    }
    const present = target.blockIds.filter((id) => editor.getBlock(id));
    const last = present[present.length - 1];
    if (!last) return false;
    const [inserted] = editor.insertBlocks([first], last, "after");
    if (!inserted) return false;
    this.ids = [inserted.id];
    this.sigs = [JSON.stringify(first)];
    return true;
  }

  /** Moves the AI's caret to the end of what it has written, for everyone. */
  showCursor(writing: boolean): void {
    if (!this.awareness) return;
    const view = liveView(this.editor);
    let cursor: AiAwareness["cursor"] = null;
    const last = this.lastId;
    if (view && last && writing) {
      const pos = endOfBlock(view.state.doc, last);
      const sync = ySyncPluginKey.getState(view.state) as any;
      if (pos !== null && sync?.binding) {
        try {
          const rel = Y.relativePositionToJSON(
            absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping),
          );
          cursor = { anchor: rel, head: rel };
        } catch {}
      }
    }
    const state: AiAwareness = { key: this.key, name: this.name, cursor, writing };
    this.awareness.setLocalStateField("ai", state);
  }

  /** Keeps the session's ownership visible to others while the person decides. */
  idle(): void {
    this.showCursor(false);
  }

  private release(): void {
    if (!this.awareness) return;
    const current = this.awareness.getLocalState()?.ai as AiAwareness | undefined;
    if (current?.key === this.key) this.awareness.setLocalStateField("ai", null);
  }

  /**
   * Keep the result. For a rewrite, `replace` also removes the original (whole blocks), or
   * puts a one-paragraph answer in place of the selected words. One undo step with the writing.
   */
  keep(placement: "replace" | "insert", highlight?: { from: number; to: number } | null): boolean {
    const editor = this.editor;
    const present = this.ids.filter((id) => editor.getBlock(id));
    if (!present.length) return false;
    let lastId = present[present.length - 1] as string;
    try {
      editor.transact((tr: any) => {
        clearPending(editor, this.key);
        const target = this.target;
        if (placement !== "replace" || target.kind !== "selection") return;
        const originals = target.blockIds.filter((id) => editor.getBlock(id));
        if (target.whole) {
          if (originals.length) editor.removeBlocks(originals);
          return;
        }
        const blockId = originals[0];
        if (!blockId) return;
        const block = findBlock(tr.doc, blockId);
        if (!block) return;
        const start = block.pos + 2;
        const end = start + (block.node.firstChild?.content.size ?? 0);
        const from = Math.max(start, Math.min(highlight?.from ?? target.from, end));
        const to = Math.max(from, Math.min(highlight?.to ?? target.to, end));
        const written = present.map((id) => editor.getBlock(id)).filter(Boolean);
        if (isSingleParagraph(written as PartialBlock[]) && Array.isArray(written[0].content)) {
          tr.setSelection(TextSelection.create(tr.doc, from, to));
          editor.insertInlineContent(unmark(written[0].content), { updateSelection: true });
          editor.removeBlocks(present);
          lastId = blockId;
        } else {
          tr.delete(from, to);
          // A list or table that replaced a whole paragraph must not leave an empty one behind.
          const emptied =
            block.node.type.name === "blockContainer" &&
            block.node.firstChild?.type.name === "paragraph" &&
            block.node.childCount === 1 &&
            (block.node.firstChild?.content.size ?? 0) === to - from;
          if (emptied) editor.removeBlocks([blockId]);
        }
      });
    } finally {
      this.finish();
    }
    try {
      editor.setTextCursorPosition(lastId, "end");
      editor.focus();
    } catch {}
    return true;
  }

  /** Removes what was written, leaving the page as it was. Stays usable for a new attempt. */
  clear(): void {
    const editor = this.editor;
    try {
      editor.transact(() => {
        const present = this.ids.filter((id) => editor.getBlock(id));
        const removable = present.filter((id) => id !== this.reused);
        if (this.reused && editor.getBlock(this.reused))
          editor.updateBlock(this.reused, {
            type: "paragraph",
            props: {},
            content: [],
            children: [],
          });
        if (removable.length) editor.removeBlocks(removable);
        if (this.container && editor.getBlock(this.container) && !removable.length && !this.reused)
          return;
      });
    } catch {}
    this.ids = [];
    this.sigs = [];
    this.reused = null;
    this.wrote = false;
  }

  /** Discard: remove it all, and drop the undo step it made so nothing is left to redo. */
  discard(): void {
    this.clear();
    const manager = undoManager(this.editor);
    if (manager && this.undoStart >= 0 && manager.undoStack.length > this.undoStart) {
      manager.stopCapturing();
      manager.undoStack.splice(this.undoStart);
    }
    this.closeUndo();
    this.release();
  }

  /**
   * Puts the page back exactly as it was before this session wrote anything, by undoing its
   * one undo step (which holds only this client's own changes). For an AI block whose refresh
   * failed half way, so its previous content comes back.
   */
  revert(): void {
    const manager = undoManager(this.editor);
    if (manager && this.undoStart >= 0 && manager.undoStack.length > this.undoStart) {
      manager.stopCapturing();
      this.mergeUndo(manager);
      manager.undo();
      manager.redoStack.splice(0);
    }
    this.ids = [];
    this.sigs = [];
    this.closeUndo();
    this.release();
  }

  /** Ends the session without touching the document (after keep, or for an AI block). */
  finish(): void {
    this.closeUndo();
    this.release();
  }
}

/**
 * An AI caret at the end of one block, with no text being written: for work that lands all at
 * once (an image being made), so others still see that AI is at work there.
 */
export function showAiCursorAt(
  editor: any,
  awareness: Awareness | null,
  blockId: string,
  key: string,
  name = AI_WRITER_NAME,
): void {
  if (!awareness) return;
  const view = liveView(editor);
  if (!view) return;
  const pos = endOfBlock(view.state.doc, blockId);
  const sync = ySyncPluginKey.getState(view.state) as any;
  if (pos === null || !sync?.binding) return;
  try {
    const rel = Y.relativePositionToJSON(
      absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping),
    );
    const state: AiAwareness = { key, name, cursor: { anchor: rel, head: rel }, writing: true };
    awareness.setLocalStateField("ai", state);
  } catch {}
}

export function clearAiCursor(awareness: Awareness | null, key: string): void {
  if (!awareness) return;
  const current = awareness.getLocalState()?.ai as AiAwareness | undefined;
  if (current?.key === key) awareness.setLocalStateField("ai", null);
}
