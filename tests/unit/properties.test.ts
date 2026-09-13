import { propertyRegistry, propertyType } from "@/database/properties/registry";
import { propertyTypeIds } from "@/database/properties/registry.types";
import { describe, expect, it } from "vitest";

const lookup = {
  options: [
    { id: "opt1", name: "Backlog", color: "gray", sortIndex: 1, group: "todo" as const },
    { id: "opt2", name: "Doing", color: "blue", sortIndex: 2, group: "in_progress" as const },
  ],
  users: new Map([["u1", { id: "u1", name: "Ada", avatarUrl: null }]]),
  pages: new Map([["p1", { id: "p1", title: "Cover art", icon: null }]]),
  files: new Map([["f1", { id: "f1", name: "sketch.png", mime: "image/png" }]]),
};

describe("property registry", () => {
  it("registers every declared type", () => {
    for (const id of propertyTypeIds) expect(propertyRegistry[id]).toBeDefined();
    expect(Object.keys(propertyRegistry)).toHaveLength(propertyTypeIds.length);
  });

  it("round-trips an empty value through validate and serialise", () => {
    for (const id of propertyTypeIds) {
      const core = propertyType(id);
      const config = core.defaultConfig();
      const empty = core.empty();
      const validated = core.validate(empty, config);
      expect(validated.ok, `${id} should accept its own empty value`).toBe(true);
      const serialised = core.serialise(empty, config, lookup as any);
      expect(serialised).toHaveProperty("json");
      expect(core.isEmpty(empty, config)).toBe(true);
    }
  });

  it("declares at least one aggregation everywhere", () => {
    for (const id of propertyTypeIds)
      expect(propertyType(id).aggregations.length).toBeGreaterThan(0);
  });
});

describe("number property", () => {
  const core = propertyType("number");
  const config = { ...core.defaultConfig(), format: "number_with_commas" as const };

  it("parses plain and formatted numbers", () => {
    expect(core.parse("1234", config)).toBe(1234);
    expect(core.parse("1,234.5", config)).toBe(1234.5);
    expect(core.parse("£42", config)).toBe(42);
    expect(core.parse("50%", config)).toBe(0.5);
    expect(core.parse("", config)).toBe(null);
    expect(core.parse("abc", config)).toBeUndefined();
  });

  it("rejects non-numeric values", () => {
    expect(core.validate("abc", config).ok).toBe(false);
    expect(core.validate(12, config)).toEqual({ ok: true, value: 12 });
  });

  it("formats currency", () => {
    const text = core.toText(1234.5, { ...config, format: "currency_gbp" });
    expect(text).toContain("1,234.5");
  });
});

describe("date property", () => {
  const core = propertyType("date");
  const config = core.defaultConfig();

  it("parses ISO dates and ranges", () => {
    const single = core.parse("2026-01-02", config) as any;
    expect(single.start.startsWith("2026-01-02")).toBe(true);
    const range = core.parse("2026-01-02 → 2026-01-05", config) as any;
    expect(range.end.startsWith("2026-01-05")).toBe(true);
  });

  it("rejects an end before the start", () => {
    const result = core.validate({ start: "2026-01-05", end: "2026-01-01" }, config);
    expect(result.ok).toBe(false);
  });

  it("serialises to a sortable date column", () => {
    const s = core.serialise({ start: "2026-01-02T10:00:00.000Z" }, config);
    expect(s.date).toBe("2026-01-02T10:00:00.000Z");
    expect(typeof s.number).toBe("number");
  });
});

describe("select and status", () => {
  it("creates new options with a new: marker", () => {
    const core = propertyType("select");
    expect(core.parse("Shipped", core.defaultConfig(), lookup as any)).toBe("new:Shipped");
    expect(core.parse("Backlog", core.defaultConfig(), lookup as any)).toBe("opt1");
  });

  it("filters by status group", () => {
    const core = propertyType("status");
    const matches = core.matches("opt2", {
      operator: "group_is",
      operand: "in_progress",
      config: {},
      options: lookup.options as any,
      now: new Date(),
    });
    expect(matches).toBe(true);
  });
});

describe("url and email validation", () => {
  it("accepts valid values and rejects bad ones", () => {
    expect(propertyType("url").validate("https://example.com", {}).ok).toBe(true);
    expect(propertyType("url").validate("javascript:alert(1)", {}).ok).toBe(false);
    expect(propertyType("email").validate("a@b.co", {}).ok).toBe(true);
    expect(propertyType("email").validate("nope", {}).ok).toBe(false);
    expect(propertyType("phone").validate("+44 20 7946 0000", {}).ok).toBe(true);
  });
});

describe("place property", () => {
  it("rejects out-of-range coordinates", () => {
    const core = propertyType("place");
    expect(core.validate({ name: "X", lat: 200, lng: 0 }, {}).ok).toBe(false);
    expect(core.validate({ name: "X", lat: 51.5, lng: -0.12 }, {}).ok).toBe(true);
  });
});
