import { AgentAvatar } from "@/ui/ai/agent-avatar";
import { stillPath, strokeFor } from "@/ui/ai/squiggle/geometry";
import { Squiggle } from "@/ui/ai/squiggle/squiggle";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { createRoot } from "react-dom/client";
import { relativePositionToAbsolutePosition, ySyncPluginKey } from "y-prosemirror";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import type { AiAwareness } from "./live";

/**
 * AI carets, drawn for everyone on the page, the asker included: a violet caret with the agent's
 * squiggle and a name, moving as text lands. Two sources, one look:
 *
 *   - a person's client writing for them carries `ai: { key, name, cursor }` on its awareness
 *     (this plugin draws those, including this client's own),
 *   - the page's Durable Object announces server-side agents as participants whose `user` has
 *     `ai: true`; BlockNote's cursor plugin draws those through `renderCollabCursor` below.
 *
 * Nothing is sent from here: it only reads awareness, so it adds no traffic of its own.
 */

// The squiggle, drawn plain for the moment before React mounts the label's face (and for good if
// it can't): white on the violet label, like the name beside it.
const MARK_SVG = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="${stillPath({ width: 12, height: 12 })}" stroke="currentColor" stroke-width="${strokeFor({ width: 12, height: 12 })}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/**
 * The AI caret element: shared by both sources so they look identical. The label carries Easel
 * Agent's face, or a custom agent's avatar when its icon is known (the mark if all else fails).
 */
export function aiCaretElement(name: string, icon?: string | null): HTMLElement {
  const root = document.createElement("span");
  root.className = "ai-cursor";
  root.setAttribute("contenteditable", "false");
  root.setAttribute("aria-label", `${name} is writing`);
  const caret = document.createElement("span");
  caret.className = "ai-cursor-caret";
  const label = document.createElement("span");
  label.className = "ai-cursor-label";
  const face = document.createElement("span");
  face.className = "ai-cursor-face";
  face.innerHTML = MARK_SVG;
  try {
    createRoot(face).render(
      icon ? (
        <AgentAvatar icon={icon} seed={name} size={14} />
      ) : (
        <Squiggle size={12} still tone="current" />
      ),
    );
  } catch {}
  label.appendChild(face);
  label.appendChild(document.createTextNode(name));
  caret.appendChild(label);
  root.appendChild(document.createTextNode("\u2060"));
  root.appendChild(caret);
  root.appendChild(document.createTextNode("\u2060"));
  return root;
}

const isDark = (color: string) => {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return true;
  const n = Number.parseInt(hex, 16);
  const luminance = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luminance < 0.6;
};

/**
 * BlockNote's collaboration cursor for one participant: the AI look for a server-side agent
 * (`user.ai`), and BlockNote's own look for people.
 */
export function renderCollabCursor(user: Record<string, any>): HTMLElement {
  if (user?.ai === true || user?.ai === "true")
    return aiCaretElement(String(user.name || "Easel AI"));
  const color = String(user?.color || "#888888");
  const text = isDark(color) ? "white" : "black";
  const base = document.createElement("span");
  base.classList.add("bn-collaboration-cursor__base");
  const caret = document.createElement("span");
  caret.setAttribute("contentEditable", "false");
  caret.classList.add("bn-collaboration-cursor__caret");
  caret.setAttribute("style", `background-color: ${color}; color: ${text}`);
  const label = document.createElement("span");
  label.classList.add("bn-collaboration-cursor__label");
  label.setAttribute("style", `background-color: ${color}; color: ${text}`);
  label.appendChild(document.createTextNode(String(user?.name ?? "")));
  caret.appendChild(label);
  base.appendChild(document.createTextNode("\u2060"));
  base.appendChild(caret);
  base.appendChild(document.createTextNode("\u2060"));
  return base;
}

export const aiCursorKey = new PluginKey<DecorationSet>("easel-ai-cursors");

function build(view: EditorView["state"], awareness: Awareness): DecorationSet {
  const sync = ySyncPluginKey.getState(view) as any;
  if (!sync?.binding || !sync.type) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  const size = view.doc.content.size;
  for (const [clientId, state] of awareness.getStates()) {
    const ai = (state as { ai?: AiAwareness | null }).ai;
    if (!ai?.cursor || !ai.writing) continue;
    try {
      const head = relativePositionToAbsolutePosition(
        sync.doc,
        sync.type,
        Y.createRelativePositionFromJSON(ai.cursor.head),
        sync.binding.mapping,
      );
      if (head === null || head < 0 || head > size) continue;
      const name = ai.name || "Easel AI";
      decorations.push(
        Decoration.widget(head, () => aiCaretElement(name), {
          key: `ai-cursor-${clientId}-${name}`,
          side: 10,
        }),
      );
    } catch {}
  }
  return DecorationSet.create(view.doc, decorations);
}

/** Redraws AI carets when awareness changes or the document moves under them. */
export function aiCursorPlugin(awareness: Awareness | null) {
  return new Plugin<DecorationSet>({
    key: aiCursorKey,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, value, _old, state) => {
        if (!awareness) return value;
        if (tr.getMeta(aiCursorKey) || tr.docChanged) return build(state, awareness);
        return value;
      },
    },
    props: { decorations: (state) => aiCursorKey.getState(state) },
    view: (view) => {
      if (!awareness) return {};
      const onChange = ({ added, updated, removed }: Record<string, number[]>) => {
        const ids = [...(added ?? []), ...(updated ?? []), ...(removed ?? [])];
        const relevant = ids.some((id) => {
          const state = awareness.getStates().get(id) as { ai?: unknown } | undefined;
          return !state || state.ai !== undefined;
        });
        if (!relevant && !aiCursorKey.getState(view.state)?.find().length) return;
        // After the current dispatch, never inside one.
        queueMicrotask(() => {
          if ((view as any).isDestroyed || !view.dom.isConnected) return;
          try {
            view.dispatch(view.state.tr.setMeta(aiCursorKey, true).setMeta("addToHistory", false));
          } catch {}
        });
      };
      awareness.on("change", onChange);
      return { destroy: () => awareness.off("change", onChange) };
    },
  });
}

/** The AI participants on a page right now, for presence (avatars, "writing" chips). */
export function aiParticipants(awareness: Awareness | null): { id: string; name: string }[] {
  if (!awareness) return [];
  const out = new Map<string, { id: string; name: string }>();
  for (const [clientId, state] of awareness.getStates()) {
    const s = state as {
      ai?: AiAwareness | null;
      user?: { id?: string; name?: string; ai?: boolean };
    };
    if (s.ai?.writing) out.set(`client:${clientId}`, { id: `client:${clientId}`, name: s.ai.name });
    if (s.user?.ai)
      out.set(String(s.user.id), { id: String(s.user.id), name: String(s.user.name) });
  }
  return [...out.values()];
}
