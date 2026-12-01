import { rowColors } from "@/database/color-rules";
import type { ColorRule, PropertyDTO, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const prop = (id: string, type: string, config: Record<string, any> = {}): PropertyDTO => ({
  id,
  databaseId: "db",
  name: id,
  type: type as any,
  config,
  sortIndex: 0,
  hiddenByDefault: false,
});
const properties = new Map([
  ["units", prop("units", "number")],
  ["city", prop("city", "text")],
]);
const row = (units: number, city = "Miami"): RowDTO =>
  ({
    id: "r",
    title: "r",
    values: { units, city: [{ type: "text", text: city, styles: {} }] },
  }) as any;
const rule = (
  id: string,
  color: string,
  filter: ColorRule["filter"],
  propertyId?: string,
): ColorRule => ({
  id,
  color,
  filter,
  propertyId,
});
const over = (n: number): ColorRule["filter"] => ({
  op: "and",
  conditions: [{ property: "units", operator: "greater_than", value: n }],
});

describe("conditional color", () => {
  it("returns nothing without rules, or while a rule has no conditions", () => {
    expect(rowColors(row(150), undefined, properties)).toBeNull();
    expect(
      rowColors(row(150), [rule("a", "red", { op: "and", conditions: [] })], properties),
    ).toBeNull();
  });

  it("colors the row by the first matching rule", () => {
    const rules = [rule("a", "green", over(140)), rule("b", "yellow", over(90))];
    expect(rowColors(row(150), rules, properties)?.row).toBe("green");
    expect(rowColors(row(100), rules, properties)?.row).toBe("yellow");
    expect(rowColors(row(50), rules, properties)).toBeNull();
  });

  it("colors one property's cell without coloring the row", () => {
    const rules = [rule("a", "red", over(90), "units")];
    expect(rowColors(row(100), rules, properties)).toEqual({ row: null, cells: { units: "red" } });
  });

  it("keeps a row color and a cell color side by side", () => {
    const rules = [rule("a", "red", over(90), "units"), rule("b", "blue", over(90))];
    expect(rowColors(row(100), rules, properties)).toEqual({
      row: "blue",
      cells: { units: "red" },
    });
  });
});
