import { dayBound, ftsMatch, whenToAfter } from "@/lib/chat/search";
import { describe, expect, it } from "vitest";

describe("chat search options", () => {
  it("turns days into UTC bounds and refuses anything else", () => {
    expect(dayBound("2026-03-14")).toBe("2026-03-14T00:00:00.000Z");
    expect(dayBound("2026-03-14", true)).toBe("2026-03-15T00:00:00.000Z");
    expect(dayBound("2026-12-31", true)).toBe("2027-01-01T00:00:00.000Z");
    for (const bad of ["2026-02-30", "2026-3-14", "yesterday", "", null, undefined])
      expect(dayBound(bad)).toBeNull();
  });

  it("puts visibility inside the full-text match", () => {
    expect(ftsMatch("W", `"launch"*`, ["A"])).toBe(`ws:"W" AND room:"A" AND body:("launch"*)`);
    expect(ftsMatch("W", `"launch"*`, ["A", "B"])).toBe(
      `ws:"W" AND room:("A" OR "B") AND body:("launch"*)`,
    );
  });

  it("counts time ranges back from today", () => {
    const now = new Date("2026-12-04T09:00:00Z");
    expect(whenToAfter("any", now)).toBeNull();
    expect(whenToAfter("day", now)).toBe("2026-12-03");
    expect(whenToAfter("week", now)).toBe("2026-11-27");
    expect(whenToAfter("year", now)).toBe("2025-12-04");
  });
});
