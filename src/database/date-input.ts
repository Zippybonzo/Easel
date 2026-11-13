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
  if (date < today) date = new Date(today.getFullYear() + 1, m - 1, d);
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
