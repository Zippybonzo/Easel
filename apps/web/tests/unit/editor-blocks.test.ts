import {
  actionProblem,
  parseButtonActions,
  presetValues,
  safeOpenUrl,
  serialiseButtonActions,
} from "@/editor/button-actions";
import { commentBodyToInline, inlineToCommentBlocks } from "@/editor/comment-body";
import {
  EMBED_SANDBOX,
  embedSource,
  internalPageId,
  matchesProvider,
  providerOf,
  singlePastedUrl,
} from "@/editor/embed-url";
import { SINGLE_TILDE_STRIKE } from "@/editor/markdown-shortcuts";
import {
  dateSuggestions,
  formatMentionDate,
  isoDay,
  parseNaturalDate,
  reminderAt,
} from "@/editor/natural-date";
import { easelSchemaWithColumns } from "@/editor/schema";
import {
  parseSyncedClipboard,
  syncedClipboardHtml,
  syncedPlacesLabel,
  withoutIds,
} from "@/editor/synced";
import {
  EASEL_BLOCK_SCHEMA,
  describeSchema,
  mentionText,
  normaliseBlocks,
} from "@/lib/block-schema";
import { inlineToMarkdown, inlineToPlain } from "@/lib/rich-text";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { blocksToHtml, inlineToHtml, safeHref } from "@/server/export/html";
import { blocksToMarkdown } from "@/server/export/markdown";
import { applySyncedSources, collectSyncedRefs } from "@/server/export/synced";
import { describe, expect, it } from "vitest";

const wednesday = new Date(2026, 8, 30, 15, 0);

describe("natural date parsing", () => {
  it("understands relative words", () => {
    expect(isoDay(parseNaturalDate("today", wednesday)!)).toBe("2026-09-30");
    expect(isoDay(parseNaturalDate("Tomorrow", wednesday)!)).toBe("2026-10-01");
    expect(isoDay(parseNaturalDate("yesterday", wednesday)!)).toBe("2026-09-29");
    expect(isoDay(parseNaturalDate("in 3 days", wednesday)!)).toBe("2026-10-03");
    expect(isoDay(parseNaturalDate("in 2 weeks", wednesday)!)).toBe("2026-10-14");
    expect(isoDay(parseNaturalDate("in 1 month", wednesday)!)).toBe("2026-10-30");
    expect(isoDay(parseNaturalDate("2 days ago", wednesday)!)).toBe("2026-09-28");
  });

  it("resolves weekdays like Notion", () => {
    expect(isoDay(parseNaturalDate("friday", wednesday)!)).toBe("2026-10-02");
    expect(isoDay(parseNaturalDate("wednesday", wednesday)!)).toBe("2026-10-07");
    expect(isoDay(parseNaturalDate("this wednesday", wednesday)!)).toBe("2026-09-30");
    expect(isoDay(parseNaturalDate("next monday", wednesday)!)).toBe("2026-10-05");
    expect(isoDay(parseNaturalDate("next friday", wednesday)!)).toBe("2026-10-09");
    expect(isoDay(parseNaturalDate("last monday", wednesday)!)).toBe("2026-09-28");
    expect(isoDay(parseNaturalDate("next week", wednesday)!)).toBe("2026-10-05");
  });

  it("parses absolute dates, rolling year-less dates forward", () => {
    expect(isoDay(parseNaturalDate("2026-12-25", wednesday)!)).toBe("2026-12-25");
    expect(isoDay(parseNaturalDate("25/12/2026", wednesday)!)).toBe("2026-12-25");
    expect(isoDay(parseNaturalDate("oct 3", wednesday)!)).toBe("2026-10-03");
    expect(isoDay(parseNaturalDate("3rd October", wednesday)!)).toBe("2026-10-03");
    expect(isoDay(parseNaturalDate("march 1", wednesday)!)).toBe("2027-03-01");
    expect(isoDay(parseNaturalDate("March 1 2025", wednesday)!)).toBe("2025-03-01");
  });

  it("rejects things that are not dates", () => {
    expect(parseNaturalDate("thomas", wednesday)).toBeNull();
    expect(parseNaturalDate("feb 30", wednesday)).toBeNull();
    expect(parseNaturalDate("", wednesday)).toBeNull();
    expect(parseNaturalDate("mo", wednesday)).toBeNull();
  });

  it("labels mention dates relative to today without a timezone shift", () => {
    expect(formatMentionDate("2026-09-30", wednesday)).toBe("Today");
    expect(formatMentionDate("2026-10-01", wednesday)).toBe("Tomorrow");
    expect(formatMentionDate("2026-09-29", wednesday)).toBe("Yesterday");
    expect(formatMentionDate("2026-12-25", wednesday)).toBe("Dec 25");
    expect(formatMentionDate("2027-01-02", wednesday)).toBe("Jan 2, 2027");
  });

  it("offers Today, Tomorrow and a reminder with an empty query", () => {
    const items = dateSuggestions("", wednesday);
    expect(items.map((i) => i.title)).toEqual(["Today", "Tomorrow", "Remind me tomorrow 9:00 AM"]);
    expect(items[2]!.reminder).toBe(reminderAt("2026-10-01"));
    expect(new Date(items[2]!.reminder).getHours()).toBe(9);
  });

  it("filters presets and adds parsed dates", () => {
    expect(dateSuggestions("tom", wednesday).map((i) => i.date)).toContain("2026-10-01");
    expect(dateSuggestions("next mon", wednesday)[0]!.date).toBe("2026-10-05");
    const parsed = dateSuggestions("oct 3", wednesday);
    expect(parsed[0]!.date).toBe("2026-10-03");
    expect(parsed[0]!.title).toBe("October 3, 2026");
    expect(dateSuggestions("zzz", wednesday)).toEqual([]);
  });

  it("builds reminders from 'remind me' queries", () => {
    const [plain] = dateSuggestions("remind me", wednesday);
    expect(plain!.date).toBe("2026-09-30");
    expect(new Date(plain!.reminder).getHours()).toBe(9);
    const [timed] = dateSuggestions("remind me friday at 3pm", wednesday);
    expect(timed!.date).toBe("2026-10-02");
    expect(new Date(timed!.reminder).getHours()).toBe(15);
    expect(timed!.title).toBe("Remind me friday 3:00 PM");
    expect(dateSuggestions("remind me gibberish", wednesday)).toEqual([]);
  });
});

describe("URL classification for paste and embeds", () => {
  it("accepts a single pasted http(s) URL only", () => {
    expect(singlePastedUrl(" https://example.com/a ")).toBe("https://example.com/a");
    expect(singlePastedUrl("see https://example.com")).toBeNull();
    expect(singlePastedUrl("javascript:alert(1)")).toBeNull();
    expect(singlePastedUrl("https://user:pw@example.com")).toBeNull();
    expect(singlePastedUrl("")).toBeNull();
  });

  it("recognises providers", () => {
    expect(providerOf("https://www.youtube.com/watch?v=abc")).toBe("youtube");
    expect(providerOf("https://youtu.be/abc")).toBe("youtube");
    expect(providerOf("https://vimeo.com/123")).toBe("vimeo");
    expect(providerOf("https://www.loom.com/share/xyz")).toBe("loom");
    expect(providerOf("https://www.figma.com/file/abc/Design")).toBe("figma");
    expect(providerOf("https://www.google.com/maps/place/Eiffel+Tower")).toBe("maps");
    expect(providerOf("https://codepen.io/me/pen/abc")).toBe("codepen");
    expect(providerOf("https://www.google.com/search?q=x")).toBeNull();
    expect(providerOf("https://example.com")).toBeNull();
    expect(matchesProvider("https://youtu.be/abc", "youtube")).toBe(true);
    expect(matchesProvider("https://vimeo.com/1", "youtube")).toBe(false);
    expect(matchesProvider("https://vimeo.com/1", "")).toBe(true);
  });

  it("builds provider embed sources and frames any other https site as is", () => {
    expect(embedSource("https://www.youtube.com/watch?v=abc")).toBe(
      "https://www.youtube.com/embed/abc",
    );
    expect(embedSource("https://vimeo.com/123")).toBe("https://player.vimeo.com/video/123");
    expect(embedSource("https://www.loom.com/share/xyz")).toBe("https://www.loom.com/embed/xyz");
    expect(embedSource("https://codepen.io/me/pen/abc")).toBe("https://codepen.io/me/embed/abc");
    expect(embedSource("https://www.figma.com/file/abc")).toContain("https://www.figma.com/embed?");
    expect(embedSource("https://example.com/page")).toBe("https://example.com/page");
    expect(providerOf("https://www.youtube.com.evil.com/embed/x")).toBeNull();
    expect(embedSource("http://www.youtube.com/embed/x")).toBe("https://www.youtube.com/embed/x");
    expect(embedSource("http://example.com/widget")).toBe("https://example.com/widget");
    expect(embedSource("javascript:alert(1)")).toBeNull();
    expect(embedSource("https://localhost/x")).toBeNull();
    expect(embedSource("https://www.youtube.com/watch?nothing=1")).toBeNull();
  });

  it("turns Google Maps links into keyless embeds", () => {
    expect(embedSource("https://www.google.com/maps/place/Eiffel+Tower/@48.85,2.29,17z")).toBe(
      "https://www.google.com/maps?q=Eiffel+Tower&z=17&output=embed",
    );
    expect(embedSource("https://maps.google.com/maps/@51.5,-0.12,12z")).toBe(
      "https://www.google.com/maps?q=51.5%2C-0.12&z=12&output=embed",
    );
    expect(embedSource("https://www.google.com/maps?q=London")).toBe(
      "https://www.google.com/maps?q=London&output=embed",
    );
    expect(embedSource("https://www.google.com/maps")).toBeNull();
  });

  it("survives malformed escapes in Google Maps place links", () => {
    expect(embedSource("https://www.google.com/maps/place/100%25+Pure%/@1,2,3z")).toBe(
      "https://www.google.com/maps?q=100%25+Pure%25&z=3&output=embed",
    );
    expect(() => embedSource("https://www.google.com/maps/place/%E0%A4%A/")).not.toThrow();
  });

  it("finds Easel page ids only on the same origin", () => {
    const id = "01J9ZZZZZZZZZZZZZZZZZZZZZZ";
    expect(internalPageId(`https://easel.test/${id}`, "https://easel.test")).toBe(id);
    expect(internalPageId(`https://easel.test/${id}#block-x`, "https://easel.test")).toBe(id);
    expect(internalPageId(`https://easel.test/w/acme/${id}`, "https://easel.test")).toBe(id);
    expect(internalPageId(`https://other.test/${id}`, "https://easel.test")).toBeNull();
    expect(internalPageId("https://easel.test/settings", "https://easel.test")).toBeNull();
  });
});

describe("button actions", () => {
  it("round-trips and drops unknown actions", () => {
    const raw = JSON.stringify([
      { type: "insert_blocks", markdown: "- [ ] Task" },
      { type: "add_page", databaseId: "D1", inputs: { p1: "Done", p2: 3 } },
      { type: "open_url", url: "example.com" },
      { type: "nope" },
      "junk",
    ]);
    const actions = parseButtonActions(raw);
    expect(actions.map((a) => a.type)).toEqual(["insert_blocks", "add_page", "open_url"]);
    expect((actions[1] as any).inputs).toEqual({ p1: "Done", p2: "3" });
    expect(parseButtonActions(serialiseButtonActions(actions))).toEqual(actions);
    expect(parseButtonActions("not json")).toEqual([]);
    expect(parseButtonActions("{}")).toEqual([]);
  });

  it("keeps legacy block lists", () => {
    const [action] = parseButtonActions([
      { type: "insert_blocks", blocks: [{ type: "paragraph" }] },
    ]);
    expect(actionProblem(action!)).toBeNull();
  });

  it("validates each action", () => {
    expect(actionProblem({ type: "insert_blocks", markdown: " " })).toBe("Add content to insert");
    expect(actionProblem({ type: "add_page", databaseId: "" })).toBe("Choose a database");
    expect(actionProblem({ type: "open_page", pageId: "" })).toBe("Choose a page");
    expect(actionProblem({ type: "open_url", url: "javascript:alert(1)" })).not.toBeNull();
    expect(actionProblem({ type: "open_url", url: "example.com/x" })).toBeNull();
  });

  it("only opens http(s) links", () => {
    expect(safeOpenUrl("example.com")).toBe("https://example.com/");
    expect(safeOpenUrl("http://a.test/x")).toBe("http://a.test/x");
    expect(safeOpenUrl("javascript:alert(1)")).toBeNull();
    expect(safeOpenUrl("data:text/html,hi")).toBeNull();
    expect(safeOpenUrl("")).toBeNull();
  });

  it("turns preset inputs into typed property values", () => {
    const properties = [
      { id: "t", name: "Name", type: "title" },
      { id: "s", name: "Status", type: "status", options: [{ id: "o1", name: "Done" }] },
      {
        id: "m",
        name: "Tags",
        type: "multi_select",
        options: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      },
      { id: "n", name: "Points", type: "number" },
      { id: "c", name: "Done", type: "checkbox" },
      { id: "d", name: "Due", type: "date" },
      { id: "f", name: "Formula", type: "formula" },
    ];
    const values = presetValues(
      {
        t: "Stand-up",
        s: "done",
        m: "a, B, zzz",
        n: "5",
        c: "true",
        d: "tomorrow",
        f: "x",
        x: "y",
      },
      properties,
      wednesday,
    );
    expect(values).toEqual({
      t: [{ type: "text", text: "Stand-up", styles: {} }],
      s: "o1",
      m: ["a", "b"],
      n: 5,
      c: true,
      d: { start: "2026-10-01T00:00:00.000Z", hasTime: false },
    });
    expect(presetValues({ s: "missing" }, properties, wednesday)).toEqual({});
  });
});

describe("synced blocks", () => {
  it("round-trips a copy-and-sync clipboard marker", () => {
    const html = syncedClipboardHtml({ pageId: "01PAGE", blockId: "b-1" }, "<Synced>");
    expect(html).not.toContain("<Synced>");
    expect(parseSyncedClipboard(`<meta charset="utf-8">${html}`)).toEqual({
      pageId: "01PAGE",
      blockId: "b-1",
    });
    expect(parseSyncedClipboard("<div>plain</div>")).toBeNull();
    expect(parseSyncedClipboard('<div data-easel-synced="a b:c"></div>')).toBeNull();
  });

  it("strips ids recursively when unsyncing", () => {
    const out = withoutIds([
      { id: "a", type: "paragraph", children: [{ id: "b", type: "paragraph", children: [] }] },
    ]);
    expect(out).toEqual([{ type: "paragraph", children: [{ type: "paragraph", children: [] }] }]);
  });

  it("labels how many places are editing", () => {
    expect(syncedPlacesLabel(1)).toBe("Synced block");
    expect(syncedPlacesLabel(3)).toBe("Editing in 3 places");
  });

  it("substitutes source content into copies for export", () => {
    const blocks = [
      { id: "x", type: "paragraph", content: [], children: [] },
      {
        id: "c",
        type: "syncedBlock",
        props: { sourcePageId: "P", sourceBlockId: "S" },
        children: [],
      },
      {
        id: "col",
        type: "columnList",
        children: [
          {
            id: "k",
            type: "syncedBlock",
            props: { sourcePageId: "Q", sourceBlockId: "T" },
            children: [],
          },
        ],
      },
    ];
    expect(collectSyncedRefs(blocks)).toEqual([
      { pageId: "P", blockId: "S" },
      { pageId: "Q", blockId: "T" },
    ]);
    const source = [
      { id: "s1", type: "paragraph", content: [{ type: "text", text: "Shared", styles: {} }] },
    ];
    const resolved = applySyncedSources(blocks, new Map([["P:S", source]]));
    expect(resolved[1]!.children).toEqual(source);
    expect(resolved[2]!.children![0]!.children).toEqual([]);
    expect(blocksToMarkdown(resolved)).toContain("Shared");
    expect(blocksToHtml(resolved)).toContain('<div class="synced-block"><p>Shared</p></div>');
  });
});

describe("comment bodies", () => {
  it("flattens BlockNote composer documents into inline runs", () => {
    const body = [
      {
        id: "1",
        type: "paragraph",
        content: [{ type: "text", text: "Hello", styles: {} }],
        children: [],
      },
      {
        id: "2",
        type: "paragraph",
        content: [
          { type: "link", href: "https://x.test", content: [{ type: "text", text: "link" }] },
        ],
        children: [],
      },
      { id: "3", type: "paragraph", content: [], children: [] },
    ];
    expect(commentBodyToInline(body)).toEqual([
      { type: "text", text: "Hello", styles: {} },
      { type: "text", text: "\n", styles: {} },
      { type: "text", text: "link", styles: {} },
    ]);
  });

  it("leaves inline bodies alone and wraps them for BlockNote", () => {
    const inline = [
      { type: "text", text: "Hi ", styles: {} },
      { type: "mention", props: { kind: "user", id: "u", label: "Ada" } },
    ];
    expect(commentBodyToInline(inline)).toBe(inline);
    expect(inlineToCommentBlocks(inline)).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hi ", styles: {} },
          { type: "text", text: "@Ada", styles: {} },
        ],
      },
    ]);
  });
});

describe("markdown shortcuts", () => {
  it("matches single-tilde strike but not double tildes or spaced tildes", () => {
    expect(SINGLE_TILDE_STRIKE.exec("say ~gone~")?.[1]).toBe("gone");
    expect(SINGLE_TILDE_STRIKE.exec("~a b~")?.[1]).toBe("a b");
    expect(SINGLE_TILDE_STRIKE.exec("~~gone~")).toBeNull();
    expect(SINGLE_TILDE_STRIKE.exec("~ gone~")).toBeNull();
    expect(SINGLE_TILDE_STRIKE.exec("a~b~")).toBeNull();
  });
});

describe("block schema additions", () => {
  const live = describeSchema(easelSchemaWithColumns as any);

  it("stays in lockstep with the editor", () => {
    expect(EASEL_BLOCK_SCHEMA).toEqual(live);
    expect(live.blocks.embed!.props.provider).toEqual({ type: "string", default: "" });
    expect(live.inline.mention!.props.kind!.values).toEqual([
      "user",
      "page",
      "date",
      "link",
      "agent",
    ]);
    expect(live.inline.mention!.props.url).toEqual({ type: "string", default: "" });
    expect(live.blocks.button!.props.label!.default).toBe("New button");
  });

  it("keeps new props through normalisation and the Yjs document", () => {
    const blocks = normaliseBlocks(
      [
        { id: "e", type: "embed", props: { url: "https://youtu.be/x", provider: "youtube" } },
        {
          id: "p",
          type: "paragraph",
          content: [
            {
              type: "mention",
              props: { kind: "date", date: "2026-10-01", reminder: "2026-10-01T08:00:00.000Z" },
            },
            { type: "mention", props: { kind: "link", url: "https://a.test", label: "A" } },
          ],
        },
        {
          id: "b",
          type: "button",
          props: { label: "Go", actions: '[{"type":"open_url","url":"a.test"}]' },
        },
        {
          id: "s",
          type: "syncedBlock",
          props: { sourcePageId: "P", sourceBlockId: "S" },
        },
        {
          id: "l",
          type: "linkedDatabase",
          props: { databaseId: "D", viewId: "V", title: "Tasks" },
        },
      ],
      EASEL_BLOCK_SCHEMA,
    );
    const round = yDocToBlocks(blocksToYDoc(blocks));
    const byId = new Map(round.map((b) => [b.id, b]));
    expect(byId.get("e")!.props.provider).toBe("youtube");
    const mentions = (byId.get("p")!.content as any[]).filter((n) => n.type === "mention");
    expect(mentions[0].props.reminder).toBe("2026-10-01T08:00:00.000Z");
    expect(mentions[1].props).toMatchObject({ kind: "link", url: "https://a.test", label: "A" });
    expect(byId.get("b")!.props.actions).toBe('[{"type":"open_url","url":"a.test"}]');
    expect(byId.get("s")!.props).toMatchObject({ sourcePageId: "P", sourceBlockId: "S" });
    expect(byId.get("l")!.props).toMatchObject({ databaseId: "D", viewId: "V" });
  });
});

describe("exports", () => {
  it("renders mentions readably in every format", () => {
    const date = { type: "mention", props: { kind: "date", date: "2026-10-01", label: "" } };
    const page = { type: "mention", props: { kind: "page", id: "P1", label: "Roadmap" } };
    const link = { type: "mention", props: { kind: "link", url: "https://a.test/x", label: "A" } };
    const user = { type: "mention", props: { kind: "user", id: "u", label: "Ada" } };
    expect(mentionText(date.props)).toBe("@October 1, 2026");
    expect(inlineToPlain([date, " ", user])).toBe("@October 1, 2026 @Ada");
    expect(inlineToMarkdown([page, " ", link])).toBe("[Roadmap](/P1) [A](https://a.test/x)");
    expect(inlineToHtml([page])).toBe('<a class="mention mention-page" href="/P1">Roadmap</a>');
    expect(inlineToHtml([date])).toBe('<span class="mention mention-date">@October 1, 2026</span>');
  });

  it("never exports script URLs as links", () => {
    expect(safeHref("javascript:alert(1)")).toBe("");
    expect(safeHref("/P1")).toBe("/P1");
    expect(
      inlineToHtml([
        { type: "link", href: "javascript:x", content: [{ type: "text", text: "x" }] },
      ]),
    ).toBe('<a href="" rel="noopener noreferrer">x</a>');
    expect(blocksToHtml([{ id: "b", type: "bookmark", props: { url: "javascript:x" } }])).toContain(
      'href=""',
    );
  });

  it("exports embeds as sandboxed iframes, or links when they cannot be framed", () => {
    const html = blocksToHtml([
      { id: "e", type: "embed", props: { url: "https://youtu.be/abc", height: 300 } },
      { id: "f", type: "embed", props: { url: "https://example.com/x", caption: "A widget" } },
      { id: "g", type: "embed", props: { url: "https://gist.github.com/me/0123abcd" } },
    ]);
    expect(html).toContain('<iframe src="https://www.youtube.com/embed/abc" title="YouTube"');
    expect(html).toContain(`sandbox="${EMBED_SANDBOX}"`);
    expect(html).toContain('<iframe src="https://example.com/x"');
    expect(html).toContain('<figcaption><a href="https://example.com/x">A widget</a></figcaption>');
    expect(html).toContain(
      '<p><a href="https://gist.github.com/me/0123abcd">https://gist.github.com/me/0123abcd</a></p>',
    );
    const md = blocksToMarkdown([
      { id: "e", type: "embed", props: { url: "https://youtu.be/abc" } },
      { id: "l", type: "linkedDatabase", props: { databaseId: "D", title: "Tasks" } },
      { id: "b", type: "button", props: { label: "Start" } },
    ]);
    expect(md).toBe("[YouTube](https://youtu.be/abc)\n\n[Tasks](/D)\n\n**[Start]**");
  });

  it("exports table header rows, header columns and cell colours", () => {
    const cell = (text: string, props: Record<string, unknown> = {}) => ({
      type: "tableCell",
      content: [{ type: "text", text, styles: {} }],
      props: { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", ...props },
    });
    const html = blocksToHtml([
      {
        id: "t",
        type: "table",
        content: {
          type: "tableContent",
          headerCols: 1,
          rows: [
            { cells: [cell("H1"), cell("H2")] },
            { cells: [cell("r"), cell("v", { backgroundColor: "yellow" })] },
          ],
        },
      },
    ]);
    expect(html).toBe(
      '<table><thead><tr><th>H1</th><th>H2</th></tr></thead><tbody><tr><th>r</th><td class="bg-yellow">v</td></tr></tbody></table>',
    );
  });
});
