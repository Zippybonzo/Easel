import { evaluateFilter } from "@/database/filters";
import type { FilterGroup, PropertyDTO, RowDTO } from "@/database/types";
import { samePos } from "@/database/views/table/grid";
import { fitFrozen } from "@/database/views/table/layout";
import { nextOptionColor, valuesForFilter } from "@/database/views/table/new-row";
import { describe, expect, it } from "vitest";

const prop = (id: string, type: string, extra: Partial<PropertyDTO> = {}): PropertyDTO =>
  ({ id, name: id, type, config: {}, ...extra }) as PropertyDTO;

const properties = [
  prop("title", "title"),
  prop("status", "status", {
    options: [
      { id: "todo", name: "To do", color: "gray" },
      { id: "doing", name: "Doing", color: "blue" },
    ],
  } as Partial<PropertyDTO>),
  prop("tags", "multi_select"),
  prop("owner", "person"),
  prop("done", "checkbox"),
  prop("effort", "number"),
  prop("notes", "text"),
  prop("due", "date"),
];

const rowWith = (values: Record<string, unknown>): RowDTO =>
  ({ id: "r", title: "", icon: null, values }) as unknown as RowDTO;

const matches = (filter: FilterGroup, values: Record<string, unknown>) =>
  evaluateFilter(rowWith(values), filter, {
    properties: new Map(properties.map((p) => [p.id, p])),
    now: new Date("2026-11-13T12:00:00Z"),
    userId: "me-id",
  });

describe("valuesForFilter", () => {
  it("fills what an 'and' filter asks for, so the new row stays in the view", () => {
    const filter: FilterGroup = {
      op: "and",
      conditions: [
        { property: "status", operator: "is", value: "doing" },
        { property: "tags", operator: "contains", value: "art" },
        { property: "owner", operator: "contains", value: "@me" },
        { property: "done", operator: "is", value: true },
        { property: "effort", operator: "equals", value: "3" },
      ],
    };
    const values = valuesForFilter(filter, properties, "me-id");
    expect(values).toEqual({
      status: "doing",
      tags: ["art"],
      owner: ["me-id"],
      done: true,
      effort: 3,
    });
    expect(matches(filter, values)).toBe(true);
  });

  it("leaves out rules no single value satisfies, pending rules and the title", () => {
    const filter: FilterGroup = {
      op: "and",
      conditions: [
        { property: "status", operator: "is_not", value: "todo" },
        { property: "effort", operator: "greater_than", value: 2 },
        { property: "title", operator: "contains", value: "bug" },
        { property: "tags", operator: "contains", value: "" },
        { property: "due", operator: "is", value: "today" },
        { property: "status", operator: "is", value: "missing-option" },
      ],
    };
    expect(valuesForFilter(filter, properties)).toEqual({});
  });

  it("uses a one-rule 'or' and nested 'and' groups, but not a real choice", () => {
    expect(
      valuesForFilter(
        { op: "or", conditions: [{ property: "status", operator: "is", value: "todo" }] },
        properties,
      ),
    ).toEqual({ status: "todo" });
    expect(
      valuesForFilter(
        {
          op: "or",
          conditions: [
            { property: "status", operator: "is", value: "todo" },
            { property: "status", operator: "is", value: "doing" },
          ],
        },
        properties,
      ),
    ).toEqual({});
    expect(
      valuesForFilter(
        {
          op: "and",
          conditions: [
            { op: "and", conditions: [{ property: "done", operator: "is", value: "false" }] },
          ],
        },
        properties,
      ),
    ).toEqual({ done: false });
  });

  it("keeps the first value when two rules name the same property", () => {
    const values = valuesForFilter(
      {
        op: "and",
        conditions: [
          { property: "status", operator: "is", value: "todo" },
          { property: "status", operator: "is", value: "doing" },
          { property: "tags", operator: "contains", value: "a" },
          { property: "tags", operator: "contains", value: "b" },
        ],
      },
      properties,
    );
    expect(values).toEqual({ status: "todo", tags: ["a", "b"] });
  });

  it("returns nothing without a filter", () => {
    expect(valuesForFilter(null, properties)).toEqual({});
  });
});

describe("fitFrozen", () => {
  it("keeps frozen columns that leave room to scroll the rest", () => {
    expect(fitFrozen([280, 180, 180], 1, 64, 1000)).toBe(1);
    expect(fitFrozen([280, 180, 180], 2, 64, 1100)).toBe(2);
  });

  it("unfreezes from the right when they would cover more than half the table", () => {
    // A phone: the 280px title alone would cover the 350px table.
    expect(fitFrozen([280, 180, 180], 1, 0, 350)).toBe(0);
    expect(fitFrozen([200, 180, 180], 2, 0, 500)).toBe(1);
  });

  it("changes nothing until the table has been measured", () => {
    expect(fitFrozen([280, 180], 1, 0, null)).toBe(1);
    expect(fitFrozen([280, 180], 0, 0, 350)).toBe(0);
  });
});

describe("nextOptionColor", () => {
  it("steps through the palette for options made one after another", () => {
    expect(nextOptionColor([])).toBe("gray");
    expect(nextOptionColor([{ color: "gray" }])).toBe("brown");
    expect(nextOptionColor([{ color: "gray" }, { color: "brown" }])).toBe("orange");
  });

  it("prefers a colour nobody uses over the next one in the cycle", () => {
    // The cycle would give "orange" (two options), but orange is taken: the next free one wins.
    expect(nextOptionColor([{ color: "orange" }, { color: "brown" }])).toBe("yellow");
    expect(nextOptionColor([{ color: "brown" }, { color: "orange" }, { color: "yellow" }])).toBe(
      "green",
    );
  });
});

describe("samePos", () => {
  it("compares cells", () => {
    expect(samePos({ r: 1, c: 2 }, { r: 1, c: 2 })).toBe(true);
    expect(samePos({ r: 1, c: 2 }, { r: 2, c: 1 })).toBe(false);
  });
});
