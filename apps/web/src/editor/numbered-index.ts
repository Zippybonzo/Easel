import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const key = new PluginKey<DecorationSet>("easel-numbered-index");

/**
 * The numbers on numbered list items that have blocks nested under them.
 *
 * BlockNote numbers a list item with a decoration spanning everything inside the block, which
 * only lands on the item's own line when nothing is nested under it: an item with children lost
 * its number and showed a bare ".". This numbers just those items, on their own line, counting
 * as BlockNote does (the list's `start`, else 1, then one more than the item before).
 */
function numberParents(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  const numbers = new Map<PMNode, number>();
  doc.descendants((node, pos, parent, index) => {
    if (node.isTextblock) return false;
    if (node.type.name !== "blockContainer") return true;
    const content = node.firstChild;
    if (content?.type.name !== "numberedListItem") return true;
    const before = parent && index > 0 ? numbers.get(parent.child(index - 1)) : undefined;
    const number = before === undefined ? Number(content.attrs.start) || 1 : before + 1;
    numbers.set(node, number);
    if (node.childCount > 1) {
      decorations.push(
        Decoration.node(pos + 1, pos + 1 + content.nodeSize, { "data-index": String(number) }),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, decorations);
}

export function numberedIndexExtension() {
  return createBlockNoteExtension({
    key: "easel-numbered-index",
    plugins: [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => numberParents(state.doc),
          apply: (tr, set, _old, state) => (tr.docChanged ? numberParents(state.doc) : set),
        },
        props: {
          decorations: (state) => key.getState(state),
        },
      }),
    ],
  });
}
