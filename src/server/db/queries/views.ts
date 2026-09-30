import type { ViewDTO, ViewOptions } from "@/database/types";
import { notFound } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, asc, eq } from "drizzle-orm";
import { all, db } from "../client";
import type { ViewLayout } from "../schema";
import { forms, views } from "../schema";
import { recordActivity } from "./activity";
import { loadProperties, toViewDTO } from "./database";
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
};

export async function createView(input: {
  databaseId: string;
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
  const existing = await db()
    .select({ sortIndex: views.sortIndex })
    .from(views)
    .where(eq(views.databaseId, input.databaseId));
  const sortIndex = existing.reduce((m, v) => Math.max(m, v.sortIndex), 0) + 1024;
  const props = await loadProperties(input.databaseId);

  const options = { ...defaultOptionsFor(input.layout), ...(input.options ?? {}) };
  if (input.layout === "calendar" && !options.dateProperty)
    options.dateProperty = props.find((p) => p.type === "date")?.id;
  if (input.layout === "timeline" && !options.dateProperty)
    options.dateProperty = props.find((p) => p.type === "date")?.id;
  if (input.layout === "map" && !options.placeProperty)
    options.placeProperty = props.find((p) => p.type === "place")?.id;
  if (input.layout === "chart" && options.xAxis && !options.xAxis.propertyId)
    options.xAxis.propertyId =
      props.find((p) => ["select", "status", "date"].includes(p.type))?.id ?? props[0]?.id ?? "";

  const groupJson =
    input.layout === "board"
      ? (() => {
          const statusProp =
            props.find((p) => p.type === "status") ?? props.find((p) => p.type === "select");
          return statusProp ? { propertyId: statusProp.id } : null;
        })()
      : null;

  await db()
    .insert(views)
    .values({
      id,
      databaseId: input.databaseId,
      name: input.name ?? layoutDisplayName[input.layout],
      layout: input.layout,
      sortIndex,
      filterJson: null,
      sortsJson:
        input.layout === "feed"
          ? (() => {
              const created = props.find((p) => p.type === "created_time");
              return created ? [{ property: created.id, direction: "desc" as const }] : [];
            })()
          : [],
      groupJson,
      subGroupJson: null,
      visiblePropertiesJson: props.filter((p) => !p.hiddenByDefault).map((p) => p.id),
      optionsJson: options,
      isDefault: input.isDefault ? 1 : existing.length === 0 ? 1 : 0,
      createdBy: input.actorId,
      locked: 0,
      ownerBlockId: input.ownerBlockId ?? null,
      ownerPageId: input.ownerPageId ?? null,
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
    pageId: input.databaseId,
    kind: "view.created",
    payload: { viewId: id, layout: input.layout },
  });
  const row = await db().query.views.findFirst({ where: eq(views.id, id) });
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
      .where(and(eq(views.databaseId, existing.databaseId)));
    await db().update(views).set({ isDefault: 1 }).where(eq(views.id, viewId));
  }
  await recordActivity({
    actorId,
    databaseId: existing.databaseId,
    pageId: existing.databaseId,
    kind: "view.changed",
    payload: { viewId, keys: Object.keys(patch) },
  });
  const row = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  return toViewDTO(row!);
}

export async function deleteView(viewId: string, actorId: string): Promise<void> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) return;
  const siblings = await db()
    .select()
    .from(views)
    .where(eq(views.databaseId, existing.databaseId))
    .orderBy(asc(views.sortIndex));
  if (siblings.filter((v) => !v.ownerBlockId).length <= 1 && !existing.ownerBlockId)
    throw notFound("A database needs at least one view");
  await db().batch([
    db().delete(views).where(eq(views.id, viewId)),
    db().delete(forms).where(eq(forms.viewId, viewId)),
  ] as [any, ...any[]]);
  if (existing.isDefault) {
    const next = siblings.find((v) => v.id !== viewId);
    if (next) await db().update(views).set({ isDefault: 1 }).where(eq(views.id, next.id));
  }
  await recordActivity({
    actorId,
    databaseId: existing.databaseId,
    pageId: existing.databaseId,
    kind: "view.deleted",
    payload: { viewId },
  });
}

export async function duplicateView(viewId: string, actorId: string): Promise<ViewDTO> {
  const existing = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!existing) throw notFound("View not found");
  const id = newId();
  const now = nowIso();
  await db()
    .insert(views)
    .values({
      ...existing,
      id,
      name: `${existing.name} (copy)`,
      isDefault: 0,
      sortIndex: existing.sortIndex + 1,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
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
  return toViewDTO(row!);
}

export async function reorderViews(databaseId: string, orderedIds: string[]): Promise<void> {
  const now = nowIso();
  await db().batch(
    orderedIds.map((id, i) =>
      db()
        .update(views)
        .set({ sortIndex: (i + 1) * 1024, updatedAt: now })
        .where(and(eq(views.id, id), eq(views.databaseId, databaseId))),
    ) as [any, ...any[]],
  );
}

export { views, all };
