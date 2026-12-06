/**
 * Home's decisions, as pure functions: which pages "Jump back in" leads with, what "Needs you"
 * shows when there is more than fits, whether a date counts as due, and which section goes
 * first. No I/O here, so each rule has a unit test (tests/unit/home-rank.test.ts) and the
 * queries in `src/server/db/queries/home.ts` stay plain reads.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** How far back visit days count. `page_viewer_daily` keeps 180; a month is a habit. */
export const FRECENCY_WINDOW_DAYS = 30;
/** A visit day counts half as much a week later. */
export const FRECENCY_HALF_LIFE_DAYS = 7;
/** The last visit itself: worth this much right after it, fading with the half-life below. */
export const RECENCY_WEIGHT = 2;
export const RECENCY_HALF_LIFE_HOURS = 12;
/** Each earlier same-weekday visit (7, 14, 21, 28 days ago) adds this much… */
export const WEEKDAY_WEIGHT = 0.8;
/** …once there are at least this many of them, so one coincidence isn't a habit. */
export const WEEKDAY_MIN_WEEKS = 2;
/** The page you were on last is never further down than this (0-based slot). */
export const MOST_RECENT_MAX_SLOT = 2;

/** "2026-11-14" for an instant, in UTC: the day `page_viewer_daily` records. */
export const utcDay = (at: Date | number | string): string =>
  new Date(at).toISOString().slice(0, 10);

/** Whole days from `day` to `today` (both UTC "YYYY-MM-DD"); negative for a later day. */
export const daysBetween = (day: string, today: string): number =>
  Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);

export type FrecencyInput = {
  /** Distinct UTC days this person opened the page (from `page_viewer_daily`). */
  days: readonly string[];
  /** Their last visit (from `page_visits`); its day counts as a visit day too. */
  lastVisitAt: string | null;
  now: Date | number;
};

export type FrecencyResult = {
  score: number;
  /** Earlier visits on today's weekday, when they were enough to lift the page. */
  weekdayHabit: number;
};

/**
 * score = Σ over distinct visit days in the last 30 of 0.5^(age in days / 7)
 *       + 2 × 0.5^(hours since the last visit / 12)
 *       + 0.8 × (earlier visits on today's weekday, 1–4 weeks back), when there are 2 or more.
 *
 * Days are UTC days on both sides, so the weekday match holds for any zone (a Monday-morning
 * page in Sydney is a "Sunday" page in UTC, and so is the Monday morning it is ranked on).
 */
export function frecency({ days, lastVisitAt, now }: FrecencyInput): FrecencyResult {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const today = utcDay(nowMs);
  const distinct = new Set(days);
  if (lastVisitAt) distinct.add(utcDay(lastVisitAt));
  let score = 0;
  let weekdayHabit = 0;
  for (const day of distinct) {
    const age = daysBetween(day, today);
    if (!Number.isFinite(age) || age < 0 || age >= FRECENCY_WINDOW_DAYS) continue;
    score += 0.5 ** (age / FRECENCY_HALF_LIFE_DAYS);
    if (age > 0 && age % 7 === 0) weekdayHabit++;
  }
  if (lastVisitAt) {
    const hours = Math.max(0, (nowMs - Date.parse(lastVisitAt)) / HOUR_MS);
    if (Number.isFinite(hours)) score += RECENCY_WEIGHT * 0.5 ** (hours / RECENCY_HALF_LIFE_HOURS);
  }
  if (weekdayHabit < WEEKDAY_MIN_WEEKS) weekdayHabit = 0;
  score += WEEKDAY_WEIGHT * weekdayHabit;
  return { score, weekdayHabit };
}

export type Visited = { id: string; visited_at: string; days: readonly string[] };

/**
 * The pages to show, best first, each with its `weekdayHabit`. Ties go to the more recent
 * visit. The most recently visited page is moved up to `MOST_RECENT_MAX_SLOT` if frecency put
 * it lower, so "back to what I was just on" is always in the first row.
 */
export function rankJumpBackIn<T extends Visited>(
  pages: readonly T[],
  now: Date | number,
  limit = 12,
): (T & { weekdayHabit: number })[] {
  if (!pages.length) return [];
  const scored = pages.map((page) => {
    const { score, weekdayHabit } = frecency({
      days: page.days,
      lastVisitAt: page.visited_at,
      now,
    });
    return { page: { ...page, weekdayHabit }, score };
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.page.visited_at.localeCompare(a.page.visited_at) ||
      a.page.id.localeCompare(b.page.id),
  );
  const latest = pages.reduce((best, p) => (p.visited_at > best.visited_at ? p : best));
  const at = scored.findIndex((s) => s.page.id === latest.id);
  if (at > MOST_RECENT_MAX_SLOT) {
    const [moved] = scored.splice(at, 1);
    scored.splice(MOST_RECENT_MAX_SLOT, 0, moved!);
  }
  return scored.slice(0, limit).map((s) => s.page);
}

// ---------------------------------------------------------------------------------------------
// Dates

/** All-day dates are stored as UTC midnight; they read as that calendar day everywhere. */
export const isAllDay = (iso: string) =>
  iso.endsWith("T00:00:00.000Z") || /^\d{4}-\d{2}-\d{2}$/.test(iso);

/** Y-M-D of an instant in a zone, for comparing calendar days. */
export const ymd = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

/** The instant a calendar day ("2026-11-14") starts in a zone, as ISO. */
export function zoneMidnight(day: string, zone: string): string {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offset = (t: number) => {
    const parts = Object.fromEntries(format.formatToParts(t).map((p) => [p.type, p.value]));
    const local = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    return local - t;
  };
  const guess = Date.parse(`${day}T00:00:00Z`);
  // Twice, so a day whose midnight is on the other side of a clock change still lands on it.
  const first = guess - offset(guess);
  return new Date(guess - offset(first)).toISOString();
}

/** The calendar day after `day` ("YYYY-MM-DD"). */
export const nextDay = (day: string) => utcDay(Date.parse(`${day}T00:00:00Z`) + DAY_MS);

/** The calendar day a stored date falls on for the viewer. */
export const dayOf = (iso: string, zone: string) =>
  ymd(new Date(iso), isAllDay(iso) ? "UTC" : zone);

/** Overdue rows older than this drop off Home: after two weeks it is a backlog, not a nudge. */
export const OVERDUE_DAYS = 14;

/**
 * Whether a row's date asks for attention today. A range is due when it ends. "today" when that
 * falls on the viewer's day, "overdue" when it was one of the 14 days before, else null.
 */
export function dueState(
  start: string,
  end: string | null,
  today: string,
  zone: string,
): "today" | "overdue" | null {
  const due = dayOf(end ?? start, zone);
  if (due > today) return null;
  if (due === today) return "today";
  return daysBetween(due, today) <= OVERDUE_DAYS ? "overdue" : null;
}

// ---------------------------------------------------------------------------------------------
// Needs you

/** In the order Home shows them: someone waiting on an answer first. */
export const NEEDS_GROUPS = ["access", "due", "mention", "reminder"] as const;
export type NeedsGroup = (typeof NEEDS_GROUPS)[number];
export const NEEDS_CAP = 6;

/**
 * Fits the items into `cap` slots without letting one busy group crowd out the rest: every
 * group with something gets its first item, then the remaining slots go in group order. Items
 * keep their order within a group (the caller sorts each group: most pressing first). The
 * result is grouped in `NEEDS_GROUPS` order.
 */
export function selectNeedsYou<T extends { group: NeedsGroup }>(
  items: readonly T[],
  cap = NEEDS_CAP,
): { shown: T[]; hidden: number } {
  const byGroup = new Map<NeedsGroup, T[]>(NEEDS_GROUPS.map((g) => [g, []]));
  for (const item of items) byGroup.get(item.group)?.push(item);
  const take = new Map<NeedsGroup, number>(NEEDS_GROUPS.map((g) => [g, 0]));
  let left = cap;
  for (const group of NEEDS_GROUPS)
    if (left > 0 && byGroup.get(group)!.length) {
      take.set(group, 1);
      left--;
    }
  for (const group of NEEDS_GROUPS) {
    const more = Math.min(left, byGroup.get(group)!.length - take.get(group)!);
    take.set(group, take.get(group)! + more);
    left -= more;
  }
  const shown = NEEDS_GROUPS.flatMap((g) => byGroup.get(g)!.slice(0, take.get(g)));
  const total = NEEDS_GROUPS.reduce((n, g) => n + byGroup.get(g)!.length, 0);
  return { shown, hidden: total - shown.length };
}

// ---------------------------------------------------------------------------------------------
// Section order

export type HomeSection = "needs" | "starter" | "jump" | "upcoming" | "edits" | "favorites";

export type SectionCounts = {
  needs: number;
  jump: number;
  upcoming: number;
  /** Upcoming items on the viewer's today. */
  upcomingToday: number;
  edits: number;
  /** Teammate edits to pages you had opened, made since you last looked. */
  changedEdits: number;
  favorites: number;
};

/**
 * Which sections Home shows and in what order. Empty sections are left out. "Needs you" leads.
 * Then "Jump back in", unless something is on today and nothing needs you, which puts Upcoming
 * first (with "Needs you" showing, today's own rows are already up there, and two lists in a row
 * would push the pages people come back for below the fold). Teammates' changes to pages you
 * know move above a quiet Upcoming. With nothing to jump back into, the starter takes that
 * place (and is all there is in a brand-new workspace).
 */
export function orderHomeSections(c: SectionCounts): HomeSection[] {
  const out: HomeSection[] = [];
  if (c.needs) out.push("needs");
  const upcomingFirst = !c.needs && c.upcoming > 0 && c.upcomingToday > 0;
  if (upcomingFirst) out.push("upcoming");
  out.push(c.jump ? "jump" : "starter");
  const editsFirst = c.changedEdits > 0;
  if (editsFirst && c.edits) out.push("edits");
  if (c.upcoming && !upcomingFirst) out.push("upcoming");
  if (!editsFirst && c.edits) out.push("edits");
  if (c.favorites) out.push("favorites");
  return out;
}
