import { describe, expect, it } from "vitest";
import { lineMode, lineModeConfig, wrapsInPage, wrapsInTable } from "../../src/database/lines";
import { wrapOf } from "../../src/database/views/table/options";

const prop = (type: string, multiline?: boolean | null) =>
  ({ type, config: multiline === undefined ? {} : { multiline } }) as any;

const long = "A description that runs well past what one line of a property list can show.";

describe("property lines", () => {
  it("reads the stored choice, with nothing chosen meaning automatic", () => {
    expect(lineMode(prop("text"))).toBe("auto");
    expect(lineMode(prop("text", null))).toBe("auto");
    expect(lineMode(prop("text", true))).toBe("multiple");
    expect(lineMode(prop("text", false))).toBe("single");
    // Types that are not text are always one line.
    expect(lineMode(prop("select", true))).toBe("single");
  });

  it("stores automatic as a cleared choice", () => {
    expect(lineModeConfig("auto")).toEqual({ multiline: null });
    expect(lineModeConfig("multiple")).toEqual({ multiline: true });
    expect(lineModeConfig("single")).toEqual({ multiline: false });
  });

  it("wraps long values or ones with line breaks on pages when automatic", () => {
    expect(wrapsInPage(prop("text"), "Short")).toBe(false);
    expect(wrapsInPage(prop("text"), long)).toBe(true);
    expect(wrapsInPage(prop("text"), "one\ntwo")).toBe(true);
    expect(wrapsInPage(prop("text"), null)).toBe(false);
    expect(wrapsInPage(prop("formula"), long)).toBe(true);
  });

  it("follows an explicit choice on pages whatever the value", () => {
    expect(wrapsInPage(prop("text", true), "Short")).toBe(true);
    expect(wrapsInPage(prop("text", false), long)).toBe(false);
  });

  it("wraps table columns only for Multiple lines", () => {
    expect(wrapsInTable(prop("text"))).toBe(false);
    expect(wrapsInTable(prop("text", true))).toBe(true);
    expect(wrapsInTable(prop("text", false))).toBe(false);
  });

  it("lets a view's own column choice win over the property", () => {
    expect(wrapOf({}, "p", true)).toBe(true);
    expect(wrapOf({ wrapColumns: { p: false } }, "p", true)).toBe(false);
    expect(wrapOf({ wrap: true }, "p", false)).toBe(true);
    expect(wrapOf({ wrap: false }, "p", true)).toBe(true);
    expect(wrapOf({ wrap: false }, "p", false)).toBe(false);
    expect(wrapOf({ wrapColumns: { p: true } }, "p", false)).toBe(true);
  });
});
