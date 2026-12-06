import { shortAgoBare } from "@/lib/changed-since";
import type { NeedsItem } from "@/server/db/queries/home";
import type { NeedsRow } from "./needs-you";
import { dayOf, isAllDay } from "./rank";

/** "Ada", "Ada and Kit", "Ada and 2 others". */
export function namesLine(names: readonly string[]): string {
  const first = names[0] ?? "Someone";
  if (names.length <= 1) return first;
  if (names.length === 2) return `${first} and ${names[1]}`;
  return `${first} and ${names.length - 1} others`;
}

const parse = (value: string | null) => {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const time = (iso: string, zone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone }).format(
    new Date(iso),
  );

/** "Tue" within the last week, else "3 Nov". */
function pastDay(iso: string, zone: string, today: string): string {
  const tz = isAllDay(iso) ? "UTC" : zone;
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dayOf(iso, zone)}T00:00:00Z`)) / 86_400_000,
  );
  if (days === 1) return "yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    ...(days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" }),
    timeZone: tz,
  }).format(new Date(iso));
}

/** The words for one "Needs you" row, in the viewer's zone. */
export function needsRow(
  item: NeedsItem,
  { now, zone, today }: { now: number; zone: string; today: string },
): NeedsRow {
  const ago = shortAgoBare(item.at, now);
  let line: string;
  let tone: NeedsRow["tone"] = null;
  if (item.group === "access") {
    line = item.request
      ? `${item.request.name} asked for access · ${ago}`
      : `${namesLine(item.actors)} asked to join · ${ago}`;
  } else if (item.group === "due" && item.due) {
    const where = item.due.database ? ` · ${item.due.database}` : "";
    if (item.due.state === "today")
      line = isAllDay(item.due.date)
        ? `Due today${where}`
        : `Due today at ${time(item.due.date, zone)}${where}`;
    else {
      tone = "danger";
      line = `Overdue, was due ${pastDay(item.due.date, zone, today)}${where}`;
    }
  } else if (item.group === "mention") {
    const verb = item.notificationKind === "comment_reply" ? "replied" : "mentioned you";
    const more =
      item.notificationIds.length > 1 && item.actors.length <= 1
        ? ` · ${item.notificationIds.length} new`
        : "";
    line = `${namesLine(item.actors)} ${verb}${more} · ${ago}`;
  } else {
    line = item.remindAt ? `Reminder at ${time(item.remindAt, zone)}` : `Reminder · ${ago}`;
  }
  return {
    key: item.key,
    group: item.group,
    href: item.href,
    title: item.title,
    ...(item.titleFallback ? { titleFallback: true } : {}),
    icon: parse(item.icon_json),
    kind: item.kind,
    line,
    snippet: item.snippet,
    tone,
    notificationIds: item.notificationIds,
    ...(item.request ? { request: item.request } : {}),
  };
}
