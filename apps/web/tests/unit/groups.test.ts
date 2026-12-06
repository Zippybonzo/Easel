import { bucketKeys, groupRows } from "@/database/groups";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const selectProp: PropertyDTO = {
  id: "s",
  databaseId: "db",
  name: "Status",
  type: "select",
  config: {},
  sortIndex: 1,
  hiddenByDefault: false,
  options: [
    { id: "a", name: "Backlog", color: "gray", sortIndex: 1 },
    { id: "b", name: "Doing", color: "blue", sortIndex: 2 },
  ],
};

const dateProp: PropertyDTO = {
  id: "d",
  databaseId: "db",
  name: "Due",
  type: "date",
  config: propertyType("date").defaultConfig(),
  sortIndex: 2,
  hiddenByDefault: false,
};

const rows: RowDTO[] = [
  { id: "1", title: "A", sortIndex: 1, createdAt: "", archived: false, values: { s: "a" } },
  { id: "2", title: "B", sortIndex: 2, createdAt: "", archived: false, values: { s: "b" } },
  { id: "3", title: "C", sortIndex: 3, createdAt: "", archived: false, values: { s: null } },
];

describe("grouping", () => {
  it("groups by select and keeps an empty group", () => {
    const groups = groupRows(rows, { propertyId: "s" }, new Map([["s", selectProp]]));
    expect(groups.map((g) => g.label)).toContain("Backlog");
    expect(groups.find((g) => g.key === "")?.count).toBe(1);
  });

  it("hides empty groups when asked", () => {
    const groups = groupRows(
      rows,
      { propertyId: "s", hideEmpty: true },
      new Map([["s", selectProp]]),
    );
    expect(groups.every((g) => g.count > 0)).toBe(true);
  });

  it("respects a saved group order", () => {
    const groups = groupRows(
      rows,
      { propertyId: "s", order: ["b", "a", ""] },
      new Map([["s", selectProp]]),
    );
    expect(groups.map((g) => g.key)).toEqual(["b", "a", ""]);
  });

  it("buckets dates by month and year", () => {
    const value = { start: "2026-03-15T00:00:00.000Z" };
    expect(bucketKeys(value, dateProp, { propertyId: "d", bucket: "month" })[0]!.key).toBe(
      "2026-03",
    );
    expect(bucketKeys(value, dateProp, { propertyId: "d", bucket: "year" })[0]!.key).toBe("2026");
    expect(bucketKeys(null, dateProp, { propertyId: "d", bucket: "month" })[0]!.label).toBe(
      "No Date",
    );
  });
});
