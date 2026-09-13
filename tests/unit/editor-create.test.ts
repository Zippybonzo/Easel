import { EaselThreadStore } from "@/editor/comments-store";
import { easelSchemaWithColumns, multiColumnDropCursor } from "@/editor/schema";
import { BlockNoteEditor } from "@blocknote/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

// Regression: BlockNote's CommentsPlugin subscribes to the thread store from
// inside the BlockNoteEditor constructor, before `_tiptapEditor` exists, and its
// listener calls `editor.transact()`. A thread store whose `subscribe` invokes
// the listener synchronously therefore crashes editor creation with
// "undefined is not an object (evaluating 'this._tiptapEditor.state')".
describe("PageEditor editor creation", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const createEditor = () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment("document");
    return BlockNoteEditor.create({
      schema: easelSchemaWithColumns as any,
      dropCursor: multiColumnDropCursor as any,
      collaboration: {
        provider: { doc, awareness: new Awareness(doc) } as any,
        fragment,
        user: { name: "Tester", color: "#ff0000" },
        showCursorLabels: "activity",
      },
      comments: { threadStore: new EaselThreadStore("page1", "user1") as any },
      resolveUsers: async () => [],
      trailingBlock: true,
      animations: false,
    } as any);
  };

  it("creates a collaborative editor with comments enabled", () => {
    const editor = createEditor() as any;
    expect(editor._tiptapEditor).toBeTruthy();
    expect(editor._tiptapEditor.state).toBeTruthy();
  });

  it("does not invoke thread store listeners during subscribe", () => {
    const store = new EaselThreadStore("page1", "user1");
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});
