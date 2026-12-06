import { compileFilter, evaluateFilter } from "@/database/filters";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const now = new Date("2026-06-15T12:00:00.000Z");

const props = new Map<string, PropertyDTO>([
  [
    "text1",
    {
      id: "text1",
      databaseId: "db",
      name: "Name",
      type: "text",
      config: {},
      sortIndex: 1,
      hiddenByDefault: false,
    },
  ],
  [
    "num1",
    {
      id: "num1",
      databaseId: "db",
      name: "Effort",
      type: "number",
      config: propertyType("number").defaultConfig(),
      sortIndex: 2,
      hiddenByDefault: false,
    },
  ],
  [
    "sel1",
    {
      id: "sel1",
      databaseId: "db",
      name: "Status",
      type: "select",
      config: {},
      sortIndex: 3,
      hiddenByDefault: false,
      options: [
        { id: "a", name: "Backlog", color: "gray", sortIndex: 1 },
        { id: "b", name: "Doing", color: "blue", sortIndex: 2 },
      ],
    },
  ],
  [
    "date1",
    {
      id: "date1",
      databaseId: "db",
      name: "Due",
      type: "date",
      config: propertyType("date").defaultConfig(),
      sortIndex: 4,
      hiddenByDefault: false,
    },
  ],
  [
    "multi1",
    {
      id: "multi1",
      databaseId: "db",
      name: "Tags",
      type: "multi_select",
      config: {},
      sortIndex: 5,
      hiddenByDefault: false,
      options: [{ id: "t1", name: "Sketch", color: "pink", sortIndex: 1 }],
    },
  ],
  [
    "check1",
    {
      id: "check1",
      databaseId: "db",
      name: "Done",
      type: "checkbox",
      config: {},
      sortIndex: 6,
      hiddenByDefault: false,
    },
  ],
]);

const row = (values: Record<string, unknown>): RowDTO => ({
  id: "row1",
  title: "Row",
  sortIndex: 1,
  createdAt: now.toISOString(),
  archived: false,
  values,
});

describe("filter evaluation", () => {
  const cases: [string, string, unknown, Record<string, unknown>, boolean][] = [
    ["text1", "is", "hello", { text1: [{ type: "text", text: "hello" }] }, true],
    ["text1", "is", "hello", { text1: [{ type: "text", text: "world" }] }, false],
    ["text1", "contains", "ell", { text1: [{ type: "text", text: "hello" }] }, true],
    ["text1", "does_not_contain", "zzz", { text1: [{ type: "text", text: "hello" }] }, true],
    ["text1", "starts_with", "he", { text1: [{ type: "text", text: "hello" }] }, true],
    ["text1", "ends_with", "lo", { text1: [{ type: "text", text: "hello" }] }, true],
    ["text1", "is_empty", null, { text1: [] }, true],
    ["text1", "is_not_empty", null, { text1: [{ type: "text", text: "x" }] }, true],
    ["num1", "equals", 5, { num1: 5 }, true],
    ["num1", "greater_than", 4, { num1: 5 }, true],
    ["num1", "less_than", 4, { num1: 5 }, false],
    ["num1", "greater_than_or_equal", 5, { num1: 5 }, true],
    ["num1", "less_than_or_equal", 5, { num1: 5 }, true],
    ["num1", "is_empty", null, { num1: null }, true],
    ["sel1", "is", "a", { sel1: "a" }, true],
    ["sel1", "is_not", "a", { sel1: "b" }, true],
    ["sel1", "is_empty", null, { sel1: null }, true],
    ["multi1", "contains", "t1", { multi1: ["t1"] }, true],
    ["multi1", "does_not_contain", "t1", { multi1: [] }, true],
    ["check1", "is", true, { check1: true }, true],
    ["check1", "is", false, { check1: false }, true],
    ["date1", "is", { kind: "today" }, { date1: { start: "2026-06-15T09:00:00.000Z" } }, true],
    [
      "date1",
      "is_before",
      { kind: "today" },
      { date1: { start: "2026-06-01T09:00:00.000Z" } },
      true,
    ],
    [
      "date1",
      "is_after",
      { kind: "today" },
      { date1: { start: "2026-06-20T09:00:00.000Z" } },
      true,
    ],
    [
      "date1",
      "is_within",
      { kind: "past_week" },
      { date1: { start: "2026-06-12T09:00:00.000Z" } },
      true,
    ],
    ["date1", "is_empty", null, { date1: null }, true],
  ];

  for (const [property, operator, value, values, expected] of cases) {
    it(`${property} ${operator} ${JSON.stringify(value)} → ${expected}`, () => {
      const result = evaluateFilter(
        row(values),
        { property, operator, value },
        { properties: props, now },
      );
      expect(result).toBe(expected);
    });
  }

  it("combines conditions with and/or", () => {
    const r = row({ num1: 5, sel1: "a" });
    expect(
      evaluateFilter(
        r,
        {
          op: "and",
          conditions: [
            { property: "num1", operator: "greater_than", value: 1 },
            { property: "sel1", operator: "is", value: "a" },
          ],
        },
        { properties: props, now },
      ),
    ).toBe(true);
    expect(
      evaluateFilter(
        r,
        {
          op: "or",
          conditions: [
            { property: "num1", operator: "greater_than", value: 100 },
            { property: "sel1", operator: "is", value: "a" },
          ],
        },
        { properties: props, now },
      ),
    ).toBe(true);
  });

  it("resolves @me for person filters", () => {
    const personProps = new Map(props);
    personProps.set("p1", {
      id: "p1",
      databaseId: "db",
      name: "Owner",
      type: "person",
      config: propertyType("person").defaultConfig(),
      sortIndex: 7,
      hiddenByDefault: false,
    });
    expect(
      evaluateFilter(
        row({ p1: ["user-a"] }),
        { property: "p1", operator: "contains", value: "@me" },
        { properties: personProps, now, userId: "user-a" },
      ),
    ).toBe(true);
  });
});

describe("filter compilation", () => {
  const env = { properties: props, now, aliasFor: (id: string) => `pv_${id}` };

  it("compiles text operators to SQL", () => {
    const result = compileFilter(
      { op: "and", conditions: [{ property: "text1", operator: "contains", value: "hi" }] },
      env,
    );
    expect(result.sql?.sql).toContain("LIKE");
    expect(result.sql?.params).toContain("%hi%");
    expect(result.jsOnly).toHaveLength(0);
  });

  it("escapes LIKE wildcards", () => {
    const result = compileFilter(
      { op: "and", conditions: [{ property: "text1", operator: "contains", value: "50%_x" }] },
      env,
    );
    expect(result.sql?.params[0]).toBe("%50\\%\\_x%");
  });

  it("compiles date ranges to bounded comparisons", () => {
    const result = compileFilter(
      { op: "and", conditions: [{ property: "date1", operator: "is", value: { kind: "today" } }] },
      env,
    );
    expect(result.sql?.sql).toContain(">=");
    expect(result.sql?.params).toHaveLength(2);
  });

  it("compiles multi-select membership with json_each", () => {
    const result = compileFilter(
      { op: "and", conditions: [{ property: "multi1", operator: "contains", value: "t1" }] },
      env,
    );
    expect(result.sql?.sql).toContain("json_each");
  });

  it("stops at the maximum nesting depth", () => {
    const deep = {
      op: "and" as const,
      conditions: [
        {
          op: "and" as const,
          conditions: [
            {
              op: "and" as const,
              conditions: [
                {
                  op: "and" as const,
                  conditions: [{ property: "num1", operator: "equals", value: 1 }],
                },
              ],
            },
          ],
        },
      ],
    };
    const result = compileFilter(deep, env);
    expect(result.sql).toBeNull();
  });
});
