import * as Y from "yjs";

/**
 * Block-level edits applied to a page's live Yjs document inside its Durable Object, so an
 * agent's change merges with whatever people are typing instead of replacing the document
 * under them (`replaceDocument` wipes and rewrites, which is right for a restore but would
 * clobber a collaborator's unsaved keystrokes).
 *
 * Pure: the Durable Object passes its document and the converter that turns block JSON into a
 * Yjs fragment; this finds blocks by id and splices cloned containers in or out.
 */

export type BlockOp =
  /** Adds blocks at the end of the page. */
  | { op: "append"; blocks: unknown[] }
  /** Adds blocks after a block (null: at the very top). */
  | { op: "insert_after"; blockId: string | null; blocks: unknown[] }
  /** Replaces a block, or a run of sibling blocks from `blockId` through `toBlockId`. */
  | { op: "replace"; blockId: string; toBlockId?: string | null; blocks: unknown[] }
  /** Removes a block, or a run of siblings. */
  | { op: "delete"; blockId: string; toBlockId?: string | null };

export type BlockOpsResult = {
  applied: number;
  missing: string[];
  /** Id of the last block written, so a paced edit can continue after it. */
  lastBlockId?: string | null;
  /**
   * Where the writing ended, as y-prosemirror relative positions (`Y.relativePositionToJSON`):
   * the agent's cursor for collaborators watching the page.
   */
  cursor?: { anchor: unknown; head: unknown } | null;
};

const CONTAINER = "blockContainer";
const GROUP = "blockGroup";

type Located = { parent: Y.XmlElement | Y.XmlFragment; index: number; node: Y.XmlElement };

function locate(root: Y.XmlFragment | Y.XmlElement, id: string): Located | null {
  const children = root.toArray();
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === CONTAINER && child.getAttribute("id") === id)
      return { parent: root, index, node: child };
    const found = locate(child, id);
    if (found) return found;
  }
  return null;
}

function rootGroup(doc: Y.Doc, fragmentName: string): Y.XmlElement | null {
  const fragment = doc.getXmlFragment(fragmentName);
  const first = fragment.get(0);
  return first instanceof Y.XmlElement && first.nodeName === GROUP ? first : null;
}

const isBlankContainer = (node: Y.XmlElement): boolean => {
  const kids = node.toArray().filter((k): k is Y.XmlElement => k instanceof Y.XmlElement);
  if (kids.length !== 1) return false;
  const content = kids[0] as Y.XmlElement;
  if (content.nodeName !== "paragraph") return false;
  return content.toArray().every((k) => k instanceof Y.XmlText && !k.toString().trim());
};

/** Containers for `blocks`, built in a scratch document and cloned so they can join `doc`. */
function containers(blocks: unknown[], build: (blocks: unknown) => Y.Doc): Y.XmlElement[] {
  if (!blocks.length) return [];
  const scratch = build(blocks);
  try {
    const group = scratch.getXmlFragment("document").get(0);
    if (!(group instanceof Y.XmlElement)) return [];
    return group
      .toArray()
      .filter((n): n is Y.XmlElement => n instanceof Y.XmlElement)
      .map((n) => n.clone());
  } finally {
    scratch.destroy();
  }
}

/** How many siblings from `start` through the container with `toId` (1 when absent). */
function runLength(parent: Y.XmlElement | Y.XmlFragment, start: number, toId?: string | null) {
  if (!toId) return 1;
  const siblings = parent.toArray();
  for (let i = start; i < siblings.length; i++) {
    const node = siblings[i];
    if (node instanceof Y.XmlElement && node.getAttribute("id") === toId) return i - start + 1;
  }
  return 1;
}

export function applyBlockOps(
  doc: Y.Doc,
  ops: BlockOp[],
  build: (blocks: unknown) => Y.Doc,
  fragmentName = "document",
): BlockOpsResult {
  const result: BlockOpsResult = { applied: 0, missing: [] };
  const fragment = doc.getXmlFragment(fragmentName);
  let last: Y.XmlElement | null = null;
  const wrote = (nodes: Y.XmlElement[]) => {
    if (nodes.length) last = nodes[nodes.length - 1]!;
  };
  for (const op of ops) {
    const group = rootGroup(doc, fragmentName);
    if (op.op === "append" || (op.op === "insert_after" && op.blockId === null)) {
      const nodes = containers(op.blocks, build);
      if (!nodes.length) continue;
      wrote(nodes);
      if (!group) {
        const fresh = new Y.XmlElement(GROUP);
        fresh.insert(0, nodes);
        fragment.insert(fragment.length, [fresh]);
      } else if (op.op === "append") {
        // A page that is only its empty first line gets the content in place of that line.
        const only = group.length === 1 ? group.get(0) : null;
        if (only instanceof Y.XmlElement && isBlankContainer(only)) {
          group.delete(0, 1);
          group.insert(0, nodes);
        } else group.insert(group.length, nodes);
      } else group.insert(0, nodes);
      result.applied++;
      continue;
    }
    const found = locate(fragment, op.blockId as string);
    if (!found) {
      result.missing.push(op.blockId as string);
      continue;
    }
    if (op.op === "insert_after") {
      const nodes = containers(op.blocks, build);
      wrote(nodes);
      if (nodes.length) found.parent.insert(found.index + 1, nodes);
      result.applied++;
      continue;
    }
    const count = runLength(found.parent, found.index, op.toBlockId);
    if (op.op === "replace") {
      const nodes = containers(op.blocks, build);
      wrote(nodes);
      found.parent.delete(found.index, count);
      if (nodes.length) found.parent.insert(found.index, nodes);
    } else {
      found.parent.delete(found.index, count);
    }
    // A group left empty would be invalid; the root keeps one empty line, a nested one goes.
    if (found.parent.length === 0) {
      if (found.parent === group)
        found.parent.insert(0, containers([{ type: "paragraph" }], build));
      else if (found.parent instanceof Y.XmlElement && found.parent.parent) {
        const holder = found.parent.parent as Y.XmlElement;
        const at = holder.toArray().indexOf(found.parent);
        if (at !== -1) holder.delete(at, 1);
      }
    }
    result.applied++;
  }
  const end = last as Y.XmlElement | null;
  if (end?.doc) {
    result.lastBlockId = (end.getAttribute("id") as string | undefined) ?? null;
    result.cursor = cursorAtEnd(end);
  }
  return result;
}

/** The end of a block's first line of text, as the relative position y-prosemirror reads. */
function cursorAtEnd(container: Y.XmlElement): { anchor: unknown; head: unknown } | null {
  const content = container.toArray().find((n) => n instanceof Y.XmlElement) as
    | Y.XmlElement
    | undefined;
  if (!content) return null;
  const text = content.toArray().find((n) => n instanceof Y.XmlText) as Y.XmlText | undefined;
  const position = text
    ? Y.createRelativePositionFromTypeIndex(text, text.length)
    : Y.createRelativePositionFromTypeIndex(content, 0);
  const json = Y.relativePositionToJSON(position);
  return { anchor: json, head: json };
}
