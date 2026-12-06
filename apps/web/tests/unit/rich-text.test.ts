import { inlineToMarkdown, inlineToPlain, plainToInline } from "@/lib/rich-text";
import { inferPropertyType, parseCsv, rowsToCsv } from "@/server/export/csv";
import { blocksToMarkdown } from "@/server/export/markdown";
import { extractTitle, markdownToBlocks } from "@/server/import/markdown-parser";
import { describe, expect, it } from "vitest";

describe("rich text", () => {
  it("flattens inline content to plain text", () => {
    expect(
      inlineToPlain([
        { type: "text", text: "Hello " },
        { type: "link", href: "https://x", content: [{ type: "text", text: "world" }] },
      ]),
    ).toBe("Hello world");
  });

  it("renders inline content as markdown", () => {
    expect(
      inlineToMarkdown([
        { type: "text", text: "bold", styles: { bold: true } },
        { type: "text", text: " and ", styles: {} },
        { type: "text", text: "code", styles: { code: true } },
      ]),
    ).toBe("**bold** and `code`");
  });

  it("round-trips plain text", () => {
    expect(inlineToPlain(plainToInline("abc"))).toBe("abc");
  });
});

describe("markdown import", () => {
  it("parses headings, lists and code", () => {
    const blocks = markdownToBlocks("# Title\n\n- one\n- two\n\n```ts\nconst a = 1;\n```");
    expect(blocks[0]!.type).toBe("heading");
    expect(blocks.some((b) => b.type === "bulletListItem")).toBe(true);
    expect(blocks.some((b) => b.type === "codeBlock")).toBe(true);
  });

  it("parses checklists", () => {
    const blocks = markdownToBlocks("- [x] done\n- [ ] todo");
    expect(blocks[0]!.type).toBe("checkListItem");
    expect(blocks[0]!.props.checked).toBe(true);
  });

  it("pulls the title out of the first heading", () => {
    const { title, body } = extractTitle("# My page\n\nBody text");
    expect(title).toBe("My page");
    expect(body.trim()).toBe("Body text");
  });

  it("survives a round trip through markdown export", () => {
    const markdown = "# Title\n\nSome **bold** text";
    const blocks = markdownToBlocks(markdown);
    const out = blocksToMarkdown(blocks as any);
    expect(out).toContain("**bold**");
  });
});

describe("csv", () => {
  it("parses quoted fields and newlines", () => {
    const rows = parseCsv('a,b\n"x,1","y\n2"');
    expect(rows[1]).toEqual(["x,1", "y\n2"]);
  });

  it("infers property types", () => {
    expect(inferPropertyType(["1", "2", "3"])).toBe("number");
    expect(inferPropertyType(["yes", "no"])).toBe("checkbox");
    expect(inferPropertyType(["a@b.co", "c@d.co"])).toBe("email");
    expect(inferPropertyType(["https://a.com"])).toBe("url");
    expect(inferPropertyType(["2026-01-01", "2026-02-01"])).toBe("date");
  });

  it("quotes values that need it", () => {
    const csv = rowsToCsv(
      [
        {
          id: "r1",
          title: "A",
          sortIndex: 1,
          createdAt: "",
          archived: false,
          values: { t: [{ type: "text", text: 'has "quotes", and commas' }] },
        },
      ],
      [
        {
          id: "t",
          databaseId: "db",
          name: "Text",
          type: "text",
          config: {},
          sortIndex: 1,
          hiddenByDefault: false,
        },
      ],
    );
    expect(csv).toContain('"has ""quotes"", and commas"');
  });
});
