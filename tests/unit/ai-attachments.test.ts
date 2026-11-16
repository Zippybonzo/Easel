import { describe, expect, it } from "vitest";

const { FILE_REF, FileResolver, kindOf } = await import("@/server/ai/attachments");

describe("files in a conversation", () => {
  it("knows what each kind of file is given to the model as", () => {
    expect(kindOf({ mime: "image/png", name: "a.png" })).toBe("image");
    expect(kindOf({ mime: "application/pdf", name: "brief.pdf" })).toBe("pdf");
    expect(kindOf({ mime: "application/octet-stream", name: "brief.PDF" })).toBe("pdf");
    expect(kindOf({ mime: "text/csv", name: "rows.csv" })).toBe("text");
    expect(kindOf({ mime: "application/octet-stream", name: "notes.md" })).toBe("text");
    expect(kindOf({ mime: "application/json", name: "x" })).toBe("text");
    expect(kindOf({ mime: "video/mp4", name: "clip.mp4" })).toBe("other");
    expect(kindOf({ mime: "image/svg+xml", name: "logo.svg" })).toBe("other");
  });

  it("names a picture for a model that can't see, and leaves words and plain messages alone", async () => {
    const resolver = new FileResolver({ id: "u" } as never, "w");
    const plain = { role: "user" as const, content: "hello" };
    const withPicture = {
      role: "user" as const,
      content: [
        { type: "text" as const, text: "What is this?" },
        { type: "image_url" as const, image_url: { url: `${FILE_REF}01JB0000000000000000000099` } },
      ],
    };
    const [a, b] = await resolver.messages([plain, withPicture], false);
    expect(a).toBe(plain);
    expect(b!.content).toEqual([
      { type: "text", text: "What is this?" },
      {
        type: "text",
        text: "(A picture is attached here, but this model can't see pictures. Say so if it matters.)",
      },
    ]);
  });

  it("never sends a reference it can't resolve (a file gone, or out of reach)", async () => {
    const resolver = new FileResolver({ id: "u" } as never, "w");
    const message = {
      role: "user" as const,
      content: [
        { type: "file" as const, file: { filename: "brief.pdf", file_data: `${FILE_REF}missing` } },
      ],
    };
    const [out] = await resolver.messages([message], true);
    // No easel-file: reference reaches the provider; the file is named instead.
    expect(JSON.stringify(out)).not.toContain(FILE_REF);
    expect(JSON.stringify(out)).toContain("A PDF was here");
  });

  it("only keeps files in the last few messages that have them", async () => {
    const resolver = new FileResolver({ id: "u" } as never, "w");
    const picture = (n: number) => ({
      role: "user" as const,
      content: [{ type: "image_url" as const, image_url: { url: `${FILE_REF}gone-${n}` } }],
    });
    const out = await resolver.messages([picture(1), picture(2), picture(3), picture(4)], true);
    // The oldest is named rather than sent, without even looking it up.
    expect(JSON.stringify(out[0])).toContain("no longer sent");
  });
});
