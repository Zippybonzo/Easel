import { canConvert, convertValues, isDestructive } from "@/database/convert";
import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, asc, eq, isNull } from "drizzle-orm";
import { enqueue } from "../../queue/producer";
import { all, db, first } from "../client";
import { databases, pages, properties, propertyValues, selectOptions, views } from "../schema";
import { recordActivity } from "./activity";
import { loadProperties, propertyMap } from "./database";
import { inSameWorkspace } from "./lookup";
import { rebuildDependencyGraph } from "./recompute";
import { createView } from "./views";

const OPTION_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

export async function createDatabase(input: {
  pageId?: string;
  parentType: "teamspace" | "page" | "database" | "workspace_private";
  parentId: string | null;
  title: string;
  actorId: string;
  workspaceId?: string | null;
  isInline?: boolean;
  layout?: "table" | "board" | "gallery" | "list" | "calendar" | "timeline" | "chart" | "form";
  withDefaultProperties?: boolean;
}): Promise<{ databaseId: string; viewId: string }> {
  const { createPage } = await import("./pages");
  const page = input.pageId
    ? await db().query.pages.findFirst({ where: eq(pages.id, input.pageId) })
    : await createPage({
        parentType: input.parentType,
        parentId: input.parentId,
        kind: "database",
        title: input.title,
        actorId: input.actorId,
        workspaceId: input.workspaceId ?? null,
      });
  if (!page) throw notFound("Page not found");
  if (page.kind !== "database")
    await db().update(pages).set({ kind: "database" }).where(eq(pages.id, page.id));

  const now = nowIso();
  const titlePropId = newId();
  const stmts: any[] = [
    db().insert(properties).values({
      id: titlePropId,
      databaseId: page.id,
      name: "Name",
      type: "title",
      configJson: {},
      sortIndex: 1024,
      hiddenByDefault: 0,
      createdAt: now,
      updatedAt: now,
    }),
    db()
      .insert(databases)
      .values({
        pageId: page.id,
        isInline: input.isInline ? 1 : 0,
        descriptionJson: null,
        titlePropertyId: titlePropId,
        nextId: 1,
        depGraphJson: {},
        timeDependent: 0,
        createdAt: now,
        updatedAt: now,
      }),
  ];

  if (input.withDefaultProperties !== false) {
    const statusPropId = newId();
    stmts.push(
      db()
        .insert(properties)
        .values({
          id: statusPropId,
          databaseId: page.id,
          name: "Status",
          type: "status",
          configJson: { showAs: "chip" },
          sortIndex: 2048,
          hiddenByDefault: 0,
          createdAt: now,
          updatedAt: now,
        }),
    );
    const statusOptions = [
      { name: "Not started", color: "gray", group: "todo" as const },
      { name: "In progress", color: "blue", group: "in_progress" as const },
      { name: "Done", color: "green", group: "complete" as const },
    ];
    statusOptions.forEach((o, i) => {
      stmts.push(
        db()
          .insert(selectOptions)
          .values({
            id: newId(),
            propertyId: statusPropId,
            name: o.name,
            color: o.color,
            sortIndex: (i + 1) * 1024,
            group: o.group,
            createdAt: now,
            updatedAt: now,
          }),
      );
    });
  }

  await db().batch(stmts as [any, ...any[]]);
  const view = await createView({
    databaseId: page.id,
    layout: input.layout ?? "table",
    actorId: input.actorId,
    isDefault: true,
  });
  await recordActivity({
    actorId: input.actorId,
    pageId: page.id,
    databaseId: page.id,
    kind: "database.schema_changed",
    payload: { created: true },
  });
  return { databaseId: page.id, viewId: view.id };
}

export async function createProperty(input: {
  databaseId: string;
  name: string;
  type: PropertyTypeId;
  config?: Record<string, any>;
  actorId: string;
  options?: { name: string; color?: string; group?: "todo" | "in_progress" | "complete" }[];
  sortIndex?: number;
}): Promise<PropertyDTO> {
  const core = propertyType(input.type);
  const id = newId();
  const now = nowIso();
  const existing = await loadProperties(input.databaseId);
  if (input.type === "title" && existing.some((p) => p.type === "title"))
    throw badRequest("A database can only have one title property");
  if (input.type === "relation") await assertRelationTarget(input.databaseId, input.config);

  const name = uniqueName(
    input.name || core.label,
    existing.map((p) => p.name),
  );
  const sortIndex =
    input.sortIndex ?? existing.reduce((m, p) => Math.max(m, p.sortIndex), 0) + 1024;

  const stmts: any[] = [
    db()
      .insert(properties)
      .values({
        id,
        databaseId: input.databaseId,
        name,
        type: input.type,
        configJson: { ...core.defaultConfig(), ...(input.config ?? {}) },
        sortIndex,
        hiddenByDefault: 0,
        createdAt: now,
        updatedAt: now,
      }),
  ];

  (input.options ?? []).forEach((o, i) => {
    stmts.push(
      db()
        .insert(selectOptions)
        .values({
          id: newId(),
          propertyId: id,
          name: o.name,
          color: o.color ?? OPTION_COLORS[i % OPTION_COLORS.length]!,
          sortIndex: (i + 1) * 1024,
          group: o.group ?? (input.type === "status" ? "todo" : null),
          createdAt: now,
          updatedAt: now,
        }),
    );
  });

  await db().batch(stmts as [any, ...any[]]);

  if (input.type === "relation" && input.config?.twoWay && input.config?.targetDatabaseId) {
    await createSyncedRelation(
      id,
      input.databaseId,
      input.config.targetDatabaseId,
      name,
      input.actorId,
    );
  }

  const viewRows = await db().select().from(views).where(eq(views.databaseId, input.databaseId));
  await db().batch(
    viewRows.map((v) =>
      db()
        .update(views)
        .set({
          visiblePropertiesJson: [...(v.visiblePropertiesJson ?? existing.map((p) => p.id)), id],
          updatedAt: now,
        })
        .where(eq(views.id, v.id)),
    ) as [any, ...any[]],
  );

  await rebuildDependencyGraph(input.databaseId);
  await recordActivity({
    actorId: input.actorId,
    pageId: input.databaseId,
    databaseId: input.databaseId,
    kind: "database.schema_changed",
    payload: { property: id, action: "created", type: input.type },
  });
  const map = await propertyMap(input.databaseId);
  return map.get(id)!;
}

async function createSyncedRelation(
  sourcePropertyId: string,
  sourceDatabaseId: string,
  targetDatabaseId: string,
  sourceName: string,
  actorId: string,
): Promise<void> {
  const now = nowIso();
  const mirrorId = newId();
  const sourcePage = await db().query.pages.findFirst({ where: eq(pages.id, sourceDatabaseId) });
  const targetProps = await loadProperties(targetDatabaseId);
  await db().batch([
    db()
      .insert(properties)
      .values({
        id: mirrorId,
        databaseId: targetDatabaseId,
        name: uniqueName(
          sourcePage?.title || sourceName,
          targetProps.map((p) => p.name),
        ),
        type: "relation",
        configJson: {
          targetDatabaseId: sourceDatabaseId,
          twoWay: true,
          syncedPropertyId: sourcePropertyId,
          limit: "multiple",
        },
        sortIndex: targetProps.reduce((m, p) => Math.max(m, p.sortIndex), 0) + 1024,
        hiddenByDefault: 0,
        createdAt: now,
        updatedAt: now,
      }),
    db()
      .update(properties)
      .set({
        configJson: {
          targetDatabaseId,
          twoWay: true,
          syncedPropertyId: mirrorId,
          limit: "multiple",
        },
        updatedAt: now,
      })
      .where(eq(properties.id, sourcePropertyId)),
  ] as [any, ...any[]]);
  await recordActivity({
    actorId,
    pageId: targetDatabaseId,
    databaseId: targetDatabaseId,
    kind: "database.schema_changed",
    payload: { property: mirrorId, action: "created", type: "relation" },
  });
}

async function assertRelationTarget(
  sourceDatabaseId: string,
  config: Record<string, any> | null | undefined,
): Promise<void> {
  const target = config?.targetDatabaseId;
  if (!target) return;
  const row = await first<{ kind: string }>("SELECT kind FROM pages WHERE id = ?", [target]);
  if (row?.kind !== "database") throw badRequest("A relation must point at a database");
  if (!(await inSameWorkspace(sourceDatabaseId, target)))
    throw badRequest("A relation can only point at a database in the same workspace");
  if (
    config?.syncedPropertyId &&
    !(await first("SELECT 1 AS ok FROM properties WHERE id = ? AND database_id = ?", [
      config.syncedPropertyId,
      target,
    ]))
  )
    throw badRequest("The synced property is not part of the related database");
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  let i = 2;
  while (taken.includes(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

export async function updateProperty(
  propertyId: string,
  patch: Partial<{
    name: string;
    config: Record<string, any>;
    description: string | null;
    width: number | null;
    hiddenByDefault: boolean;
    sortIndex: number;
  }>,
  actorId: string,
): Promise<PropertyDTO> {
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing) throw notFound("Property not found");
  const merged =
    patch.config !== undefined ? { ...(existing.configJson ?? {}), ...patch.config } : null;
  if (merged && existing.type === "relation")
    await assertRelationTarget(existing.databaseId, merged);
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (merged) set.configJson = merged;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.width !== undefined) set.width = patch.width;
  if (patch.hiddenByDefault !== undefined) set.hiddenByDefault = patch.hiddenByDefault ? 1 : 0;
  if (patch.sortIndex !== undefined) set.sortIndex = patch.sortIndex;
  await db().update(properties).set(set).where(eq(properties.id, propertyId));

  if (patch.config && existing.type === "formula") {
    await rebuildDependencyGraph(existing.databaseId);
    await enqueue({ type: "reindex_database", databaseId: existing.databaseId });
  }
  if (patch.config && existing.type === "rollup") {
    await rebuildDependencyGraph(existing.databaseId);
    await enqueue({ type: "reindex_database", databaseId: existing.databaseId });
  }

  await recordActivity({
    actorId,
    pageId: existing.databaseId,
    databaseId: existing.databaseId,
    kind: "database.schema_changed",
    payload: { property: propertyId, action: "updated" },
  });
  return (await propertyMap(existing.databaseId)).get(propertyId)!;
}

export async function convertProperty(
  propertyId: string,
  targetType: PropertyTypeId,
  actorId: string,
): Promise<{ property: PropertyDTO; destructive: boolean }> {
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing) throw notFound("Property not found");
  if (existing.type === "title") throw badRequest("The title property cannot change type");
  const destructive = isDestructive(existing.type, targetType);
  const props = await propertyMap(existing.databaseId);
  const from = props.get(propertyId)!;
  const core = propertyType(targetType);

  const rows = await all<{ page_id: string; value_json: string | null }>(
    "SELECT page_id, value_json FROM property_values WHERE property_id = ?",
    [propertyId],
  );
  const parsed = rows.map((r) => ({
    pageId: r.page_id,
    value: r.value_json ? JSON.parse(r.value_json) : null,
  }));

  const targetOptions = ["select", "multi_select", "status"].includes(targetType)
    ? (from.options ?? [])
    : [];
  const result = convertValues(from, targetType, parsed, targetOptions);
  const now = nowIso();
  const stmts: any[] = [
    db()
      .update(properties)
      .set({ type: targetType, configJson: core.defaultConfig(), updatedAt: now })
      .where(eq(properties.id, propertyId)),
  ];

  const optionIdByName = new Map<string, string>();
  if (["select", "multi_select", "status"].includes(targetType)) {
    for (const o of from.options ?? []) optionIdByName.set(o.name.toLowerCase(), o.id);
    result.newOptions.forEach((o, i) => {
      const id = newId();
      optionIdByName.set(o.name.toLowerCase(), id);
      stmts.push(
        db()
          .insert(selectOptions)
          .values({
            id,
            propertyId,
            name: o.name,
            color: o.color,
            sortIndex: ((from.options?.length ?? 0) + i + 1) * 1024,
            group: targetType === "status" ? "todo" : null,
            createdAt: now,
            updatedAt: now,
          }),
      );
    });
  }

  for (const [pageId, rawValue] of result.values) {
    let value = rawValue;
    if (typeof value === "string" && value.startsWith("new:"))
      value = optionIdByName.get(value.slice(4).toLowerCase()) ?? null;
    if (Array.isArray(value))
      value = value.map((v) =>
        typeof v === "string" && v.startsWith("new:")
          ? (optionIdByName.get(v.slice(4).toLowerCase()) ?? v)
          : v,
      );
    const s = core.serialise(value as any, core.defaultConfig(), {
      options: targetOptions,
    });
    stmts.push(
      db()
        .insert(propertyValues)
        .values({
          pageId,
          propertyId,
          valueJson: s.json,
          valueText: s.text,
          valueNumber: s.number,
          valueDate: s.date,
          valueDateEnd: s.dateEnd,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [propertyValues.pageId, propertyValues.propertyId],
          set: {
            valueJson: s.json,
            valueText: s.text,
            valueNumber: s.number,
            valueDate: s.date,
            valueDateEnd: s.dateEnd,
            updatedAt: now,
          },
        }),
    );
  }

  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);

  await rebuildDependencyGraph(existing.databaseId);
  await recordActivity({
    actorId,
    pageId: existing.databaseId,
    databaseId: existing.databaseId,
    kind: "database.schema_changed",
    payload: { property: propertyId, action: "converted", from: existing.type, to: targetType },
  });
  return { property: (await propertyMap(existing.databaseId)).get(propertyId)!, destructive };
}

export async function deleteProperty(propertyId: string, actorId: string): Promise<void> {
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing) return;
  const dbRow = await db().query.databases.findFirst({
    where: eq(databases.pageId, existing.databaseId),
  });
  if (dbRow?.titlePropertyId === propertyId)
    throw badRequest("The title property cannot be deleted");
  await db()
    .update(properties)
    .set({ deletedAt: nowIso(), updatedAt: nowIso() })
    .where(eq(properties.id, propertyId));
  await rebuildDependencyGraph(existing.databaseId);
  await recordActivity({
    actorId,
    pageId: existing.databaseId,
    databaseId: existing.databaseId,
    kind: "database.schema_changed",
    payload: { property: propertyId, action: "deleted" },
  });
}

export async function restoreProperty(propertyId: string, actorId: string): Promise<void> {
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing) return;
  await db()
    .update(properties)
    .set({ deletedAt: null, updatedAt: nowIso() })
    .where(eq(properties.id, propertyId));
  await rebuildDependencyGraph(existing.databaseId);
  await recordActivity({
    actorId,
    pageId: existing.databaseId,
    databaseId: existing.databaseId,
    kind: "database.schema_changed",
    payload: { property: propertyId, action: "restored" },
  });
}

export async function deletedProperties(databaseId: string) {
  return db()
    .select()
    .from(properties)
    .where(
      and(eq(properties.databaseId, databaseId), isNull(properties.deletedAt).mapWith(Boolean)),
    )
    .orderBy(asc(properties.sortIndex));
}

export async function reorderProperties(databaseId: string, orderedIds: string[]): Promise<void> {
  const now = nowIso();
  await db().batch(
    orderedIds.map((id, i) =>
      db()
        .update(properties)
        .set({ sortIndex: (i + 1) * 1024, updatedAt: now })
        .where(and(eq(properties.id, id), eq(properties.databaseId, databaseId))),
    ) as [any, ...any[]],
  );
}

export async function upsertSelectOption(input: {
  propertyId: string;
  id?: string;
  name?: string;
  color?: string;
  group?: string | null;
  sortIndex?: number;
}): Promise<string> {
  const now = nowIso();
  if (input.id) {
    const set: Record<string, unknown> = { updatedAt: now };
    if (input.name !== undefined) set.name = input.name;
    if (input.color !== undefined) set.color = input.color;
    if (input.group !== undefined) set.group = input.group;
    if (input.sortIndex !== undefined) set.sortIndex = input.sortIndex;
    await db()
      .update(selectOptions)
      .set(set)
      .where(and(eq(selectOptions.id, input.id), eq(selectOptions.propertyId, input.propertyId)));
    return input.id;
  }
  const id = newId();
  const existing = await db()
    .select()
    .from(selectOptions)
    .where(eq(selectOptions.propertyId, input.propertyId));
  await db()
    .insert(selectOptions)
    .values({
      id,
      propertyId: input.propertyId,
      name: input.name ?? "",
      color: input.color ?? OPTION_COLORS[existing.length % OPTION_COLORS.length]!,
      sortIndex: input.sortIndex ?? (existing.length + 1) * 1024,
      group: input.group ?? null,
      createdAt: now,
      updatedAt: now,
    });
  return id;
}

export async function deleteSelectOption(optionId: string, propertyId: string): Promise<void> {
  await db()
    .delete(selectOptions)
    .where(and(eq(selectOptions.id, optionId), eq(selectOptions.propertyId, propertyId)));
}

export async function optionUsageCount(propertyId: string, optionId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM property_values WHERE property_id = ?
     AND (value_json = json_quote(?) OR EXISTS (SELECT 1 FROM json_each(value_json) je WHERE je.value = ?))`,
    [propertyId, optionId, optionId],
  );
  return rows[0]?.n ?? 0;
}

export { properties, canConvert };
