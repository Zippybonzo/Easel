import type { ViewDTO } from "@/database/types";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import { all, db, first } from "../client";
import { type ViewLayout, databaseSources, databases, forms, views } from "../schema";
import { recordActivity } from "./activity";
import { hostedBy, linkedSourceIds } from "./database";
import { archivePage, requirePage, updatePage } from "./pages";
import { createDatabase } from "./properties";
import { createView } from "./views";

export const MAX_DATA_SOURCES = 20;

export async function isSourceOf(containerId: string, sourceId: string): Promise<boolean> {
  if (containerId === sourceId) return true;
  const row = await first<{ ok: number }>(
    "SELECT 1 AS ok FROM database_sources WHERE container_id = ? AND source_id = ?",
    [containerId, sourceId],
  );
  return !!row;
}

export async function requireSourceOf(containerId: string, sourceId: string): Promise<void> {
  if (!(await isSourceOf(containerId, sourceId)))
    throw notFound("That data source is not part of this database");
}

async function requireContainer(containerId: string) {
  const page = await requirePage(containerId);
  if (page.kind !== "database") throw badRequest("Only databases can hold data sources");
  if (page.archived) throw badRequest("This database is in the trash");
  return page;
}

async function nextSourceIndex(containerId: string): Promise<number> {
  const row = await first<{ mx: number | null; n: number }>(
    "SELECT MAX(sort_index) AS mx, COUNT(*) AS n FROM database_sources WHERE container_id = ?",
    [containerId],
  );
  if ((row?.n ?? 0) + 1 >= MAX_DATA_SOURCES)
    throw badRequest(`A database can hold up to ${MAX_DATA_SOURCES} data sources`);
  return (row?.mx ?? 0) + 1024;
}

async function insertLink(containerId: string, sourceId: string, actorId: string) {
  const now = nowIso();
  await db()
    .insert(databaseSources)
    .values({
      containerId,
      sourceId,
      sortIndex: await nextSourceIndex(containerId),
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    });
}

export type AddedSource = { sourceId: string; view: ViewDTO | null };

export async function addNewSource(input: {
  containerId: string;
  title?: string;
  icon?: unknown;
  layout?: ViewLayout;
  actorId: string;
  withDefaultProperties?: boolean;
  withView?: boolean;
}): Promise<{ sourceId: string; view: ViewDTO | null }> {
  const container = await requireContainer(input.containerId);
  await nextSourceIndex(input.containerId);
  const title = input.title?.trim() || "Untitled data source";
  const created = await createDatabase({
    parentType: "page",
    parentId: container.id,
    title,
    actorId: input.actorId,
    workspaceId: container.workspaceId,
    withDefaultProperties: input.withDefaultProperties,
  });
  if (input.icon) await updatePage(created.databaseId, { icon: input.icon }, input.actorId);
  await insertLink(container.id, created.databaseId, input.actorId);
  const view =
    input.withView === false
      ? null
      : await createView({
          databaseId: created.databaseId,
          containerId: container.id,
          layout: input.layout ?? "table",
          name: title,
          actorId: input.actorId,
        });
  await recordActivity({
    actorId: input.actorId,
    pageId: container.id,
    databaseId: container.id,
    kind: "database.schema_changed",
    payload: { sourceAdded: created.databaseId },
  });
  return { sourceId: created.databaseId, view };
}

export async function linkSource(input: {
  containerId: string;
  sourceId: string;
  layout?: ViewLayout;
  actorId: string;
}): Promise<{ sourceId: string; view: ViewDTO }> {
  const container = await requireContainer(input.containerId);
  if (input.sourceId === container.id) throw badRequest("A database is already its own source");
  const source = await requirePage(input.sourceId);
  if (source.kind !== "database" || source.archived || source.workspaceId !== container.workspaceId)
    throw notFound("Data source not found");
  if (await isSourceOf(container.id, source.id))
    throw conflict("That data source is already in this database");
  await insertLink(container.id, source.id, input.actorId);
  const view = await createView({
    databaseId: source.id,
    containerId: container.id,
    layout: input.layout ?? "table",
    name: source.title || "Untitled",
    actorId: input.actorId,
  });
  await recordActivity({
    actorId: input.actorId,
    pageId: container.id,
    databaseId: container.id,
    kind: "database.schema_changed",
    payload: { sourceLinked: source.id },
  });
  return { sourceId: source.id, view };
}

async function ensureContainerHasView(containerId: string, actorId: string): Promise<void> {
  const remaining = await db().select().from(views).where(hostedBy(containerId));
  const own = remaining.filter((v) => !v.ownerBlockId);
  if (!own.length) {
    await createView({ databaseId: containerId, layout: "table", actorId, isDefault: true });
    return;
  }
  if (!own.some((v) => v.isDefault))
    await db().update(views).set({ isDefault: 1 }).where(eq(views.id, own[0]!.id));
}

export async function removeSource(input: {
  containerId: string;
  sourceId: string;
  actorId: string;
  deleteSource?: boolean;
}): Promise<{ archived: boolean }> {
  const container = await requirePage(input.containerId);
  if (input.sourceId === container.id)
    throw badRequest("A database’s own data source can’t be removed");
  await requireSourceOf(container.id, input.sourceId);
  const doomed = await all<{ id: string }>(
    "SELECT id FROM views WHERE container_id = ? AND database_id = ?",
    [container.id, input.sourceId],
  );
  const ids = doomed.map((v) => v.id);
  await db().batch([
    db()
      .delete(databaseSources)
      .where(
        and(
          eq(databaseSources.containerId, container.id),
          eq(databaseSources.sourceId, input.sourceId),
        ),
      ),
    ...(ids.length
      ? [
          db().delete(views).where(inArray(views.id, ids)),
          db().delete(forms).where(inArray(forms.viewId, ids)),
        ]
      : []),
  ] as [any, ...any[]]);
  await ensureContainerHasView(container.id, input.actorId);

  const source = await requirePage(input.sourceId).catch(() => null);
  const owned = source?.parentType === "page" && source.parentId === container.id;
  if (input.deleteSource && owned && !source!.archived)
    await archivePage(input.sourceId, input.actorId);
  await recordActivity({
    actorId: input.actorId,
    pageId: container.id,
    databaseId: container.id,
    kind: "database.schema_changed",
    payload: { sourceRemoved: input.sourceId },
  });
  return { archived: !!(input.deleteSource && owned) };
}

export async function renameSource(input: {
  containerId: string;
  sourceId: string;
  title: string;
  actorId: string;
}): Promise<void> {
  const title = input.title.trim().slice(0, 2000);
  if (input.sourceId === input.containerId) {
    await db()
      .update(databases)
      .set({ sourceTitle: title || null, updatedAt: nowIso() })
      .where(eq(databases.pageId, input.containerId));
    return;
  }
  await requireSourceOf(input.containerId, input.sourceId);
  await updatePage(input.sourceId, { title }, input.actorId);
}

export async function reorderSources(containerId: string, orderedIds: string[]): Promise<void> {
  const linked = new Set(await linkedSourceIds(containerId));
  const ids = orderedIds.filter((id) => linked.has(id));
  if (!ids.length) return;
  const now = nowIso();
  await db().batch(
    ids.map((id, i) =>
      db()
        .update(databaseSources)
        .set({ sortIndex: (i + 1) * 1024, updatedAt: now })
        .where(and(eq(databaseSources.containerId, containerId), eq(databaseSources.sourceId, id))),
    ) as [any, ...any[]],
  );
}

export async function containersOf(sourceId: string): Promise<string[]> {
  const rows = await all<{ container_id: string }>(
    "SELECT container_id FROM database_sources WHERE source_id = ?",
    [sourceId],
  );
  return rows.map((r) => r.container_id);
}
