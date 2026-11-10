import type { ViewDTO, ViewOptions } from "@/database/types";
import type { PropertyDTO } from "@/database/types";
import { defaultVisibleProperties } from "@/database/view-defaults";
import { badRequest, notFound } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, asc, eq } from "drizzle-orm";
import { publishViewsChanged } from "../../collab/database";
import { all, db } from "../client";
import type { ViewLayout } from "../schema";
import { forms, views } from "../schema";
import { recordActivity } from "./activity";
import { hostedBy, loadProperties, toViewDTO, viewHostOf } from "./database";
import { inSameWorkspace } from "./lookup";

export function defaultOptionsFor(layout: ViewLayout): ViewOptions {
  switch (layout) {
    case "table":
      return {
        wrap: false,
        showVerticalLines: true,
        openAs: "side",
        aggregations: {},
        rowHeight: "small",
        loadLimit: 50,
        pageIcons: true,
      };
    case "board":
      return {
        cardSize: "medium",
        cardPreview: "none",
        colorColumns: false,
        hideEmptyGroups: false,
        openAs: "side",
        loadLimit: 50,
      };
    case "gallery":
      return {
        cardSize: "medium",
        cardPreview: "cover",
        fitImage: false,
        openAs: "side",
        loadLimit: 50,
      };
    case "list":
      return { openAs: "side", loadLimit: 50 };
    case "calendar":
      return { showWeekends: true, mode: "month", openAs: "side" };
    case "timeline":
      return { zoom: "week", showTable: false, tablePropertyIds: [], openAs: "side" };
    case "chart":
      return {
        chartType: "bar",
        xAxis: { propertyId: "", sortBy: "xAxis", direction: "asc", cumulative: false, limit: 20 },
        yAxis: { aggregation: "count_all" },
        orientation: "vertical",
        colorScheme: "default",
        showDataLabels: false,
        showLegend: true,
        height: "medium",
        gridLines: true,
        smoothLines: false,
      };
    case "map":
      return { openAs: "side", loadLimit: 200 };
    case "feed":
      return { openAs: "side", loadLimit: 20, feedTime: "created", showPageContent: false };
    case "dashboard":
      return { dashboard: { rows: [] } };
    default:
      return { openAs: "center" };
  }
}

export const layoutDisplayName: Record<ViewLayout, string> = {
  table: "Table",
  board: "Board",
  gallery: "Gallery",
  list: "List",
  calendar: "Calendar",
  timeline: "Timeline",
  chart: "Chart",
  map: "Map",
  feed: "Feed",
  form: "Form",
  dashboard: "Dashboard",
};

export function initialViewConfig(
  layout: ViewLayout,
  props: PropertyDTO[],
  overrides: ViewOptions = {},
): {
  options: ViewOptions;
  group: { propertyId: string } | null;
  sorts: { property: string; direction: "asc" | "desc" }[];
  visible: string[];
} {
  const options = { ...defaultOptionsFor(layout), ...overrides };
  if (options.xAxis) options.xAxis = { ...options.xAxis };
  if ((layout === "calendar" || layout === "timeline") && !options.dateProperty)
    options.dateProperty = props.find((p) => p.type === "date")?.id;
  if (layout === "map" && !options.placeProperty)
    options.placeProperty = props.find((p) => p.type === "place")?.id;
  if (layout === "chart" && options.xAxis && !options.xAxis.propertyId)
    options.xAxis.propertyId =
      props.find((p) => ["select", "status", "date"].includes(p.type))?.id ?? props[0]?.id ?? "";
  const groupProp =
    layout === "board"
      ? (props.find((p) => p.type === "status") ?? props.find((p) => p.type === "select"))
      : undefined;
  const created = layout === "feed" ? props.find((p) => p.type === "created_time") : undefined;
  return {
    options,
    group: groupProp ? { propertyId: groupProp.id } : null,
    sorts: created ? [{ property: created.id, direction: "desc" }] : [],
    visible: defaultVisibleProperties(layout, props),
  };
}

/** Peers of both the host page and the source database reload their view list. */
function publishViewRow(
  actorId: string | null,
  row: { databaseId: string; containerId?: string | null; [k: string]: any },
): void {
  const host = viewHostOf(row as any);
  publishViewsChanged(actorId, host);
  if (row.databaseId !== host) publishViewsChanged(actorId, row.databaseId);
}

export async function createView(input: {
  databaseId: string;
  containerId?: string | null;
  name?: string;
  layout: ViewLayout;
  actorId: string;
  ownerBlockId?: string | null;
  ownerPageId?: string | null;
  isDefault?: boolean;
  options?: ViewOptions;
}): Promise<ViewDTO> {
  if (input.ownerPageId && !(await inSameWorkspace(input.ownerPageId, input.databaseId)))
    throw notFound("Page not found");
  const id = newId();
  const now = nowIso();
  const containerId =
    input.containerId && input.containerId !== input.databaseId ? input.containerId : null;
  const host = containerId ?? input.databaseId;
  const existing = await db()
    .select({ sortIndex: views.sortIndex })
    .from(views)
    .where(hostedBy(host));
  const sortIndex = existing.reduce((m, v) => Math.max(m, v.sortIndex), 0) + 1024;
  const props = await loadProperties(input.databaseId);
  const config = initialViewConfig(input.layout, props, input.options);

  await db()
    .insert(views)
    .values({
      id,
      databaseId: input.databaseId,
      name: input.name ?? layoutDisplayName[input.layout],
      layout: input.layout,
      sortIndex,
      filterJson: null,
      sortsJson: config.sorts,
      groupJson: config.group,
      subGroupJson: null,
      visiblePropertiesJson: config.visible,
      optionsJson: config.options,
      isDefault: input.isDefault ? 1 : existing.length === 0 ? 1 : 0,
      createdBy: input.actorId,
      locked: 0,
      ownerBlockId: input.ownerBlockId ?? null,
      ownerPageId: input.ownerPageId ?? null,
      containerId,
      createdAt: now,
      updatedAt: now,
    });

  if (input.layout === "form") {
    await db()
      .insert(forms)
      .values({
        viewId: id,
        documentJson: [],
        settingsJson: {
          title: input.name ?? "Form",
          submitLabel: "Submit",
          confirmationType: "message",
          confirmationMessage: "Thanks — your response has been recorded.",
          requireLogin: false,
          onePerUser: false,
          accepting: true,
          notifyInApp: true,
          notifyDiscord: false,
        },
        publicToken: shortToken(16),
        createdAt: now,
        updatedAt: now,
      });
  }

  await recordActivity({
    actorId: input.actorId,
    databaseId: input.databaseId,
    pageId: host,
    kind: "view.created",
    payload: { viewId: id, layout: input.layout },
  });
  const row = await db().query.views.findFirst({ where: eq(views.id, id) });
  if (row) publishViewRow(input.actorId, row);
  return toViewDTO(row!);
}

export async function updateView(
  viewId: string,
  patch: Partial<{
    name: string;
    layout: ViewLayout;
    icon: string | null;
    filter: any;
    sorts: any;
    group: any;
    subGroup: any;
    visibleProperties: string[] | null;
    options: ViewOptions;
    isDefault: boolean;
    locked: boolean;
    sortIndex: number;
  }>,
  actorId: string,
): Promise<ViewDTO> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) throw notFound("View not found");
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.layout !== undefined) {
    set.layout = patch.layout;
    set.optionsJson = {
      ...defaultOptionsFor(patch.layout),
      ...(existing.optionsJson ?? {}),
      ...(patch.options ?? {}),
    };
  }
  if (patch.icon !== undefined) set.icon = patch.icon;
  if (patch.filter !== undefined) set.filterJson = patch.filter;
  if (patch.sorts !== undefined) set.sortsJson = patch.sorts;
  if (patch.group !== undefined) set.groupJson = patch.group;
  if (patch.subGroup !== undefined) set.subGroupJson = patch.subGroup;
  if (patch.visibleProperties !== undefined) set.visiblePropertiesJson = patch.visibleProperties;
  if (patch.options !== undefined && patch.layout === undefined)
    set.optionsJson = { ...(existing.optionsJson ?? {}), ...patch.options };
  if (patch.isDefault !== undefined) set.isDefault = patch.isDefault ? 1 : 0;
  if (patch.locked !== undefined) set.locked = patch.locked ? 1 : 0;
  if (patch.sortIndex !== undefined) set.sortIndex = patch.sortIndex;

  await db().update(views).set(set).where(eq(views.id, viewId));
  if (patch.isDefault) {
    await db()
      .update(views)
      .set({ isDefault: 0 })
      .where(hostedBy(viewHostOf(existing)));
    await db().update(views).set({ isDefault: 1 }).where(eq(views.id, viewId));
  }
  await recordActivity({
    actorId,
    databaseId: existing.databaseId,
    pageId: viewHostOf(existing),
    kind: "view.changed",
    payload: { viewId, keys: Object.keys(patch) },
  });
  const row = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (row) publishViewRow(actorId, row);
  return toViewDTO(row!);
}

const DISPLAY_OPTIONS = [
  "wrap",
  "showVerticalLines",
  "openAs",
  "rowHeight",
  "showRowNumbers",
  "loadLimit",
  "pageIcons",
  "showTitle",
  "cardSize",
  "colorColumns",
  "hideEmptyGroups",
  "fitImage",
  "showWeekends",
  "startWeekOn",
  "mode",
  "zoom",
  "showTable",
  "chartType",
  "orientation",
  "colorScheme",
  "showDataLabels",
  "showLegend",
  "height",
  "gridLines",
  "smoothLines",
  "feedTime",
  "showPageContent",
  "dashboard",
] as const;

export async function retargetView(
  viewId: string,
  sourceId: string,
  actorId: string,
): Promise<ViewDTO> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) throw notFound("View not found");
  if (existing.databaseId === sourceId) return toViewDTO(existing);
  if (existing.layout === "form") throw badRequest("A form’s data source can’t be changed");
  const host = viewHostOf(existing);
  const props = await loadProperties(sourceId);
  const kept: ViewOptions = {};
  const previous = (existing.optionsJson ?? {}) as Record<string, unknown>;
  for (const key of DISPLAY_OPTIONS)
    if (previous[key] !== undefined) (kept as Record<string, unknown>)[key] = previous[key];
  if (["none", "cover", "content"].includes(String(previous.cardPreview)))
    kept.cardPreview = previous.cardPreview as string;
  const config = initialViewConfig(existing.layout, props, kept);
  await db()
    .update(views)
    .set({
      databaseId: sourceId,
      containerId: sourceId === host ? null : host,
      filterJson: null,
      sortsJson: config.sorts,
      groupJson: config.group,
      subGroupJson: null,
      visiblePropertiesJson: config.visible,
      optionsJson: config.options,
      updatedAt: nowIso(),
    })
    .where(eq(views.id, viewId));
  await recordActivity({
    actorId,
    databaseId: sourceId,
    pageId: host,
    kind: "view.changed",
    payload: { viewId, keys: ["source"] },
  });
  const row = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (row) publishViewRow(actorId, row);
  return toViewDTO(row!);
}

export async function deleteView(viewId: string, actorId: string): Promise<void> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) return;
  const siblings = await db()
    .select()
    .from(views)
    .where(hostedBy(viewHostOf(existing)))
    .orderBy(asc(views.sortIndex));
  if (siblings.filter((v) => !v.ownerBlockId).length <= 1 && !existing.ownerBlockId)
    throw notFound("A database needs at least one view");
  await db().batch([
    db().delete(views).where(eq(views.id, viewId)),
    db().delete(forms).where(eq(forms.viewId, viewId)),
  ] as [any, ...any[]]);
  if (existing.isDefault) {
    const next = siblings.find((v) => v.id !== viewId && !v.ownerBlockId);
    if (next) await db().update(views).set({ isDefault: 1 }).where(eq(views.id, next.id));
  }
  await recordActivity({
    actorId,
    databaseId: existing.databaseId,
    pageId: viewHostOf(existing),
    kind: "view.deleted",
    payload: { viewId },
  });
  publishViewRow(actorId, existing);
}

export async function duplicateView(
  viewId: string,
  actorId: string,
  owner?: { ownerBlockId: string; ownerPageId: string },
): Promise<ViewDTO> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) throw notFound("View not found");
  if (owner && !(await inSameWorkspace(owner.ownerPageId, existing.databaseId)))
    throw notFound("Page not found");
  const id = newId();
  const now = nowIso();
  const { sidebar: _pinned, ...options } = existing.optionsJson ?? {};
  await db()
    .insert(views)
    .values({
      ...existing,
      id,
      name: owner ? existing.name : `${existing.name} (copy)`,
      isDefault: 0,
      sortIndex: existing.sortIndex + 1,
      optionsJson: options,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
      ...(owner ? { ownerBlockId: owner.ownerBlockId, ownerPageId: owner.ownerPageId } : {}),
    });
  const form = await db().query.forms.findFirst({ where: eq(forms.viewId, viewId) });
  if (form)
    await db()
      .insert(forms)
      .values({
        ...form,
        viewId: id,
        publicToken: shortToken(16),
        createdAt: now,
        updatedAt: now,
      });
  const row = await db().query.views.findFirst({ where: eq(views.id, id) });
  if (row) publishViewRow(actorId, row);
  return toViewDTO(row!);
}

export async function reorderViews(databaseId: string, orderedIds: string[]): Promise<void> {
  const now = nowIso();
  await db().batch(
    orderedIds.map((id, i) =>
      db()
        .update(views)
        .set({ sortIndex: (i + 1) * 1024, updatedAt: now })
        .where(and(eq(views.id, id), hostedBy(databaseId))),
    ) as [any, ...any[]],
  );
  publishViewsChanged(null, databaseId);
}

export { views, all, hostedBy, viewHostOf };
