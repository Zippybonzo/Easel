import { codeBlockOptions } from "@blocknote/code-block";
import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { AttrStep, type Mapping, type Step } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

type Token = { from: number; to: number; style: string };
type Range = [number, number];
type HighlightState = { set: DecorationSet; dirty: Range[] };

const options = codeBlockOptions as unknown as {
  supportedLanguages: Record<string, { name: string; aliases?: string[] }>;
  createHighlighter: () => Promise<any>;
};

const key = new PluginKey<HighlightState>("easel-code-highlight");
const REBUILD = "rebuild";
const FLUSH = "flush";
const FLUSH_DELAY_MS = 120;
const CACHE_LIMIT = 300;
const MAX_CODE_LENGTH = 20_000;
const cache = new Map<string, Token[]>();
const loaded = new Set<string>();
const failed = new Set<string>();
const loading = new Map<string, Promise<void>>();
const waiting = new Map<string, Set<EditorView>>();
let highlighter: any = null;
let highlighterPromise: Promise<any> | null = null;

export function resolveLanguage(language: string | undefined | null): string | null {
  const value = (language ?? "").toLowerCase();
  if (!value || value === "text") return null;
  for (const [id, meta] of Object.entries(options.supportedLanguages)) {
    if (id === value || meta.aliases?.includes(value)) return id === "text" ? null : id;
  }
  return null;
}

export function styleString(style: Record<string, string> | undefined, color?: string): string {
  const entries = Object.entries(style ?? (color ? { color } : {}));
  return entries.map(([k, v]) => `${k}:${v}`).join(";");
}

export function changedRanges(tr: { steps: readonly Step[]; mapping: Mapping }): Range[] {
  const ranges: Range[] = [];
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)]);
    });
    const step = tr.steps[index];
    if (step instanceof AttrStep) {
      const pos = rest.map(step.pos, 1);
      ranges.push([pos, pos + 1]);
    }
  });
  return ranges;
}

export function codeBlocksIn(doc: PMNode, ranges: readonly Range[]): Map<number, PMNode> {
  const found = new Map<number, PMNode>();
  const size = doc.content.size;
  for (const [a, b] of ranges) {
    const from = Math.max(0, Math.min(a, b) - 1);
    const to = Math.min(size, Math.max(a, b) + 1);
    if (from >= to) continue;
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== "codeBlock") return true;
      found.set(pos, node);
      return false;
    });
  }
  return found;
}

function cachedTokens(code: string, lang: string): Token[] | undefined {
  const cacheKey = `${lang}\u0000${code}`;
  const hit = cache.get(cacheKey);
  if (hit) {
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
  }
  return hit;
}

function tokenize(code: string, lang: string): Token[] {
  const hit = cachedTokens(code, lang);
  if (hit) return hit;
  const lines = highlighter.codeToTokens(code, {
    lang,
    themes: { light: "github-light", dark: "github-dark" },
  }).tokens as {
    offset: number;
    content: string;
    htmlStyle?: Record<string, string>;
    color?: string;
  }[][];
  const out: Token[] = [];
  for (const line of lines)
    for (const token of line) {
      if (!token.content.trim()) continue;
      const style = styleString(token.htmlStyle, token.color);
      if (style) out.push({ from: token.offset, to: token.offset + token.content.length, style });
    }
  cache.set(`${lang}\u0000${code}`, out);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return out;
}

export async function highlightHtml(code: string, language: string): Promise<string | null> {
  const lang = resolveLanguage(language);
  if (!lang || code.length > MAX_CODE_LENGTH) return null;
  try {
    highlighterPromise ??= options.createHighlighter();
    highlighter = await highlighterPromise;
    if (!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(lang);
    return highlighter.codeToHtml(code, {
      lang,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: "light",
    }) as string;
  } catch {
    return null;
  }
}

function ensure(lang: string, view: EditorView | null) {
  if (loaded.has(lang) || failed.has(lang)) return;
  if (view) {
    const views = waiting.get(lang) ?? new Set<EditorView>();
    views.add(view);
    waiting.set(lang, views);
  }
  if (loading.has(lang)) return;
  const job = (async () => {
    highlighterPromise ??= options.createHighlighter();
    highlighter = await highlighterPromise;
    if (!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(lang);
    loaded.add(lang);
  })()
    .catch(() => {
      failed.add(lang);
    })
    .finally(() => {
      loading.delete(lang);
      const views = waiting.get(lang);
      waiting.delete(lang);
      if (!loaded.has(lang)) return;
      for (const target of views ?? [])
        if (!target.isDestroyed) target.dispatch(target.state.tr.setMeta(key, REBUILD));
    });
  loading.set(lang, job);
}

function blockDecorations(
  node: PMNode,
  pos: number,
  view: EditorView | null,
  force: boolean,
): Decoration[] | null {
  const lang = resolveLanguage(node.attrs.language);
  const code = node.textContent;
  if (!lang || !code || code.length > MAX_CODE_LENGTH) return [];
  if (!highlighter || !loaded.has(lang)) {
    ensure(lang, view);
    return [];
  }
  const tokens = force ? tokenize(code, lang) : cachedTokens(code, lang);
  if (!tokens) return null;
  return tokens.map((token) =>
    Decoration.inline(pos + 1 + token.from, pos + 1 + token.to, { style: token.style }),
  );
}

function build(doc: PMNode, view: EditorView | null): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    for (const decoration of blockDecorations(node, pos, view, true) ?? [])
      decorations.push(decoration);
    return false;
  });
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

function refresh(
  value: HighlightState,
  doc: PMNode,
  ranges: readonly Range[],
  view: EditorView | null,
  force: boolean,
): HighlightState {
  let set = value.set;
  const dirty = [...value.dirty];
  for (const [pos, node] of codeBlocksIn(doc, ranges)) {
    const end = pos + node.nodeSize;
    const decorations = blockDecorations(node, pos, view, force);
    if (!decorations) {
      if (!dirty.some(([from, to]) => from < end && to > pos)) dirty.push([pos, end]);
      continue;
    }
    const stale = set.find(pos, end);
    if (stale.length) set = set.remove(stale);
    if (decorations.length) set = set.add(doc, decorations);
  }
  return { set, dirty };
}

export function codeHighlightExtension() {
  let view: EditorView | null = null;
  return createBlockNoteExtension({
    key: "easel-code-highlight",
    plugins: [
      new Plugin<HighlightState>({
        key,
        state: {
          init: (_, state) => ({ set: build(state.doc, null), dirty: [] }),
          apply: (tr, value, _old, state) => {
            const meta = tr.getMeta(key);
            if (meta === REBUILD) return { set: build(state.doc, view), dirty: [] };
            if (!tr.docChanged && meta !== FLUSH) return value;
            const mapped: HighlightState = tr.docChanged
              ? {
                  set: value.set.map(tr.mapping, tr.doc),
                  dirty: value.dirty
                    .map(([from, to]): Range => [tr.mapping.map(from, -1), tr.mapping.map(to, 1)])
                    .filter(([from, to]) => to > from),
                }
              : value;
            if (meta === FLUSH)
              return refresh({ set: mapped.set, dirty: [] }, state.doc, mapped.dirty, view, true);
            return refresh(mapped, state.doc, changedRanges(tr), view, false);
          },
        },
        view: (editorView) => {
          view = editorView;
          let timer: ReturnType<typeof setTimeout> | null = null;
          const flushLater = () => {
            if (timer) return;
            timer = setTimeout(() => {
              timer = null;
              if (!editorView.isDestroyed)
                editorView.dispatch(editorView.state.tr.setMeta(key, FLUSH));
            }, FLUSH_DELAY_MS);
          };
          const initial = key.getState(editorView.state);
          if (!initial || initial.set === DecorationSet.empty)
            queueMicrotask(() => {
              if (!editorView.isDestroyed)
                editorView.dispatch(editorView.state.tr.setMeta(key, REBUILD));
            });
          return {
            update: (current) => {
              if (key.getState(current.state)?.dirty.length) flushLater();
            },
            destroy: () => {
              if (timer) clearTimeout(timer);
              timer = null;
              view = null;
            },
          };
        },
        props: {
          decorations: (state) => key.getState(state)?.set ?? DecorationSet.empty,
        },
      }),
    ],
  });
}
