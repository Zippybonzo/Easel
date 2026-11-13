import type { PropertyDTO, RowDTO } from "@/database/types";
import {
  clipboardMatrix,
  parseHTMLTable,
  parseTSV,
  serialiseHTML,
  serialiseTSV,
} from "@/database/views/table/clipboard";
import {
  inRange,
  moveKeyOf,
  movePos,
  rangeOf,
  tileMatrix,
  toggleRowSelection,
} from "@/database/views/table/grid";
import { buildItems, buildSections, frozenCount, itemSizes } from "@/database/views/table/layout";
import {
  cellToText,
  chunkBulk,
  copyMatrix,
  flattenCells,
  inverseOf,
  parseCellText,
  parseDateText,
  planClear,
  planPaste,
} from "@/database/views/table/paste";
import {
  columnWindow,
  indexAt,
  prefixOffsets,
  scrollToReveal,
  stickyLefts,
  visibleSpan,
} from "@/database/views/table/virtual";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { POST: bulk } = await import("@app/api/databases/[databaseId]/rows/bulk/route");

const prop = (id: string, type: PropertyDTO["type"], extra: Partial<PropertyDTO> = {}) =>
  ({
    id,
    databaseId: "db",
    name: id,
    type,
    config: {},
    sortIndex: 0,
    hiddenByDefault: false,
    ...extra,
  }) as PropertyDTO;

const row = (id: string, values: Record<string, unknown> = {}, title = id): RowDTO => ({
  id,
  title,
  sortIndex: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  archived: false,
  values,
});

const ctx = {
  members: [
    { id: "u1", name: "Ada Lovelace", username: "ada" },
    { id: "u2", name: "Grace Hopper", username: "grace" },
  ],
  timezone: "UTC",
};

describe("range maths", () => {
  it("normalises ranges and tests membership", () => {
    const range = rangeOf({ r: 4, c: 1 }, { r: 2, c: 3 });
    expect(range).toEqual({ r0: 2, r1: 4, c0: 1, c1: 3 });
    expect(inRange(range, 3, 2)).toBe(true);
    expect(inRange(range, 5, 2)).toBe(false);
    expect(inRange(null, 0, 0)).toBe(false);
  });

  it("moves with arrows, clamps at edges and jumps", () => {
    expect(movePos({ r: 0, c: 0 }, "ArrowUp", 5, 3)).toEqual({ r: 0, c: 0 });
    expect(movePos({ r: 1, c: 1 }, "ArrowDown", 5, 3)).toEqual({ r: 2, c: 1 });
    expect(movePos({ r: 1, c: 2 }, "ArrowRight", 5, 3)).toEqual({ r: 1, c: 2 });
    expect(movePos({ r: 1, c: 1 }, "ArrowDown", 5, 3, { jump: true })).toEqual({ r: 4, c: 1 });
    expect(movePos({ r: 1, c: 1 }, "ArrowLeft", 5, 3, { jump: true })).toEqual({ r: 1, c: 0 });
    expect(movePos({ r: 9, c: 9 }, "Enter", 5, 3)).toEqual({ r: 4, c: 2 });
  });

  it("wraps Tab and Shift+Tab across rows", () => {
    expect(movePos({ r: 0, c: 2 }, "Tab", 3, 3)).toEqual({ r: 1, c: 0 });
    expect(movePos({ r: 2, c: 2 }, "Tab", 3, 3)).toEqual({ r: 2, c: 2 });
    expect(movePos({ r: 1, c: 0 }, "ShiftTab", 3, 3)).toEqual({ r: 0, c: 2 });
    expect(movePos({ r: 0, c: 0 }, "ShiftTab", 3, 3)).toEqual({ r: 0, c: 0 });
  });

  it("maps keyboard events to moves", () => {
    expect(moveKeyOf({ key: "Tab", shiftKey: true })).toBe("ShiftTab");
    expect(moveKeyOf({ key: "Enter", shiftKey: false })).toBe("Enter");
    expect(moveKeyOf({ key: "a", shiftKey: false })).toBeNull();
  });

  it("selects row ranges with shift and toggles single rows", () => {
    const order = ["a", "b", "c", "d", "e"];
    let selected = toggleRowSelection(order, new Set(), "b", null, false);
    expect([...selected]).toEqual(["b"]);
    selected = toggleRowSelection(order, selected, "d", "b", true);
    expect([...selected].sort()).toEqual(["b", "c", "d"]);
    selected = toggleRowSelection(order, selected, "d", "b", true);
    expect([...selected]).toEqual([]);
    selected = toggleRowSelection(order, new Set(["a"]), "a", "a", false);
    expect(selected.size).toBe(0);
  });

  it("tiles a copied block across a larger selection", () => {
    expect(tileMatrix([["x"]], { r0: 0, r1: 1, c0: 0, c1: 2 })).toEqual([
      ["x", "x", "x"],
      ["x", "x", "x"],
    ]);
    expect(tileMatrix([["a", "b"]], { r0: 0, r1: 1, c0: 0, c1: 3 })).toEqual([
      ["a", "b", "a", "b"],
      ["a", "b", "a", "b"],
    ]);
    expect(tileMatrix([["a", "b"]], { r0: 0, r1: 0, c0: 0, c1: 2 })).toEqual([["a", "b"]]);
    expect(tileMatrix([["a"]], null)).toEqual([["a"]]);
  });
});

describe("TSV and HTML", () => {
  it("parses Excel and Sheets TSV with quotes, CRLF and embedded newlines", () => {
    expect(parseTSV("a\tb\r\nc\td\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseTSV('"line 1\nline 2"\t"say ""hi"""\nx\t')).toEqual([
      ["line 1\nline 2", 'say "hi"'],
      ["x", ""],
    ]);
    expect(parseTSV('5" screen\tok')).toEqual([['5" screen', "ok"]]);
    expect(parseTSV("﻿solo")).toEqual([["solo"]]);
    expect(parseTSV("")).toEqual([]);
  });

  it("round-trips through serialiseTSV", () => {
    const matrix = [
      ["plain", "tab\there", 'quote"d'],
      ["multi\nline", "", "end"],
    ];
    expect(parseTSV(serialiseTSV(matrix))).toEqual(matrix);
  });

  it("serialises and parses an HTML table", () => {
    const html = serialiseHTML(
      [
        ["a & b", "<x>"],
        ["line\nbreak", ""],
      ],
      ["One", "Two"],
    );
    expect(html).toContain("<th>One</th>");
    expect(html).toContain("a &amp; b");
    expect(html).toContain("line<br>break");
    expect(parseHTMLTable(html)).toEqual([
      ["One", "Two"],
      ["a & b", "<x>"],
      ["line\nbreak", ""],
    ]);
  });

  it("reads Google Sheets style HTML with spans and entities", () => {
    const html =
      '<google-sheets-html-origin><table xmlns="http://www.w3.org/1999/xhtml"><tbody><tr><td style="x">Caf&eacute; &#8364;5</td><td colspan="2"><span>wide</span></td></tr></tbody></table>';
    expect(parseHTMLTable(html)).toEqual([["Caf&eacute; €5", "wide", ""]]);
    expect(parseHTMLTable("<p>no table</p>")).toBeNull();
  });

  it("prefers TSV text but falls back to HTML", () => {
    expect(clipboardMatrix({ text: "a\tb", html: "<table><tr><td>z</td></tr></table>" })).toEqual([
      ["a", "b"],
    ]);
    expect(
      clipboardMatrix({ text: "a b", html: "<table><tr><td>a</td><td>b</td></tr></table>" }),
    ).toEqual([["a", "b"]]);
    expect(clipboardMatrix({ text: "only" })).toEqual([["only"]]);
  });
});

describe("per-type parsing", () => {
  const status = prefix("select");
  function prefix(type: PropertyDTO["type"]) {
    return prop(type, type, {
      options: [
        { id: "o-todo", name: "To do", color: "gray", sortIndex: 1 },
        { id: "o-done", name: "Done", color: "green", sortIndex: 2 },
      ],
    });
  }

  it("parses selects, creating missing options by reference", () => {
    expect(parseCellText(status, " done ", ctx)).toEqual({ ok: true, value: "o-done" });
    expect(parseCellText(status, "Blocked", ctx)).toEqual({ ok: true, value: "new:Blocked" });
    expect(parseCellText(status, "", ctx)).toEqual({ ok: true, value: null });
    expect(parseCellText(prefix("multi_select"), "Done, Later; done", ctx)).toEqual({
      ok: true,
      value: ["o-done", "new:Later"],
    });
  });

  it("parses numbers, checkboxes, URLs and emails", () => {
    expect(parseCellText(prop("n", "number"), "£1,234.50", ctx)).toEqual({
      ok: true,
      value: 1234.5,
    });
    expect(parseCellText(prop("n", "number"), "12%", ctx)).toEqual({ ok: true, value: 0.12 });
    expect(parseCellText(prop("n", "number"), "abc", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop("c", "checkbox"), "TRUE", ctx)).toEqual({ ok: true, value: true });
    expect(parseCellText(prop("c", "checkbox"), "No", ctx)).toEqual({ ok: true, value: false });
    expect(parseCellText(prop("c", "checkbox"), "maybe", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop("u", "url"), "example.com/x", ctx)).toEqual({
      ok: true,
      value: "example.com/x",
    });
    expect(parseCellText(prop("u", "url"), "javascript:alert(1)", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop("e", "email"), "not an email", ctx)).toEqual({ ok: false });
  });

  it("parses people by name, username or @mention", () => {
    expect(parseCellText(prop("p", "person"), "ada lovelace, @grace", ctx)).toEqual({
      ok: true,
      value: ["u1", "u2"],
    });
    expect(
      parseCellText(prop("p", "person", { config: { limit: "single" } }), "grace, ada", ctx),
    ).toEqual({ ok: true, value: ["u2"] });
    expect(parseCellText(prop("p", "person"), "nobody", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop("p", "person"), "", ctx)).toEqual({ ok: true, value: [] });
  });

  it("parses dates in the common spreadsheet and Notion formats", () => {
    expect(parseDateText("2026-09-30")).toEqual({
      start: "2026-09-30T00:00:00.000Z",
      hasTime: false,
    });
    expect(parseDateText("30/09/2026")).toMatchObject({ start: "2026-09-30T00:00:00.000Z" });
    expect(parseDateText("September 30, 2026")).toMatchObject({
      start: "2026-09-30T00:00:00.000Z",
    });
    expect(parseDateText("Wed, 30 Sep 2026")).toMatchObject({ start: "2026-09-30T00:00:00.000Z" });
    expect(parseDateText("September 30, 2026 2:30 PM", "UTC")).toEqual({
      start: "2026-09-30T14:30:00.000Z",
      hasTime: true,
    });
    expect(parseDateText("30/09/2026 09:15", "Europe/London")).toEqual({
      start: "2026-09-30T08:15:00.000Z",
      hasTime: true,
    });
    expect(parseDateText("October 1, 2026 → October 3, 2026")).toEqual({
      start: "2026-10-01T00:00:00.000Z",
      end: "2026-10-03T00:00:00.000Z",
      hasTime: false,
    });
    expect(parseDateText("2026-09-30T10:00:00.000Z")).toEqual({
      start: "2026-09-30T10:00:00.000Z",
      hasTime: true,
    });
    expect(parseDateText("")).toBeNull();
    expect(parseDateText("soon")).toBeUndefined();
    expect(parseCellText(prop("d", "date"), "garbage", ctx)).toEqual({ ok: false });
  });

  it("round-trips cell text for copy and paste", () => {
    const date = prop("d", "date", { config: { dateFormat: "relative", timeFormat: "24" } });
    const value = { start: "2026-09-30T00:00:00.000Z", hasTime: false };
    const text = cellToText(date, value, ctx);
    expect(text).toBe("September 30, 2026");
    expect(parseCellText(date, text, ctx)).toEqual({ ok: true, value });
    const people = prop("p", "person");
    expect(cellToText(people, ["u1", "u2"], ctx)).toBe("Ada Lovelace, Grace Hopper");
    expect(parseCellText(people, "Ada Lovelace, Grace Hopper", ctx)).toEqual({
      ok: true,
      value: ["u1", "u2"],
    });
    expect(cellToText(prop("c", "checkbox"), true, ctx)).toBe("Yes");
    expect(cellToText(prop("n", "number", { config: { format: "percent" } }), 0.5, ctx)).toBe(
      "0.5",
    );
  });

  it("refuses computed and linked types", () => {
    expect(parseCellText(prop("f", "formula"), "1", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop("r", "relation"), "Page", ctx)).toEqual({ ok: false });
  });
});

describe("paste planning", () => {
  const properties = [prop("t", "title"), prop("n", "number"), prop("f", "formula")];

  it("maps a block onto existing rows and creates rows past the end", () => {
    const plan = planPaste({
      matrix: [
        ["A", "1", "x"],
        ["B", "oops"],
        ["C", "3"],
      ],
      anchor: { r: 1, c: 0 },
      rowIds: ["r0", "r1", "r2"],
      properties,
      ctx,
      newRowValues: { g: "grp" },
    });
    expect(plan.updates).toEqual([
      { pageId: "r1", values: { t: [{ type: "text", text: "A", styles: {} }], n: 1 } },
      { pageId: "r2", values: { t: [{ type: "text", text: "B", styles: {} }] } },
    ]);
    expect(plan.creates).toEqual([
      { g: "grp", t: [{ type: "text", text: "C", styles: {} }], n: 3 },
    ]);
    expect(plan.skipped).toBe(2);
    expect(plan.range).toEqual({ r0: 1, r1: 3, c0: 0, c1: 1 });
  });

  it("caps created rows and drops columns past the last property", () => {
    const matrix = Array.from({ length: 10 }, (_, i) => [String(i), "1", "a", "b"]);
    const plan = planPaste({
      matrix,
      anchor: { r: 0, c: 1 },
      rowIds: ["r0"],
      properties,
      ctx,
      maxNewRows: 3,
    });
    expect(plan.updates).toHaveLength(1);
    expect(plan.creates).toHaveLength(3);
    const blocked = planPaste({
      matrix,
      anchor: { r: 0, c: 1 },
      rowIds: ["r0"],
      properties,
      ctx,
      allowCreate: false,
    });
    expect(blocked.creates).toHaveLength(0);
  });

  it("fills a selection with a single copied value", () => {
    const plan = planPaste({
      matrix: [["7"]],
      anchor: { r: 0, c: 1 },
      selection: { r0: 0, r1: 2, c0: 1, c1: 1 },
      rowIds: ["a", "b", "c"],
      properties,
      ctx,
    });
    expect(plan.updates.map((u) => u.values.n)).toEqual([7, 7, 7]);
  });

  it("plans clears, copies and undo snapshots", () => {
    const rows = [row("a", { n: 1 }, "Alpha"), row("b", { n: 2 }, "Beta")];
    const clear = planClear({
      range: { r0: 0, r1: 1, c0: 0, c1: 2 },
      rowIds: ["a", "b"],
      properties,
    });
    expect(clear).toEqual([
      { pageId: "a", values: { t: [], n: null } },
      { pageId: "b", values: { t: [], n: null } },
    ]);
    expect(copyMatrix({ range: { r0: 0, r1: 1, c0: 0, c1: 1 }, rows, properties, ctx })).toEqual([
      ["Alpha", "1"],
      ["Beta", "2"],
    ]);
    const undo = inverseOf(clear, new Map(rows.map((r) => [r.id, r])));
    expect(undo[0]).toEqual({ pageId: "a", values: { t: null, n: 1 } });
  });

  it("chunks bulk writes by cell weight", () => {
    const cells = flattenCells([
      { pageId: "a", values: { x: 1, y: 2 } },
      { pageId: "b", values: { x: 3 } },
    ]);
    expect(cells).toEqual([
      { pageId: "a", propertyId: "x", value: 1 },
      { pageId: "a", propertyId: "y", value: 2 },
      { pageId: "b", propertyId: "x", value: 3 },
    ]);
    const chunks = chunkBulk(cells, [{ x: 1, y: 1 }, {}], 3);
    expect(chunks.map((c) => [c.cells.length, c.creates.length])).toEqual([
      [3, 0],
      [0, 2],
    ]);
    expect(chunkBulk([], [])).toEqual([]);
  });
});

describe("virtual windows", () => {
  it("finds rows by offset with binary search", () => {
    const offsets = prefixOffsets([33, 33, 42, 33]);
    expect([...offsets]).toEqual([0, 33, 66, 108, 141]);
    expect(indexAt(offsets, 0)).toBe(0);
    expect(indexAt(offsets, 65.9)).toBe(1);
    expect(indexAt(offsets, 66)).toBe(2);
    expect(indexAt(offsets, 10_000)).toBe(3);
  });

  it("computes the visible span with overscan and handles off-screen tables", () => {
    const offsets = prefixOffsets(new Array(5000).fill(33));
    expect(visibleSpan(offsets, 33 * 100, 33 * 100 + 660, 5)).toEqual({ start: 95, end: 125 });
    expect(visibleSpan(offsets, -500, -10, 5)).toEqual({ start: 0, end: 5 });
    expect(visibleSpan(offsets, 10_000_000, 10_000_100, 5)).toEqual({ start: 4995, end: 5000 });
    expect(visibleSpan(prefixOffsets([]), 0, 100, 5)).toEqual({ start: 0, end: 0 });
  });

  it("keeps all columns when there are few, windows them past the threshold", () => {
    expect(
      columnWindow({ widths: [100, 100], frozen: 1, scrollLeft: 0, viewport: 500 }),
    ).toMatchObject({ start: 1, end: 2, virtual: false });
    const widths = new Array(60).fill(100);
    const window = columnWindow({
      widths,
      frozen: 1,
      scrollLeft: 2000,
      viewport: 800,
      overscanPx: 0,
    });
    expect(window).toEqual({ start: 20, end: 28, before: 1900, after: 3200, virtual: true });
    const start = columnWindow({ widths, frozen: 2, scrollLeft: 0, viewport: 300, overscanPx: 0 });
    expect(start).toMatchObject({ start: 2, end: 3, before: 0 });
  });

  it("offsets sticky columns and scrolls cells into view", () => {
    expect(stickyLefts([280, 180, 120], 2, 64)).toEqual([64, 344]);
    expect(scrollToReveal({ start: 0, end: 33, viewStart: 100, viewEnd: 500 })).toBe(-100);
    expect(scrollToReveal({ start: 480, end: 513, viewStart: 100, viewEnd: 500 })).toBe(13);
    expect(scrollToReveal({ start: 200, end: 233, viewStart: 100, viewEnd: 500 })).toBe(0);
    expect(
      scrollToReveal({ start: 300, end: 400, viewStart: 0, viewEnd: 500, padStart: 344 }),
    ).toBe(-44);
  });

  it("flattens groups into items with section-local indices", () => {
    const groups = [
      { key: "a", label: "A", count: 2, rows: [row("1"), row("2")], nextCursor: "c" },
      { key: "b", label: "B", count: 1, rows: [row("3")] },
    ];
    const sections = buildSections([], groups, false);
    const items = buildItems({ sections, groups, collapsed: new Set(["b"]), canCreate: true });
    expect(items.map((i) => i.key)).toEqual(["group:a", "1", "2", "load:a", "new:a", "group:b"]);
    expect(items[2]).toMatchObject({ kind: "row", section: "a", index: 1 });
    expect([...itemSizes(items, 33, new Map([["2", 60]]))]).toEqual([42, 33, 60, 33, 33, 42]);
    const flat = buildItems({
      sections: buildSections([row("x")], null, true),
      groups: null,
      collapsed: new Set(),
      canCreate: false,
    });
    expect(flat.map((i) => i.kind)).toEqual(["row", "load"]);
  });

  it("works out frozen columns", () => {
    expect(frozenCount(["t", "a", "b"], undefined, "t")).toBe(1);
    expect(frozenCount(["a", "t", "b"], undefined, "t")).toBe(0);
    expect(frozenCount(["t", "a", "b"], "a", "t")).toBe(2);
    expect(frozenCount(["t", "a", "b"], null, "t")).toBe(0);
  });
});

describe("POST /api/databases/[databaseId]/rows/bulk", () => {
  const B = "ws-b";
  let env: TestEnv;
  let teamDb: string;
  let privateDb: string;
  let otherDb: string;
  let rowA: string;
  let rowB: string;
  let privateRow: string;
  let titleId: string;
  let stageId: string;
  let personId: string;
  let pointsId: string;

  const asUser = (userId: string, workspaceId = DEFAULT_WORKSPACE) =>
    setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });
  const text = (value: string) => [{ type: "text", text: value, styles: {} }];
  const send = (databaseId: string, body: unknown) => call(bulk, { params: { databaseId }, body });
  const storedValue = async (pageId: string, propertyId: string) =>
    (
      await rows<{ value_json: string | null }>(
        env,
        "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
        [pageId, propertyId],
      )
    )[0]?.value_json ?? null;
  const titleIdOf = async (databaseId: string) =>
    (
      await rows<{ id: string }>(
        env,
        "SELECT id FROM properties WHERE database_id = ? AND type = 'title'",
        [databaseId],
      )
    )[0]!.id;
  const titleOf = async (pageId: string) =>
    (await rows<{ title: string }>(env, "SELECT title FROM pages WHERE id = ?", [pageId]))[0]!
      .title;

  beforeEach(async () => {
    env = installTestEnv();
    await seedWorkspace(env, B, { slug: "bravo" });
    await seedUser(env, "alice");
    await seedUser(env, "bob");
    await seedUser(env, "val");
    await seedUser(env, "zed", "member", { workspaceId: B });
    await seedTeamspace(env, "ts-open");
    await seedTeamspace(env, "ts-b", { workspaceId: B });
    teamDb = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-open",
        title: "Tasks",
        actorId: "alice",
      })
    ).databaseId;
    privateDb = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: DEFAULT_WORKSPACE,
        parentId: null,
        title: "Private",
        actorId: "alice",
      })
    ).databaseId;
    otherDb = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-b",
        title: "Bravo",
        actorId: "zed",
      })
    ).databaseId;
    titleId = await titleIdOf(teamDb);
    stageId = (
      await createProperty({
        databaseId: teamDb,
        name: "Stage",
        type: "select",
        actorId: "alice",
        options: [{ name: "Doing" }],
      })
    ).id;
    personId = (
      await createProperty({ databaseId: teamDb, name: "Owner", type: "person", actorId: "alice" })
    ).id;
    pointsId = (
      await createProperty({ databaseId: teamDb, name: "Points", type: "number", actorId: "alice" })
    ).id;
    rowA = (await createRow({ databaseId: teamDb, actorId: "alice", title: "A" })).id;
    rowB = (await createRow({ databaseId: teamDb, actorId: "alice", title: "B" })).id;
    privateRow = (await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret" })).id;
    asUser("bob");
  });

  it("writes different values to many rows in one call and creates options once", async () => {
    env.jobs.length = 0;
    const { status, body } = await send(teamDb, {
      cells: [
        { pageId: rowA, propertyId: titleId, value: text("Alpha") },
        { pageId: rowA, propertyId: stageId, value: "new:Blocked" },
        { pageId: rowB, propertyId: stageId, value: "new:blocked" },
        { pageId: rowB, propertyId: pointsId, value: 5 },
        { pageId: rowB, propertyId: personId, value: ["alice", "bob"] },
      ],
    });
    expect(status).toBe(200);
    expect(body.rows).toHaveLength(2);
    const options = await rows<{ id: string; name: string }>(
      env,
      "SELECT id, name FROM select_options WHERE property_id = ? ORDER BY sort_index",
      [stageId],
    );
    expect(options.map((o) => o.name)).toEqual(["Doing", "Blocked"]);
    const blocked = options[1]!.id;
    expect(JSON.parse((await storedValue(rowA, stageId))!)).toBe(blocked);
    expect(JSON.parse((await storedValue(rowB, stageId))!)).toBe(blocked);
    expect(JSON.parse((await storedValue(rowB, pointsId))!)).toBe(5);
    expect(await titleOf(rowA)).toBe("Alpha");
    const cache = await rows<{ properties_cache_json: string }>(
      env,
      "SELECT properties_cache_json FROM pages WHERE id = ?",
      [rowB],
    );
    const cached = JSON.parse(cache[0]!.properties_cache_json);
    expect(cached[pointsId]).toBe("5");
    expect(cached[titleId]).toBe("B");
    const history = await rows(env, "SELECT id FROM property_history WHERE page_id IN (?, ?)", [
      rowA,
      rowB,
    ]);
    expect(history.length).toBeGreaterThanOrEqual(5);
    const byRow = new Map<string, RowDTO>(body.rows.map((r: RowDTO) => [r.id, r]));
    expect(byRow.get(rowB)!.values[personId]).toEqual(["alice", "bob"]);
    // Two rows: their formulas and rollups are worked out in the request, not queued.
    expect(env.jobs.filter((j) => j.body.type === "recompute")).toHaveLength(0);
  });

  it("creates rows in the database's workspace with values", async () => {
    const { status, body } = await send(teamDb, {
      creates: [
        { [titleId]: text("New one"), [pointsId]: 1 },
        { [titleId]: text("New two"), [stageId]: "new:Later" },
      ],
    });
    expect(status).toBe(200);
    expect(body.created).toHaveLength(2);
    const created = await rows(
      env,
      "SELECT workspace_id, database_id, title, created_by FROM pages WHERE id IN (?, ?) ORDER BY sort_index",
      body.created,
    );
    expect(created).toEqual([
      { workspace_id: DEFAULT_WORKSPACE, database_id: teamDb, title: "New one", created_by: "bob" },
      { workspace_id: DEFAULT_WORKSPACE, database_id: teamDb, title: "New two", created_by: "bob" },
    ]);
    expect(
      await rows(env, "SELECT workspace_id FROM activity WHERE page_id = ?", [body.created[0]]),
    ).toEqual([{ workspace_id: DEFAULT_WORKSPACE }]);
    expect(
      await rows(env, "SELECT page_id FROM page_documents WHERE page_id = ?", [body.created[1]]),
    ).toHaveLength(1);
    expect(body.rows.map((r: RowDTO) => r.title).sort()).toEqual(["New one", "New two"]);
  });

  it("clears linked values through the per-row path", async () => {
    await send(teamDb, { cells: [{ pageId: rowA, propertyId: personId, value: ["alice"] }] });
    const { status } = await send(teamDb, {
      cells: [{ pageId: rowA, propertyId: personId, value: [] }],
    });
    expect(status).toBe(200);
    expect(JSON.parse((await storedValue(rowA, personId))!)).toEqual([]);
  });

  it("requires edit access to the database", async () => {
    await seedTeamspace(env, "ts-view", { defaultRole: "viewer" });
    const viewDb = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-view",
        title: "Read only",
        actorId: "alice",
      })
    ).databaseId;
    const viewRow = (await createRow({ databaseId: viewDb, actorId: "alice", title: "R" })).id;
    const readOnly = await send(viewDb, {
      cells: [{ pageId: viewRow, propertyId: await titleIdOf(viewDb), value: text("x") }],
    });
    expect([403, 404]).toContain(readOnly.status);
    expect(await titleOf(viewRow)).toBe("R");
    const hidden = await send(privateDb, {
      cells: [{ pageId: privateRow, propertyId: await titleIdOf(privateDb), value: text("x") }],
    });
    expect(hidden.status).toBe(404);
    await seedShare(env, privateDb, "user", "val", "view");
    asUser("val");
    const viewer = await send(privateDb, { creates: [{}] });
    expect([403, 404]).toContain(viewer.status);
    expect(await rows(env, "SELECT id FROM pages WHERE database_id = ?", [privateDb])).toHaveLength(
      1,
    );
  });

  it("rejects rows and properties from another database", async () => {
    const foreignRow = await send(teamDb, {
      cells: [{ pageId: privateRow, propertyId: titleId, value: text("pwned") }],
    });
    expect(foreignRow.status).toBe(404);
    const foreignProp = await send(teamDb, {
      cells: [{ pageId: rowA, propertyId: await titleIdOf(privateDb), value: text("pwned") }],
    });
    expect(foreignProp.status).toBe(400);
    expect(await titleOf(privateRow)).toBe("Secret");
  });

  it("keeps workspaces apart", async () => {
    asUser("zed", B);
    const cross = await send(teamDb, {
      cells: [{ pageId: rowA, propertyId: titleId, value: text("from B") }],
    });
    expect(cross.status).toBe(404);
    expect((await send(teamDb, { creates: [{}] })).status).toBe(404);
    asUser("bob");
    const foreignPerson = await send(teamDb, {
      cells: [{ pageId: rowA, propertyId: personId, value: ["zed"] }],
    });
    expect(foreignPerson.status).toBe(404);
    expect((await send(teamDb, { creates: [{ [personId]: ["zed"] }] })).status).toBe(404);
    expect((await send(otherDb, { creates: [{}] })).status).toBe(404);
    expect(await titleOf(rowA)).toBe("A");
    expect(await rows(env, "SELECT id FROM pages WHERE database_id = ?", [teamDb])).toHaveLength(2);
  });

  it("caps a request at 500 cells", async () => {
    const cells = Array.from({ length: 251 }, () => [
      { pageId: rowA, propertyId: pointsId, value: 1 },
      { pageId: rowB, propertyId: pointsId, value: 2 },
    ]).flat();
    expect((await send(teamDb, { cells })).status).toBe(400);
    const creates = Array.from({ length: 300 }, () => ({ [titleId]: text("x"), [pointsId]: 1 }));
    expect((await send(teamDb, { creates })).status).toBe(400);
    expect((await send(teamDb, { cells: [] })).body).toEqual({ rows: [], created: [] });
  });

  it("handles a full 500-row paste in one request", async () => {
    const creates = Array.from({ length: 500 }, (_, i) => ({ [titleId]: text(`Row ${i}`) }));
    const { status, body } = await send(teamDb, { creates });
    expect(status).toBe(200);
    expect(body.created).toHaveLength(500);
    const count = await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM pages WHERE database_id = ? AND workspace_id = ?",
      [teamDb, DEFAULT_WORKSPACE],
    );
    expect(count[0]!.n).toBe(502);
  });

  it("rejects invalid values without writing anything", async () => {
    const { status } = await send(teamDb, {
      cells: [
        { pageId: rowA, propertyId: pointsId, value: 3 },
        { pageId: rowB, propertyId: pointsId, value: "lots" },
      ],
    });
    expect(status).toBe(400);
    expect(await storedValue(rowA, pointsId)).toBeNull();
  });
});
