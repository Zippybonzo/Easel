import {
  formatDateValue,
  localeDateOrder,
  localeUses12Hour,
  localeWeekStart,
} from "@/database/properties/date";
import { formatDateInput, formatTimeInput, parseDateInput, parseTimeInput } from "@/ui/date-picker";
import { describe, expect, it } from "vitest";

const allDay = { start: "2026-11-14T00:00:00.000Z", hasTime: false };
const timed = { start: "2026-11-14T15:05:00.000Z", hasTime: true };

describe("date formatting follows the viewer's locale by default", () => {
  it("writes the date the locale's way", () => {
    const cfg = { dateFormat: "default", timeFormat: "default" } as const;
    expect(formatDateValue(allDay, cfg, { locale: "en-US" })).toBe("Nov 14, 2026");
    expect(formatDateValue(allDay, cfg, { locale: "en-GB" })).toBe("14 Nov 2026");
  });

  it("uses the locale's clock unless a format is chosen", () => {
    const cfg = { dateFormat: "default", timeFormat: "default" } as const;
    expect(formatDateValue(timed, cfg, { locale: "en-US", timezone: "UTC" })).toBe(
      "Nov 14, 2026 3:05 PM",
    );
    expect(formatDateValue(timed, cfg, { locale: "en-GB", timezone: "UTC" })).toBe(
      "14 Nov 2026 15:05",
    );
    expect(
      formatDateValue(
        timed,
        { dateFormat: "default", timeFormat: "24" },
        { locale: "en-US", timezone: "UTC" },
      ),
    ).toBe("Nov 14, 2026 15:05");
    expect(
      formatDateValue(
        timed,
        { dateFormat: "default", timeFormat: "12" },
        { locale: "en-GB", timezone: "UTC" },
      ),
    ).toBe("14 Nov 2026 3:05 PM");
  });

  it("treats a config without a format as the default", () => {
    expect(formatDateValue(allDay, {} as never, { locale: "en-US" })).toBe("Nov 14, 2026");
  });

  it("keeps explicitly chosen formats", () => {
    const at = (dateFormat: string) =>
      formatDateValue(allDay, { dateFormat, timeFormat: "24" } as never, { locale: "en-US" });
    expect(at("day_month_year")).toBe("14/11/2026");
    expect(at("month_day_year")).toBe("11/14/2026");
    expect(at("year_month_day")).toBe("2026/11/14");
    expect(at("full")).toBe("November 14, 2026");
  });

  it("reads date order, clock and first weekday from the locale", () => {
    expect(localeDateOrder("en-US")).toBe("mdy");
    expect(localeDateOrder("en-GB")).toBe("dmy");
    expect(localeDateOrder("ja-JP")).toBe("ymd");
    expect(localeUses12Hour("en-US")).toBe(true);
    expect(localeUses12Hour("de-DE")).toBe(false);
    expect(localeWeekStart("en-US")).toBe(0);
    expect(localeWeekStart("en-GB")).toBe(1);
    expect(localeWeekStart("de-DE")).toBe(1);
  });
});

describe("date picker inputs in the locale's order", () => {
  it("round-trips month-first input through UTC", () => {
    expect(formatDateInput("2026-12-03T00:00:00.000Z", "mdy")).toBe("12/03/2026");
    expect(parseDateInput("12/03/2026", "mdy")).toEqual({ y: 2026, m: 12, d: 3 });
    expect(parseDateInput("12/03/2026")).toEqual({ y: 2026, m: 3, d: 12 });
    expect(formatDateInput("2026-12-03T00:00:00.000Z", "ymd")).toBe("2026/12/03");
  });

  it("writes and reads 12 hour times", () => {
    expect(formatTimeInput("2026-12-03T15:05:00.000Z", true)).toBe("3:05 PM");
    expect(formatTimeInput("2026-12-03T00:30:00.000Z", true)).toBe("12:30 AM");
    expect(parseTimeInput("3:05 PM")).toEqual({ hh: 15, mm: 5 });
    expect(parseTimeInput("12:30 a")).toEqual({ hh: 0, mm: 30 });
    expect(parseTimeInput("13:00 pm")).toBeNull();
  });
});
