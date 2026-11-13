import { newViewNote, suggestFilterProperty, suggestSort } from "@/database/ui/suggest";
import { describe, expect, it } from "vitest";

const props = [
  { id: "t", type: "title", name: "Name" },
  { id: "txt", type: "text", name: "Notes" },
  { id: "pri", type: "select", name: "Priority" },
  { id: "st", type: "status", name: "Status" },
  { id: "who", type: "person", name: "Assignee" },
  { id: "due", type: "date", name: "Due date" },
  { id: "made", type: "created_time", name: "Created" },
] as const;
const all = [...props];

describe("suggested filter property", () => {
  it("prefers the property the view is grouped by", () => {
    expect(suggestFilterProperty(all, { group: { propertyId: "who" }, sorts: [] })?.id).toBe("who");
  });

  it("then a choice the view is sorted by", () => {
    expect(suggestFilterProperty(all, { sorts: [{ property: "pri", direction: "asc" }] })?.id).toBe(
      "pri",
    );
    expect(suggestFilterProperty(all, { sorts: [{ property: "due", direction: "asc" }] })?.id).toBe(
      "due",
    );
    // Sorting by the title is not a hint: status still comes first.
    expect(suggestFilterProperty(all, { sorts: [{ property: "t", direction: "asc" }] })?.id).toBe(
      "st",
    );
  });

  it("then status, select, person, in that order, skipping ones already filtered", () => {
    expect(suggestFilterProperty(all, null)?.id).toBe("st");
    expect(
      suggestFilterProperty(all, {
        sorts: [],
        filter: { op: "and", conditions: [{ property: "st", operator: "is", value: "" }] },
      })?.id,
    ).toBe("pri");
  });

  it("has nothing to suggest for a database of text", () => {
    expect(suggestFilterProperty([props[0], props[1]], null)).toBeUndefined();
  });
});

describe("suggested sort", () => {
  it("sorts by the soonest date first", () => {
    expect(suggestSort(all, [])).toEqual({ property: "due", direction: "asc" });
  });

  it("moves on to priority, then newest first", () => {
    expect(suggestSort(all, [{ property: "due", direction: "asc" }])).toEqual({
      property: "pri",
      direction: "asc",
    });
    expect(
      suggestSort(all, [
        { property: "due", direction: "asc" },
        { property: "pri", direction: "asc" },
      ]),
    ).toEqual({ property: "made", direction: "desc" });
  });

  it("falls back to the title, then anything left", () => {
    expect(suggestSort([props[0], props[1]], [])).toEqual({ property: "t", direction: "asc" });
    expect(suggestSort([props[0], props[1]], [{ property: "t", direction: "asc" }])).toEqual({
      property: "txt",
      direction: "asc",
    });
    expect(suggestSort([props[0]], [{ property: "t", direction: "asc" }])).toBeNull();
  });
});

describe("new view note", () => {
  const view = (layout: string, extra: Record<string, unknown> = {}) =>
    ({ layout, sorts: [], options: {}, group: null, filter: null, ...extra }) as any;

  it("names what the layout picked for itself", () => {
    expect(newViewNote(view("board", { group: { propertyId: "st" } }), all)).toBe(
      "Grouped by Status",
    );
    expect(newViewNote(view("calendar", { options: { dateProperty: "due" } }), all)).toBe(
      "Dates from Due date",
    );
    expect(newViewNote(view("chart", { options: { xAxis: { propertyId: "pri" } } }), all)).toBe(
      "Counting pages by Priority",
    );
    expect(
      newViewNote(view("feed", { sorts: [{ property: "made", direction: "desc" }] }), all),
    ).toBe("Newest pages first");
  });

  it("says nothing when nothing was picked", () => {
    expect(newViewNote(view("board"), all)).toBeNull();
    expect(newViewNote(view("table"), all)).toBeNull();
    expect(newViewNote(view("calendar", { options: { dateProperty: "gone" } }), all)).toBeNull();
  });
});
