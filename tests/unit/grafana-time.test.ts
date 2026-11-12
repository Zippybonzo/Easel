import {
  DEFAULT_RANGE,
  describeRange,
  normaliseRange,
  parseTime,
  resolveRange,
  shiftRange,
  shortRange,
  validateRange,
} from "@/lib/grafana/time";
import { describe, expect, it } from "vitest";

// A Wednesday afternoon, in the test runner's local time.
const NOW = new Date(2026, 9, 21, 15, 42, 30, 500).getTime();
const at = (...args: [number, number, number, number?, number?, number?, number?]) =>
  new Date(...(args as [number, number, number, number, number, number, number])).getTime();

describe("parseTime", () => {
  it("reads relative times", () => {
    expect(parseTime("now", { now: NOW })).toBe(NOW);
    expect(parseTime("now-6h", { now: NOW })).toBe(NOW - 6 * 3_600_000);
    expect(parseTime("now-1d+2h", { now: NOW })).toBe(NOW - 22 * 3_600_000);
    expect(parseTime("now-1M", { now: NOW })).toBe(at(2026, 8, 21, 15, 42, 30, 500));
  });

  it("rounds to calendar units, to the end of the unit for the end of a range", () => {
    expect(parseTime("now/d", { now: NOW })).toBe(at(2026, 9, 21));
    expect(parseTime("now/d", { now: NOW, roundUp: true })).toBe(at(2026, 9, 22) - 1);
    expect(parseTime("now-1d/d", { now: NOW })).toBe(at(2026, 9, 20));
    // Weeks start on Monday by default.
    expect(parseTime("now/w", { now: NOW })).toBe(at(2026, 9, 19));
    expect(parseTime("now/w", { now: NOW, weekStart: 0 })).toBe(at(2026, 9, 18));
    expect(parseTime("now/M", { now: NOW })).toBe(at(2026, 9, 1));
    expect(parseTime("now/y", { now: NOW, roundUp: true })).toBe(at(2027, 0, 1) - 1);
  });

  it("reads absolute times, dates and epochs", () => {
    expect(parseTime("2026-10-24 19:13:45")).toBe(at(2026, 9, 24, 19, 13, 45));
    expect(parseTime("2026-10-24")).toBe(at(2026, 9, 24));
    expect(parseTime("2026-10-24", { roundUp: true })).toBe(at(2026, 9, 24, 23, 59, 59, 999));
    expect(parseTime("1761300000000")).toBe(1761300000000);
    expect(parseTime("1761300000")).toBe(1761300000000);
    expect(parseTime("2026-10-24T19:13:45Z")).toBe(Date.UTC(2026, 9, 24, 19, 13, 45));
  });

  it("rejects what it can't read", () => {
    expect(parseTime("")).toBeNull();
    expect(parseTime("yesterday")).toBeNull();
    expect(parseTime("now-")).toBeNull();
    expect(parseTime("now-5x")).toBeNull();
  });
});

describe("ranges", () => {
  it("resolves and validates", () => {
    expect(resolveRange({ from: "now-1h", to: "now" }, { now: NOW })).toEqual({
      from: NOW - 3_600_000,
      to: NOW,
    });
    expect(resolveRange({ from: "now-1d/d", to: "now-1d/d" }, { now: NOW })).toEqual({
      from: at(2026, 9, 20),
      to: at(2026, 9, 21) - 1,
    });
    expect(validateRange({ from: "now", to: "now-1h" })).toMatch(/before/);
    expect(validateRange({ from: "soon", to: "now" })).toMatch(/From/);
    expect(validateRange({ from: "now-1h", to: "now" })).toBeNull();
  });

  it("describes ranges the way Grafana does", () => {
    expect(describeRange({ from: "now-6h", to: "now" })).toBe("Last 6 hours");
    expect(describeRange({ from: "now-90m", to: "now" })).toBe("Last 90 minutes");
    expect(describeRange({ from: "now-1d/d", to: "now-1d/d" })).toBe("Yesterday");
    expect(describeRange({ from: "2026-10-24 19:13:45", to: "2026-10-25 11:51:54" })).toBe(
      "2026-10-24 19:13:45 to 2026-10-25 11:51:54",
    );
    expect(shortRange({ from: "now-6h", to: "now" })).toBe("6h");
    expect(shortRange({ from: "now/d", to: "now" })).toBe("Today so far");
  });

  it("moves and widens ranges", () => {
    const back = shiftRange({ from: "now-1h", to: "now" }, -1, NOW);
    expect(resolveRange(back, { now: NOW })).toEqual({
      from: Math.floor((NOW - 2 * 3_600_000) / 1000) * 1000,
      to: Math.floor((NOW - 3_600_000) / 1000) * 1000,
    });
    // Moving forward past now pins the range to now again.
    expect(shiftRange(back, 1, NOW).to).toBe("now");
    const wide = resolveRange(shiftRange({ from: "now-1h", to: "now" }, "out", NOW), { now: NOW })!;
    expect(wide.to - wide.from).toBeGreaterThanOrEqual(2 * 3_600_000 - 2000);
  });

  it("upgrades the preset keys older blocks stored", () => {
    expect(normaliseRange("24h")).toEqual({ from: "now-24h", to: "now" });
    expect(normaliseRange({ from: "now-7d", to: "now" })).toEqual({ from: "now-7d", to: "now" });
    expect(normaliseRange({ from: "now", to: "now-7d" })).toEqual(DEFAULT_RANGE);
    expect(normaliseRange(42)).toEqual(DEFAULT_RANGE);
  });
});
