import { codeBlockOptions } from "@blocknote/code-block";
import { createBlockNoteExtension } from "@blocknote/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

type Token = { from: number; to: number; style: string };

const options = codeBlockOptions as unknown as {
  supportedLanguages: Record<string, { name: string; aliases?: string[] }>;
  createHighlighter: () => Promise<any>;
};

const key = new PluginKey("easel-code-highlight");
const CACHE_LIMIT = 300;
const MAX_CODE_LENGTH = 20_000;
const cache = new Map<string, Token[]>();
const loaded = new Set<string>();
const loading = new Map<string, Promise<void>>();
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

function tokenize(code: string, lang: string): Token[] {
  const cacheKey = `${lang}\u0000${code}`;
  const hit = cache.get(cacheKey);
  if (hit) {
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
    return hit;
  }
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
  cache.set(cacheKey, out);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return out;
}

function ensure(lang: string, view: EditorView | null) {
  if (loaded.has(lang) || loading.has(lang)) return;
  const job = (async () => {
    highlighterPromise ??= options.createHighlighter();
    highlighter = await highlighterPromise;
    if (!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(lang);
    loaded.add(lang);
  })()
    .catch(() => {})
    .finally(() => {
      loading.delete(lang);
      if (view && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true));
    });
  loading.set(lang, job);
}

function build(doc: PMNode, view: EditorView | null): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    const lang = resolveLanguage(node.attrs.language);
    const code = node.textContent;
    if (!lang || !code || code.length > MAX_CODE_LENGTH) return false;
    if (!highlighter || !loaded.has(lang)) {
      ensure(lang, view);
      return false;
    }
    for (const token of tokenize(code, lang))
      decorations.push(
        Decoration.inline(pos + 1 + token.from, pos + 1 + token.to, { style: token.style }),
      );
    return false;
  });
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

export function codeHighlightExtension() {
  let view: EditorView | null = null;
  return createBlockNoteExtension({
    key: "easel-code-highlight",
    plugins: [
      new Plugin({
        key,
        state: {
          init: (_, state) => build(state.doc, null),
          apply: (tr, set, _old, state) =>
            tr.docChanged || tr.getMeta(key) ? build(state.doc, view) : set.map(tr.mapping, tr.doc),
        },
        view: (editorView) => {
          view = editorView;
          const initial = key.getState(editorView.state) as DecorationSet | undefined;
          if (!initial || initial === DecorationSet.empty)
            queueMicrotask(() => {
              if (!editorView.isDestroyed)
                editorView.dispatch(editorView.state.tr.setMeta(key, true));
            });
          return {
            destroy: () => {
              view = null;
            },
          };
        },
        props: {
          decorations: (state) => key.getState(state) as DecorationSet,
        },
      }),
    ],
  });
}
