import { insertImages } from "@/ui/mail/compose/insert-images";
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";

const png = (name: string) => new File([new Uint8Array(4)], name, { type: "image/png" });

function setup(upload: (file: File) => Promise<string>, content?: any[]) {
  const editor = BlockNoteEditor.create({
    uploadFile: upload,
    initialContent: content,
    trailingBlock: true,
    animations: false,
  } as any) as any;
  const pending = { n: 0 };
  const errors: string[] = [];
  const opts = {
    onError: (m: string) => errors.push(m),
    track: (d: 1 | -1) => {
      pending.n += d;
    },
  };
  const shape = () =>
    (editor.document as any[]).map((b) =>
      b.type === "image"
        ? `image:${b.props.url || "…"}`
        : `${b.type}:${(b.content ?? []).map((c: any) => c.text).join("")}`,
    );
  return { editor, pending, errors, opts, shape };
}

describe("images put in a compose body", () => {
  it("replace the empty line they're pasted on, then fill in once uploaded", async () => {
    let finish!: (url: string) => void;
    const { editor, pending, opts, shape } = setup(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const done = insertImages(editor, [png("a.png")], opts);
    expect(shape()).toEqual(["image:…", "paragraph:"]);
    expect(pending.n).toBe(1);
    finish("/api/files/A");
    await done;
    expect(shape()).toEqual(["image:/api/files/A", "paragraph:"]);
    expect(pending.n).toBe(0);
  });

  it("go after a line with text, in order, leaving the cursor below them", async () => {
    const { editor, opts, shape } = setup(
      async (f) => `/api/files/${f.name}`,
      [{ type: "paragraph", content: "Here you go" }],
    );
    editor.setTextCursorPosition(editor.document[0], "end");
    await insertImages(editor, [png("1.png"), png("2.png")], opts);
    expect(shape()).toEqual([
      "paragraph:Here you go",
      "image:/api/files/1.png",
      "image:/api/files/2.png",
      "paragraph:",
    ]);
    expect(editor.getTextCursorPosition().block.id).toBe(editor.document[3].id);
  });

  it("go after the block they were dropped on", async () => {
    const { editor, opts, shape } = setup(
      async () => "/api/files/X",
      [
        { type: "paragraph", content: "one" },
        { type: "paragraph", content: "two" },
      ],
    );
    await insertImages(editor, [png("x.png")], { ...opts, anchor: editor.document[0] });
    expect(shape().slice(0, 3)).toEqual(["paragraph:one", "image:/api/files/X", "paragraph:"]);
    expect(shape()).toContain("paragraph:two");
  });

  it("come out again, with a message, when the upload fails", async () => {
    const { editor, pending, errors, opts, shape } = setup(async () => {
      throw new Error("Too large");
    });
    await insertImages(editor, [png("big.png")], opts);
    expect(shape()).not.toContain("image:…");
    expect(errors).toEqual(["Couldn’t upload “big.png”: Too large"]);
    expect(pending.n).toBe(0);
  });
});
