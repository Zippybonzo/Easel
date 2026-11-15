import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const { parseMarkdown, renderInline, safeHref } = await import("@/ui/ai/markdown");
const { formatContext, formatTokenPrice, formatTokens, toModelRef } = await import("@/ai/models");
const { summariseSelection, priceRangeLine } = await import("@/ui/admin/ai/catalog-logic");
const { remainderOf } = await import("@/ui/app/settings/ai/usage-logic");
const { emptyTurn, foldEvent, webUrl } = await import("@/ui/ai/agent/parts");

const html = (text: string, options = {}) =>
  renderToStaticMarkup(createElement("div", null, ...renderInline(text, options)));

describe("the markdown renderer's links", () => {
  it("only lets http, https, mailto and in-app paths become a href", () => {
    expect(safeHref("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHref("mailto:a@example.com")).toBe("mailto:a@example.com");
    expect(safeHref("/page/abc")).toBe("/page/abc");
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "\u0001javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "vbscript:x",
      "//evil.example",
      "/\\evil.example",
      "file:///etc/passwd",
      "example.com",
    ])
      expect(safeHref(bad), bad).toBeNull();
  });

  it("shows an unsafe link as its label and never as an anchor", () => {
    const out = html("[click](javascript:alert(1)) and [x](//evil.example)");
    expect(out).not.toContain("<a");
    expect(out).toContain("click");
  });

  it("opens outside links in a new tab without a referrer or opener", () => {
    expect(html("[a](https://example.com)")).toContain('rel="noreferrer noopener"');
    expect(html("[a](https://example.com)")).toContain('target="_blank"');
    expect(html("[a](/in/app)")).not.toContain("target=");
  });

  it("never renders an image or raw HTML", () => {
    const out = html('![alt](https://example.com/x.png) <img src=x onerror="alert(1)"><b>hi</b>');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;img");
  });

  it("does not nest a link or a source chip inside a link", () => {
    const cite = () => ({ title: "Source", href: "https://example.com" });
    const out = html("[see https://example.com/x](https://example.org)", { onCite: cite });
    expect(out.match(/<a /g)).toHaveLength(1);
  });

  it("checks a source's address like any other link", () => {
    const out = html("Claim [1].", {
      onCite: () => ({ title: "Bad", href: "javascript:alert(1)" }),
      onCiteClick: () => {},
    });
    expect(out).not.toContain("javascript:");
    // Without a safe address or a click handler the chip is plain, not a dead link to "#".
    const plain = html("Claim [1].", { onCite: () => ({ title: "Bad", href: "javascript:x" }) });
    expect(plain).not.toContain("<a");
    expect(plain).toContain("ai-cite");
  });

  it("leaves a citation number alone when there is no such source", () => {
    expect(html("See [7].", { onCite: () => null })).toContain("[7]");
  });
});

describe("citation sources", () => {
  it("keep only ordinary web links", () => {
    expect(webUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(webUrl("http://example.com")).toBe("http://example.com/");
    expect(webUrl("javascript:alert(1)")).toBeNull();
    expect(webUrl("data:text/html,<script>")).toBeNull();
    expect(webUrl("https:\\\\evil.example")).toBeNull();
    expect(webUrl("/relative")).toBeNull();
    expect(webUrl(42)).toBeNull();
  });

  it("drop an unsafe address when a source is folded into a turn, keeping its title", () => {
    const turn = foldEvent(emptyTurn(), {
      t: "cite",
      n: 1,
      url: "javascript:alert(1)",
      title: "Looks harmless",
    });
    expect(turn.cites[0]).toMatchObject({ n: 1, title: "Looks harmless" });
    expect(turn.cites[0]?.url).toBeUndefined();
  });
});

describe("the markdown parser, while text is still arriving", () => {
  it("keeps a trailing # that belongs to the heading", () => {
    expect(parseMarkdown("# Learn C#")[0]).toMatchObject({ type: "h", text: "Learn C#" });
    expect(parseMarkdown("## Closed ##")[0]).toMatchObject({ type: "h", text: "Closed" });
  });

  it("does not end a code block at a line that merely starts with a fence", () => {
    const [block] = parseMarkdown("```md\n```js\nnot the end\n```\nafter");
    expect(block).toMatchObject({ type: "code", text: "```js\nnot the end" });
  });

  it("treats an unfinished code block as code", () => {
    expect(parseMarkdown("```ts\nconst a = 1")[0]).toMatchObject({
      type: "code",
      text: "const a = 1",
    });
  });

  it("needs a divider with the same number of cells to make a table", () => {
    expect(parseMarkdown("a | b\n---\nnext")[0]?.type).toBe("p");
    expect(parseMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")[0]).toMatchObject({
      type: "table",
      head: ["a", "b"],
      rows: [["1", "2"]],
    });
  });

  it("starts a table at once while its divider is still arriving", () => {
    expect(parseMarkdown("| a | b | c |\n|---|")[0]?.type).toBe("table");
  });

  it("finds a table that follows a sentence with no blank line", () => {
    const blocks = parseMarkdown("Here it is:\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(blocks.map((b) => b.type)).toEqual(["p", "table"]);
  });
});

describe("model and price words", () => {
  it("never prints a real price as zero", () => {
    expect(formatTokenPrice(0.00001)).toBe("<$0.0001");
    expect(formatTokenPrice(0)).toBe("Free");
    expect(formatTokenPrice(0.15)).toBe("$0.15");
  });

  it("does not round up into a thousand of the next unit", () => {
    expect(formatContext(999_600)).toBe("1M");
    expect(formatTokens(999_700)).toBe("1.0M");
    expect(formatTokens(999_600_000)).toBe("999.6M");
  });
});

const ref = (over: Record<string, unknown> = {}) =>
  toModelRef({
    id: "acme/a",
    name: "A",
    provider: "acme",
    providerName: "Acme",
    contextLength: 1000,
    maxOutput: null,
    promptPrice: 1,
    completionPrice: 2,
    imagePrice: null,
    free: false,
    tools: true,
    vision: false,
    reasoning: false,
    structured: false,
    imageOut: false,
    ...over,
  } as any);

describe("selection summary", () => {
  it("ranges over the priced models and ignores a snapshot with no price", () => {
    const retired = { id: "gone/x", name: "x", free: false } as any;
    const s = summariseSelection([ref(), ref({ id: "acme/b", promptPrice: 3 }), retired]);
    expect(s).toMatchObject({ count: 3, minIn: 1, maxIn: 3, minOut: 2, maxOut: 2 });
    expect(priceRangeLine(s)).not.toContain("NaN");
  });

  it("counts every tool-capable model as able to run agents, as the server does", () => {
    expect(summariseSelection([ref({ imageOut: true, tools: true })]).tools).toBe(1);
  });
});

describe("usage breakdown remainder", () => {
  const t = (requests: number, costMicros: number) => ({
    requests,
    promptTokens: requests * 10,
    completionTokens: requests,
    cachedTokens: 0,
    costMicros,
  });

  it("is what the rows leave out of the total", () => {
    expect(remainderOf([t(2, 500), t(1, 100)], t(5, 1000))).toMatchObject({
      requests: 2,
      costMicros: 400,
    });
  });

  it("is null when the rows cover the total, and never negative", () => {
    expect(remainderOf([t(2, 500)], t(2, 500))).toBeNull();
    expect(remainderOf([t(3, 900)], t(2, 500))).toBeNull();
  });
});
