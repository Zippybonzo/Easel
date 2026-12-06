const CRLF = "\r\n";
const DAY_MS = 86400000;
const encoder = new TextEncoder();

export type IcsEvent = {
  uid: string;
  summary: string;
  start: string;
  end: string | null;
  allDay: boolean;
  url?: string | null;
  lastModified?: string | null;
};

export const escapeText = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");

export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.map((part, index) => (index === 0 ? part : ` ${part}`)).join(CRLF);
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export const icsDate = (day: string): string => day.slice(0, 10).replace(/-/g, "");

export function icsDateTime(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

export const nextDay = (day: string): string =>
  new Date(new Date(`${day.slice(0, 10)}T00:00:00.000Z`).getTime() + DAY_MS)
    .toISOString()
    .slice(0, 10);

export function eventLines(event: IcsEvent, stamp: string): string[] {
  const lines = ["BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${icsDateTime(stamp)}`];
  if (event.allDay) {
    const first = event.start.slice(0, 10);
    const last = event.end && event.end.slice(0, 10) > first ? event.end.slice(0, 10) : first;
    lines.push(`DTSTART;VALUE=DATE:${icsDate(first)}`);
    lines.push(`DTEND;VALUE=DATE:${icsDate(nextDay(last))}`);
  } else {
    lines.push(`DTSTART:${icsDateTime(event.start)}`);
    if (event.end && new Date(event.end).getTime() > new Date(event.start).getTime())
      lines.push(`DTEND:${icsDateTime(event.end)}`);
  }
  lines.push(`SUMMARY:${escapeText(event.summary || "Untitled")}`);
  if (event.url) lines.push(`URL:${event.url}`);
  if (event.lastModified) lines.push(`LAST-MODIFIED:${icsDateTime(event.lastModified)}`);
  lines.push("END:VEVENT");
  return lines;
}

export function buildCalendar(input: { name: string; events: IcsEvent[]; now?: Date }): string {
  const stamp = (input.now ?? new Date()).toISOString();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Easel//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(input.name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const event of input.events) lines.push(...eventLines(event, stamp));
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join(CRLF)}${CRLF}`;
}
