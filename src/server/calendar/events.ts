import type { FilterGroup, RowDTO } from "@/database/types";
import type { SessionUser } from "@/server/auth/session";
import { all } from "@/server/db/client";
import { chunked, placeholders } from "@/server/db/in-list";
import { queryRows } from "@/server/db/queries/rows";
import { resolvePagePermissions } from "@/server/permissions/resolve";
import { atLeast } from "@/server/permissions/types";

export const MAX_SOURCES = 20;
export const DATE_PROPERTY_TYPES = ["date", "created_time", "last_edited_time"] as const;

export type EventSource = {
  databaseId: string;
  propertyId: string;
  endPropertyId?: string | null;
  filter?: FilterGroup | null;
};

export type CalendarEvent = {
  id: string;
  databaseId: string;
  propertyId: string;
  title: string;
  icon: unknown;
  start: string;
  end: string;
  allDay: boolean;
  canEdit: boolean;
  lastModified: string;
  value: unknown;
};

type DateRange = { start: string; end: string; allDay: boolean };

const isoDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);

export function dateRangeOf(value: unknown, endValue?: unknown, ownEnd = true): DateRange | null {
  if (!value) return null;
  if (typeof value === "string") {
    if (Number.isNaN(new Date(value).getTime())) return null;
    const iso = new Date(value).toISOString();
    return { start: iso, end: iso, allDay: false };
  }
  const v = value as { start?: string; end?: string | null; hasTime?: boolean };
  if (!v.start || Number.isNaN(new Date(v.start).getTime())) return null;
  const allDay = !v.hasTime;
  const norm = (iso: string) => (allDay ? isoDay(iso) : new Date(iso).toISOString());
  const start = norm(v.start);
  let end = ownEnd && v.end && !Number.isNaN(new Date(v.end).getTime()) ? norm(v.end) : start;
  const other = endValue as { start?: string; end?: string | null } | string | null | undefined;
  const raw = typeof other === "string" ? other : (other?.end ?? other?.start);
  if (raw && !Number.isNaN(new Date(raw).getTime())) end = norm(raw);
  return { start, end: end < start ? start : end, allDay };
}

async function usableSources(
  workspaceId: string,
  viewer: SessionUser | null,
  sources: EventSource[],
): Promise<EventSource[]> {
  const databaseIds = [...new Set(sources.map((s) => s.databaseId))];
  const propertyIds = [
    ...new Set(
      sources.flatMap((s) => [s.propertyId, ...(s.endPropertyId ? [s.endPropertyId] : [])]),
    ),
  ];
  const databases = new Set<string>();
  for (const slice of chunked(databaseIds, 80))
    for (const row of await all<{ id: string }>(
      `SELECT id FROM pages WHERE workspace_id = ? AND kind = 'database' AND archived = 0 AND id IN (${placeholders(slice)})`,
      [workspaceId, ...slice],
    ))
      databases.add(row.id);
  const types = new Map<string, { databaseId: string; type: string }>();
  for (const slice of chunked(propertyIds, 80))
    for (const row of await all<{ id: string; database_id: string; type: string }>(
      `SELECT id, database_id, type FROM properties WHERE deleted_at IS NULL AND id IN (${placeholders(slice)})`,
      slice,
    ))
      types.set(row.id, { databaseId: row.database_id, type: row.type });
  const levels = viewer ? await resolvePagePermissions(viewer, [...databases]) : null;
  return sources.filter((s) => {
    const prop = types.get(s.propertyId);
    const end = s.endPropertyId ? types.get(s.endPropertyId) : null;
    return (
      databases.has(s.databaseId) &&
      (!levels || (levels.get(s.databaseId) ?? "none") !== "none") &&
      prop?.databaseId === s.databaseId &&
      (DATE_PROPERTY_TYPES as readonly string[]).includes(prop.type) &&
      (!s.endPropertyId || (end?.databaseId === s.databaseId && end.type === "date"))
    );
  });
}

export async function collectEvents(input: {
  workspaceId: string;
  viewer: SessionUser | null;
  sources: EventSource[];
  from: string;
  to: string;
  limitPerSource: number;
  maxEvents: number;
  weekStart?: 0 | 1;
}): Promise<{ events: CalendarEvent[]; truncated: boolean }> {
  const unique = new Map<string, EventSource>();
  for (const s of input.sources) unique.set(`${s.databaseId}:${s.propertyId}`, s);
  const capped = [...unique.values()].slice(0, MAX_SOURCES);
  const sources = await usableSources(input.workspaceId, input.viewer, capped);
  if (!sources.length) return { events: [], truncated: false };

  let truncated = false;
  const results = await Promise.all(
    sources.map(async (source) => {
      const result = await queryRows({
        databaseId: source.databaseId,
        filter: source.filter ?? null,
        limit: input.limitPerSource,
        userId: input.viewer?.id ?? null,
        viewer: input.viewer,
        weekStart: input.weekStart,
        dateWindow: {
          propertyId: source.propertyId,
          endPropertyId: source.endPropertyId ?? null,
          from: input.from,
          to: input.to,
        },
      });
      if (result.nextCursor) truncated = true;
      return { source, rows: result.rows };
    }),
  );

  const rowIds = [...new Set(results.flatMap((r) => r.rows.map((row) => row.id)))];
  const levels = await resolvePagePermissions(input.viewer, rowIds);
  const events: CalendarEvent[] = [];
  for (const { source, rows } of results)
    for (const row of rows as RowDTO[]) {
      const level = levels.get(row.id) ?? "none";
      if (level === "none") continue;
      const value = row.values[source.propertyId];
      const range = dateRangeOf(
        value,
        source.endPropertyId ? row.values[source.endPropertyId] : undefined,
      );
      if (!range) continue;
      events.push({
        id: row.id,
        databaseId: source.databaseId,
        propertyId: source.propertyId,
        title: row.title || "Untitled",
        icon: row.icon ?? null,
        ...range,
        canEdit: atLeast(level, "edit") && typeof value === "object",
        lastModified: row.lastEditedAt ?? row.createdAt,
        value: typeof value === "object" ? value : null,
      });
    }
  events.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  if (events.length > input.maxEvents) {
    events.length = input.maxEvents;
    truncated = true;
  }
  return { events, truncated };
}
