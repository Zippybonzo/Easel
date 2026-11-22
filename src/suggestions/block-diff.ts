import type { BlockDraft, BlockPlacement } from "./types";

/**
 * What someone's suggesting session changed, block by block: their copy of the page against
 * the page as it is. Blocks keep their ids in both, so the comparison is by id: a block only in
 * the page was removed, one only in their copy was added, one in both whose own content differs
 * was rewritten. Children are compared as blocks of their own; moving a block isn't a change.
 */

export type BlockLike = {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: BlockLike[];
};

type Entry = {
  block: BlockLike;
  parentId: string | null;
  siblings: BlockLike[];
  index: number;
};

/**
 * Each block by id. Two copies of one id (a merge can briefly leave a block twice) count once:
 * the first copy is the block; a repeat isn't a change anyone made.
 */
function index(
  blocks: BlockLike[],
  parentId: string | null = null,
  out = new Map<string, Entry>(),
) {
  blocks.forEach((block, i) => {
    if (out.has(block.id)) return;
    out.set(block.id, { block, parentId, siblings: blocks, index: i });
    if (block.children?.length) index(block.children, block.id, out);
  });
  return out;
}

/** A block without its children: what a rewrite compares and replaces. */
export function shallow(block: BlockLike): BlockLike {
  const { children: _children, ...own } = block;
  void _children;
  return own;
}

const signature = (block: BlockLike) =>
  JSON.stringify({ type: block.type, props: block.props ?? {}, content: block.content ?? null });

export const sameBlock = (a: BlockLike, b: BlockLike) => signature(a) === signature(b);

export function diffBlocks(live: BlockLike[], mine: BlockLike[]): BlockDraft[] {
  const before = index(live);
  const after = index(mine);
  const drafts: BlockDraft[] = [];

  for (const [id, entry] of after) {
    const was = before.get(id);
    if (!was) continue;
    if (!sameBlock(was.block, entry.block))
      drafts.push({
        key: id,
        op: "replace",
        targetId: id,
        anchorId: null,
        placement: null,
        before: shallow(was.block),
        after: [shallow(entry.block)],
      });
  }

  for (const [id, entry] of before) {
    if (after.has(id)) continue;
    // A removed block's children go with it; only the top of what went is a suggestion.
    if (entry.parentId && !after.has(entry.parentId)) continue;
    drafts.push({
      key: id,
      op: "delete",
      targetId: id,
      anchorId: null,
      placement: null,
      before: entry.block,
      after: null,
    });
  }

  // Added blocks, as runs of neighbours: one suggestion for "these three paragraphs here".
  const seen = new Set<string>();
  for (const [id, entry] of after) {
    if (before.has(id) || seen.has(id)) continue;
    // Inside a block that is itself new: it arrives with its parent.
    if (entry.parentId && !before.has(entry.parentId)) continue;
    const run: BlockLike[] = [];
    let i = entry.index;
    while (i < entry.siblings.length && !before.has(entry.siblings[i]!.id)) {
      const added = entry.siblings[i]!;
      if (!seen.has(added.id)) run.push(added);
      seen.add(added.id);
      i++;
    }
    let anchorId: string | null = null;
    let placement: BlockPlacement = "after";
    const previous = [...entry.siblings.slice(0, entry.index)]
      .reverse()
      .find((b) => before.has(b.id));
    const next = entry.siblings.slice(i).find((b) => before.has(b.id));
    if (previous) anchorId = previous.id;
    else if (next) {
      anchorId = next.id;
      placement = "before";
    } else if (entry.parentId) {
      anchorId = entry.parentId;
      placement = "child";
    }
    drafts.push({
      key: id,
      op: "insert",
      targetId: null,
      anchorId,
      placement,
      before: null,
      after: run,
    });
  }
  return drafts;
}

/**
 * A block's text as a reader sees it, for comparing words: text and links as written, any other
 * inline item (a mention, a date) as one placeholder character, as ProseMirror counts it.
 */
export function inlineText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  let out = "";
  for (const node of content as any[]) {
    if (node?.type === "text") out += node.text ?? "";
    else if (node?.type === "link")
      out += (node.content ?? []).map((c: any) => c?.text ?? "").join("");
    else out += PLACEHOLDER;
  }
  return out;
}

export const PLACEHOLDER = "￼";

/**
 * Whether a rewrite can be shown as words struck and added within the block: same kind of
 * block, same settings, and only text changing (not a table, not an image).
 */
export function inlineDiffable(before: BlockLike, after: BlockLike): boolean {
  if (before.type !== after.type) return false;
  // The editor lists every setting with its default; a saved block may leave defaults out. Only
  // a setting both sides name, with different values, is a change.
  const a = before.props ?? {};
  const b = after.props ?? {};
  for (const key of Object.keys(a))
    if (key in b && JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
  return inlineText(before.content) !== null && inlineText(after.content) !== null;
}
