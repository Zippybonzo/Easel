import {
  activeFilter,
  compileFilter,
  evaluateFilter,
  isPendingCondition,
} from "@/database/filters";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { defaultVisibleProperties } from "@/database/view-defaults";
import { describe, expect, it } from "vitest";

const prop = (id: string, type: string, hiddenByDefault = false) =>
  ({ id, type, hiddenByDefault }) as Pick<PropertyDTO, "id" | "type" | "hiddenByDefault">;

const props = [
  prop("title", "title"),
  prop("status", "status"),
  prop("due", "date"),
  prop("created", "created_time"),
  prop("edited", "last_edited_time"),
  prop("secret", "text", true),
];

describe("properties a new view shows", () => {
  it("starts board, gallery, list and calendar cards with the title alone", () => {
    for (const layout of ["board", "gallery", "list", "calendar"] as const)
      expect(defaultVisibleProperties(layout, props)).toEqual(["title"]);
  });

  it("starts a timeline with its first person and status beside each bar", () => {
    expect(defaultVisibleProperties("timeline", props)).toEqual(["title", "status"]);
    const people = [...props, prop("owner", "person"), prop("reviewer", "person")];
    expect(defaultVisibleProperties("timeline", people)).toEqual(["title", "owner", "status"]);
    expect(defaultVisibleProperties("timeline", [prop("title", "title")])).toEqual(["title"]);
  });

  it("shows every property not hidden by default in a table", () => {
    expect(defaultVisibleProperties("table", props)).toEqual([
      "title",
      "status",
      "due",
      "created",
      "edited",
    ]);
  });
});

describe("filter rules without a value", () => {
  const properties = new Map(
    [prop("name", "title"), prop("done", "checkbox")].map((p) => [
      p.id,
      { ...p, name: p.id, config: {}, options: [] } as unknown as PropertyDTO,
    ]),
  );
  const env = { properties, now: new Date(), aliasFor: (id: string) => `p_${id}` };
  const row = {
    id: "r",
    title: "Sketch",
    values: { name: "Sketch", done: false },
  } as unknown as RowDTO;

  it("are pending until they have one", () => {
    expect(isPendingCondition({ property: "name", operator: "is", value: "" })).toBe(true);
    expect(isPendingCondition({ property: "name", operator: "contains" })).toBe(true);
    expect(isPendingCondition({ property: "name", operator: "is_empty" })).toBe(false);
    expect(isPendingCondition({ property: "done", operator: "is", value: false })).toBe(false);
  });

  it("filter nothing, alone or next to real rules", () => {
    const pending = { property: "name", operator: "is", value: "" };
    expect(compileFilter({ op: "and", conditions: [pending] }, env).sql).toBeNull();
    expect(evaluateFilter(row, { op: "and", conditions: [pending] }, env)).toBe(true);
    const other = { property: "name", operator: "is", value: "Other" };
    expect(evaluateFilter(row, { op: "or", conditions: [pending, other] }, env)).toBe(false);
  });

  it("are left out of the filter that decides whether to query again", () => {
    const real = { property: "name", operator: "is", value: "Sketch" };
    const pending = { property: "name", operator: "is", value: "" };
    expect(activeFilter({ op: "and", conditions: [pending] })).toBeNull();
    expect(activeFilter({ op: "or", conditions: [real, pending] })).toEqual({
      op: "or",
      conditions: [real],
    });
    expect(
      activeFilter({ op: "and", conditions: [{ op: "or", conditions: [pending] }, real] }),
    ).toEqual({ op: "and", conditions: [real] });
  });
});
