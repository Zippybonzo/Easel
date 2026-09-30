import { badRequest } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { MAX_SOURCES, collectEvents } from "@/server/calendar/events";
import { requireWorkspaceContext } from "@/server/tenancy/context";

const MAX_RANGE_MS = 100 * 86400000;
const PER_SOURCE_LIMIT = 500;
const MAX_EVENTS = 2000;
const SOURCE = /^([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{1,64})$/;

const parseDate = (value: string | null, name: string): string => {
  const time = value ? new Date(value).getTime() : Number.NaN;
  if (Number.isNaN(time)) throw badRequest(`Invalid "${name}"`);
  return new Date(time).toISOString();
};

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const params = new URL(request.url).searchParams;
  const from = parseDate(params.get("from"), "from");
  const to = parseDate(params.get("to"), "to");
  if (to <= from) throw badRequest('"to" must be after "from"');
  if (new Date(to).getTime() - new Date(from).getTime() > MAX_RANGE_MS)
    throw badRequest("Range is too large");

  const requested = (params.get("sources") ?? "").split(",").filter(Boolean);
  const parsed = requested.map((entry) => {
    const match = SOURCE.exec(entry);
    if (!match) throw badRequest(`Invalid source "${entry}"`);
    return { databaseId: match[1]!, propertyId: match[2]! };
  });
  const capped = parsed.length > MAX_SOURCES;

  const result = await collectEvents({
    workspaceId: ctx.workspace.id,
    viewer: ctx.user,
    sources: parsed.slice(0, MAX_SOURCES),
    from,
    to,
    limitPerSource: PER_SOURCE_LIMIT,
    maxEvents: MAX_EVENTS,
    weekStart: ctx.workspace.settingsJson?.startWeekOn,
  });
  return json({ events: result.events, truncated: result.truncated, capped });
});
