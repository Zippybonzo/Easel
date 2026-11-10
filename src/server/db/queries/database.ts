import type {
  DataSourceDTO,
  DatabaseDTO,
  PropertyDTO,
  SelectOptionDTO,
  ViewDTO,
} from "@/database/types";
import { notFound } from "@/lib/errors";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import { resolvePagePermissions } from "../../permissions/resolve";
import { type PermissionLevel, atLeast } from "../../permissions/types";
import { all, db } from "../client";
import { chunked, placeholders } from "../in-list";
import { databases, pages, properties, selectOptions, views } from "../schema";

export const viewHostOf = (view: { databaseId: string; containerId?: string | null }) =>
  view.containerId ?? view.databaseId;

export const hostedBy = (hostId: string) =>
  or(eq(views.containerId, hostId), and(eq(views.databaseId, hostId), isNull(views.containerId)));

export async function loadProperties(databaseId: string): Promise<PropertyDTO[]> {
  const rows = await db()
    .select()
    .from(properties)
    .where(and(eq(properties.databaseId, databaseId), isNull(properties.deletedAt)))
    .orderBy(asc(properties.sortIndex));
  if (!rows.length) return [];
  const optionIds = rows
    .filter((p) => p.type === "select" || p.type === "multi_select" || p.type === "status")
    .map((p) => p.id);
  const optionRows: { option: typeof selectOptions.$inferSelect }[] = [];
  for (const slice of chunked(optionIds, 89))
    optionRows.push(
      ...(await db()
        .select({ option: selectOptions })
        .from(selectOptions)
        .where(inArray(selectOptions.propertyId, slice))
        .orderBy(asc(selectOptions.sortIndex))),
    );
  optionRows.sort((a, b) => a.option.sortIndex - b.option.sortIndex);
  const byProp = new Map<string, SelectOptionDTO[]>();
  for (const { option: o } of optionRows) {
    const list = byProp.get(o.propertyId) ?? [];
    list.push({
      id: o.id,
      name: o.name,
      color: o.color,
      sortIndex: o.sortIndex,
      group: o.group ?? null,
    });
    byProp.set(o.propertyId, list);
  }
  return rows.map((p) => ({
    id: p.id,
    databaseId: p.databaseId,
    name: p.name,
    type: p.type,
    description: p.description,
    config: p.configJson ?? {},
    sortIndex: p.sortIndex,
    hiddenByDefault: !!p.hiddenByDefault,
    width: p.width,
    options: byProp.get(p.id) ?? [],
  }));
}

export async function loadViews(
  databaseId: string,
  ownerBlockId?: string | null,
): Promise<ViewDTO[]> {
  const rows = await db()
    .select()
    .from(views)
    .where(hostedBy(databaseId))
    .orderBy(asc(views.sortIndex));
  return rows
    .filter((v) => (ownerBlockId ? v.ownerBlockId === ownerBlockId : !v.ownerBlockId))
    .map(toViewDTO);
}

export const toViewDTO = (v: typeof views.$inferSelect): ViewDTO => ({
  id: v.id,
  databaseId: v.databaseId,
  name: v.name,
  layout: v.layout,
  icon: v.icon,
  sortIndex: v.sortIndex,
  filter: v.filterJson ?? null,
  sorts: v.sortsJson ?? [],
  group: v.groupJson ?? null,
  subGroup: v.subGroupJson ?? null,
  visibleProperties: v.visiblePropertiesJson ?? null,
  options: v.optionsJson ?? {},
  isDefault: !!v.isDefault,
  locked: !!v.locked,
  ownerBlockId: v.ownerBlockId,
  containerId: v.containerId ?? null,
});

type SourceRow = {
  id: string;
  title: string;
  icon_json: string | null;
  locked: number;
  parent_type: string;
  parent_id: string | null;
  title_property_id: string;
};

export async function linkedSourceIds(containerId: string): Promise<string[]> {
  const rows = await all<{ source_id: string }>(
    "SELECT source_id FROM database_sources WHERE container_id = ? ORDER BY sort_index",
    [containerId],
  );
  return rows.map((r) => r.source_id).filter((id) => id !== containerId);
}

async function sourceRows(ids: string[]): Promise<Map<string, SourceRow>> {
  const out = new Map<string, SourceRow>();
  for (const slice of chunked(ids))
    for (const row of await all<SourceRow>(
      `SELECT p.id, p.title, p.icon_json, p.locked, p.parent_type, p.parent_id, d.title_property_id
       FROM pages p JOIN databases d ON d.page_id = p.id
       WHERE p.id IN (${placeholders(slice)}) AND p.kind = 'database' AND p.archived = 0`,
      slice,
    ))
      out.set(row.id, row);
  return out;
}

async function loadSources(
  containerId: string,
  self: DataSourceDTO,
  viewer: SessionUser | null | undefined,
  extra: string[] = [],
): Promise<DataSourceDTO[]> {
  const ids = [...new Set([...(await linkedSourceIds(containerId)), ...extra])].filter(
    (id) => id !== containerId,
  );
  if (!ids.length) return [self];
  const [found, levels] = await Promise.all([
    sourceRows(ids),
    viewer === undefined
      ? Promise.resolve(null)
      : resolvePagePermissions(viewer, ids).catch(() => new Map<string, PermissionLevel>()),
  ]);
  const out: DataSourceDTO[] = [self];
  for (const id of ids) {
    const row = found.get(id);
    if (!row) continue;
    const level: PermissionLevel = levels ? (levels.get(id) ?? "none") : "full";
    const accessible = level !== "none";
    out.push({
      id,
      title: accessible ? row.title : "",
      icon: accessible && row.icon_json ? JSON.parse(row.icon_json) : null,
      origin: row.parent_type === "page" && row.parent_id === containerId ? "child" : "linked",
      accessible,
      canEdit: atLeast(level, "edit"),
      titlePropertyId: accessible ? row.title_property_id : "",
      locked: !!row.locked,
      properties: accessible ? await loadProperties(id) : [],
    });
  }
  return out;
}

export async function loadDatabase(
  databaseId: string,
  ownerBlockId?: string | null,
  // The level may still be resolving: the page route starts this beside the permission check
  // and only uses the result once that has allowed the viewer.
  access?: { viewer: SessionUser | null; level: PermissionLevel | Promise<PermissionLevel> },
): Promise<DatabaseDTO> {
  const [dbRow, pageRow] = await Promise.all([
    db().query.databases.findFirst({ where: eq(databases.pageId, databaseId) }),
    db().query.pages.findFirst({ where: eq(pages.id, databaseId) }),
  ]);
  if (!dbRow || !pageRow) throw notFound("Database not found");
  const [props, allViews] = await Promise.all([
    loadProperties(databaseId),
    loadViews(databaseId, ownerBlockId),
  ]);
  const level = access ? await access.level : null;
  const sources = await loadSources(
    databaseId,
    {
      id: databaseId,
      title: dbRow.sourceTitle || pageRow.title,
      icon: pageRow.iconJson,
      origin: "self",
      accessible: true,
      canEdit: level ? atLeast(level, "edit") : true,
      titlePropertyId: dbRow.titlePropertyId,
      locked: !!pageRow.locked,
      properties: props,
    },
    access?.viewer,
    ownerBlockId ? allViews.map((v) => v.databaseId) : [],
  );
  const known = new Set(sources.map((s) => s.id));
  const viewList = allViews.filter((v) => known.has(v.databaseId));
  return {
    pageId: databaseId,
    title: pageRow.title,
    icon: pageRow.iconJson,
    cover: pageRow.coverJson,
    description: dbRow.descriptionJson ?? null,
    isInline: !!dbRow.isInline,
    titlePropertyId: dbRow.titlePropertyId,
    locked: !!pageRow.locked,
    properties: props,
    views: viewList,
    sources,
    containerId: databaseId,
    defaultTemplateId: pageRow.pageSettingsJson?.defaultTemplateId ?? null,
    rowLayout: pageRow.pageSettingsJson?.rowLayout ?? null,
  };
}

export async function propertyMap(databaseId: string): Promise<Map<string, PropertyDTO>> {
  const props = await loadProperties(databaseId);
  return new Map(props.map((p) => [p.id, p]));
}

export async function loadView(viewId: string): Promise<ViewDTO> {
  const v = await db().query.views.findFirst({ where: eq(views.id, viewId) });
  if (!v) throw notFound("View not found");
  return toViewDTO(v);
}

export async function defaultView(databaseId: string): Promise<ViewDTO | null> {
  const list = (await loadViews(databaseId)).filter((v) => v.databaseId === databaseId);
  return list.find((v) => v.isDefault) ?? list[0] ?? null;
}
