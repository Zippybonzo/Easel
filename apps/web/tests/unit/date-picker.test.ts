import {
  formatDateInput,
  formatTimeInput,
  isoFrom,
  parseDateInput,
  parseTimeInput,
  partsOf,
} from "@/ui/date-picker";
import { describe, expect, it } from "vitest";

describe("parseDateInput", () => {
  it("accepts day-first dates with a four digit year", () => {
    expect(parseDateInput("03/12/2026")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("3/12/2026")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("3.12.2026")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("3-12-2026")).toEqual({ y: 2026, m: 12, d: 3 });
  });

  it("accepts ISO order", () => {
    expect(parseDateInput("2026-12-03")).toEqual({ y: 2026, m: 12, d: 3 });
  });

  it("accepts named months in either order", () => {
    expect(parseDateInput("3 December 2026")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("3 Dec 2026")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("December 3, 2026")).toEqual({ y: 2026, m: 12, d: 3 });
  });

  it("keeps far-future and far-past four digit years intact", () => {
    expect(parseDateInput("01/01/9999")).toEqual({ y: 9999, m: 1, d: 1 });
    expect(parseDateInput("01/01/1900")).toEqual({ y: 1900, m: 1, d: 1 });
  });

  it("rejects a partially typed year rather than committing a year like 0002", () => {
    expect(parseDateInput("03/12/2")).toBeNull();
    expect(parseDateInput("03/12/20")).toBeNull();
    expect(parseDateInput("03/12/202")).toBeNull();
  });

  it("rejects impossible dates", () => {
    expect(parseDateInput("32/01/2026")).toBeNull();
    expect(parseDateInput("29/02/2025")).toBeNull();
    expect(parseDateInput("01/13/2026")).toBeNull();
    expect(parseDateInput("nonsense")).toBeNull();
  });

  it("accepts a real leap day", () => {
    expect(parseDateInput("29/02/2024")).toEqual({ y: 2024, m: 2, d: 29 });
  });
});

describe("parseTimeInput", () => {
  it("accepts 24 hour and 12 hour forms", () => {
    expect(parseTimeInput("09:30")).toEqual({ hh: 9, mm: 30 });
    expect(parseTimeInput("23:59")).toEqual({ hh: 23, mm: 59 });
    expect(parseTimeInput("9")).toEqual({ hh: 9, mm: 0 });
    expect(parseTimeInput("9pm")).toEqual({ hh: 21, mm: 0 });
    expect(parseTimeInput("12am")).toEqual({ hh: 0, mm: 0 });
    expect(parseTimeInput("12pm")).toEqual({ hh: 12, mm: 0 });
  });

  it("rejects out of range values", () => {
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("10:75")).toBeNull();
  });
});

describe("round trip", () => {
  it("keeps the calendar date stable through iso conversion", () => {
    const parsed = parseDateInput("03/12/2026")!;
    const iso = isoFrom({ ...parsed, hh: 0, mm: 0 });
    expect(formatDateInput(iso)).toBe("03/12/2026");
    expect(partsOf(iso)).toEqual({ y: 2026, m: 12, d: 3, hh: 0, mm: 0 });
  });

  it("keeps the time stable through iso conversion", () => {
    const iso = isoFrom({ y: 2026, m: 1, d: 5, hh: 17, mm: 45 });
    expect(formatTimeInput(iso)).toBe("17:45");
    expect(formatDateInput(iso)).toBe("05/01/2026");
  });

  it("does not shift the day for dates near midnight", () => {
    const iso = isoFrom({ y: 2026, m: 3, d: 1, hh: 0, mm: 0 });
    expect(formatDateInput(iso)).toBe("01/03/2026");
    expect(new Date(iso).toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});
