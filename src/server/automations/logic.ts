import { evaluateFilter } from "@/database/filters";
import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import type { AutomationEvent, RelativeUnit, Trigger, ValueSpec } from "./types";

const DISCORD_HOSTS = new Set(["discord.com", "discordapp.com"]);
const WEBHOOK_PATH = /^\/api(?:\/v\d+)?\/webhooks\/(\d{5,30})\/([A-Za-z0-9._-]{20,200})\/?$/;

export function isDiscordWebhookUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 300) return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    DISCORD_HOSTS.has(url.hostname) &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.hash &&
    WEBHOOK_PATH.test(url.pathname)
  );
}

export function maskWebhookUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const match = WEBHOOK_PATH.exec(url.pathname);
    return match ? `${url.hostname}/…/webhooks/${match[1]}/••••` : "Webhook";
  } catch {
    return "Webhook";
  }
}

export const STANDARD_VARIABLES = ["Page", "Author", "Database", "Link", "Count"] as const;

export function renderTemplate(template: string, variables: Map<string, string>): string {
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name: string) => {
    return variables.get(name.trim().toLowerCase()) ?? "";
  });
}

export function variableMap(entries: Record<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(entries)) out.set(key.trim().toLowerCase(), value);
  return out;
}

const DAY_MS = 86_400_000;

export function relativeDate(now: Date, amount: number, unit: RelativeUnit): Date {
  const out = new Date(now.getTime());
  if (unit === "minute") out.setUTCMinutes(out.getUTCMinutes() + amount);
  else if (unit === "hour") out.setUTCHours(out.getUTCHours() + amount);
  else if (unit === "day") out.setUTCDate(out.getUTCDate() + amount);
  else if (unit === "week") out.setUTCDate(out.getUTCDate() + amount * 7);
  else out.setUTCMonth(out.getUTCMonth() + amount);
  return out;
}

const startOfUtcDay = (d: Date) => new Date(Math.floor(d.getTime() / DAY_MS) * DAY_MS);

export function specError(prop: PropertyDTO, spec: ValueSpec): string | null {
  if (spec.kind === "value" || spec.kind === "clear") return null;
  if (spec.kind === "me" || spec.kind === "author")
    return prop.type === "person" ? null : `${prop.name} is not a person property`;
  return prop.type === "date" ? null : `${prop.name} is not a date property`;
}

export type SpecContext = { now: Date; creatorId: string; authorId: string | null };

export function resolveSpec(
  prop: PropertyDTO,
  spec: ValueSpec,
  ctx: SpecContext,
): { ok: true; value: unknown } | { ok: false } {
  if (specError(prop, spec)) return { ok: false };
  switch (spec.kind) {
    case "value":
      return { ok: true, value: spec.value };
    case "clear":
      return { ok: true, value: propertyType(prop.type).empty() };
    case "me":
      return { ok: true, value: [ctx.creatorId] };
    case "author":
      return { ok: true, value: [ctx.authorId ?? ctx.creatorId] };
    case "now":
      return { ok: true, value: { start: ctx.now.toISOString(), hasTime: true } };
    case "relative": {
      const date = relativeDate(ctx.now, spec.amount, spec.unit);
      const timed = spec.unit === "minute" || spec.unit === "hour";
      return {
        ok: true,
        value: { start: (timed ? date : startOfUtcDay(date)).toISOString(), hasTime: timed },
      };
    }
  }
}

export type EventInfo = { type: AutomationEvent; propertyIds?: string[] };

export function triggerMatches(
  trigger: Trigger,
  event: EventInfo,
  row: RowDTO | null,
  properties: Map<string, PropertyDTO>,
  env: { now: Date; userId: string | null },
): boolean {
  if (trigger.type !== event.type) return false;
  if (trigger.type !== "property_edited") return true;
  if (!event.propertyIds?.includes(trigger.propertyId)) return false;
  if (!trigger.to) return true;
  if (!row) return false;
  return evaluateFilter(
    row,
    { property: trigger.propertyId, operator: trigger.to.operator, value: trigger.to.value },
    { properties, now: env.now, userId: env.userId },
  );
}

function zoneClock(timezone: string): (ms: number) => { hour: number; weekday: number } {
  const build = (zone: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
    });
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = build(timezone);
  } catch {
    formatter = build("UTC");
  }
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return (ms) => {
    const parts = formatter.formatToParts(new Date(ms));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const weekday = days.indexOf(parts.find((p) => p.type === "weekday")?.value ?? "Sun");
    return { hour: hour === 24 ? 0 : hour, weekday };
  };
}

export function nextScheduledRun(
  trigger: Extract<Trigger, { type: "schedule" }>,
  after: Date,
): Date {
  const clock = zoneClock(trigger.timezone);
  const first = Math.floor(after.getTime() / 3_600_000 + 1) * 3_600_000;
  for (let i = 0; i < 24 * 8 + 2; i++) {
    const at = first + i * 3_600_000;
    const local = clock(at);
    if (local.hour !== trigger.hour) continue;
    if (trigger.frequency === "weekly" && local.weekday !== (trigger.weekday ?? 1)) continue;
    return new Date(at);
  }
  return new Date(first + DAY_MS);
}

export function nextRunFor(triggers: Trigger[], after: Date): string | null {
  let best: number | null = null;
  for (const trigger of triggers) {
    if (trigger.type !== "schedule") continue;
    const at = nextScheduledRun(trigger, after).getTime();
    if (best === null || at < best) best = at;
  }
  return best === null ? null : new Date(best).toISOString();
}

export type Interest = { pageAdded: boolean; properties: string[] };

export function interestOf(specs: { triggers: Trigger[] }[]): Interest {
  const properties = new Set<string>();
  let pageAdded = false;
  for (const spec of specs)
    for (const trigger of spec.triggers) {
      if (trigger.type === "page_added") pageAdded = true;
      if (trigger.type === "property_edited") properties.add(trigger.propertyId);
    }
  return { pageAdded, properties: [...properties] };
}

export function signatureOf(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}
