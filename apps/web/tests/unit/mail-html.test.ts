import { describe, expect, it } from "vitest";
import {
  blocksFromHtmlQuote,
  blocksFromPlainText,
  blocksPlainText,
  blocksToEmail,
  htmlToPlainText,
  isEmptyBlocks,
  safeUrl,
} from "../../src/lib/mail/html";

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const block = (
  type: string,
  content: unknown = [],
  props: Record<string, unknown> = {},
  children: unknown[] = [],
) => ({
  type,
  props,
  content,
  children,
});
const render = (blocks: unknown[], opts = {}) => blocksToEmail(blocks, opts);

describe("blocksToEmail", () => {
  it("renders paragraphs with escaped text and a plain version", () => {
    const { html, text } = render([block("paragraph", [t("a < b & c")])]);
    expect(html).toContain("a &lt; b &amp; c");
    expect(text).toBe("a < b & c");
  });

  it("styles text inline, never with classes or a stylesheet", () => {
    const { html } = render([
      block("paragraph", [
        t("b", { bold: true }),
        t("i", { italic: true }),
        t("u", { underline: true }),
        t("s", { strike: true }),
        t("c", { code: true }),
        t("red", { textColor: "red" }),
        t("hi", { backgroundColor: "yellow" }),
      ]),
    ]);
    expect(html).toContain("<strong>b</strong>");
    expect(html).toContain("<em>i</em>");
    expect(html).toContain("<u>u</u>");
    expect(html).toContain("<s>s</s>");
    expect(html).toContain("<code");
    expect(html).toContain("color:#d44c47");
    expect(html).toContain("background-color:#fbf3db;color:#37352f");
    expect(html).not.toMatch(/class=|<style|var\(--/);
  });

  it("renders headings by level", () => {
    const { html, text } = render([
      block("heading", [t("One")], { level: 1 }),
      block("heading", [t("Three")], { level: 3 }),
    ]);
    expect(html).toMatch(/<h1[^>]*>One<\/h1>/);
    expect(html).toMatch(/<h3[^>]*>Three<\/h3>/);
    expect(text).toBe("# One\n### Three");
  });

  it("groups list items and numbers them", () => {
    const { html, text } = render([
      block("bulletListItem", [t("a")]),
      block("bulletListItem", [t("b")]),
      block("numberedListItem", [t("one")]),
      block("numberedListItem", [t("two")]),
    ]);
    expect(html.match(/<ul/g)).toHaveLength(1);
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(text).toBe("- a\n- b\n1. one\n2. two");
  });

  it("nests children: lists inside items, indented elsewhere", () => {
    const { html, text } = render([
      block("bulletListItem", [t("parent")], {}, [block("bulletListItem", [t("child")])]),
      block("paragraph", [t("p")], {}, [block("paragraph", [t("under")])]),
    ]);
    expect(html).toMatch(/<li[^>]*>parent<ul[^>]*><li[^>]*>child<\/li><\/ul><\/li>/);
    expect(html).toContain("margin-left:24px");
    expect(text).toBe("- parent\n  - child\np\n  under");
  });

  it("renders to-dos as ticked boxes", () => {
    const { html, text } = render([
      block("checkListItem", [t("done")], { checked: true }),
      block("checkListItem", [t("open")], { checked: false }),
    ]);
    expect(html).toContain("&#9745;");
    expect(html).toContain("&#9744;");
    expect(text).toBe("[x] done\n[ ] open");
  });

  it("renders toggles open", () => {
    const { html } = render([
      block("toggleListItem", [t("more")], {}, [block("paragraph", [t("hidden?")])]),
      block("toggleHeading", [t("Section")], { level: 2 }, [block("paragraph", [t("inside")])]),
    ]);
    expect(html).toContain("hidden?");
    expect(html).toContain("inside");
    expect(html).toMatch(/<h2/);
  });

  it("renders quotes, callouts, code and dividers", () => {
    const { html, text } = render([
      block("quote", [t("said")]),
      block("callout", [t("heads up")], { icon: "💡", color: "blue" }),
      block("codeBlock", [t("a <b>\nc")]),
      block("divider"),
    ]);
    expect(html).toMatch(/<blockquote[^>]*>said<\/blockquote>/);
    expect(html).toContain("background-color:#e7f3f8;color:#37352f");
    expect(html).toContain("💡");
    expect(html).toContain("a &lt;b&gt;\nc</pre>");
    expect(html).toContain("<hr");
    expect(text).toContain("> said");
    expect(text).toContain("💡 heads up");
    expect(text).toContain("    a <b>");
    expect(text).toContain("---");
  });

  it("renders tables, with header rows and cell objects", () => {
    const table = block(
      "table",
      {
        type: "tableContent",
        headerRows: 1,
        rows: [
          { cells: [[t("Name")], [t("Qty")]] },
          {
            cells: [
              { type: "tableCell", props: { backgroundColor: "red" }, content: [t("Pen")] },
              [t("2")],
            ],
          },
        ],
      },
      {},
    );
    const { html, text } = render([table]);
    expect(html).toMatch(/<th[^>]*>Name<\/th>/);
    expect(html).toMatch(/<td[^>]*background-color:#fdebec[^>]*>Pen<\/td>/);
    expect(text).toBe("| Name | Qty |\n| Pen | 2 |");
  });

  it("renders columns as a two-cell table", () => {
    const { html } = render([
      block("columnList", undefined, {}, [
        block("column", undefined, {}, [block("paragraph", [t("left")])]),
        block("column", undefined, {}, [block("paragraph", [t("right")])]),
      ]),
    ]);
    expect(html.match(/<td /g)).toHaveLength(2);
    expect(html).toContain("left");
    expect(html).toContain("right");
  });

  it("allows https, data and cid images and rejects the rest", () => {
    const ok = render([block("image", undefined, { url: "https://x.test/a.png", caption: "Cap" })]);
    expect(ok.html).toContain('src="https://x.test/a.png"');
    expect(ok.html).toContain("Cap");
    expect(render([block("image", undefined, { url: "cid:logo" })]).html).toContain(
      'src="cid:logo"',
    );
    expect(
      render([block("image", undefined, { url: "data:image/png;base64,AAAA" })]).html,
    ).toContain("data:image/png;base64,AAAA");
    for (const url of [
      "http://x.test/a.png",
      "javascript:alert(1)",
      "data:text/html;base64,AAAA",
      "//x.test/a.png",
    ])
      expect(render([block("image", undefined, { url })]).html).not.toContain("<img");
  });

  it("resolves relative uploads against the origin", () => {
    const { html } = render([block("image", undefined, { url: "/api/files/1/raw" })], {
      origin: "https://easel.test/",
    });
    expect(html).toContain('src="https://easel.test/api/files/1/raw"');
    expect(render([block("image", undefined, { url: "/api/files/1/raw" })]).html).not.toContain(
      "<img",
    );
  });

  it("turns files, bookmarks and embeds into links", () => {
    const { html, text } = render([
      block("file", undefined, { url: "https://x.test/f.pdf", name: "Brief.pdf" }),
      block("bookmark", undefined, { url: "https://x.test/", title: "Site" }),
    ]);
    expect(html).toContain('<a href="https://x.test/f.pdf"');
    expect(html).toContain(">Brief.pdf</a>");
    expect(text).toContain("Brief.pdf (https://x.test/f.pdf)");
  });

  it("renders links, with the address kept in plain text", () => {
    const link = { type: "link", href: "https://x.test/p", content: [t("here")] };
    const { html, text } = render([block("paragraph", [t("see "), link])]);
    expect(html).toContain('<a href="https://x.test/p"');
    expect(text).toBe("see here (https://x.test/p)");
  });

  it("renders mentions as text", () => {
    const { html } = render([block("paragraph", [{ type: "mention", props: { name: "Ada" } }])]);
    expect(html).toContain("@Ada");
  });

  it("keeps empty paragraphs as spacing", () => {
    expect(render([block("paragraph", [])]).html).toContain("<br>");
  });
});

describe("blocksToEmail: hostile input", () => {
  it("never emits javascript: or data: links", () => {
    for (const href of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " java\tscript:alert(1)",
      "data:text/html,<script>",
      "vbscript:x",
      "//evil.test",
    ]) {
      const { html, text } = render([
        block("paragraph", [{ type: "link", href, content: [t("click")] }]),
      ]);
      expect(html).not.toMatch(/<a /);
      expect(html).toContain("click");
      expect(text).toBe("click");
    }
  });

  it("escapes markup in text, attributes and callout icons", () => {
    const { html } = render([
      block("paragraph", [t("<script>alert(1)</script><img src=x onerror=alert(1)>")]),
      block("callout", [t("x")], { icon: '"><script>1</script>', color: "red" }),
      block("image", undefined, { url: 'https://x.test/a.png"onload="alert(1)', caption: '"><b>' }),
      block("paragraph", [
        { type: "link", href: 'https://x.test/"onmouseover="alert(1)', content: [t("l")] },
      ]),
    ]);
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/<img src=x/);
    expect(html).not.toMatch(/"\s*onerror=/);
    expect(html).not.toMatch(/"\s*onload=/);
    expect(html).not.toMatch(/"\s*onmouseover=/);
    expect(html).not.toContain("<b>");
  });

  it("ignores unknown colours and styles", () => {
    const { html } = render([
      block("paragraph", [t("x", { textColor: "red;background:url(javascript:1)" })], {
        textColor: "red;}</style>",
      }),
    ]);
    expect(html).not.toContain("url(");
    expect(html).not.toContain("</style>");
  });

  it("survives junk", () => {
    expect(() =>
      render([null, 5, "x", {}, { type: "table", content: 3 }] as unknown[]),
    ).not.toThrow();
    expect(() => render(undefined as unknown as unknown[])).not.toThrow();
  });
});

describe("signature and quoted reply", () => {
  const body = [block("paragraph", [t("Thanks!")])];
  const signature = [block("paragraph", [t("Thomas")])];

  it("appends the signature under a gap and a delimiter in plain text", () => {
    const { html, text } = render(body, { signature });
    expect(html.indexOf("Thanks!")).toBeLessThan(html.indexOf("Thomas"));
    expect(text).toBe("Thanks!\n\n-- \nThomas");
  });

  it("skips an empty signature", () => {
    expect(render(body, { signature: [block("paragraph", [])] }).text).toBe("Thanks!");
  });

  it("quotes the original under its attribution, signature first", () => {
    const { html, text } = render(body, {
      signature,
      quoted: {
        html: "<p>Original</p>",
        text: "Original\n\nsecond",
        attribution: "On Mon, Ada wrote:",
      },
    });
    expect(html).toContain("On Mon, Ada wrote:");
    expect(html).toContain("<blockquote");
    expect(html).toContain("<p>Original</p>");
    expect(html.indexOf("Thomas")).toBeLessThan(html.indexOf("Original"));
    expect(text).toBe("Thanks!\n\n-- \nThomas\n\nOn Mon, Ada wrote:\n> Original\n>\n> second");
  });

  it("escapes the attribution", () => {
    const { html } = render(body, {
      quoted: { html: "", text: "", attribution: "<script>x</script>" },
    });
    expect(html).not.toContain("<script");
  });
});

describe("helpers", () => {
  it("blocksPlainText is one line per block with no markup", () => {
    expect(
      blocksPlainText([
        block("heading", [t("Hi")], { level: 1 }),
        block("bulletListItem", [t("a")], {}, [block("paragraph", [t("b")])]),
      ]),
    ).toBe("Hi\na\nb");
  });

  it("isEmptyBlocks", () => {
    expect(isEmptyBlocks([])).toBe(true);
    expect(isEmptyBlocks(undefined)).toBe(true);
    expect(isEmptyBlocks([block("paragraph", [])])).toBe(true);
    expect(isEmptyBlocks([block("paragraph", [t("  ")]), block("divider")])).toBe(true);
    expect(isEmptyBlocks([block("paragraph", [t("hi")])])).toBe(false);
    expect(isEmptyBlocks([block("image", undefined, { url: "https://x.test/a.png" })])).toBe(false);
    expect(isEmptyBlocks([block("paragraph", [], {}, [block("paragraph", [t("x")])])])).toBe(false);
  });

  it("blocksFromPlainText makes a block per line and links addresses", () => {
    const blocks = blocksFromPlainText("one\n\nsee https://x.test/a.") as any[];
    expect(blocks).toHaveLength(3);
    expect(blocks[1].content).toEqual([]);
    expect(blocks[2].content[1]).toMatchObject({ type: "link", href: "https://x.test/a" });
  });

  it("blocksFromHtmlQuote puts a header over quoted lines", () => {
    const blocks = blocksFromHtmlQuote({ html: "<p>Hello&nbsp;there</p><p>Bye</p>", text: null }, [
      "---------- Forwarded message ---------",
      "From: Ada",
    ]) as any[];
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph", "quote", "quote"]);
    expect(blocks[2].content[0].text).toBe("Hello there");
  });

  it("htmlToPlainText drops scripts and decodes entities", () => {
    expect(htmlToPlainText("<style>x{}</style><p>a &amp; b &#33;</p><script>1</script>")).toBe(
      "a & b !",
    );
  });

  it("safeUrl", () => {
    expect(safeUrl("mailto:a@b.test")).toBe("mailto:a@b.test");
    expect(safeUrl("/x", "https://o.test")).toBe("https://o.test/x");
    expect(safeUrl("/x")).toBe("");
  });
});
