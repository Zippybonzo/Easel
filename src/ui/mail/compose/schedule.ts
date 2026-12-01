/**
 * Send later, the pure part: the preset times on the Send menu and how a time reads back
 * ("Tomorrow 8:00", "Mon 8:00"). Everything is in the member's local time.
 */

export type SchedulePreset = { key: string; label: string; at: Date };

const atHour = (d: Date, hour: number, minute = 0) => {
  const out = new Date(d);
  out.setHours(hour, minute, 0, 0);
  return out;
};

const addDays = (d: Date, n: number) => {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
};

/** The next Monday after today (a week on if today is Monday). */
export function nextMonday(now: Date): Date {
  const days = (8 - now.getDay()) % 7 || 7;
  return addDays(now, days);
}

export function schedulePresets(now: Date = new Date()): SchedulePreset[] {
  const inAnHour = new Date(now.getTime() + 3_600_000);
  inAnHour.setSeconds(0, 0);
  const presets: SchedulePreset[] = [
    { key: "hour", label: "In 1 hour", at: inAnHour },
    { key: "tomorrow", label: "Tomorrow morning", at: atHour(addDays(now, 1), 8) },
  ];
  // Monday morning only when it isn't tomorrow already.
  const monday = atHour(nextMonday(now), 8);
  if (monday.toDateString() !== addDays(now, 1).toDateString())
    presets.push({ key: "monday", label: "Monday morning", at: monday });
  return presets;
}

const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today 16:30", "Tomorrow 8:00", "Mon 8:00" (this week), "12 Jan 8:00", "12 Jan 2028 8:00". */
export function formatSendAt(at: Date | string, now: Date = new Date()): string {
  const d = typeof at === "string" ? new Date(at) : at;
  const time = `${d.getHours()}:${pad(d.getMinutes())}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86_400_000);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Tomorrow ${time}`;
  if (diff > 1 && diff < 7) return `${DAYS[d.getDay()]} ${time}`;
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear()
    ? `${date} ${time}`
    : `${date} ${d.getFullYear()} ${time}`;
}

/** "HH:MM" from a time typed loosely: "8", "8:30", "0830", "8.30pm", "20:15". */
export function parseClock(input: string): { h: number; m: number } | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(s);
  if (!match) return null;
  let h = Number(match[1]);
  const m = Number(match[2] ?? 0);
  if (match[3] === "pm" && h < 12) h += 12;
  if (match[3] === "am" && h === 12) h = 0;
  if (h > 23 || m > 59) return null;
  return { h, m };
}

const ATTACH_WORDS =
  /\b(attach(ed|ing|ment|ments)?|enclosed|see the file|find the file|file is here)\b/i;

/**
 * True when the words promise a file (the subject or the body says "attached") but nothing is
 * attached. Quoted history and signatures don't count: only what was written in this message.
 */
export function mentionsMissingAttachment(
  subject: string,
  body: string,
  attached: number,
): boolean {
  if (attached > 0) return false;
  return ATTACH_WORDS.test(subject) || ATTACH_WORDS.test(body);
}
