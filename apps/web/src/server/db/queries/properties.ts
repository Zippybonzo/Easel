import { canConvert, convertValues, isDestructive } from "@/database/convert";
import { strictPropertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, asc, eq, isNull } from "drizzle-orm";
import { publishSchemaChanged } from "../../collab/database";
import { compileFormula, resultTypeName } from "../../formulas";
import { propTypeMap } from "../../formulas/bridge";
import { renamePropReference } from "../../formulas/rename";
import { enqueue } from "../../queue/producer";
import { all, db, first, run } from "../client";
import {
  databases,
  pages,
  properties,
  propertyValues,
  relations,
  selectOptions,
  views,
} from "../schema";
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

/** Options a select starts with get real colours (no grey) when none are given. */
const FIRST_SELECT_COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"];

export async function createDatabase(input: {
  pageId?: string;
  parentType: "teamspace" | "page" | "database" | "workspace_private";
  parentId: string | null;
  title: string;
  actorId: string;
  workspaceId?: string | null;
  isInline?: boolean;
  layout?:
    | "table"
    | "board"
    | "gallery"
    | "list"
    | "calendar"
    | "timeline"
    | "chart"
    | "map"
    | "feed"
    | "form"
    | "dashboard";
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
  /** For a two-way relation: what to call the property made on the other side. */
  mirrorName?: string;
}): Promise<PropertyDTO> {
  const core = strictPropertyType(input.type);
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
          color:
            o.color ??
            (input.type === "select" || input.type === "multi_select"
              ? FIRST_SELECT_COLORS[i % FIRST_SELECT_COLORS.length]!
              : OPTION_COLORS[i % OPTION_COLORS.length]!),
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
      input.mirrorName,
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

  if (input.type === "unique_id")
    await backfillUniqueIds(input.databaseId, id, input.config?.prefix ?? "");

  await rebuildDependencyGraph(input.databaseId);
  await recordActivity({
    actorId: input.actorId,
    pageId: input.databaseId,
    databaseId: input.databaseId,
    kind: "database.schema_changed",
    payload: { property: id, action: "created", type: input.type },
  });
  const map = await propertyMap(input.databaseId);
  publishSchemaChanged(input.actorId, input.databaseId);
  return map.get(id)!;
}

export type SubItemProperties = { subItemPropertyId: string; parentPropertyId: string };

/**
 * Sub-items are a two-way relation from a database to itself: "Sub-item" lists a row's
 * children, "Parent item" (one at most) names its parent. The pair is marked in the config, so
 * enabling them again finds them instead of making more.
 */
export async function enableSubItems(
  databaseId: string,
  actorId: string,
): Promise<SubItemProperties> {
  const existing = await loadProperties(databaseId);
  const children = existing.find((p) => p.type === "relation" && p.config?.subItems === "children");
  const parent = children
    ? existing.find((p) => p.id === children.config?.syncedPropertyId)
    : undefined;
  if (children && parent) return { subItemPropertyId: children.id, parentPropertyId: parent.id };

  const created = await createProperty({
    databaseId,
    name: "Sub-item",
    type: "relation",
    config: { targetDatabaseId: databaseId, twoWay: true, limit: "multiple", subItems: "children" },
    mirrorName: "Parent item",
    actorId,
  });
  const mirrorId = (await propertyMap(databaseId)).get(created.id)?.config?.syncedPropertyId as
    | string
    | undefined;
  if (!mirrorId) throw badRequest("Sub-items could not be set up");
  await updateProperty(mirrorId, { config: { limit: "single", subItems: "parent" } }, actorId);
  return { subItemPropertyId: created.id, parentPropertyId: mirrorId };
}

async function createSyncedRelation(
  sourcePropertyId: string,
  sourceDatabaseId: string,
  targetDatabaseId: string,
  sourceName: string,
  actorId: string,
  mirrorName?: string,
): Promise<void> {
  const now = nowIso();
  const mirrorId = newId();
  const sourcePage = await db().query.pages.findFirst({ where: eq(pages.id, sourceDatabaseId) });
  const sourceConfig = (
    await db().query.properties.findFirst({ where: eq(properties.id, sourcePropertyId) })
  )?.configJson;
  const targetProps = await loadProperties(targetDatabaseId);
  await db().batch([
    db()
      .insert(properties)
      .values({
        id: mirrorId,
        databaseId: targetDatabaseId,
        name: uniqueName(
          mirrorName || sourcePage?.title || sourceName,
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
          ...(sourceConfig ?? {}),
          targetDatabaseId,
          twoWay: true,
          syncedPropertyId: mirrorId,
        },
        updatedAt: now,
      })
      .where(eq(properties.id, sourcePropertyId)),
  ] as [any, ...any[]]);
  await mirrorExistingLinks(sourcePropertyId, mirrorId);
  await rebuildDependencyGraph(targetDatabaseId);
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

async function backfillUniqueIds(
  databaseId: string,
  propertyId: string,
  prefix: string,
): Promise<void> {
  const pageRows = await all<{ id: string }>(
    "SELECT id FROM pages WHERE database_id = ? AND archived = 0 ORDER BY created_at ASC, id ASC",
    [databaseId],
  );
  if (!pageRows.length) return;
  const counter = await first<{ next_id: number }>(
    "SELECT next_id FROM databases WHERE page_id = ?",
    [databaseId],
  );
  const start = Math.round(counter?.next_id ?? 1);
  const now = nowIso();
  const stmts: any[] = pageRows.map((r, i) => {
    const value = { prefix, number: start + i };
    return db()
      .insert(propertyValues)
      .values({
        pageId: r.id,
        propertyId,
        valueJson: value,
        valueText: prefix ? `${prefix}-${value.number}` : String(value.number),
        valueNumber: value.number,
        valueDate: null,
        valueDateEnd: null,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });
  stmts.push(
    db()
      .update(databases)
      .set({ nextId: start + pageRows.length })
      .where(eq(databases.pageId, databaseId)),
  );
  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);
}

async function mirrorExistingLinks(sourcePropertyId: string, mirrorId: string): Promise<void> {
  const links = await all<{ from_page_id: string; to_page_id: string; sort_index: number }>(
    "SELECT from_page_id, to_page_id, sort_index FROM relations WHERE from_property_id = ? ORDER BY sort_index",
    [sourcePropertyId],
  );
  if (!links.length) return;
  const byTarget = new Map<string, string[]>();
  for (const l of links)
    byTarget.set(l.to_page_id, [...(byTarget.get(l.to_page_id) ?? []), l.from_page_id]);
  const now = nowIso();
  const stmts: any[] = [];
  for (const l of links)
    stmts.push(
      db()
        .insert(relations)
        .values({
          fromPageId: l.to_page_id,
          fromPropertyId: mirrorId,
          toPageId: l.from_page_id,
          sortIndex: 0,
        })
        .onConflictDoNothing(),
    );
  for (const [targetPage, sources] of byTarget)
    stmts.push(
      db()
        .insert(propertyValues)
        .values({
          pageId: targetPage,
          propertyId: mirrorId,
          valueJson: sources,
          valueText: null,
          valueNumber: sources.length,
          valueDate: null,
          valueDateEnd: null,
          updatedAt: now,
        })
        .onConflictDoNothing(),
    );
  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);
}

async function removeSyncedRelation(mirrorId: string): Promise<void> {
  const mirror = await db().query.properties.findFirst({ where: eq(properties.id, mirrorId) });
  if (!mirror || mirror.type !== "relation") return;
  const now = nowIso();
  await db().batch([
    db().delete(relations).where(eq(relations.fromPropertyId, mirrorId)),
    db().delete(propertyValues).where(eq(propertyValues.propertyId, mirrorId)),
    db()
      .update(properties)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(properties.id, mirrorId)),
  ] as [any, ...any[]]);
  await rebuildDependencyGraph(mirror.databaseId);
}

async function renameInFormulas(databaseId: string, oldName: string, newName: string) {
  const formulas = (await loadProperties(databaseId)).filter((p) => p.type === "formula");
  const now = nowIso();
  const stmts: any[] = [];
  for (const f of formulas) {
    const before = String(f.config?.expression ?? "");
    const after = renamePropReference(before, oldName, newName);
    if (after !== before)
      stmts.push(
        db()
          .update(properties)
          .set({ configJson: { ...f.config, expression: after }, updatedAt: now })
          .where(eq(properties.id, f.id)),
      );
  }
  if (stmts.length) await db().batch(stmts as [any, ...any[]]);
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
  const previousConfig = (existing.configJson ?? {}) as Record<string, any>;
  const merged = patch.config !== undefined ? { ...previousConfig, ...patch.config } : null;
  if (merged && existing.type === "relation") {
    await assertRelationTarget(existing.databaseId, merged);
    if (!merged.twoWay) merged.syncedPropertyId = null;
  }
  // A client with no formula compiler of its own (Easel Phoenix) sends only the expression.
  if (
    merged &&
    existing.type === "formula" &&
    typeof patch.config?.expression === "string" &&
    patch.config.resultType === undefined
  ) {
    const others = (await loadProperties(existing.databaseId)).filter((p) => p.id !== propertyId);
    const compiled = compileFormula(patch.config.expression, propTypeMap(others));
    if (!compiled.ok) throw badRequest(compiled.error.message);
    merged.resultType = resultTypeName(compiled.compiled.resultType);
  }
  const renamed = patch.name !== undefined && patch.name !== existing.name;
  const set: Record<string, unknown> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name;
  if (merged) set.configJson = merged;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.width !== undefined) set.width = patch.width;
  if (patch.hiddenByDefault !== undefined) set.hiddenByDefault = patch.hiddenByDefault ? 1 : 0;
  if (patch.sortIndex !== undefined) set.sortIndex = patch.sortIndex;
  await db().update(properties).set(set).where(eq(properties.id, propertyId));

  if (renamed) {
    await renameInFormulas(existing.databaseId, existing.name, patch.name!);
    await rebuildDependencyGraph(existing.databaseId);
  }

  if (merged && existing.type === "relation") {
    const wasTwoWay = !!previousConfig.twoWay && !!previousConfig.syncedPropertyId;
    const targetChanged = previousConfig.targetDatabaseId !== merged.targetDatabaseId;
    if (wasTwoWay && (!merged.twoWay || targetChanged))
      await removeSyncedRelation(previousConfig.syncedPropertyId);
    if (merged.twoWay && merged.targetDatabaseId && (!wasTwoWay || targetChanged)) {
      await db()
        .update(properties)
        .set({ configJson: { ...merged, syncedPropertyId: null } })
        .where(eq(properties.id, propertyId));
      await createSyncedRelation(
        propertyId,
        existing.databaseId,
        merged.targetDatabaseId,
        patch.name ?? existing.name,
        actorId,
      );
    }
    await rebuildDependencyGraph(existing.databaseId);
  }

  if (merged && existing.type === "unique_id" && merged.prefix !== previousConfig.prefix) {
    const prefix = String(merged.prefix ?? "");
    await run(
      `UPDATE property_values SET value_text = CASE WHEN ? = '' THEN CAST(value_number AS TEXT) ELSE ? || '-' || CAST(CAST(value_number AS INTEGER) AS TEXT) END, value_json = json_set(value_json, '$.prefix', ?) WHERE property_id = ? AND value_number IS NOT NULL`,
      [prefix, prefix, prefix, propertyId],
    );
  }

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
  publishSchemaChanged(actorId, existing.databaseId);
  return (await propertyMap(existing.databaseId)).get(propertyId)!;
}

const NO_VALUE_COPY = new Set([
  "title",
  "formula",
  "rollup",
  "unique_id",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "button",
  "files",
]);

export async function duplicateProperty(
  propertyId: string,
  actorId: string,
  options: { withValues?: boolean } = {},
): Promise<PropertyDTO> {
  const existing = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (!existing || existing.deletedAt) throw notFound("Property not found");
  if (existing.type === "title") throw badRequest("The title property cannot be duplicated");
  const source = (await propertyMap(existing.databaseId)).get(propertyId)!;
  const config = { ...source.config };
  if (existing.type === "relation") {
    config.twoWay = false;
    config.syncedPropertyId = null;
  }
  const created = await createProperty({
    databaseId: existing.databaseId,
    name: `${source.name} (copy)`,
    type: existing.type,
    config,
    actorId,
    options: (source.options ?? []).map((o) => ({
      name: o.name,
      color: o.color,
      group: (o.group ?? undefined) as "todo" | "in_progress" | "complete" | undefined,
    })),
  });

  if (["formula", "rollup"].includes(existing.type))
    await enqueue({ type: "reindex_database", databaseId: existing.databaseId });

  if (options.withValues && !NO_VALUE_COPY.has(existing.type)) {
    const optionMap = new Map<string, string>();
    (source.options ?? []).forEach((o, i) => {
      const twin = created.options?.[i];
      if (twin) optionMap.set(o.id, twin.id);
    });
    const remap = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map((v) => (typeof v === "string" ? (optionMap.get(v) ?? v) : v))
        : typeof value === "string"
          ? (optionMap.get(value) ?? value)
          : value;
    const valueRows = await all<{
      page_id: string;
      value_json: string | null;
      value_text: string | null;
      value_number: number | null;
      value_date: string | null;
      value_date_end: string | null;
    }>(
      "SELECT page_id, value_json, value_text, value_number, value_date, value_date_end FROM property_values WHERE property_id = ?",
      [propertyId],
    );
    const now = nowIso();
    const isOptionType = ["select", "multi_select", "status"].includes(existing.type);
    const stmts: any[] = valueRows.map((r) => {
      const parsed = r.value_json ? JSON.parse(r.value_json) : null;
      return db()
        .insert(propertyValues)
        .values({
          pageId: r.page_id,
          propertyId: created.id,
          valueJson: isOptionType ? remap(parsed) : parsed,
          valueText: r.value_text,
          valueNumber: r.value_number,
          valueDate: r.value_date,
          valueDateEnd: r.value_date_end,
          updatedAt: now,
        });
    });
    if (existing.type === "relation") {
      const links = await all<{ from_page_id: string; to_page_id: string; sort_index: number }>(
        "SELECT from_page_id, to_page_id, sort_index FROM relations WHERE from_property_id = ?",
        [propertyId],
      );
      for (const l of links)
        stmts.push(
          db()
            .insert(relations)
            .values({
              fromPageId: l.from_page_id,
              fromPropertyId: created.id,
              toPageId: l.to_page_id,
              sortIndex: l.sort_index,
            })
            .onConflictDoNothing(),
        );
    }
    for (let i = 0; i < stmts.length; i += 50)
      await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);
  }

  publishSchemaChanged(actorId, existing.databaseId);
  return (await propertyMap(existing.databaseId)).get(created.id)!;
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
  const from = props.get(propertyId);
  if (!from) throw notFound("Property not found");
  const core = strictPropertyType(targetType);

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
  publishSchemaChanged(actorId, existing.databaseId);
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
  publishSchemaChanged(actorId, existing.databaseId);
}

/**
 * Takes back properties a failed bulk create just made: gone for good (not in Trash), with
 * the reverse property a two-way relation added on the other database and every trace of
 * them in the views. Properties that were not just made must never be passed here.
 */
export async function discardProperties(propertyIds: string[]): Promise<void> {
  const touched = new Set<string>();
  const gone = new Set<string>();
  for (const id of propertyIds) {
    const row = await db().query.properties.findFirst({ where: eq(properties.id, id) });
    if (!row) continue;
    for (const target of [row, ...(await mirrorsOf(row))]) {
      gone.add(target.id);
      touched.add(target.databaseId);
    }
  }
  if (!gone.size) return;
  const stmts: any[] = [];
  for (const id of gone) {
    stmts.push(
      db().delete(relations).where(eq(relations.fromPropertyId, id)),
      db().delete(propertyValues).where(eq(propertyValues.propertyId, id)),
      db().delete(selectOptions).where(eq(selectOptions.propertyId, id)),
      db().delete(properties).where(eq(properties.id, id)),
    );
  }
  for (let i = 0; i < stmts.length; i += 50)
    await db().batch(stmts.slice(i, i + 50) as [any, ...any[]]);
  for (const databaseId of touched) {
    const viewRows = await db().select().from(views).where(eq(views.databaseId, databaseId));
    const stale = viewRows.filter((v) => v.visiblePropertiesJson?.some((p) => gone.has(p)));
    if (stale.length)
      await db().batch(
        stale.map((v) =>
          db()
            .update(views)
            .set({ visiblePropertiesJson: v.visiblePropertiesJson!.filter((p) => !gone.has(p)) })
            .where(eq(views.id, v.id)),
        ) as [any, ...any[]],
      );
    await rebuildDependencyGraph(databaseId);
    publishSchemaChanged(null, databaseId);
  }
}

async function mirrorsOf(row: typeof properties.$inferSelect) {
  const mirrorId = row.type === "relation" ? row.configJson?.syncedPropertyId : null;
  if (!mirrorId) return [];
  const mirror = await db().query.properties.findFirst({ where: eq(properties.id, mirrorId) });
  // Only a mirror that points back: a property someone else named in config is not ours.
  return mirror?.configJson?.syncedPropertyId === row.id ? [mirror] : [];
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
  publishSchemaChanged(actorId, existing.databaseId);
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
  publishSchemaChanged(null, databaseId);
}

async function publishOptionsChanged(propertyId: string): Promise<void> {
  const owner = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
  if (owner) publishSchemaChanged(null, owner.databaseId);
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
  const name = input.name?.trim();
  if (input.id) {
    const set: Record<string, unknown> = { updatedAt: now };
    if (name !== undefined) set.name = name;
    if (input.color !== undefined) set.color = input.color;
    if (input.group !== undefined) set.group = input.group;
    if (input.sortIndex !== undefined) set.sortIndex = input.sortIndex;
    await db()
      .update(selectOptions)
      .set(set)
      .where(and(eq(selectOptions.id, input.id), eq(selectOptions.propertyId, input.propertyId)));
    await publishOptionsChanged(input.propertyId);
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
      name: name ?? "",
      color: input.color ?? OPTION_COLORS[existing.length % OPTION_COLORS.length]!,
      // After the highest existing option: deleting one can leave a gap that a count would reuse.
      sortIndex: input.sortIndex ?? Math.max(0, ...existing.map((o) => o.sortIndex)) + 1024,
      group: input.group ?? null,
      createdAt: now,
      updatedAt: now,
    });
  await publishOptionsChanged(input.propertyId);
  return id;
}

export async function deleteSelectOption(optionId: string, propertyId: string): Promise<void> {
  await db()
    .delete(selectOptions)
    .where(and(eq(selectOptions.id, optionId), eq(selectOptions.propertyId, propertyId)));
  await publishOptionsChanged(propertyId);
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
