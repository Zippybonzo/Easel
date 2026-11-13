import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { dropHeaderRow, planPaste } from "@/database/views/table/paste";
import { describe, expect, it } from "vitest";

const prop = (id: string, name: string, type: string): PropertyDTO =>
  ({ id, name, type, config: {}, options: [] }) as unknown as PropertyDTO;
const props = [prop("t", "Name", "title"), prop("n", "Amount", "number")];
const ctx = { members: [] };
const number = propertyType("number");

describe("pasting a range that carries its header row", () => {
  it("drops a header that names the properties", () => {
    const m = [
      ["Name", "Amount"],
      ["a", "1"],
      ["b", "2"],
    ];
    expect(dropHeaderRow(m, 0, props, ctx)).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
  });

  it("drops a header that is not a number where every other cell is", () => {
    const m = [
      ["Item", "Cost"],
      ["a", "1"],
      ["b", "2"],
    ];
    expect(dropHeaderRow(m, 0, props, ctx)).toHaveLength(2);
  });

  it("keeps one-line pastes and real data", () => {
    expect(dropHeaderRow([["Amount", "x"]], 0, props, ctx)).toHaveLength(1);
    expect(
      dropHeaderRow(
        [
          ["a", "1"],
          ["b", "2"],
        ],
        0,
        props,
        ctx,
      ),
    ).toHaveLength(2);
  });

  it("lands values on the right rows", () => {
    const m = dropHeaderRow(
      [
        ["Name", "Amount"],
        ["a", "1"],
        ["b", "2"],
      ],
      0,
      props,
      ctx,
    );
    const plan = planPaste({
      matrix: m,
      anchor: { r: 0, c: 0 },
      rowIds: ["r1", "r2"],
      properties: props,
      ctx,
    });
    expect(plan.updates.map((u) => u.values.n)).toEqual([1, 2]);
  });
});

describe("number parsing", () => {
  it("reads accounting negatives", () => {
    expect(number.parse("(4)", {})).toBe(-4);
    expect(number.parse("($1,200)", {})).toBe(-1200);
  });
  it("rejects hex, binary and Infinity", () => {
    for (const bad of ["0x10", "0b11", "Infinity", "-Infinity", "1e999"])
      expect(number.parse(bad, {})).toBeUndefined();
  });
  it("still reads ordinary values", () => {
    expect(number.parse("1,234.5", {})).toBe(1234.5);
    expect(number.parse("3,50", {})).toBe(3.5);
    expect(number.parse("12%", {})).toBe(0.12);
    expect(number.parse("1e3", {})).toBe(1000);
    expect(number.parse("", {})).toBeNull();
  });
});
