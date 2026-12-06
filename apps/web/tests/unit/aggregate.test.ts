import { aggregateRows, formatAggregation, sqlAggregation } from "@/database/aggregate";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const numberProp: PropertyDTO = {
  id: "n",
  databaseId: "db",
  name: "Effort",
  type: "number",
  config: propertyType("number").defaultConfig(),
  sortIndex: 1,
  hiddenByDefault: false,
};

const checkboxProp: PropertyDTO = {
  id: "c",
  databaseId: "db",
  name: "Done",
  type: "checkbox",
  config: {},
  sortIndex: 2,
  hiddenByDefault: false,
};

const dateProp: PropertyDTO = {
  id: "d",
  databaseId: "db",
  name: "Due",
  type: "date",
  config: propertyType("date").defaultConfig(),
  sortIndex: 3,
  hiddenByDefault: false,
};

const rows = (values: Record<string, unknown>[]): RowDTO[] =>
  values.map((v, i) => ({
    id: `r${i}`,
    title: `Row ${i}`,
    sortIndex: i,
    createdAt: "2026-01-01T00:00:00.000Z",
    archived: false,
    values: v,
  }));

describe("aggregations", () => {
  const numbers = rows([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: null }]);

  it("counts everything", () => {
    expect(aggregateRows(numbers, numberProp, "count_all")).toBe(5);
  });

  it("counts values and empties", () => {
    expect(aggregateRows(numbers, numberProp, "count_values")).toBe(4);
    expect(aggregateRows(numbers, numberProp, "count_empty")).toBe(1);
    expect(aggregateRows(numbers, numberProp, "percent_empty")).toBeCloseTo(0.2);
  });

  it("sums, averages and finds the median", () => {
    expect(aggregateRows(numbers, numberProp, "sum")).toBe(10);
    expect(aggregateRows(numbers, numberProp, "average")).toBe(2.5);
    expect(aggregateRows(numbers, numberProp, "median")).toBe(2.5);
    expect(aggregateRows(numbers, numberProp, "min")).toBe(1);
    expect(aggregateRows(numbers, numberProp, "max")).toBe(4);
    expect(aggregateRows(numbers, numberProp, "range")).toBe(3);
  });

  it("counts checkboxes", () => {
    const checks = rows([{ c: true }, { c: false }, { c: true }]);
    expect(aggregateRows(checks, checkboxProp, "checked")).toBe(2);
    expect(aggregateRows(checks, checkboxProp, "unchecked")).toBe(1);
    expect(aggregateRows(checks, checkboxProp, "percent_checked")).toBeCloseTo(2 / 3);
  });

  it("finds the earliest and latest dates", () => {
    const dates = rows([
      { d: { start: "2026-01-02T00:00:00.000Z" } },
      { d: { start: "2026-03-02T00:00:00.000Z" } },
    ]);
    expect(aggregateRows(dates, dateProp, "earliest_date")).toBe("2026-01-02T00:00:00.000Z");
    expect(aggregateRows(dates, dateProp, "latest_date")).toBe("2026-03-02T00:00:00.000Z");
    expect(aggregateRows(dates, dateProp, "date_range")).toBe(59);
  });

  it("formats results for display", () => {
    expect(formatAggregation("percent_empty", 0.25)).toBe("25%");
    expect(formatAggregation("count_all", 12)).toBe("12");
    expect(formatAggregation("date_range", 3)).toBe("3 days");
  });

  it("maps simple aggregations to SQL", () => {
    expect(sqlAggregation("sum", "pv0")).toBe("SUM(pv0.value_number)");
    expect(sqlAggregation("count_all", "pv0")).toBe("COUNT(*)");
    expect(sqlAggregation("median", "pv0")).toBeNull();
  });
});
