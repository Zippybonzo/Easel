import {
  FIRST_LINE_STORED,
  clipLine,
  firstLineOf,
  pageTitle,
  pageTitleText,
} from "@/lib/page-title";
import { describe, expect, it } from "vitest";

const p = (...content: unknown[]) => ({ type: "paragraph", content, children: [] });
const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });

describe("firstLineOf", () => {
  it.each([
    ["an empty document", [], ""],
    ["only empty paragraphs", [p(), p(t("   ")), p()], ""],
    ["the first paragraph with words", [p(), p(t("Groceries")), p(t("milk"))], "Groceries"],
    [
      "styled runs and links read as their words, never markup",
      [
        p(
          t("Plan ", { bold: true }),
          { type: "link", href: "https://x.test", content: [t("for")] },
          t(" **Q3**"),
        ),
      ],
      "Plan for **Q3**",
    ],
    [
      "a heading",
      [{ type: "heading", props: { level: 1 }, content: [t("Launch notes")] }],
      "Launch notes",
    ],
    [
      "mentions as a reader sees them",
      [p(t("Ask "), { type: "mention", props: { kind: "user", id: "u1", label: "Ada" } })],
      "Ask @Ada",
    ],
    [
      "a page mention by its name",
      [p({ type: "mention", props: { kind: "page", id: "p1", label: "Roadmap" } }, t(" notes"))],
      "Roadmap notes",
    ],
    ["line breaks and tabs collapse to one line", [p(t("one\n\ttwo  three"))], "one two three"],
    ["zero-width marks are not words", [p(t("​​")), p(t("real"))], "real"],
    [
      "a nested block when its parent has no words",
      [{ type: "toggleListItem", content: [], children: [p(t("inside"))] }],
      "inside",
    ],
    [
      "a table's first filled row",
      [
        {
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: [[], []] },
              { cells: [[t("Name")], { type: "tableCell", content: [t("Price")] }] },
            ],
          },
        },
      ],
      "Name · Price",
    ],
    [
      "an image's caption",
      [{ type: "image", props: { url: "https://x.test/a.png", caption: "Team photo" } }],
      "Team photo",
    ],
    ["an image without a caption is nothing", [{ type: "image", props: { url: "x" } }], ""],
    ["junk input", [null, 3, "x", { content: 5 }], ""],
  ])("%s", (_name, blocks, expected) => {
    expect(firstLineOf(blocks)).toBe(expected);
  });

  it("is not fooled by something that is not a list", () => {
    expect(firstLineOf(null)).toBe("");
    expect(firstLineOf({ type: "paragraph" })).toBe("");
  });

  it("stores at most a short line", () => {
    const long = "word ".repeat(200);
    expect(firstLineOf([p(t(long))]).length).toBeLessThanOrEqual(FIRST_LINE_STORED);
  });
});

describe("clipLine", () => {
  it("leaves a short line alone", () => {
    expect(clipLine("Short", 10)).toBe("Short");
  });
  it("cuts at a word boundary with an ellipsis", () => {
    expect(clipLine("The quick brown fox jumps over the lazy dog", 20)).toBe(
      "The quick brown fox…",
    );
  });
  it("does not leave dangling punctuation before the ellipsis", () => {
    expect(clipLine("Hello, world, and everyone else here", 14)).toBe("Hello, world…");
  });
  it("cuts a single very long word where it must", () => {
    expect(clipLine("a".repeat(30), 10)).toBe(`${"a".repeat(9)}…`);
  });
  it("never goes past the limit", () => {
    for (const max of [5, 12, 40, 80])
      expect(clipLine("lorem ipsum dolor sit amet ".repeat(10), max).length).toBeLessThanOrEqual(
        max,
      );
  });
});

describe("pageTitle", () => {
  it("shows a typed title as is", () => {
    expect(pageTitle("Roadmap", "first line")).toEqual({
      text: "Roadmap",
      fallback: false,
      untitled: false,
    });
  });
  it("falls back to the first line when there is no title", () => {
    expect(pageTitle("", "Notes from the call")).toEqual({
      text: "Notes from the call",
      fallback: true,
      untitled: false,
    });
  });
  it("treats a title of spaces as no title", () => {
    expect(pageTitle("   ", "Body").text).toBe("Body");
  });
  it("says Untitled only when there is nothing", () => {
    expect(pageTitle("", "")).toEqual({ text: "Untitled", fallback: true, untitled: true });
    expect(pageTitle(null, null).text).toBe("Untitled");
    expect(pageTitle(undefined, "  ​ ").text).toBe("Untitled");
  });
  it("clips the first line, never the typed title", () => {
    const long = "This is a very long first line that keeps going for quite a while indeed";
    expect(pageTitle("", long, 30).text).toBe("This is a very long first…");
    expect(pageTitle(long, "", 30).text).toBe(long);
  });
  it("has a plain-text form for tab titles and labels", () => {
    expect(pageTitleText("", "Body")).toBe("Body");
    expect(pageTitleText("Title", "Body")).toBe("Title");
  });
});
