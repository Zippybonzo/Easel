import type { DatabaseDTO, PropertyDTO, SelectOptionDTO, ViewDTO } from "@/database/types";
import { notFound } from "@/lib/errors";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "../client";
import { databases, pages, properties, selectOptions, views } from "../schema";

export async function loadProperties(databaseId: string): Promise<PropertyDTO[]> {
  const rows = await db()
    .select()
    .from(properties)
    .where(and(eq(properties.databaseId, databaseId), isNull(properties.deletedAt)))
    .orderBy(asc(properties.sortIndex));
  if (!rows.length) return [];
  const optionRows = await db()
    .select({ option: selectOptions })
    .from(selectOptions)
    .innerJoin(properties, eq(properties.id, selectOptions.propertyId))
    .where(and(eq(properties.databaseId, databaseId), isNull(properties.deletedAt)))
    .orderBy(asc(selectOptions.sortIndex));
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
    .where(eq(views.databaseId, databaseId))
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
});

export async function loadDatabase(
  databaseId: string,
  ownerBlockId?: string | null,
): Promise<DatabaseDTO> {
  const [dbRow, pageRow] = await Promise.all([
    db().query.databases.findFirst({ where: eq(databases.pageId, databaseId) }),
    db().query.pages.findFirst({ where: eq(pages.id, databaseId) }),
  ]);
  if (!dbRow || !pageRow) throw notFound("Database not found");
  const [props, viewList] = await Promise.all([
    loadProperties(databaseId),
    loadViews(databaseId, ownerBlockId),
  ]);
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
  const list = await loadViews(databaseId);
  return list.find((v) => v.isDefault) ?? list[0] ?? null;
}
