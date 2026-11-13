import { describeDay, parseDayText } from "@/database/date-input";
import { parseCellText, parseDateText, pastedNumberFormats } from "@/database/views/table/paste";
import { describe, expect, it } from "vitest";

// Friday 13 November 2026, mid-morning.
const now = new Date(2026, 10, 13, 10, 30);

describe("days people type", () => {
  it("takes full dates in the locale's order first", () => {
    expect(parseDayText("3/12/2026", "dmy", now)).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDayText("3/12/2026", "mdy", now)).toEqual({ y: 2026, m: 3, d: 12 });
    expect(parseDayText("2026/12/03", "ymd", now)).toEqual({ y: 2026, m: 12, d: 3 });
    // A month-first locale never swaps an impossible date into a day-first one.
    expect(parseDayText("20/11/2026", "mdy", now)).toBeNull();
  });

  it("reads what people say", () => {
    expect(parseDayText("fri", "dmy", now)).toEqual({ y: 2026, m: 11, d: 20 });
    expect(parseDayText("tomorrow", "dmy", now)).toEqual({ y: 2026, m: 11, d: 14 });
    expect(parseDayText("in 2 weeks", "dmy", now)).toEqual({ y: 2026, m: 11, d: 27 });
    expect(parseDayText("dec 3", "dmy", now)).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDayText("3 Dec", "mdy", now)).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDayText("next monday", "dmy", now)).toEqual({ y: 2026, m: 11, d: 16 });
  });

  it("reads a day and month in the locale's order, in the year ahead", () => {
    expect(parseDayText("3/12", "dmy", now)).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDayText("3/12", "mdy", now)).toEqual({ y: 2027, m: 3, d: 12 });
    expect(parseDayText("13.11", "dmy", now)).toEqual({ y: 2026, m: 11, d: 13 });
    expect(parseDayText("31/2", "dmy", now)).toBeNull();
  });

  it("is null for anything else", () => {
    expect(parseDayText("", "dmy", now)).toBeNull();
    expect(parseDayText("soon", "dmy", now)).toBeNull();
    expect(parseDayText("42", "dmy", now)).toBeNull();
  });
});

describe("day hint", () => {
  it("names the day in the locale's order, with a year only when it is not this one", () => {
    expect(describeDay({ y: 2026, m: 11, d: 20 }, "dmy", now)).toBe("Friday, 20 November");
    expect(describeDay({ y: 2026, m: 11, d: 20 }, "mdy", now)).toBe("Friday, November 20");
    expect(describeDay({ y: 2027, m: 3, d: 12 }, "dmy", now)).toBe("Friday, 12 March 2027");
    expect(describeDay({ y: 2027, m: 3, d: 12 }, "mdy", now)).toBe("Friday, March 12, 2027");
  });
});

describe("pasting dates people say", () => {
  const today = new Date();
  const utcDay = (d: Date) =>
    new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

  it("falls back to natural dates after the strict formats", () => {
    expect(parseDateText("tomorrow")).toEqual({ start: utcDay(tomorrow), hasTime: false });
    expect(parseDateText("today → tomorrow")).toEqual({
      start: utcDay(today),
      end: utcDay(tomorrow),
      hasTime: false,
    });
    expect(parseDateText("tomorrow at 3pm", "UTC")).toEqual({
      start: new Date(utcDay(tomorrow)).toISOString().replace("T00:00", "T15:00"),
      hasTime: true,
    });
    // Strict formats still win.
    expect(parseDateText("30/09/2026")).toMatchObject({ start: "2026-09-30T00:00:00.000Z" });
    expect(parseDateText("soon")).toBeUndefined();
  });

  it("reads numbers in the order the property shows dates in", () => {
    const prop = (dateFormat?: string) =>
      ({
        id: "d",
        type: "date",
        name: "When",
        config: dateFormat ? { dateFormat } : {},
      }) as any;
    const ctx = { members: [] };
    expect(parseCellText(prop("month_day_year"), "09/30/2026", ctx)).toEqual({
      ok: true,
      value: { start: "2026-09-30T00:00:00.000Z", hasTime: false },
    });
    expect(parseCellText(prop(), "09/30/2026", ctx)).toEqual({ ok: false });
    expect(parseCellText(prop(), "30/09/2026", ctx)).toMatchObject({ ok: true });
  });
});

describe("pasting dates into a default-format column", () => {
  const ctx = { members: [], timezone: "UTC", dateOrder: "mdy" as const };
  const prop = { id: "d", type: "date", name: "Date", config: {} } as any;
  it("reads numeric dates in the viewer's order", () => {
    expect(parseCellText(prop, "3/4/2026", ctx)).toEqual({
      ok: true,
      value: { start: "2026-03-04T00:00:00.000Z", hasTime: false },
    });
  });
  it("lets the column's own format win", () => {
    const dmy = { ...prop, config: { dateFormat: "day_month_year" } };
    expect(parseCellText(dmy, "3/4/2026", ctx)).toMatchObject({
      value: { start: "2026-04-03T00:00:00.000Z" },
    });
  });
});

describe("pasted percent and money in a plain Number column", () => {
  const num = {
    id: "n",
    type: "number",
    name: "Share",
    config: { format: "number", showAs: "number" },
  } as any;
  const row = (id: string, v: unknown = null) => ({ id, values: { n: v } }) as any;
  it("adopts the typed format when nothing else holds a number", () => {
    const rows = [row("a"), row("b")];
    const plan = { updates: [{ pageId: "a", values: { n: 0.4 } }] };
    expect(pastedNumberFormats([["Share"], ["40%"], ["5%"]], 0, [num], rows, plan)).toEqual([
      { property: num, format: "percent" },
    ]);
  });
  it("leaves a column alone that already has numbers, mixed formats or bare numbers", () => {
    const plan = { updates: [] };
    expect(pastedNumberFormats([["40%"]], 0, [num], [row("a", 3)], plan)).toEqual([]);
    expect(pastedNumberFormats([["40%"], ["$5"]], 0, [num], [row("a")], plan)).toEqual([]);
    expect(pastedNumberFormats([["40%"], ["5"]], 0, [num], [row("a")], plan)).toEqual([]);
  });
});
