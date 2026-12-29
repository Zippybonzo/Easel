import type {
  CalendarOptions,
  ChartOptions,
  DatabaseDTO,
  DateWindow,
  PropertyDTO,
  QueryResult,
  RowDTO,
  ViewDTO,
} from "@/database/types";
import type { SessionUser } from "../../auth/session";
import type { PermissionLevel } from "../../permissions";
import { getMembership, getWorkspaceById } from "../../tenancy/workspaces";
import { type ChartResult, aggregateForChart } from "./aggregate";
import { loadDatabase } from "./database";
import { lookupContext, workspaceOfPage } from "./lookup";
import { queryRows } from "./rows";

/** Views laid out by date read the rows around the dates on screen, not the first page of rows. */
const DATED_LAYOUTS = new Set<ViewDTO["layout"]>(["calendar", "timeline"]);
/** These draw from something other than the view's rows. */
const ROWLESS_LAYOUTS = new Set<ViewDTO["layout"]>(["dashboard", "form"]);
const DATED_LIMIT = 1000;
const DEFAULT_LIMIT = 50;

export type OpenedDatabase = {
  database: DatabaseDTO;
  level: PermissionLevel;
  viewId: string | null;
  /** The view's first page of rows. Null for a view that has none, or whose source is off limits. */
  result: QueryResult | null;
  chart: ChartResult | null;
  /** The dates `result` was read for, when the view is laid out by date. */
  dateWindow: DateWindow | null;
  /** Everyone and everything the rows point at that this person may see. */
  users: { id: string; name: string; avatarUrl?: string | null }[];
  pages: unknown[];
  files: unknown[];
};

export function pickView(views: ViewDTO[], viewId?: string | null): ViewDTO | null {
  return views.find((v) => v.id === viewId) ?? views.find((v) => v.isDefault) ?? views[0] ?? null;
}

function windowFor(
  view: ViewDTO,
  properties: PropertyDTO[],
  dates: { from: string; to: string } | null,
): DateWindow | null {
  if (!dates || !DATED_LAYOUTS.has(view.layout)) return null;
  const options = view.options as CalendarOptions;
  const start =
    properties.find((p) => p.id === options.dateProperty) ??
    properties.find((p) => p.type === "date");
  if (!start) return null;
  const end = properties.find((p) => p.id === options.endDateProperty);
  return { propertyId: start.id, endPropertyId: end?.id ?? null, ...dates };
}

const rowsOf = (result: QueryResult): RowDTO[] => [
  ...result.rows,
  ...(result.groups ?? []).flatMap((group) => group.rows ?? []),
];

/**
 * Everything the first paint of a database needs, in one trip: the schema, the chosen view's rows
 * (or its chart), and the people, pages and files those rows name.
 *
 * The caller has already checked that `viewer` may read `databaseId`. A view can read another
 * database, so its source is checked here.
 */
export async function openDatabase(input: {
  databaseId: string;
  viewer: SessionUser | null;
  level: PermissionLevel;
  viewId?: string | null;
  timezone?: string;
  dates?: { from: string; to: string } | null;
}): Promise<OpenedDatabase> {
  const { databaseId, viewer, level } = input;
  const [database, workspaceId] = await Promise.all([
    loadDatabase(databaseId, null, { viewer, level }),
    workspaceOfPage(databaseId),
  ]);
  const view = pickView(database.views, input.viewId);
  const opened: OpenedDatabase = {
    database,
    level,
    viewId: view?.id ?? null,
    result: null,
    chart: null,
    dateWindow: null,
    users: [],
    pages: [],
    files: [],
  };
  const source = view && database.sources?.find((s) => s.id === view.databaseId);
  if (!view || !source?.accessible || ROWLESS_LAYOUTS.has(view.layout)) return opened;

  if (view.layout === "chart") {
    const options = view.options as ChartOptions;
    if (options.chartType && options.xAxis?.propertyId)
      opened.chart = await aggregateForChart({
        databaseId: source.id,
        filter: view.filter,
        options,
        viewer,
      });
    return opened;
  }

  const properties = new Map(source.properties.map((p) => [p.id, p]));
  const dateWindow = windowFor(view, source.properties, input.dates ?? null);
  const [workspace, membership] = await Promise.all([
    workspaceId ? getWorkspaceById(workspaceId) : null,
    workspaceId && viewer ? getMembership(workspaceId, viewer.id) : null,
  ]);
  const result = await queryRows({
    databaseId: source.id,
    filter: view.filter,
    sorts: view.sorts,
    groupBy: view.group,
    subGroupBy: view.subGroup,
    limit: dateWindow ? DATED_LIMIT : (view.options.loadLimit ?? DEFAULT_LIMIT),
    timezone: input.timezone,
    weekStart: workspace?.settingsJson.startWeekOn,
    dateWindow: dateWindow ?? undefined,
    userId: viewer?.id ?? null,
    viewer,
    includeAggregations: true,
    aggregations: view.options.aggregations,
    properties,
  });
  const named = await lookupContext(
    new Map(rowsOf(result).map((row) => [row.id, row.values])),
    properties,
    viewer,
    workspaceId,
  );
  return {
    ...opened,
    result,
    dateWindow,
    // Names of members are for members: someone reading a shared page gets the ids alone.
    users: membership?.status === "active" ? [...(named.users?.values() ?? [])] : [],
    pages: [...(named.pages?.values() ?? [])],
    files: [...(named.files?.values() ?? [])],
  };
}
