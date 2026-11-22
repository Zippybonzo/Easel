import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { findBlock } from "../ai/plugin";

/**
 * People's suggested edits, drawn over the page (docs/suggestions.md). Decorations only: what a
 * suggestion would change never reaches the document until someone accepts it.
 *
 *   - words a rewrite takes out are struck through, words it brings are drawn in, in place;
 *   - a block that would be removed or replaced as a whole is struck out;
 *   - a block someone is adding in their own suggesting session is washed green;
 *   - a host element sits beside the block for the bar (who, Accept, Reject) or the card.
 */

export type SuggestMark = { from: number; to: number; className: string };
export type SuggestWidget = { at: number; text: string; className: string };

export type SuggestView = {
  key: string;
  /** The block it's about; null puts the host at the very top of the page. */
  blockId: string | null;
  /** Classes for the whole block. */
  blockClass?: string;
  /** Ranges of the block's own text (offsets into it), e.g. words struck through. */
  marks?: SuggestMark[];
  /** Text drawn into the block at an offset, e.g. words a suggestion adds. */
  widgets?: SuggestWidget[];
  /** Rendered into by React: proposed blocks, or a ghost of a removed one. */
  host?: HTMLElement;
  /** Put on everything drawn for it, so hovering any of it can find the suggestion. */
  attrs?: Record<string, string>;
  /** Put the host before the block rather than after it. */
  hostBefore?: boolean;
  /**
   * Order among hosts at the same place, lowest first: a block's own bar sits right under it,
   * blocks suggested after it come below that.
   */
  hostOrder?: number;
};

type State = { items: SuggestView[]; decorations: DecorationSet };

export const suggestPluginKey = new PluginKey<State>("easel-suggest");

const hostSpec = (key: string, side: number) => ({
  key,
  side,
  ignoreSelection: true,
  // Clicks and typing in the bar belong to it, not to the editor.
  stopEvent: () => true,
});

/** Where a block's own inline text starts and ends, or null for a block without text. */
function textRange(doc: PMNode, containerPos: number): { start: number; end: number } | null {
  const container = doc.nodeAt(containerPos);
  const content = container?.firstChild;
  if (!container || !content || !content.inlineContent) return null;
  const start = containerPos + 2;
  return { start, end: start + content.content.size };
}

function build(doc: PMNode, items: SuggestView[]): DecorationSet {
  const decorations: Decoration[] = [];
  for (const item of items) {
    if (!item.blockId) {
      if (item.host) {
        const host = item.host;
        decorations.push(Decoration.widget(1, () => host, hostSpec(`suggest-${item.key}`, -1)));
      }
      continue;
    }
    const block = findBlock(doc, item.blockId);
    if (!block) continue;
    const end = block.pos + block.node.nodeSize;
    if (item.blockClass)
      decorations.push(
        Decoration.node(block.pos, end, { class: item.blockClass, ...(item.attrs ?? {}) }),
      );
    const range = textRange(doc, block.pos);
    if (range) {
      const clamp = (n: number) => Math.min(range.end, Math.max(range.start, range.start + n));
      for (const mark of item.marks ?? []) {
        const from = clamp(mark.from);
        const to = clamp(mark.to);
        if (to > from)
          decorations.push(
            Decoration.inline(from, to, { class: mark.className, ...(item.attrs ?? {}) }),
          );
      }
      (item.widgets ?? []).forEach((widget, i) => {
        const at = clamp(widget.at);
        decorations.push(
          Decoration.widget(
            at,
            () => {
              const span = document.createElement("span");
              span.className = widget.className;
              span.textContent = widget.text;
              for (const [name, value] of Object.entries(item.attrs ?? {}))
                span.setAttribute(name, value);
              return span;
            },
            { key: `suggest-w-${item.key}-${i}-${widget.text}`, side: -1, ignoreSelection: true },
          ),
        );
      });
    }
    if (item.host) {
      const host = item.host;
      decorations.push(
        Decoration.widget(
          item.hostBefore ? block.pos : end,
          () => host,
          hostSpec(`suggest-${item.key}`, item.hostBefore ? -1 : 1 + (item.hostOrder ?? 0)),
        ),
      );
    }
  }
  return DecorationSet.create(doc, decorations);
}

function apply(tr: Transaction, value: State, state: EditorState): State {
  const items = tr.getMeta(suggestPluginKey) as SuggestView[] | undefined;
  if (items === undefined && !tr.docChanged) return value;
  const next = items ?? value.items;
  if (!next.length) return { items: next, decorations: DecorationSet.empty };
  return { items: next, decorations: build(state.doc, next) };
}

export function suggestExtension() {
  return (_editor: any) =>
    createBlockNoteExtension({
      key: "easel-suggest",
      plugins: [
        new Plugin<State>({
          key: suggestPluginKey,
          state: {
            init: () => ({ items: [], decorations: DecorationSet.empty }),
            apply: (tr, value, _old, state) => apply(tr, value, state),
          },
          props: { decorations: (state) => suggestPluginKey.getState(state)?.decorations },
        }),
      ],
    });
}

export function setSuggestViews(view: EditorView, items: SuggestView[]): void {
  view.dispatch(view.state.tr.setMeta(suggestPluginKey, items).setMeta("addToHistory", false));
}
