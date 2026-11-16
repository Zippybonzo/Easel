/**
 * What to call the conversation a background run leaves behind, so a list of an agent's threads
 * reads as a list of what happened rather than a column of the agent's own name: “Row added ·
 * Fix login bug”, “Mentioned on Launch plan”, “Check-in · 15 Nov”, “Webhook · 15 Nov 14:03”.
 * Pure, so it is tested without a database.
 */

export type RunKind =
  | "schedule"
  | "check_in"
  | "page_created"
  | "page_updated"
  | "row_created"
  | "row_updated"
  | "webhook"
  | "watch"
  | "message"
  | "mention"
  | "manual";

const WHAT: Record<"page_created" | "page_updated" | "row_created" | "row_updated", string> = {
  page_created: "Page created",
  page_updated: "Page edited",
  row_created: "Row added",
  row_updated: "Row changed",
};

/** “15 Nov”, or “15 Nov 14:03” with the time, in the given zone (UTC when it is unset or unknown). */
export function stamp(at: Date, timeZone?: string | null, withTime = false): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  };
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: zone }).formatToParts(at).reduce(
      (out, part) => {
        if (part.type === "day") out.day = part.value;
        else if (part.type === "month") out.month = part.value;
        else if (part.type === "hour") out.hour = part.value;
        else if (part.type === "minute") out.minute = part.value;
        return out;
      },
      { day: "", month: "", hour: "", minute: "" },
    );
  let parts: ReturnType<typeof format>;
  try {
    parts = format(timeZone || "UTC");
  } catch {
    parts = format("UTC");
  }
  const date = `${parts.day} ${parts.month}`;
  return withTime ? `${date} ${parts.hour}:${parts.minute}` : date;
}

/** The title for a run's conversation. `subject` is the page or row title the run was about, if any. */
export function runTitle(input: {
  kind: RunKind;
  subject?: string | null;
  from?: string | null;
  at?: Date;
  timeZone?: string | null;
}): string {
  const at = input.at ?? new Date();
  const subject = input.subject?.replace(/\s+/g, " ").trim().slice(0, 80) || null;
  switch (input.kind) {
    case "page_created":
    case "page_updated":
    case "row_created":
    case "row_updated":
      return `${WHAT[input.kind]} · ${subject ?? "Untitled"}`;
    case "mention":
      return `Mentioned on ${subject ?? "a page"}`;
    case "check_in":
      return `Check-in · ${stamp(at, input.timeZone)}`;
    case "schedule":
      return `Scheduled run · ${stamp(at, input.timeZone)}`;
    case "watch":
      return `Changes · ${stamp(at, input.timeZone, true)}`;
    case "webhook":
      return `Webhook · ${stamp(at, input.timeZone, true)}`;
    case "message":
      return input.from ? `Message from ${input.from.slice(0, 60)}` : "Message from another agent";
    case "manual":
      return `Run now · ${stamp(at, input.timeZone, true)}`;
  }
}

/**
 * A run's heading inside a conversation it shares with others (an agent's one continuing
 * thread): what happened, without the date, since the section shows its own time.
 */
export function runLabel(input: {
  kind: RunKind;
  subject?: string | null;
  from?: string | null;
}): string {
  const subject = input.subject?.replace(/\s+/g, " ").trim().slice(0, 80) || null;
  switch (input.kind) {
    case "check_in":
      return "Check-in";
    case "schedule":
      return "Scheduled run";
    case "watch":
      return "Changes";
    case "webhook":
      return "Webhook";
    case "manual":
      return "Run now";
    default:
      return runTitle({ kind: input.kind, subject, from: input.from });
  }
}
