import type { EditorView } from "@tiptap/pm/view";

export function liveView(editor: any): EditorView | null {
  const tiptap = editor?._tiptapEditor;
  if (!tiptap || tiptap.isDestroyed) return null;
  return tiptap.view as EditorView;
}

const guarded = new WeakSet<object>();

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
  return editor;
}
