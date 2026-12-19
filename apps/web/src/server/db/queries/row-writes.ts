import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { between, renumber } from "@/lib/sort-index";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import { emitAutomationEvent } from "../../automations/emit";
import {
  changedRecord,
  fullRecord,
  publishResync,
  publishRowsDeleted,
  publishRowsUpserted,
} from "../../collab/database";
import { publishDatabaseDelta } from "../../collab/publish";
import { fileAccess, filesById } from "../../files";
import {
  type RowAssignments,
  personValuesBefore,
  queueAssignments,
  rowAssignments,
} from "../../notifications/people";
import { filterVisiblePageIds, requirePermission } from "../../permissions/resolve";
import { enqueue } from "../../queue/producer";
import { activeMemberIds } from "../../tenancy/workspaces";
import { all, db, first } from "../client";
import { chunked, placeholders } from "../in-list";
import { databases, pages, propertyValues } from "../schema";
import { loadProperties, propertyMap } from "./database";
import { filesInWorkspace, inSameWorkspace, workspaceOfPage } from "./lookup";
import { archivePage, createPage, duplicatePage, resolveParent } from "./pages";
import { type RecomputeJob, dependentsOf, recomputeNow } from "./recompute";
import { loadRow, loadRowsWithProps, requireRowsOf } from "./rows";
import { setPropertyValues } from "./values";

async function sortSlot(databaseId: string, index: number | undefined): Promise<number> {
  if (index === undefined) {
    const last = await first<{ mx: number | null }>(
      "SELECT MAX(sort_index) AS mx FROM pages WHERE database_id = ? AND archived = 0",
      [databaseId],
    );
    return between(last?.mx ?? null, null);
  }
  const at = Math.max(index, 0);
  const near = await all<{ sort_index: number }>(
    "SELECT sort_index FROM pages WHERE database_id = ? AND archived = 0 ORDER BY sort_index LIMIT 2 OFFSET ?",
    [databaseId, Math.max(at - 1, 0)],
  );
  return at > 0
    ? between(near[0]?.sort_index ?? null, near[1]?.sort_index ?? null)
    : between(null, near[0]?.sort_index ?? null);
}

export async function createRow(input: {
  databaseId: string;
  values?: Record<string, unknown>;
  actorId: string;
  /** A fresh id the client made, so it can show the row before this request returns. */
  id?: string;
  index?: number;
  templateId?: string;
  isTemplate?: boolean;
  title?: string;
  automationDepth?: number;
  skipAutomations?: boolean;
  /** Bulk callers (imports) publish one resync themselves. */
  skipPublish?: boolean;
  /**
   * People added to a person property on creation are notified as if the actor had assigned
   * them. Only for a person creating a row by hand (the rows API); imports, forms and
   * automations leave it off.
   */
  notifyAssignees?: boolean;
  /** Rows that mirror something outside the workspace's pages (Mail) don't count to quota. */
  skipQuota?: boolean;
}): Promise<RowDTO> {
  const { row, props } = await insertRow(input);
  if (input.notifyAssignees && !input.isTemplate && row) {
    const map = props ?? (await propertyMap(input.databaseId));
    const assigned = rowAssignments(row.id, map, {}, row.values, input.actorId);
    if (assigned) await queueAssignments(input.actorId, [assigned], map);
  }
  if (!input.isTemplate && !input.skipPublish && row)
    publishRowsUpserted(input.actorId, input.databaseId, [fullRecord(row)]);
  if (!input.isTemplate && !input.skipAutomations && row)
    await emitAutomationEvent({
      databaseId: input.databaseId,
      pageId: row.id,
      event: "page_added",
      actorId: input.actorId,
      depth: input.automationDepth,
    });
  return row;
}

async function insertRow(
  input: Parameters<typeof createRow>[0],
): Promise<{ row: RowDTO; props?: Map<string, PropertyDTO> }> {
  if (input.templateId) {
    await requireRowsOf(input.databaseId, [input.templateId]);
    const copy = await duplicatePage(input.templateId, input.actorId, {
      parentType: "database",
      parentId: input.databaseId,
      titleSuffix: "",
    });
    await db()
      .update(pages)
      .set({ propertiesCacheJson: { __is_template: false }, updatedAt: nowIso() })
      .where(eq(pages.id, copy.id));
    if (input.values)
      await setPropertyValues(copy.id, input.databaseId, input.values, input.actorId, {
        skipAutomations: true,
        inline: !input.skipPublish,
      });
    return { row: (await loadRow(copy.id, input.databaseId))! };
  }

  // Everything this needs to read up front, read at once: each D1 query is a round trip, and
  // a person adding a row waits for every one of them.
  const [sortIndex, propList, dbRow, parent] = await Promise.all([
    sortSlot(input.databaseId, input.index),
    loadProperties(input.databaseId),
    db().query.databases.findFirst({ where: eq(databases.pageId, input.databaseId) }),
    resolveParent("database", input.databaseId),
  ]);
  let props = new Map(propList.map((p) => [p.id, p]));

  const page = await createPage({
    id: input.id,
    parentType: "database",
    parentId: input.databaseId,
    kind: "page",
    title: input.title ?? "",
    actorId: input.actorId,
    sortIndex,
    isTemplate: input.isTemplate,
    skipQuota: input.skipQuota,
    resolvedParent: parent,
  });

  const initial: Record<string, unknown> = { ...(input.values ?? {}) };

  for (const prop of propList) {
    if (prop.id in initial) continue;
    if (prop.type === "status" && prop.config?.defaultOptionId)
      initial[prop.id] = prop.config.defaultOptionId;
    if (prop.type === "unique_id") initial[prop.id] = null;
  }
  if (dbRow && input.title)
    initial[dbRow.titlePropertyId] = [{ type: "text", text: input.title, styles: {} }];

  // A row added by hand shows its formulas and rollups (and counts in other databases'
  // rollups) at once; imports leave it to the queue.
  const inline = !input.skipPublish && !input.isTemplate;
  const depGraph = dbRow?.depGraphJson ?? {};
  let jobs: RecomputeJob[] = [];
  if (Object.keys(initial).length) {
    const set = await setPropertyValues(page.id, input.databaseId, initial, input.actorId, {
      skipAutomations: true,
      skipRecompute: true,
      inline,
      props,
      fresh: true,
      previousCache: input.isTemplate ? { __is_template: true } : {},
    });
    const applied = Object.keys(set.applied);
    if (applied.length)
      jobs = [{ databaseId: input.databaseId, pageIds: [page.id], propertyIds: applied }];
    jobs.push(...set.synced);
    // A new select option is part of the schema now: the row below should know its name.
    if (set.createdOptions.length) props = await propertyMap(input.databaseId);
  }

  // A formula or rollup that reads nothing this row was given (`1 + 1`, a rollup over no
  // links) still has its value from the start, rather than after the first edit.
  if (inline) {
    const computed = propList.filter((p) => p.type === "formula" || p.type === "rollup");
    if (computed.length) {
      const covered = new Set(dependentsOf(depGraph, Object.keys(initial)));
      if (computed.some((p) => !covered.has(p.id))) {
        // One pass over every formula and rollup of the row covers what the values touched.
        const own = jobs.find((j) => j.databaseId === input.databaseId && j.pageIds[0] === page.id);
        if (own) own.propertyIds = undefined;
        else jobs.unshift({ databaseId: input.databaseId, pageIds: [page.id] });
      }
    }
  }
  if (jobs.length)
    await recomputeNow(jobs, {
      inline,
      loaded: { databaseId: input.databaseId, props: [...props.values()], depGraph },
    });

  const [row] = await loadRowsWithProps([page.id], input.databaseId, props);
  return { row: row!, props };
}

export async function updateRowValues(
  pageId: string,
  values: Record<string, unknown>,
  actorId: string,
  loaded: {
    page?: typeof pages.$inferSelect | null;
    props?: Map<string, PropertyDTO>;
    /** Bulk callers publish once themselves. */
    quiet?: boolean;
    /**
     * Bulk callers collect who was assigned here and notify each person once for all rows;
     * otherwise each newly assigned person is notified for this row.
     */
    assignments?: RowAssignments[];
    /** See `setPropertyValues`. */
    source?: "mail";
  } = {},
): Promise<RowDTO | null> {
  const page =
    loaded.page !== undefined
      ? loaded.page
      : await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page?.databaseId) return null;
  const props = loaded.props ?? (await propertyMap(page.databaseId));
  const isTemplate = !!page.propertiesCacheJson?.__is_template;
  const peopleBefore = isTemplate ? null : await personValuesBefore(pageId, values, props);
  const { applied } = await setPropertyValues(pageId, page.databaseId, values, actorId, {
    props,
    inline: !loaded.quiet,
    previousCache: page.propertiesCacheJson ?? null,
    source: loaded.source,
  });
  const assigned = rowAssignments(pageId, props, peopleBefore, applied, actorId);
  if (assigned) {
    if (loaded.assignments) loaded.assignments.push(assigned);
    else await queueAssignments(actorId, [assigned], props);
  }
  await enqueue({ type: "index_page", pageId });
  const row = (await loadRowsWithProps([pageId], page.databaseId, props))[0] ?? null;
  if (row && !loaded.quiet && !page.propertiesCacheJson?.__is_template)
    publishRowsUpserted(actorId, page.databaseId, [changedRecord(row, Object.keys(values))]);
  return row;
}

export async function bulkUpdateRows(
  pageIds: string[],
  values: Record<string, unknown>,
  actorId: string,
): Promise<number> {
  let n = 0;
  const changed: ReturnType<typeof changedRecord>[] = [];
  let databaseId: string | null = null;
  const assignments: RowAssignments[] = [];
  for (const pageId of pageIds) {
    const updated = await updateRowValues(pageId, values, actorId, { quiet: true, assignments });
    if (updated) {
      n++;
      changed.push(changedRecord(updated, Object.keys(values)));
      databaseId ??=
        (
          await first<{ database_id: string | null }>(
            "SELECT database_id FROM pages WHERE id = ?",
            [pageId],
          )
        )?.database_id ?? null;
    }
  }
  if (databaseId) publishRowsUpserted(actorId, databaseId, changed);
  if (databaseId && assignments.length)
    await queueAssignments(actorId, assignments, await propertyMap(databaseId));
  return n;
}

export async function reorderRows(input: {
  databaseId: string;
  pageId: string;
  beforeId?: string | null;
  afterId?: string | null;
  groupKey?: string | null;
  viewId?: string | null;
}): Promise<number> {
  const rows = await all<{ id: string; sort_index: number }>(
    "SELECT id, sort_index FROM pages WHERE database_id = ? AND archived = 0 ORDER BY sort_index",
    [input.databaseId],
  );
  const prev = input.afterId
    ? (rows.find((r) => r.id === input.afterId)?.sort_index ?? null)
    : null;
  const next = input.beforeId
    ? (rows.find((r) => r.id === input.beforeId)?.sort_index ?? null)
    : null;
  let sortIndex = between(prev, next);
  let renumbered = false;
  if (prev !== null && next !== null && Math.abs(next - prev) < 1e-6) {
    const numbered = renumber(rows.map((r) => r.id));
    await db().batch(
      numbered.map(({ item, sortIndex: si }) =>
        db().update(pages).set({ sortIndex: si }).where(eq(pages.id, item)),
      ) as [any, ...any[]],
    );
    const after = await all<{ id: string; sort_index: number }>(
      "SELECT id, sort_index FROM pages WHERE database_id = ? AND archived = 0 ORDER BY sort_index",
      [input.databaseId],
    );
    const p = input.afterId
      ? (after.find((r) => r.id === input.afterId)?.sort_index ?? null)
      : null;
    const n = input.beforeId
      ? (after.find((r) => r.id === input.beforeId)?.sort_index ?? null)
      : null;
    sortIndex = between(p, n);
    renumbered = true;
  }
  await db()
    .update(pages)
    .set({ sortIndex, updatedAt: nowIso() })
    .where(and(eq(pages.id, input.pageId), eq(pages.databaseId, input.databaseId)));
  if (renumbered) publishResync(null, input.databaseId);
  else
    publishDatabaseDelta(null, input.databaseId, {
      kind: "reorder",
      records: [{ id: input.pageId, sortIndex }],
    });
  return sortIndex;
}

export async function deleteRows(pageIds: string[], actorId: string): Promise<void> {
  for (const id of pageIds) await archivePage(id, actorId, true, { quiet: true });
  const owner = pageIds.length
    ? await first<{ database_id: string | null }>("SELECT database_id FROM pages WHERE id = ?", [
        pageIds[0],
      ])
    : null;
  if (owner?.database_id) publishRowsDeleted(actorId, owner.database_id, pageIds);
}

export async function duplicateRows(
  pageIds: string[],
  databaseId: string,
  actorId: string,
): Promise<RowDTO[]> {
  const out: RowDTO[] = [];
  for (const id of pageIds) {
    const copy = await duplicatePage(id, actorId, {
      parentType: "database",
      parentId: databaseId,
      titleSuffix: "",
    });
    const row = await loadRow(copy.id, databaseId);
    if (row) out.push(row);
  }
  publishRowsUpserted(actorId, databaseId, out.map(fullRecord));
  return out;
}

export async function databaseTemplates(databaseId: string) {
  return all<any>(
    `SELECT id, title, icon_json, created_at FROM pages WHERE database_id = ?
     AND json_extract(properties_cache_json, '$.__is_template') = 1 AND archived = 0 ORDER BY created_at`,
    [databaseId],
  );
}

export async function requireRelationConfig(
  user: SessionUser,
  config: Record<string, any> | null | undefined,
  sourceDatabaseId: string,
): Promise<void> {
  const target = config?.targetDatabaseId;
  if (!target) return;
  await requirePermission(user, target, config?.twoWay ? "edit" : "view");
  const page = await db().query.pages.findFirst({ where: eq(pages.id, target) });
  if (page?.kind !== "database") throw badRequest("A relation must point at a database");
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

export async function requireLinkedValues(
  user: SessionUser | null,
  databaseId: string,
  values: Record<string, unknown>,
  pageIds: string[] = [],
  loadedProps?: Map<string, PropertyDTO>,
): Promise<void> {
  const props = loadedProps ?? (await propertyMap(databaseId));
  for (const [propId, value] of Object.entries(values)) {
    const prop = props.get(propId);
    if (!prop || !Array.isArray(value)) continue;
    const ids = [...new Set(value.filter((v): v is string => typeof v === "string"))];
    if (prop.type === "relation") await requireRelationTargets(user, prop, ids, pageIds);
    else if (prop.type === "files")
      await requireReadableFiles(user, databaseId, prop.id, ids, pageIds);
    else if (prop.type === "person") await requireWorkspacePeople(prop, ids, pageIds);
  }
}

async function storedIds(propertyId: string, pageIds: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  for (const slice of chunked(pageIds)) {
    const stored = await all<{ value_json: string | null }>(
      `SELECT value_json FROM property_values WHERE property_id = ? AND page_id IN (${placeholders(slice)})`,
      [propertyId, ...slice],
    );
    for (const r of stored)
      for (const id of r.value_json ? (JSON.parse(r.value_json) as unknown[]) : [])
        if (typeof id === "string") existing.add(id);
  }
  return existing;
}

async function requireWorkspacePeople(
  prop: PropertyDTO,
  ids: string[],
  pageIds: string[],
): Promise<void> {
  const existing = await storedIds(prop.id, pageIds);
  const added = ids.filter((id) => !existing.has(id));
  if (!added.length) return;
  const workspaceId = await workspaceOfPage(prop.databaseId);
  const active = workspaceId ? await activeMemberIds(workspaceId, added) : new Set<string>();
  if (added.some((id) => !active.has(id)))
    throw notFound("Some of these people do not exist, or are not members of this workspace");
}

async function requireRelationTargets(
  user: SessionUser | null,
  prop: PropertyDTO,
  ids: string[],
  pageIds: string[],
): Promise<void> {
  const existing = new Set<string>();
  for (const slice of chunked(pageIds)) {
    const linked = await all<{ to_page_id: string }>(
      `SELECT to_page_id FROM relations WHERE from_property_id = ? AND from_page_id IN (${placeholders(slice)})`,
      [prop.id, ...slice],
    );
    for (const r of linked) existing.add(r.to_page_id);
  }
  const added = ids.filter((id) => !existing.has(id));
  if (!added.length) return;
  const target = prop.config?.targetDatabaseId;
  if (!target) throw badRequest(`${prop.name} is not linked to a database`);
  if (!(await inSameWorkspace(prop.databaseId, target)))
    throw badRequest(`${prop.name} can only link to a database in the same workspace`);
  if (prop.config?.twoWay) await requirePermission(user, target, "edit");
  await requireRowsOf(target, added);
  const visible = await filterVisiblePageIds(user, added);
  if (visible.size !== added.length)
    throw notFound("Some of these pages do not exist, or you do not have access to them");
}

async function requireReadableFiles(
  user: SessionUser | null,
  databaseId: string,
  propertyId: string,
  ids: string[],
  pageIds: string[],
): Promise<void> {
  const existing = await storedIds(propertyId, pageIds);
  const added = ids.filter((id) => !existing.has(id));
  if (!added.length) return;
  const workspaceId = await workspaceOfPage(databaseId);
  const inWorkspace = workspaceId ? await filesInWorkspace(added, workspaceId) : new Set<string>();
  const found = await filesById(added.filter((id) => inWorkspace.has(id)));
  const access = await fileAccess(user, [...found.values()]);
  if (added.some((id) => !access.get(id)?.allowed))
    throw notFound("Some of these files do not exist, or you do not have access to them");
}

export async function emptyValuesFor(databaseId: string): Promise<Record<string, unknown>> {
  const props = await loadProperties(databaseId);
  const out: Record<string, unknown> = {};
  for (const p of props) out[p.id] = propertyType(p.type).empty();
  return out;
}

export { inArray, propertyValues };
