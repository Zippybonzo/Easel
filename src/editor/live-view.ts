import type { EditorView } from "@tiptap/pm/view";

/**
 * The editor's ProseMirror view, or null while there is none. tiptap keeps an editor alive
 * across `unmount()` (so `isDestroyed` stays false) and answers `editor.view` with a proxy
 * that throws "[tiptap error]: The editor view is not available" for anything but state, so
 * the proxy must never be handed out as if it were a view.
 */
export function liveView(editor: any): EditorView | null {
  const tiptap = editor?._tiptapEditor;
  if (!tiptap || tiptap.isDestroyed || !tiptap.editorView) return null;
  return tiptap.editorView as EditorView;
}

const guarded = new WeakSet<object>();
const placeholders = new WeakMap<object, HTMLElement>();

function findGetter(target: object, key: string): (() => unknown) | null {
  for (let proto = Object.getPrototypeOf(target); proto; proto = Object.getPrototypeOf(proto)) {
    const getter = Object.getOwnPropertyDescriptor(proto, key)?.get;
    if (getter) return getter;
  }
  return null;
}

/**
 * BlockNote and its React components read `editor.prosemirrorView.dom` and `hasFocus()` from
 * effects and their cleanups, which can run after the view is gone: an editor inside a row
 * peek being torn down by a navigation, or a block's node view outliving its editor by a
 * frame. Those reads only attach or remove listeners, so while detached they get an inert
 * element instead of tiptap's throwing proxy. Everything else still goes to tiptap.
 */
function softenDetachedView(tiptap: any) {
  const original = findGetter(tiptap, "view");
  if (!original) return;
  Object.defineProperty(tiptap, "view", {
    configurable: true,
    get() {
      if (this.editorView) return this.editorView;
      const fallback = original.call(this) as object;
      return new Proxy(fallback, {
        get: (target, key) => {
          if (this.editorView) return this.editorView[key];
          if (key === "dom") {
            let element = placeholders.get(this);
            if (!element && typeof document !== "undefined") {
              element = document.createElement("div");
              placeholders.set(this, element);
            }
            return element;
          }
          if (key === "hasFocus") return () => false;
          if (key === "focus") return () => {};
          return Reflect.get(target, key);
        },
      });
    },
  });
}

export function guardDetachedView<T>(editor: T): T {
  if (!editor || typeof editor !== "object" || guarded.has(editor)) return editor;
  guarded.add(editor);
  Object.defineProperty(editor, "domElement", {
    configurable: true,
    get: () => liveView(editor)?.dom as HTMLDivElement | undefined,
  });
  Object.defineProperty(editor, "isFocused", {
    configurable: true,
    value: () => liveView(editor)?.hasFocus() ?? false,
  });
  const tiptap = (editor as any)._tiptapEditor;
  if (tiptap) {
    try {
      softenDetachedView(tiptap);
    } catch {}
  }
  return editor;
}
