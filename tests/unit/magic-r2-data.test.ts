import { parseDayAfter, parseDayText } from "@/database/date-input";
import { propertyType } from "@/database/properties/registry";
import { allRowsLoaded, suggestPropertyType, typedNumberFormat } from "@/database/ui/suggest";
import { describe, expect, it } from "vitest";

// Friday 13 November 2026.
const now = new Date(2026, 10, 13, 10, 30);

describe("end dates", () => {
  const start = { y: 2027, m: 12, d: 3 };
  it("reads yearless and spoken days from the start, so a range never runs backwards", () => {
    expect(parseDayAfter("dec 5", "dmy", start, now)).toEqual({ y: 2027, m: 12, d: 5 });
    expect(parseDayAfter("5/12", "dmy", start, now)).toEqual({ y: 2027, m: 12, d: 5 });
    expect(parseDayAfter("tomorrow", "dmy", start, now)).toEqual({ y: 2027, m: 12, d: 4 });
  });
  it("takes a full date as typed, even before the start", () => {
    expect(parseDayAfter("1/12/2026", "dmy", start, now)).toEqual({ y: 2026, m: 12, d: 1 });
  });
  it("is the plain reading without a start or when already after it", () => {
    expect(parseDayAfter("dec 5", "dmy", null, now)).toEqual(parseDayText("dec 5", "dmy", now));
    expect(parseDayAfter("dec 5", "dmy", { y: 2026, m: 11, d: 20 }, now)).toEqual({
      y: 2026,
      m: 12,
      d: 5,
    });
    expect(parseDayAfter("soon", "dmy", start, now)).toBeNull();
  });
});

describe("leap day", () => {
  it("is not moved to 1 March when next year has none", () => {
    expect(parseDayText("29/2", "dmy", new Date(2028, 2, 5))).toBeNull();
    expect(parseDayText("29/2", "dmy", new Date(2027, 0, 5))).toBeNull();
    expect(parseDayText("29/2", "dmy", new Date(2028, 0, 5))).toEqual({ y: 2028, m: 2, d: 29 });
  });
});

describe("European decimals in numbers", () => {
  const core = propertyType("number");
  const config = core.defaultConfig();
  it("reads a comma before one or two digits as the decimal point", () => {
    expect(core.parse("1,5%", config)).toBeCloseTo(0.015);
    expect(core.parse("€3,50", config)).toBe(3.5);
    expect(core.parse("3,50 €", config)).toBe(3.5);
    expect(core.parse("1.234,56", config)).toBe(1234.56);
    expect(core.parse("-2,5", config)).toBe(-2.5);
  });
  it("keeps thousands separators", () => {
    expect(core.parse("1,234", config)).toBe(1234);
    expect(core.parse("1,234,567", config)).toBe(1234567);
    expect(core.parse("1,234.5", config)).toBe(1234.5);
    expect(core.parse("£1,200", config)).toBe(1200);
  });
});

describe("number format a value spells", () => {
  it("reads symbols before or after the number, and negatives", () => {
    expect(typedNumberFormat("1,5%")).toBe("percent");
    expect(typedNumberFormat("-45%")).toBe("percent");
    expect(typedNumberFormat("3,50 €")).toBe("currency_eur");
    expect(typedNumberFormat("12£")).toBe("currency_gbp");
    expect(typedNumberFormat("-$5")).toBe("currency_usd");
    expect(typedNumberFormat("C$12")).toBe("currency_cad");
    expect(typedNumberFormat("A$12")).toBe("currency_aud");
    expect(typedNumberFormat("US$12")).toBe("currency_usd");
    expect(typedNumberFormat("12")).toBeNull();
    expect(typedNumberFormat("$")).toBeNull();
  });
});

describe("names with a modifier", () => {
  const type = (name: string) => suggestPropertyType(name, "en-GB");
  it("takes the noun, not a leading modifier", () => {
    expect(type("Payment status")).toEqual({ type: "status" });
    expect(type("Order state")).toEqual({ type: "status" });
    expect(type("Email opens")).toBeNull();
    expect(type("Mobile app")).toBeNull();
    expect(type("Website traffic")).toBeNull();
    expect(type("Link clicks")).toBeNull();
  });
  it("still reads contact and link nouns", () => {
    expect(type("Work email")).toEqual({ type: "email" });
    expect(type("Contact email address")).toEqual({ type: "email" });
    expect(type("Mobile number")).toEqual({ type: "phone" });
    expect(type("Personal website")).toEqual({ type: "url" });
    expect(type("Phone (work)")).toEqual({ type: "phone" });
    expect(type("Price per seat")).toEqual({ type: "number", config: { format: "currency_gbp" } });
  });
});

describe("every row loaded", () => {
  const result = { nextCursor: null, groups: undefined, hiddenGroups: undefined };
  it("is true only when nothing hides a row", () => {
    expect(allRowsLoaded({ layout: "table", result })).toBe(true);
    expect(allRowsLoaded({ layout: "table", result: null })).toBe(false);
    expect(allRowsLoaded({ layout: "table", result: { ...result, nextCursor: "x" } })).toBe(false);
    expect(allRowsLoaded({ layout: "calendar", result })).toBe(false);
    expect(allRowsLoaded({ layout: "table", search: " a ", result })).toBe(false);
    expect(
      allRowsLoaded({
        layout: "table",
        filter: { op: "and", conditions: [{ property: "p", operator: "is", value: 1 }] },
        result,
      }),
    ).toBe(false);
    expect(allRowsLoaded({ layout: "table", filter: { op: "and", conditions: [] }, result })).toBe(
      true,
    );
    expect(
      allRowsLoaded({
        layout: "board",
        result: { nextCursor: null, groups: [{ nextCursor: "y" } as any] },
      }),
    ).toBe(false);
  });
});
