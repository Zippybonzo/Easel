import {
  type BlockNoteExtensionFactory,
  createBlockNoteExtension,
  removeAndInsertBlocks,
} from "@blocknote/core";
import { Fragment, type Node as PMNode, Slice } from "@tiptap/pm/model";
import {
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { liveView } from "./live-view";

export type MarqueePoint = { x: number; y: number };
export type MarqueeRect = { left: number; top: number; right: number; bottom: number };
export type MarqueeBounds = { left: number; right: number };
export type MarqueeRow = MarqueeRect & { id: string; parent: string | null };

export const MARQUEE_REACH = 16;
export const MARQUEE_EDGE = 2;

export function rectFromPoints(a: MarqueePoint, b: MarqueePoint): MarqueeRect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

export function intersects(a: MarqueeRect, b: MarqueeRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function reachContent(rect: MarqueeRect, bounds: MarqueeBounds): MarqueeRect {
  if (rect.right <= bounds.left) return { ...rect, right: bounds.left + MARQUEE_REACH };
  if (rect.left >= bounds.right) return { ...rect, left: bounds.right - MARQUEE_REACH };
  return rect;
}

function touches(area: MarqueeRect, row: MarqueeRow) {
  const edge = Math.min(MARQUEE_EDGE, (row.bottom - row.top) / 4);
  return intersects(area, { ...row, top: row.top + edge, bottom: row.bottom - edge });
}

export function leavesBlock(
  rows: readonly MarqueeRow[],
  rect: MarqueeRect,
  origin: string | null,
): boolean {
  return rows.some((row) => row.id !== origin && touches(rect, row));
}

export function pickBlocks(
  rows: readonly MarqueeRow[],
  rect: MarqueeRect,
  bounds: MarqueeBounds,
): string[] {
  const area = reachContent(rect, bounds);
  const hit = new Set<string>();
  for (const row of rows) if (touches(area, row)) hit.add(row.id);
  if (!hit.size) return [];
  const parents = new Map(rows.map((row) => [row.id, row.parent]));
  const insideHit = (id: string) => {
    const seen = new Set<string>();
    for (let parent = parents.get(id) ?? null; parent; parent = parents.get(parent) ?? null) {
      if (hit.has(parent)) return true;
      if (seen.has(parent)) return false;
      seen.add(parent);
    }
    return false;
  };
  return rows.filter((row) => hit.has(row.id) && !insideHit(row.id)).map((row) => row.id);
}

export function autoScrollStep(y: number, top: number, bottom: number, zone = 48, max = 20) {
  const edge = Math.max(1, Math.min(zone, (bottom - top) / 3));
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - bottom + edge) / edge));
  return 0;
}

export function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

type BlockRange = { id: string; from: number; to: number };

type MarqueeState = {
  ids: string[];
  ranges: BlockRange[];
  preview: boolean;
  decorations: DecorationSet;
};

type MarqueeMeta = { ids: string[]; preview?: boolean };

export const blockMarqueeKey = new PluginKey<MarqueeState>("easel-block-marquee");

const EMPTY: MarqueeState = {
  ids: [],
  ranges: [],
  preview: false,
  decorations: DecorationSet.empty,
};

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "OS"]);
const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

function descendsInto(node: PMNode) {
  return node.type.isInGroup("bnBlock") || node.type.isInGroup("childContainer");
}

function locate(doc: PMNode, ids: readonly string[]): BlockRange[] {
  if (!ids.length) return [];
  const wanted = new Set(ids);
  const ranges: BlockRange[] = [];
  doc.descendants((node, pos) => {
    if (ranges.length === wanted.size) return false;
    if (node.type.name !== "blockContainer") return descendsInto(node);
    if (!wanted.has(node.attrs.id)) return true;
    ranges.push({ id: node.attrs.id, from: pos, to: pos + node.nodeSize });
    return false;
  });
  return ranges;
}

function topLevelIds(doc: PMNode): string[] {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.type.name !== "blockContainer") return descendsInto(node);
    ids.push(node.attrs.id);
    return false;
  });
  return ids;
}

function build(doc: PMNode, ids: readonly string[], preview: boolean): MarqueeState {
  const ranges = locate(doc, ids);
  if (!ranges.length) return EMPTY;
  return {
    ids: ranges.map((range) => range.id),
    ranges,
    preview,
    decorations: DecorationSet.create(
      doc,
      ranges.map((range) =>
        Decoration.node(range.from, range.to, { class: "easel-block-selected" }),
      ),
    ),
  };
}

function covers(ranges: readonly BlockRange[], selection: Selection) {
  const last = ranges[ranges.length - 1];
  return !selection.empty && !!last && selection.from >= ranges[0].from && selection.to <= last.to;
}

function textRange(doc: PMNode, pos: number): { start: number; end: number } | null {
  const content = doc.nodeAt(pos)?.firstChild;
  if (!content) return null;
  const inner = pos + 2;
  if (content.inlineContent) return { start: inner, end: inner + content.content.size };
  let found: { start: number; end: number } | null = null;
  content.descendants((node, offset) => {
    if (!node.inlineContent) return true;
    const start = inner + offset + 1;
    found = { start: found?.start ?? start, end: start + node.content.size };
    return false;
  });
  return found;
}

export function selectionForRanges(doc: PMNode, ranges: readonly BlockRange[]): Selection {
  let first: { start: number; end: number } | null = null;
  let last: { start: number; end: number } | null = null;
  for (const range of ranges) {
    first = textRange(doc, range.from);
    if (first) break;
  }
  for (let index = ranges.length - 1; index >= 0; index--) {
    last = textRange(doc, ranges[index].from);
    if (last) break;
  }
  if (first && last && last.end > first.start) {
    return TextSelection.create(doc, first.start, last.end);
  }
  return NodeSelection.create(doc, ranges[0].from);
}

function caretNear(doc: PMNode, pos: number, dir: 1 | -1): Selection {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  return (
    Selection.findFrom($pos, dir, true) ??
    Selection.findFrom($pos, dir === 1 ? -1 : 1, true) ??
    Selection.near($pos)
  );
}

export function blockSelectionIds(state: EditorState): string[] {
  const current = blockMarqueeKey.getState(state);
  return current && !current.preview ? current.ids : [];
}

export function previewBlockSelection(view: EditorView, ids: string[]) {
  view.dispatch(view.state.tr.setMeta(blockMarqueeKey, { ids, preview: true } as MarqueeMeta));
}

export function commitBlockSelection(view: EditorView, ids: string[]) {
  const tr = view.state.tr;
  const ranges = locate(tr.doc, ids);
  tr.setMeta(blockMarqueeKey, { ids: ranges.map((range) => range.id) } as MarqueeMeta);
  if (ranges.length) tr.setSelection(selectionForRanges(tr.doc, ranges));
  view.dispatch(tr);
  if (ranges.length) view.focus();
}

export function clearBlockSelection(view: EditorView, collapse?: "start" | "end") {
  if (!blockMarqueeKey.getState(view.state)?.ids.length) return;
  const tr = view.state.tr.setMeta(blockMarqueeKey, { ids: [] } as MarqueeMeta);
  if (collapse) {
    const { from, to } = view.state.selection;
    tr.setSelection(collapse === "start" ? caretNear(tr.doc, from, 1) : caretNear(tr.doc, to, -1));
  }
  view.dispatch(tr);
}

export function marqueeBlocks(editor: any): any[] {
  const view = liveView(editor);
  if (!view) return [];
  return blockSelectionIds(view.state)
    .map((id) => editor.getBlock(id))
    .filter(Boolean);
}

function deleteBlocks(view: EditorView, ranges: readonly BlockRange[]) {
  const tr = view.state.tr;
  const ids = ranges.map((range) => range.id);
  const remaining = new Set(ids);
  const everything = topLevelIds(tr.doc).every((id) => remaining.has(id));
  removeAndInsertBlocks(tr, ids, everything ? [{ type: "paragraph" } as any] : []);
  const at = tr.mapping.map(ranges[0].from, -1);
  tr.setSelection(caretNear(tr.doc, at, everything ? 1 : -1));
  tr.setMeta(blockMarqueeKey, { ids: [] } as MarqueeMeta);
  view.dispatch(tr.scrollIntoView());
}

function writeClipboard(editor: any, view: EditorView, event: ClipboardEvent, cut: boolean) {
  const current = blockMarqueeKey.getState(view.state);
  const data = event.clipboardData;
  if (!current?.ids.length || current.preview || !data) return false;
  const nodes = current.ranges
    .map((range) => view.state.doc.nodeAt(range.from))
    .filter((node): node is PMNode => !!node);
  if (!nodes.length) return false;
  event.preventDefault();
  data.clearData();
  data.setData(
    "blocknote/html",
    view.serializeForClipboard(new Slice(Fragment.fromArray(nodes), 0, 0)).dom.innerHTML,
  );
  const blocks = current.ids.map((id) => editor.getBlock(id)).filter(Boolean);
  try {
    data.setData("text/html", editor.blocksToHTMLLossy(blocks));
  } catch {}
  let text = nodes.map((node) => node.textContent).join("\n");
  try {
    text = editor.blocksToMarkdownLossy(blocks) || text;
  } catch {}
  data.setData("text/plain", text);
  if (cut && view.editable) deleteBlocks(view, current.ranges);
  return true;
}

function handleKey(editor: any, view: EditorView, event: KeyboardEvent): boolean {
  const current = blockMarqueeKey.getState(view.state);
  if (!current?.ids.length || current.preview || event.defaultPrevented) return false;
  const { key } = event;
  if (MODIFIER_KEYS.has(key)) return false;
  if (event.isComposing || event.keyCode === 229 || key === "Process" || key === "Dead") {
    clearBlockSelection(view, "end");
    return false;
  }
  if (event.metaKey || event.ctrlKey) {
    const letter = key.toLowerCase();
    if (letter === "a" && !event.shiftKey && !event.altKey) {
      commitBlockSelection(view, topLevelIds(view.state.doc));
      return true;
    }
    if (letter === "backspace" || letter === "delete") {
      if (view.editable) deleteBlocks(view, current.ranges);
      else clearBlockSelection(view);
      return true;
    }
    if (letter === "v") clearBlockSelection(view, "end");
    if (letter === "z" || letter === "y") clearBlockSelection(view);
    return false;
  }
  if (key === "Escape" || key === "Enter") {
    clearBlockSelection(view, "end");
    return true;
  }
  if (key === "Backspace" || key === "Delete") {
    if (view.editable) deleteBlocks(view, current.ranges);
    else clearBlockSelection(view);
    return true;
  }
  if (key === "Tab") {
    if (!view.editable) return true;
    if (event.shiftKey) editor.unnestBlock();
    else editor.nestBlock();
    return true;
  }
  if (ARROW_KEYS.has(key)) {
    if (event.shiftKey) {
      clearBlockSelection(view);
      return false;
    }
    clearBlockSelection(view, key === "ArrowUp" || key === "ArrowLeft" ? "start" : "end");
    return true;
  }
  if (key.length === 1) {
    clearBlockSelection(view, "end");
    return true;
  }
  return false;
}

function marqueePlugin(editor: any) {
  return new Plugin<MarqueeState>({
    key: blockMarqueeKey,
    state: {
      init: () => EMPTY,
      apply(tr, previous, _oldState, state) {
        const meta = tr.getMeta(blockMarqueeKey) as MarqueeMeta | undefined;
        if (meta) return build(state.doc, meta.ids, !!meta.preview);
        if (!previous.ids.length || (!tr.docChanged && !tr.selectionSet)) return previous;
        const next = tr.docChanged ? build(state.doc, previous.ids, previous.preview) : previous;
        if (!next.ids.length) return EMPTY;
        if (!next.preview && tr.selectionSet && !covers(next.ranges, state.selection)) return EMPTY;
        return next;
      },
    },
    props: {
      decorations: (state) => blockMarqueeKey.getState(state)?.decorations,
      attributes: (state): Record<string, string> =>
        blockMarqueeKey.getState(state)?.ids.length ? { class: "easel-block-selecting" } : {},
      handleKeyDown: (view, event) => handleKey(editor, view, event),
      handleDOMEvents: {
        copy: (view, event) => writeClipboard(editor, view, event, false),
        cut: (view, event) => writeClipboard(editor, view, event, true),
      },
    },
  });
}

export function blockMarqueeExtension(): BlockNoteExtensionFactory {
  return (editor) => {
    const extension = createBlockNoteExtension({
      key: "easel-block-marquee",
      plugins: [marqueePlugin(editor)],
    });
    Object.defineProperty(extension, "priority", { value: 1100 });
    return extension;
  };
}
