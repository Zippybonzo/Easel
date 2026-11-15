import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Awareness } from "y-protocols/awareness";
import { aiController } from "./controller";
import { aiCursorPlugin } from "./cursors";

/**
 * The AI layer's footprint inside the document view: decorations only, never document
 * content. A writing result, an image being made and a suggested edit are all drawn here, so
 * nothing half-written reaches the shared Yjs document and other people on the page see the
 * result only once it is accepted.
 *
 *   - the text being reworked keeps a highlight while the editor is not focused,
 *   - a host element sits under the block the result belongs to; React renders into it,
 *   - an empty line being drafted on steps aside for the draft,
 *   - suggested edits strike out what they would remove and hold their controls.
 *
 * Space on an empty line and Mod+J open the prompt (see `AiKeys`).
 */

export type AiSessionView = {
  /** Changes whenever a new session starts, so its host gets a fresh widget. */
  id: number;
  /** The block the host goes under. */
  anchorId: string;
  /** Hide the anchor block (an empty line the draft takes the place of). */
  hideAnchor: boolean;
  /** Text kept highlighted while the prompt has focus. */
  highlight: { from: number; to: number } | null;
  host: HTMLElement;
};

export type AiSuggestionView = {
  key: string;
  /** Null puts the host at the very top of the page. */
  blockId: string | null;
  /** Strike the block out: it would be replaced or removed. */
  strike: boolean;
  /** The suggestion currently in focus in the review bar. */
  current: boolean;
  host: HTMLElement;
};

/** AI text whose writer has gone: a chip under it to keep or remove it. */
export type AiOrphanView = { key: string; blockId: string; host: HTMLElement };

type PluginState = {
  session: AiSessionView | null;
  suggestions: AiSuggestionView[];
  orphans: AiOrphanView[];
  decorations: DecorationSet;
};

type Meta =
  | { session: AiSessionView | null }
  | { suggestions: AiSuggestionView[] }
  | { orphans: AiOrphanView[] }
  | { highlight: { from: number; to: number } | null };

export const aiPluginKey = new PluginKey<PluginState>("easel-ai");

export type AiKeys = {
  /** Space at the start of an empty paragraph. Returns true when it opened the prompt. */
  onSpace: (view: EditorView) => boolean;
  /** Mod+J anywhere in the page. */
  onAsk: (view: EditorView) => boolean;
};

/** Where a block container sits, by its id. */
export function findBlock(doc: PMNode, id: string): { pos: number; node: PMNode } | null {
  let found: { pos: number; node: PMNode } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "blockContainer" && node.attrs.id === id) {
      found = { pos, node };
      return false;
    }
    return true;
  });
  return found;
}

const widgetSpec = (key: string) => ({
  key,
  side: 1,
  ignoreSelection: true,
  // Typing, clicks and focus inside the host belong to it, not to the editor.
  stopEvent: () => true,
});

function build(
  doc: PMNode,
  session: AiSessionView | null,
  suggestions: AiSuggestionView[],
  orphans: AiOrphanView[],
) {
  const decorations: Decoration[] = [];
  for (const orphan of orphans) {
    const block = findBlock(doc, orphan.blockId);
    if (!block) continue;
    const host = orphan.host;
    decorations.push(
      Decoration.widget(
        block.pos + block.node.nodeSize,
        () => host,
        widgetSpec(`ai-orphan-${orphan.key}`),
      ),
    );
  }
  if (session) {
    const anchor = findBlock(doc, session.anchorId);
    if (anchor) {
      const end = anchor.pos + anchor.node.nodeSize;
      if (session.hideAnchor)
        decorations.push(Decoration.node(anchor.pos, end, { class: "ai-draft-anchor" }));
      const host = session.host;
      decorations.push(Decoration.widget(end, () => host, widgetSpec(`ai-session-${session.id}`)));
    }
    const range = session.highlight;
    if (range && range.to > range.from && range.to <= doc.content.size)
      decorations.push(Decoration.inline(range.from, range.to, { class: "ai-source-text" }));
  }
  for (const suggestion of suggestions) {
    const host = suggestion.host;
    if (!suggestion.blockId) {
      decorations.push(
        Decoration.widget(1, () => host, {
          ...widgetSpec(`ai-suggest-${suggestion.key}`),
          side: -1,
        }),
      );
      continue;
    }
    const block = findBlock(doc, suggestion.blockId);
    if (!block) continue;
    const end = block.pos + block.node.nodeSize;
    const classes = [
      "ai-suggest-target",
      suggestion.strike ? "ai-suggest-strike" : "",
      suggestion.current ? "ai-suggest-current" : "",
    ]
      .filter(Boolean)
      .join(" ");
    decorations.push(Decoration.node(block.pos, end, { class: classes }));
    decorations.push(
      Decoration.widget(end, () => host, widgetSpec(`ai-suggest-${suggestion.key}`)),
    );
  }
  return DecorationSet.create(doc, decorations);
}

function apply(tr: Transaction, value: PluginState, state: EditorState): PluginState {
  const meta = tr.getMeta(aiPluginKey) as Meta | undefined;
  let { session, suggestions, orphans } = value;
  if (meta && "session" in meta) session = meta.session;
  else if (meta && "suggestions" in meta) suggestions = meta.suggestions;
  else if (meta && "orphans" in meta) orphans = meta.orphans;
  else if (meta && "highlight" in meta && session)
    session = { ...session, highlight: meta.highlight };
  if (!meta && !tr.docChanged) return value;
  if (tr.docChanged && session?.highlight) {
    const from = tr.mapping.map(session.highlight.from, 1);
    const to = tr.mapping.map(session.highlight.to, -1);
    session = { ...session, highlight: to > from ? { from, to } : null };
  }
  if (!session && !suggestions.length && !orphans.length)
    return { session, suggestions, orphans, decorations: DecorationSet.empty };
  return {
    session,
    suggestions,
    orphans,
    decorations: build(state.doc, session, suggestions, orphans),
  };
}

function isEmptyParagraphCaret(state: EditorState): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const $from = selection.$from;
  const parent = $from.parent;
  if (parent.type.name !== "paragraph" || parent.content.size !== 0) return false;
  // Only a top-level-looking line: not inside a table, a list item or a code block.
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "table" || name === "tableCell" || name === "tableHeader") return false;
  }
  return true;
}

export function aiPlugin(keys: () => AiKeys | null) {
  return new Plugin<PluginState>({
    key: aiPluginKey,
    state: {
      init: () => ({
        session: null,
        suggestions: [],
        orphans: [],
        decorations: DecorationSet.empty,
      }),
      apply: (tr, value, _old, state) => apply(tr, value, state),
    },
    props: {
      decorations: (state) => aiPluginKey.getState(state)?.decorations,
      handleKeyDown: (view, event) => {
        const handlers = keys();
        if (!handlers || event.isComposing) return false;
        if (
          event.key === " " &&
          !event.shiftKey &&
          !event.altKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          isEmptyParagraphCaret(view.state)
        )
          return handlers.onSpace(view);
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.code === "KeyJ" &&
          handlers.onAsk(view)
        ) {
          // Inside the page with text selected, ⌘J is "ask AI about this"; anywhere else it
          // still reaches Easel Agent's own shortcut.
          event.stopPropagation();
          return true;
        }
        return false;
      },
    },
  });
}

/**
 * The extension the editor registers. The AI layer supplies the key handlers while it is on;
 * AI carets are drawn whatever this viewer's own AI access is.
 */
export function aiExtension(awareness: Awareness | null) {
  return (editor: any) =>
    createBlockNoteExtension({
      key: "easel-ai",
      plugins: [aiPlugin(() => aiController(editor).keys), aiCursorPlugin(awareness)],
    });
}

export function setAiOrphans(view: EditorView, orphans: AiOrphanView[]) {
  view.dispatch(view.state.tr.setMeta(aiPluginKey, { orphans }).setMeta("addToHistory", false));
}

export function setAiSession(view: EditorView, session: AiSessionView | null) {
  view.dispatch(view.state.tr.setMeta(aiPluginKey, { session }).setMeta("addToHistory", false));
}

export function setAiSuggestions(view: EditorView, suggestions: AiSuggestionView[]) {
  view.dispatch(view.state.tr.setMeta(aiPluginKey, { suggestions }).setMeta("addToHistory", false));
}

export function setAiHighlight(view: EditorView, highlight: { from: number; to: number } | null) {
  view.dispatch(view.state.tr.setMeta(aiPluginKey, { highlight }).setMeta("addToHistory", false));
}

export const aiSessionOf = (state: EditorState) => aiPluginKey.getState(state)?.session ?? null;
