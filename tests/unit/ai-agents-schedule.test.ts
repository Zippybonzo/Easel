import {
  nextRunFor,
  nextScheduleRun,
  scheduleZoneOf,
  triggerDueAt,
  zonedTimeToUtc,
} from "@/server/ai/agents/schedule";
import { describe, expect, it } from "vitest";

type T = Parameters<typeof nextScheduleRun>[0];
const t = (over: Partial<T>): T => ({ id: "t", type: "schedule", every: "day", ...over }) as T;

describe("next run calculation", () => {
  const cases: [string, Partial<T>, string, string][] = [
    [
      "hourly goes to the next top of the hour",
      { every: "hour" },
      "2026-03-04T10:20:00Z",
      "2026-03-04T11:00:00.000Z",
    ],
    [
      "hourly on the hour moves a full hour on",
      { every: "hour" },
      "2026-03-04T10:00:00Z",
      "2026-03-04T11:00:00.000Z",
    ],
    [
      "daily later today",
      { every: "day", hour: 9 },
      "2026-03-04T06:00:00Z",
      "2026-03-04T09:00:00.000Z",
    ],
    [
      "daily already passed goes to tomorrow",
      { every: "day", hour: 9 },
      "2026-03-04T09:00:00Z",
      "2026-03-05T09:00:00.000Z",
    ],
    [
      "daily in Tokyo is the previous UTC day",
      { every: "day", hour: 9, timezone: "Asia/Tokyo" },
      "2026-03-04T10:00:00Z",
      "2026-03-05T00:00:00.000Z",
    ],
    [
      "weekly on Monday",
      { every: "week", weekday: 1, hour: 9 },
      "2026-03-04T10:00:00Z",
      "2026-03-09T09:00:00.000Z",
    ],
    [
      "weekly the same weekday later in the day",
      { every: "week", weekday: 3, hour: 15 },
      "2026-03-04T10:00:00Z",
      "2026-03-04T15:00:00.000Z",
    ],
    [
      "weekly Sunday is 0",
      { every: "week", weekday: 0, hour: 8 },
      "2026-03-04T10:00:00Z",
      "2026-03-08T08:00:00.000Z",
    ],
    [
      "monthly on the 15th",
      { every: "month", day: 15, hour: 9 },
      "2026-03-04T10:00:00Z",
      "2026-03-15T09:00:00.000Z",
    ],
    [
      "monthly after the day goes to next month",
      { every: "month", day: 2, hour: 9 },
      "2026-03-04T10:00:00Z",
      "2026-04-02T09:00:00.000Z",
    ],
    [
      "monthly the 31st clamps to a 30-day month",
      { every: "month", day: 31, hour: 9 },
      "2026-04-05T10:00:00Z",
      "2026-04-30T09:00:00.000Z",
    ],
    [
      "monthly the 31st clamps to February",
      { every: "month", day: 31, hour: 9 },
      "2026-02-05T10:00:00Z",
      "2026-02-28T09:00:00.000Z",
    ],
    [
      "monthly the 29th clamps in a non-leap year",
      { every: "month", day: 29, hour: 9 },
      "2026-02-10T10:00:00Z",
      "2026-02-28T09:00:00.000Z",
    ],
    [
      "monthly the 29th exists in a leap year",
      { every: "month", day: 29, hour: 9 },
      "2028-02-10T10:00:00Z",
      "2028-02-29T09:00:00.000Z",
    ],
    [
      "monthly rolls over the year",
      { every: "month", day: 1, hour: 9 },
      "2026-12-15T10:00:00Z",
      "2027-01-01T09:00:00.000Z",
    ],
    // New York is UTC-5 before 2026-03-08 02:00 and UTC-4 after.
    [
      "9:00 in New York before spring forward",
      { every: "day", hour: 9, timezone: "America/New_York" },
      "2026-03-07T20:00:00Z",
      "2026-03-08T13:00:00.000Z",
    ],
    [
      "9:00 in New York the day after spring forward keeps the wall time",
      { every: "day", hour: 9, timezone: "America/New_York" },
      "2026-03-08T14:00:00Z",
      "2026-03-09T13:00:00.000Z",
    ],
    [
      "a skipped 2:30 runs an hour later that day",
      { every: "day", hour: 2, timezone: "America/New_York" },
      "2026-03-08T00:00:00Z",
      "2026-03-08T07:00:00.000Z",
    ],
    [
      "an ambiguous 1:00 runs at its first occurrence",
      { every: "day", hour: 1, timezone: "America/New_York" },
      "2026-11-01T00:00:00Z",
      "2026-11-01T05:00:00.000Z",
    ],
    // Paris is UTC+1 until 2026-03-29 01:00 UTC, then UTC+2; back to UTC+1 on 2026-10-25.
    [
      "a skipped 2:30 in Paris runs an hour later, not earlier",
      { every: "day", hour: 2, timezone: "Europe/Paris" },
      "2026-03-28T22:00:00Z",
      "2026-03-29T01:00:00.000Z",
    ],
    [
      "9:00 in Paris the day after spring forward keeps the wall time",
      { every: "day", hour: 9, timezone: "Europe/Paris" },
      "2026-03-29T08:00:00Z",
      "2026-03-30T07:00:00.000Z",
    ],
    [
      "an ambiguous 2:00 in Paris runs at its first occurrence",
      { every: "day", hour: 2, timezone: "Europe/Paris" },
      "2026-10-24T22:00:00Z",
      "2026-10-25T00:00:00.000Z",
    ],
    [
      "a skipped hour in Sydney (clocks go forward in October) runs later",
      { every: "day", hour: 2, timezone: "Australia/Sydney" },
      "2026-10-03T00:00:00Z",
      "2026-10-03T16:00:00.000Z",
    ],
    [
      "9:00 in London in summer is UTC+1",
      { every: "day", hour: 9, timezone: "Europe/London" },
      "2026-07-01T00:00:00Z",
      "2026-07-01T08:00:00.000Z",
    ],
    [
      "half-hour offsets (Kolkata)",
      { every: "day", hour: 9, timezone: "Asia/Kolkata" },
      "2026-03-04T00:00:00Z",
      "2026-03-04T03:30:00.000Z",
    ],
    [
      "weekly across the autumn change",
      { every: "week", weekday: 1, hour: 9, timezone: "America/New_York" },
      "2026-10-30T12:00:00Z",
      "2026-11-02T14:00:00.000Z",
    ],
    [
      "an unknown timezone falls back to UTC",
      { every: "day", hour: 9, timezone: "Mars/Olympus" },
      "2026-03-04T00:00:00Z",
      "2026-03-04T09:00:00.000Z",
    ],
    [
      "a missing hour defaults to 9:00",
      { every: "day" },
      "2026-03-04T00:00:00Z",
      "2026-03-04T09:00:00.000Z",
    ],
  ];
  for (const [name, trigger, from, expected] of cases)
    it(name, () => expect(nextScheduleRun(t(trigger), new Date(from))).toBe(expected));

  it("always lands strictly after the instant it is asked from", () => {
    const trigger = t({ every: "day", hour: 9, timezone: "America/New_York" });
    let at = new Date("2026-03-01T00:00:00Z").getTime();
    for (let i = 0; i < 400; i++) {
      const next = new Date(nextScheduleRun(trigger, at)).getTime();
      expect(next).toBeGreaterThan(at);
      expect(next - at).toBeLessThanOrEqual(25 * 3_600_000);
      at = next;
    }
  });

  it("zonedTimeToUtc round-trips an ordinary time", () => {
    expect(new Date(zonedTimeToUtc(2026, 6, 1, 12, 0, "America/Los_Angeles")).toISOString()).toBe(
      "2026-06-01T19:00:00.000Z",
    );
  });

  it("picks the earliest of several schedules and ignores other triggers", () => {
    const from = new Date("2026-03-04T10:00:00Z");
    expect(
      nextRunFor(
        [
          t({ every: "week", weekday: 1, hour: 9 }),
          t({ every: "day", hour: 12, id: "b" }),
          { id: "w", type: "webhook" },
        ],
        from,
      ),
    ).toBe("2026-03-04T12:00:00.000Z");
    expect(nextRunFor([{ id: "w", type: "webhook" }], from)).toBeNull();
  });

  it("finds which trigger a due time belongs to", () => {
    const a = t({ id: "a", every: "day", hour: 9 });
    const b = t({ id: "b", every: "week", weekday: 1, hour: 12 });
    expect(triggerDueAt([a, b], "2026-03-09T12:00:00.000Z")?.id).toBe("b");
    expect(triggerDueAt([a, b], "2026-03-05T09:00:00.000Z")?.id).toBe("a");
  });
});

describe("the time zone a background run uses", () => {
  const sched = (over: Partial<T>) => t({ ...over });
  it("prefers the schedule that fired, then the first schedule with a zone", () => {
    const a = sched({ id: "a", timezone: "Europe/Paris" });
    const b = sched({ id: "b", timezone: "Asia/Tokyo" });
    expect(scheduleZoneOf([a, b], b)).toBe("Asia/Tokyo");
    expect(scheduleZoneOf([a, b])).toBe("Europe/Paris");
    expect(scheduleZoneOf([sched({ id: "c" }), b])).toBe("Asia/Tokyo");
  });
  it("is null when nothing has a usable zone", () => {
    expect(scheduleZoneOf([])).toBeNull();
    expect(scheduleZoneOf([{ id: "w", type: "webhook" }])).toBeNull();
    expect(scheduleZoneOf([sched({ timezone: "Mars/Olympus" })])).toBeNull();
  });
});
