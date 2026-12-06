import { parseNaturalDate } from "@/editor/natural-date";
import { type DateOrder, parseDateInput } from "@/ui/date-picker";

/** A calendar day, month 1-12. */
export type Day = { y: number; m: number; d: number };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const dayOf = (date: Date): Day => ({
  y: date.getFullYear(),
  m: date.getMonth() + 1,
  d: date.getDate(),
});

/**
 * A day and month with no year ("12/3", "3.12"), read in the locale's order, in the year ahead
 * the way "dec 3" is: this year unless that day has passed.
 */
function dayMonth(text: string, order: DateOrder, now: Date): Day | null {
  const match = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/.exec(text);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2]);
  const [m, d] = order === "dmy" ? [second, first] : [first, second];
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let date = new Date(today.getFullYear(), m - 1, d);
  if (date.getMonth() !== m - 1) return null;
  if (date < today) {
    date = new Date(today.getFullYear() + 1, m - 1, d);
    // 29/2 after this leap day has gone: next year has none.
    if (date.getMonth() !== m - 1) return null;
  }
  return dayOf(date);
}

/**
 * The day typed text means: a full date in the locale's order first, then a day and month,
 * then what people say ("fri", "tomorrow", "in 2 weeks", "dec 3"). Null when it is none.
 */
export function parseDayText(
  input: string,
  order: DateOrder = "dmy",
  now = new Date(),
): Day | null {
  const text = input.trim();
  if (!text) return null;
  const strict = parseDateInput(text, order);
  if (strict) return strict;
  const partial = dayMonth(text, order, now);
  if (partial) return partial;
  const natural = parseNaturalDate(text, now, order);
  return natural ? dayOf(natural) : null;
}

const before = (a: Day, b: Day) => a.y * 372 + a.m * 31 + a.d < b.y * 372 + b.m * 31 + b.d;

/**
 * The day typed into an end-date field: the same reading as `parseDayText`, except that words
 * and yearless dates which would land before the start ("dec 5" with a start in December of
 * next year) are read from the start, so a range never runs backwards by accident. A full
 * date is taken as typed.
 */
export function parseDayAfter(
  input: string,
  order: DateOrder,
  start: Day | null,
  now = new Date(),
): Day | null {
  const day = parseDayText(input, order, now);
  if (!day || !start || !before(day, start)) return day;
  const anchored = parseDayText(input, order, new Date(start.y, start.m - 1, start.d));
  return anchored && !before(anchored, start) ? anchored : day;
}

/**
 * A day as a quiet confirmation, "Friday, 20 November" (or "Friday, November 20" where the
 * month comes first), with the year only when it is not this one.
 */
export function describeDay(day: Day, order: DateOrder = "dmy", now = new Date()): string {
  const weekday = WEEKDAYS[new Date(day.y, day.m - 1, day.d).getDay()];
  const month = MONTHS[day.m - 1];
  const thisYear = day.y === now.getFullYear();
  if (order === "mdy") return `${weekday}, ${month} ${day.d}${thisYear ? "" : `, ${day.y}`}`;
  return `${weekday}, ${day.d} ${month}${thisYear ? "" : ` ${day.y}`}`;
}
