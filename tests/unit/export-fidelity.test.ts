import { inlineToMarkdown } from "@/lib/rich-text";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { blocksToHtml, inlineToHtml } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

const legacyRuns = [
  { type: "text", text: "he", styles: { bold: {} } },
  { type: "text", text: "llo", styles: { bold: {}, "comment--AbCd1234": { threadId: "t1" } } },
  { type: "text", text: " red", styles: { textColor: { stringValue: "red" } } },
];

describe("exports of snapshot inline content", () => {
  it("merges adjacent runs with the same styles before adding markdown markers", () => {
    expect(inlineToMarkdown(legacyRuns)).toBe("**hello** red");
  });

  it("uses colour names, not stringified mark attributes, as html classes", () => {
    const html = inlineToHtml(legacyRuns);
    expect(html).toBe('<strong>hello</strong><span class="c-red"> red</span>');
    expect(html).not.toContain("[object Object]");
  });

  it("exports what the editor wrote after a split run", () => {
    const doc = blocksToYDoc([
      { id: "p", type: "paragraph", props: {}, content: [], children: [] },
    ]);
    const paragraph = (
      (doc.getXmlFragment("document").get(0) as Y.XmlElement).get(0) as Y.XmlElement
    ).get(0) as Y.XmlElement;
    const text = new Y.XmlText();
    paragraph.insert(0, [text]);
    text.insert(0, "hello", { bold: {} });
    text.format(2, 3, { "comment--AbCd1234": { threadId: "t1", orphan: false } });
    const blocks = yDocToBlocks(doc);
    expect(blocksToMarkdown(blocks as any)).toBe("**hello**");
    expect(blocksToHtml(blocks as any)).toBe("<p><strong>hello</strong></p>");
  });

  it("exports table cells in the canonical cell shape", () => {
    const blocks = yDocToBlocks(
      blocksToYDoc([
        {
          id: "t",
          type: "table",
          props: {},
          content: {
            type: "tableContent",
            rows: [
              { cells: [[{ type: "text", text: "a", styles: { bold: true } }], "b"] },
              { cells: ["c", "d"] },
            ],
          },
          children: [],
        },
      ]),
    );
    expect(blocksToMarkdown(blocks as any)).toBe("| **a** | b |\n| --- | --- |\n| c | d |");
    expect(blocksToHtml(blocks as any)).toContain("<th><strong>a</strong></th>");
  });
});
