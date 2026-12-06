import { type BlockLike, inlineText, shallow } from "@/suggestions/block-diff";
import type { BlockDraft, SuggestionDTO } from "@/suggestions/types";

/**
 * Puts a block suggestion into an editor: the live page when someone accepts it, or a fresh
 * suggesting copy when its author's session starts again. Goes through the editor, so on the
 * live page it syncs, can be undone, and is refused on a locked page like any edit.
 */

const own = (block: BlockLike) => {
  const { id: _id, children: _children, ...rest } = block as BlockLike & Record<string, unknown>;
  void _id;
  void _children;
  return rest;
};

const blocksOf = (value: unknown): BlockLike[] =>
  Array.isArray(value) ? (value as BlockLike[]).filter((b) => b && typeof b === "object") : [];

/** Whether the page has moved on from what a suggestion was made against. */
export function isStale(
  editor: any,
  s: { op: string; targetId: string | null; before: unknown },
): boolean {
  if (s.op === "insert") return false;
  const current = s.targetId ? editor.getBlock(s.targetId) : null;
  if (!current) return true;
  if (s.op === "delete") return false;
  const before = s.before as BlockLike | null;
  if (!before) return false;
  if (current.type !== before.type) return true;
  const a = inlineText(current.content);
  const b = inlineText(before.content);
  if (a === null || b === null)
    return JSON.stringify(current.content) !== JSON.stringify(before.content);
  return a !== b;
}

export function applyDraft(
  editor: any,
  s: Pick<BlockDraft, "op" | "targetId" | "anchorId" | "placement" | "after">,
): boolean {
  if (s.op === "replace") {
    const next = blocksOf(s.after)[0];
    if (!s.targetId || !next || !editor.getBlock(s.targetId)) return false;
    editor.updateBlock(s.targetId, own(shallow(next)));
    return true;
  }
  if (s.op === "delete") {
    if (!s.targetId || !editor.getBlock(s.targetId)) return false;
    editor.removeBlocks([s.targetId]);
    return true;
  }
  const blocks = blocksOf(s.after);
  if (!blocks.length) return false;
  // Blocks already on the page (the same suggestion put in twice) aren't added again.
  if (blocks.some((b) => editor.getBlock(b.id))) return false;
  const anchor = s.anchorId ? editor.getBlock(s.anchorId) : null;
  const doc = editor.document as any[];
  if (anchor && s.placement === "child")
    editor.updateBlock(anchor.id, { children: [...blocks, ...(anchor.children ?? [])] });
  else if (anchor)
    editor.insertBlocks(blocks, anchor.id, s.placement === "before" ? "before" : "after");
  else if (!s.anchorId && doc[0]) editor.insertBlocks(blocks, doc[0].id, "before");
  else if (doc.length) editor.insertBlocks(blocks, doc[doc.length - 1].id, "after");
  else return false;
  return true;
}

/** What a suggestion does, in a few words, for its bar. */
export function describe(s: Pick<SuggestionDTO, "op" | "after">): string {
  if (s.op === "delete") return "suggested removing this";
  if (s.op === "insert") {
    const n = blocksOf(s.after).length;
    return n === 1 ? "suggested adding a block" : `suggested adding ${n} blocks`;
  }
  return "suggested a change";
}
