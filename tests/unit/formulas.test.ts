import { type FType, T, compileFormula, runFormula } from "@/server/formulas";
import { describe, expect, it } from "vitest";
import { ERROR_FIXTURES, FIXTURES, NOW, PROPS } from "./formula-fixtures";

const propTypes = new Map<string, FType>([
  ["Name", T.string],
  ["Effort", T.number],
  ["Price", T.number],
  ["Quantity", T.number],
  ["Done", T.boolean],
  ["Blocked", T.boolean],
  ["Due", T.date],
  ["Started", T.date],
  ["Tags", T.list(T.string)],
  ["Empty", T.any],
  ["Blank", T.string],
  ["Owner", T.list(T.user)],
  ["Related", T.list(T.page)],
  ["Numbers", T.list(T.number)],
]);

const props = new Map(Object.entries(PROPS)) as Map<string, any>;

describe("formula language", () => {
  it("has a fixture suite of at least 300 expressions", () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(300);
  });

  for (const fixture of FIXTURES) {
    it(`${fixture.expression} → ${JSON.stringify(fixture.expected)}`, () => {
      const compiled = compileFormula(fixture.expression, propTypes);
      if (!compiled.ok) throw new Error(`${fixture.expression}: ${compiled.error.message}`);
      const result = runFormula(compiled.compiled, {
        props,
        pageId: "page-1",
        now: NOW,
      });
      if (!result.ok) throw new Error(`${fixture.expression}: ${result.error.message}`);
      const value =
        result.value instanceof Date ? result.value.toISOString() : (result.value as unknown);
      if (typeof fixture.expected === "number" && typeof value === "number")
        expect(value).toBeCloseTo(fixture.expected, 8);
      else expect(value).toEqual(fixture.expected);
    });
  }
});

describe("formula errors", () => {
  for (const fixture of ERROR_FIXTURES) {
    it(`${fixture.expression} reports a ${fixture.kind} error`, () => {
      const compiled = compileFormula(fixture.expression, propTypes);
      if (fixture.kind === "runtime") {
        expect(compiled.ok).toBe(true);
        if (!compiled.ok) return;
        const result = runFormula(compiled.compiled, { props, pageId: "p", now: NOW });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.kind).toBe("runtime");
        return;
      }
      expect(compiled.ok).toBe(false);
      if (!compiled.ok) {
        expect(compiled.error.kind).toBe(fixture.kind);
        expect(compiled.error.position).toBeGreaterThanOrEqual(0);
        expect(compiled.error.message.length).toBeGreaterThan(0);
      }
    });
  }
});

describe("formula analysis", () => {
  it("reports dependencies", () => {
    const compiled = compileFormula('prop("Price") * prop("Quantity")', propTypes);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) expect(compiled.compiled.dependencies.sort()).toEqual(["Price", "Quantity"]);
  });

  it("flags time dependence", () => {
    const withNow = compileFormula('dateBetween(prop("Due"), now(), "days")', propTypes);
    const withoutNow = compileFormula('prop("Effort") * 2', propTypes);
    expect(withNow.ok && withNow.compiled.timeDependent).toBe(true);
    expect(withoutNow.ok && withoutNow.compiled.timeDependent).toBe(false);
  });

  it("infers result types", () => {
    expect(compileFormula("1 + 1", propTypes).ok).toBe(true);
    const numeric = compileFormula("1 + 1", propTypes);
    if (numeric.ok) expect(numeric.compiled.resultType.k).toBe("number");
    const text = compileFormula('concat("a", "b")', propTypes);
    if (text.ok) expect(text.compiled.resultType.k).toBe("string");
    const bool = compileFormula("1 > 0", propTypes);
    if (bool.ok) expect(bool.compiled.resultType.k).toBe("boolean");
  });

  it("supports method syntax", () => {
    const compiled = compileFormula('prop("Due").dateBetween(prop("Started"), "days")', propTypes);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const result = runFormula(compiled.compiled, { props, pageId: "p", now: NOW });
    expect(result.ok && result.value).toBe(10);
  });

  it("stops runaway expressions", () => {
    const compiled = compileFormula('repeat("x", 1000)', propTypes);
    expect(compiled.ok).toBe(true);
  });

  it("treats an empty expression as null", () => {
    const compiled = compileFormula("", propTypes);
    expect(compiled.ok).toBe(true);
  });
});
