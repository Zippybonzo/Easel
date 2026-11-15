import type { ViewDTO } from "@/database/types";
import { autoViewName, newViewNote, suggestNextView } from "@/database/ui/suggest";
import { describe, expect, it } from "vitest";

const prop = (id: string, type: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, type, name, ...extra }) as any;

const title = prop("t", "title", "Name");
const status = prop("st", "status", "Status", { options: [{}, {}, {}] });
const priority = prop("pri", "select", "Priority", { options: [{}, {}] });
const due = prop("due", "date", "Due");
const who = prop("who", "person", "Assignee");
const start = prop("start", "date", "Start date");
const end = prop("end", "date", "End date");

const table = { layout: "table", filter: null } as Pick<ViewDTO, "layout" | "filter">;
const view = (layout: ViewDTO["layout"], filter: ViewDTO["filter"] = null) => ({ layout, filter });
const at = (iso: string, end?: string) => ({ start: iso, ...(end ? { end } : {}) });

describe("suggestNextView", () => {
  const rows = [
    { values: { due: at("2026-11-20"), who: ["me"], st: "a" } },
    { values: { due: null, who: ["kit"] } },
  ];

  it("offers a board by status first", () => {
    const s = suggestNextView({
      properties: [title, status, due, who],
      views: [table],
      rows,
      meId: "me",
    });
    expect(s?.kind).toBe("board");
    expect(s?.patch).toEqual({ group: { propertyId: "st" } });
  });

  it("then a calendar of the date that has values", () => {
    const s = suggestNextView({
      properties: [title, status, prop("other", "date", "Other"), due, who],
      views: [table, view("board")],
      rows,
      meId: "me",
    });
    expect(s?.kind).toBe("calendar");
    expect(s?.patch.options?.dateProperty).toBe("due");
  });

  it("no calendar while no date has a value", () => {
    const s = suggestNextView({
      properties: [title, due],
      views: [table],
      rows: [{ values: { due: null } }],
      meId: "me",
    });
    expect(s).toBeNull();
  });

  it("then Mine, when the viewer is in a person property", () => {
    const s = suggestNextView({
      properties: [title, status, due, who],
      views: [table, view("board"), view("calendar")],
      rows,
      meId: "me",
    });
    expect(s?.kind).toBe("mine");
    expect(s?.layout).toBe("table");
    expect(s?.patch.filter).toEqual({
      op: "and",
      conditions: [{ property: "who", operator: "contains", value: "@me" }],
    });
  });

  it("no Mine for someone the rows never name, or when a view already shows theirs", () => {
    const base = { properties: [title, who], rows };
    expect(suggestNextView({ ...base, views: [table], meId: "ada" })).toBeNull();
    const mine = view("table", {
      op: "and",
      conditions: [{ property: "who", operator: "contains", value: "@me" }],
    });
    expect(suggestNextView({ ...base, views: [table, mine], meId: "me" })).toBeNull();
  });

  it("a board by a select when there is no status", () => {
    const s = suggestNextView({ properties: [title, priority], views: [table], rows: [] });
    expect(s?.patch.group?.propertyId).toBe("pri");
  });

  it("a timeline from a start and end pair, or a date with ranges", () => {
    const pair = suggestNextView({
      properties: [title, start, end],
      views: [table, view("calendar")],
      rows: [{ values: { start: at("2026-11-01"), end: at("2026-11-09") } }],
    });
    expect(pair?.kind).toBe("timeline");
    expect(pair?.patch.options).toEqual({ dateProperty: "start", endDateProperty: "end" });
    const ranged = suggestNextView({
      properties: [title, due],
      views: [table, view("calendar")],
      rows: [{ values: { due: at("2026-11-01", "2026-11-04") } }],
    });
    expect(ranged?.patch.options).toEqual({ dateProperty: "due", endDateProperty: null });
  });

  it("never offers a layout the database already has", () => {
    const s = suggestNextView({
      properties: [title, status, due],
      views: [table, view("board"), view("calendar")],
      rows,
    });
    expect(s).toBeNull();
  });

  it("skips what the viewer dismissed, one at a time", () => {
    const s = suggestNextView({
      properties: [title, status, due, who],
      views: [table],
      rows,
      meId: "me",
      dismissed: ["board", "calendar"],
    });
    expect(s?.kind).toBe("mine");
  });
});

describe("newViewNote for a Mine view", () => {
  it("says it shows the viewer's pages", () => {
    const mine = {
      layout: "table" as const,
      group: null,
      sorts: [],
      options: {},
      filter: {
        op: "and" as const,
        conditions: [{ property: "who", operator: "contains", value: "@me" }],
      },
    };
    expect(newViewNote(mine, [who])).toBe("Only pages where you are in Assignee");
    expect(newViewNote({ ...mine, filter: null }, [who])).toBeNull();
  });
});

describe("autoViewName", () => {
  const props = [
    who,
    { ...status, options: [{ id: "s-done", name: "Done" }] },
    prop("ok", "checkbox", "Approved"),
  ];
  const cond = (property: string, operator: string, value: unknown) => ({
    op: "and" as const,
    conditions: [{ property, operator, value }],
  });
  it("names a view by what it shows", () => {
    expect(autoViewName({ group: { propertyId: "st" }, filter: null }, props)).toBe("By Status");
    expect(autoViewName({ filter: cond("who", "contains", "@me") }, props)).toBe("Mine");
    expect(autoViewName({ filter: cond("st", "is", "s-done") }, props)).toBe("Done");
    expect(autoViewName({ filter: cond("ok", "is", true) }, props)).toBe("Approved");
  });
  it("a filter says more than a grouping", () => {
    expect(
      autoViewName({ group: { propertyId: "st" }, filter: cond("who", "contains", "@me") }, props),
    ).toBe("Mine");
  });
  it("has nothing to say for other filters, or none", () => {
    expect(autoViewName({ filter: cond("who", "contains", "u1") }, props)).toBeNull();
    expect(autoViewName({ filter: null, group: null }, props)).toBeNull();
    const two = {
      op: "and" as const,
      conditions: [
        { property: "st", operator: "is", value: "s-done" },
        { property: "ok", operator: "is", value: true },
      ],
    };
    expect(autoViewName({ filter: two }, props)).toBeNull();
  });
});
