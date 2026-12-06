import { canConvert, convertValues, convertibleTypes, isDestructive } from "@/database/convert";
import type { PropertyDTO } from "@/database/types";
import { describe, expect, it } from "vitest";

const textProp: PropertyDTO = {
  id: "p1",
  databaseId: "db",
  name: "Text",
  type: "text",
  config: {},
  sortIndex: 1,
  hiddenByDefault: false,
};

describe("property conversion", () => {
  it("knows lossless conversions", () => {
    expect(canConvert("text", "select")).toBe(true);
    expect(canConvert("select", "multi_select")).toBe(true);
    expect(canConvert("number", "text")).toBe(true);
    expect(canConvert("button", "number")).toBe(false);
    expect(isDestructive("button", "number")).toBe(true);
    expect(convertibleTypes("text")).toContain("email");
  });

  it("converts text to select options", () => {
    const result = convertValues(textProp, "select", [
      { pageId: "r1", value: [{ type: "text", text: "Backlog" }] },
      { pageId: "r2", value: [{ type: "text", text: "Doing" }] },
      { pageId: "r3", value: [{ type: "text", text: "Backlog" }] },
    ]);
    expect(result.newOptions).toHaveLength(2);
    expect(result.values.get("r1")).toBe("new:Backlog");
  });

  it("converts text to multi-select by splitting commas", () => {
    const result = convertValues(textProp, "multi_select", [
      { pageId: "r1", value: [{ type: "text", text: "a, b" }] },
    ]);
    expect(result.values.get("r1")).toEqual(["new:a", "new:b"]);
  });

  it("converts numbers to text", () => {
    const numberProp: PropertyDTO = {
      ...textProp,
      type: "number",
      config: { format: "number", showAs: "number", color: "blue", divideBy: 0 },
    };
    const result = convertValues(numberProp, "text", [{ pageId: "r1", value: 42 }]);
    expect(result.values.get("r1")).toEqual([{ type: "text", text: "42", styles: {} }]);
  });

  it("empties values it cannot parse", () => {
    const result = convertValues(textProp, "number", [
      { pageId: "r1", value: [{ type: "text", text: "not a number" }] },
    ]);
    expect(result.values.get("r1")).toBe(null);
  });
});
