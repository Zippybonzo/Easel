import {
  MOST_RECENT_MAX_SLOT,
  NEEDS_CAP,
  dueState,
  frecency,
  nextDay,
  orderHomeSections,
  rankJumpBackIn,
  selectNeedsYou,
  zoneMidnight,
} from "@/ui/app/home/rank";
import { namesLine } from "@/ui/app/home/wording";
import { describe, expect, it } from "vitest";

// Monday 16 November 2026, 09:00 UTC.
const NOW = Date.parse("2026-11-16T09:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString().slice(0, 10);
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

describe("frecency", () => {
  it("is zero for a page never visited", () => {
    expect(frecency({ days: [], lastVisitAt: null, now: NOW })).toEqual({
      score: 0,
      weekdayHabit: 0,
    });
  });

  it("weights recent days more than old ones, and ignores days past the window", () => {
    const recent = frecency({ days: [daysAgo(1)], lastVisitAt: null, now: NOW }).score;
    const older = frecency({ days: [daysAgo(10)], lastVisitAt: null, now: NOW }).score;
    expect(recent).toBeGreaterThan(older);
    expect(frecency({ days: [daysAgo(7)], lastVisitAt: null, now: NOW }).score).toBeCloseTo(0.5);
    expect(frecency({ days: [daysAgo(30), daysAgo(45)], lastVisitAt: null, now: NOW }).score).toBe(
      0,
    );
    // A day in the future (clock skew) is not counted.
    expect(frecency({ days: [daysAgo(-1)], lastVisitAt: null, now: NOW }).score).toBe(0);
  });

  it("counts each day once, and the last visit's day as a visit day", () => {
    const one = frecency({ days: [daysAgo(3)], lastVisitAt: null, now: NOW }).score;
    expect(frecency({ days: [daysAgo(3), daysAgo(3)], lastVisitAt: null, now: NOW }).score).toBe(
      one,
    );
    const withVisit = frecency({ days: [], lastVisitAt: at(72), now: NOW });
    // Day 3 ago (0.74) plus the recency term 2 × 0.5^(72/12).
    expect(withVisit.score).toBeCloseTo(0.5 ** (3 / 7) + 2 * 0.5 ** 6, 5);
  });

  it("adds a strong, fast-fading bump for the last visit", () => {
    const justNow = frecency({ days: [], lastVisitAt: at(0.1), now: NOW }).score;
    const dayAgo = frecency({ days: [], lastVisitAt: at(24), now: NOW }).score;
    expect(justNow).toBeGreaterThan(2.9);
    expect(dayAgo).toBeLessThan(1.5);
  });

  it("lifts a page opened on this weekday in two or more earlier weeks", () => {
    const mondays = [daysAgo(7), daysAgo(14), daysAgo(21), daysAgo(28)];
    const habit = frecency({ days: mondays, lastVisitAt: `${daysAgo(7)}T09:00:00.000Z`, now: NOW });
    expect(habit.weekdayHabit).toBe(4);
    const once = frecency({ days: [daysAgo(7)], lastVisitAt: null, now: NOW });
    expect(once.weekdayHabit).toBe(0);
    // The same visits a day later are no longer on "today's" weekday.
    const tuesday = frecency({
      days: mondays,
      lastVisitAt: `${daysAgo(7)}T09:00:00.000Z`,
      now: NOW + 86_400_000,
    });
    expect(tuesday.weekdayHabit).toBe(0);
    expect(habit.score).toBeGreaterThan(tuesday.score + 2);
  });
});

describe("Jump back in", () => {
  const page = (id: string, visitedHoursAgo: number, days: string[]) => ({
    id,
    visited_at: at(visitedHoursAgo),
    days,
  });

  it("puts the Monday stand-up first on Monday morning", () => {
    const ranked = rankJumpBackIn(
      [
        page("yesterday", 20, [daysAgo(1), daysAgo(2), daysAgo(3)]),
        page("standup", 24 * 7, [daysAgo(7), daysAgo(14), daysAgo(21), daysAgo(28)]),
        page("old", 24 * 12, [daysAgo(12)]),
      ],
      NOW,
    );
    expect(ranked.map((p) => p.id)).toEqual(["standup", "yesterday", "old"]);
    expect(ranked[0]!.weekdayHabit).toBe(4);
  });

  it("ranks a page used every day above one opened once just before", () => {
    const daily = Array.from({ length: 10 }, (_, i) => daysAgo(i + 1));
    const ranked = rankJumpBackIn([page("once", 2, [daysAgo(0)]), page("daily", 22, daily)], NOW);
    expect(ranked.map((p) => p.id)).toEqual(["daily", "once"]);
  });

  it("never pushes the page you were just on below the first few", () => {
    const busyDays = Array.from({ length: 20 }, (_, i) => daysAgo(i + 1));
    const pages = ["a", "b", "c", "d", "e"].map((id, i) => page(id, 30 + i, busyDays));
    const ranked = rankJumpBackIn([...pages, page("just-now", 0.01, [])], NOW);
    expect(ranked.findIndex((p) => p.id === "just-now")).toBeLessThanOrEqual(MOST_RECENT_MAX_SLOT);
  });

  it("breaks ties by the more recent visit, and honours the limit", () => {
    const ranked = rankJumpBackIn(
      [page("a", 48, []), page("b", 47, []), page("c", 46, [])].map((p) => ({ ...p, days: [] })),
      NOW + 400 * 86_400_000,
      2,
    );
    expect(ranked.map((p) => p.id)).toEqual(["c", "b"]);
    expect(rankJumpBackIn([], NOW)).toEqual([]);
  });
});

describe("due dates", () => {
  const today = "2026-11-16";
  it("reads an all-day date as its calendar day in every zone", () => {
    expect(dueState("2026-11-16T00:00:00.000Z", null, today, "Pacific/Auckland")).toBe("today");
    expect(dueState("2026-11-16T00:00:00.000Z", null, today, "America/Los_Angeles")).toBe("today");
    expect(dueState("2026-11-17T00:00:00.000Z", null, today, "UTC")).toBeNull();
  });

  it("reads a timed date in the viewer's zone", () => {
    // 23:30 UTC on the 15th is the morning of the 16th in Auckland.
    expect(dueState("2026-11-15T23:30:00.000Z", null, today, "Pacific/Auckland")).toBe("today");
    expect(dueState("2026-11-15T23:30:00.000Z", null, today, "UTC")).toBe("overdue");
  });

  it("is overdue for two weeks, then drops off", () => {
    expect(dueState("2026-11-02T00:00:00.000Z", null, today, "UTC")).toBe("overdue");
    expect(dueState("2026-11-01T00:00:00.000Z", null, today, "UTC")).toBeNull();
  });

  it("uses the end of a range", () => {
    expect(dueState("2026-11-10T00:00:00.000Z", "2026-11-16T00:00:00.000Z", today, "UTC")).toBe(
      "today",
    );
    expect(dueState("2026-11-10T00:00:00.000Z", "2026-11-20T00:00:00.000Z", today, "UTC")).toBe(
      null,
    );
  });

  it("finds the instant a day starts in a zone", () => {
    expect(zoneMidnight("2026-11-16", "UTC")).toBe("2026-11-16T00:00:00.000Z");
    expect(zoneMidnight("2026-11-16", "America/New_York")).toBe("2026-11-16T05:00:00.000Z");
    expect(zoneMidnight("2026-11-16", "Pacific/Auckland")).toBe("2026-11-15T11:00:00.000Z");
    // The day the clocks go back in New York (1 Nov 2026) still starts at its own midnight.
    expect(zoneMidnight("2026-11-01", "America/New_York")).toBe("2026-11-01T04:00:00.000Z");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
  });
});

describe("Needs you selection", () => {
  const item = (group: "access" | "due" | "mention" | "reminder", key: string) => ({
    group,
    key,
  });

  it("keeps everything when it fits, grouped in order", () => {
    const { shown, hidden } = selectNeedsYou([
      item("mention", "m1"),
      item("due", "d1"),
      item("access", "a1"),
      item("reminder", "r1"),
    ]);
    expect(shown.map((i) => i.key)).toEqual(["a1", "d1", "m1", "r1"]);
    expect(hidden).toBe(0);
  });

  it("gives every group a slot before a busy one takes the rest", () => {
    const mentions = Array.from({ length: 10 }, (_, i) => item("mention", `m${i}`));
    const { shown, hidden } = selectNeedsYou([
      ...mentions,
      item("reminder", "r1"),
      item("due", "d1"),
      item("due", "d2"),
    ]);
    expect(shown).toHaveLength(NEEDS_CAP);
    expect(shown.map((i) => i.key)).toEqual(["d1", "d2", "m0", "m1", "m2", "r1"]);
    expect(hidden).toBe(13 - NEEDS_CAP);
  });

  it("shows nothing when nothing waits", () => {
    expect(selectNeedsYou([])).toEqual({ shown: [], hidden: 0 });
  });
});

describe("section order", () => {
  const base = {
    needs: 0,
    jump: 5,
    upcoming: 0,
    upcomingToday: 0,
    edits: 0,
    changedEdits: 0,
    favorites: 0,
  };

  it("hides empty sections and leads with what needs you", () => {
    expect(orderHomeSections({ ...base, needs: 2, upcoming: 3, edits: 2, favorites: 1 })).toEqual([
      "needs",
      "jump",
      "upcoming",
      "edits",
      "favorites",
    ]);
  });

  it("moves Upcoming up when something is on today and nothing needs you", () => {
    expect(orderHomeSections({ ...base, upcoming: 3, upcomingToday: 1 })).toEqual([
      "upcoming",
      "jump",
    ]);
    expect(orderHomeSections({ ...base, needs: 1, upcoming: 3, upcomingToday: 1 })).toEqual([
      "needs",
      "jump",
      "upcoming",
    ]);
  });

  it("moves teammates' changes above a quiet Upcoming", () => {
    expect(orderHomeSections({ ...base, upcoming: 3, edits: 4, changedEdits: 1 })).toEqual([
      "jump",
      "edits",
      "upcoming",
    ]);
  });

  it("shows one starter instead of empty boxes", () => {
    expect(orderHomeSections({ ...base, jump: 0 })).toEqual(["starter"]);
    expect(orderHomeSections({ ...base, jump: 0, edits: 3 })).toEqual(["starter", "edits"]);
  });
});

describe("wording", () => {
  it("names people briefly", () => {
    expect(namesLine([])).toBe("Someone");
    expect(namesLine(["Ada"])).toBe("Ada");
    expect(namesLine(["Ada", "Kit"])).toBe("Ada and Kit");
    expect(namesLine(["Ada", "Kit", "Sam"])).toBe("Ada and 2 others");
  });
});
