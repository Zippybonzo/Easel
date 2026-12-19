import { leadWithChanged } from "@/lib/changed-since";
import { AppError, badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import type { PageStyle } from "@/lib/page-style";
import { pageTitleText } from "@/lib/page-title";
import { between, renumber } from "@/lib/sort-index";
import { nowIso } from "@/lib/time";
import { whiteboardBlockIds } from "@/lib/whiteboard/model";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { cache } from "react";
import { recordPageView } from "../../analytics";
import type { SessionUser } from "../../auth/session";
import { localGet, localSet } from "../../cache/local";
import { env, waitUntil } from "../../cf";
import {
  changedRecord,
  publishResync,
  publishRowsDeleted,
  publishRowsLazily,
} from "../../collab/database";
import { notifyPagesChanged } from "../../collab/pages-changed";
import { setPageArchived } from "../../durable-objects/client";
import { copyPageFileRefs } from "../../files";
import { descendantPageIds } from "../../permissions/materialise";
import {
  bumpPermissionVersion,
  filterVisiblePageIds,
  resolvePagePermission,
} from "../../permissions/resolve";
import { enqueue, enqueueMany } from "../../queue/producer";
import { getQuotas, getWorkspaceById } from "../../tenancy/workspaces";
import { all, db, first } from "../client";
import { chunked } from "../in-list";
import {
  activity,
  calendarFeeds,
  databaseSources,
  databases,
  pageBlockIndex,
  pageDocuments,
  pageFavorites,
  pageReminders,
  pageShares,
  pageViewDaily,
  pageViewerDaily,
  pageVisits,
  pages,
  properties,
  propertyValues,
  publishedPages,
  relations,
  selectOptions,
  views,
} from "../schema";
import { recordActivity } from "./activity";
import { openThreadCount } from "./comments";
import { NOT_MAIL_SQL } from "./not-mail";
import { rebuildDependencyGraph } from "./recompute";

export type PageRow = typeof pages.$inferSelect;

/**
 * An agent's own page (personality and memory). It lives and dies with its agent, so the things
 * that would move it, copy it or put it in Trash by itself refuse it here, in the query layer,
 * whichever route or AI tool asked.
 */
export const isAgentPage = (page: { parentType: string }): boolean => page.parentType === "agent";

export type CreatePageInput = {
  parentType: "teamspace" | "page" | "database" | "workspace_private";
  parentId: string | null;
  kind?: "page" | "database" | "base";
  title?: string;
  icon?: any;
  cover?: any;
  actorId: string;
  sortIndex?: number;
  id?: string;
  isTemplate?: boolean;
  workspaceId?: string | null;
  skipQuota?: boolean;
  /** Where the parent sits, when the caller already looked it up (saves a read). */
  resolvedParent?: ResolvedParent;
};

export type ResolvedParent = {
  teamspaceId: string | null;
  databaseId: string | null;
  workspaceId: string | null;
};

export const getPage = cache(async (pageId: string): Promise<PageRow | null> => {
  return (await db().query.pages.findFirst({ where: eq(pages.id, pageId) })) ?? null;
});

export async function requirePage(pageId: string): Promise<PageRow> {
  const page = await getPage(pageId);
  if (!page) throw notFound("Page not found");
  return page;
}

export async function resolveParent(
  parentType: string,
  parentId: string | null,
  workspaceId: string | null = null,
): Promise<ResolvedParent> {
  if (parentType === "teamspace") {
    const row = parentId
      ? await first<{ workspace_id: string | null }>(
          "SELECT workspace_id FROM teamspaces WHERE id = ?",
          [parentId],
        )
      : null;
    return { teamspaceId: parentId, databaseId: null, workspaceId: row?.workspace_id ?? null };
  }
  if (parentType === "workspace_private")
    return { teamspaceId: null, databaseId: null, workspaceId };
  if (!parentId) return { teamspaceId: null, databaseId: null, workspaceId: null };
  const parent = await getPage(parentId);
  if (!parent) return { teamspaceId: null, databaseId: null, workspaceId: null };
  return {
    teamspaceId: parent.teamspaceId,
    databaseId: parentType === "database" ? parentId : null,
    workspaceId: parent.workspaceId,
  };
}

async function nextSortIndex(
  workspaceId: string,
  parentType: string,
  parentId: string | null,
): Promise<number> {
  const rows = await all<{ mx: number | null }>(
    "SELECT MAX(sort_index) AS mx FROM pages WHERE workspace_id = ? AND parent_type = ? AND parent_id IS ?",
    [workspaceId, parentType, parentId],
  );
  return (rows[0]?.mx ?? 0) + 1024;
}

const PAGE_COUNT_TTL_MS = 5 * 60_000;

async function livePageCount(workspaceId: string, cap: number): Promise<number> {
  const counted = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM (SELECT 1 FROM pages WHERE workspace_id = ? AND kind IN ('page','database') AND parent_type <> 'agent' AND archived = 0 LIMIT ?)",
    [workspaceId, cap],
  );
  return counted?.n ?? 0;
}

export async function assertPageCapacity(workspaceId: string, adding = 1): Promise<void> {
  const { maxPages } = await getQuotas(workspaceId);
  const key = `pagecount:${workspaceId}`;
  let count = localGet<number>(key);
  if (count === undefined || count + adding > maxPages * 0.95) {
    count = await livePageCount(workspaceId, Math.max(maxPages, 1) + 1);
    localSet(key, count, PAGE_COUNT_TTL_MS);
  }
  if (count + adding > maxPages)
    throw new AppError(
      "forbidden",
      `This workspace has reached its limit of ${maxPages.toLocaleString("en-US")} pages. Move some pages to the trash, or ask a platform admin to raise the limit.`,
      { quota: "pages", limit: maxPages },
    );
  localSet(key, count + adding, PAGE_COUNT_TTL_MS);
}

/** A page in Trash is read-only until it is restored. */
export async function requireNotTrashed(pageId: string): Promise<void> {
  if ((await requirePage(pageId)).archived)
    throw new AppError("conflict", "This page is in Trash. Restore it to edit.");
}

export async function createPage(input: CreatePageInput): Promise<PageRow> {
  const id = input.id ?? newId();
  const now = nowIso();
  const { teamspaceId, databaseId, workspaceId } =
    input.resolvedParent ??
    (await resolveParent(input.parentType, input.parentId, input.workspaceId ?? null));
  if (!workspaceId) throw badRequest("The destination does not belong to a workspace");
  if (!input.skipQuota) await assertPageCapacity(workspaceId);
  const sortIndex =
    input.sortIndex ?? (await nextSortIndex(workspaceId, input.parentType, input.parentId));

  const look =
    (input.kind ?? "page") === "page" && input.parentType !== "database" && !input.isTemplate
      ? (await getWorkspaceById(workspaceId))?.settingsJson?.defaultPageStyle
      : null;

  const row: typeof pages.$inferInsert = {
    id,
    kind: input.kind ?? "page",
    parentType: input.parentType,
    parentId: input.parentId,
    databaseId,
    teamspaceId,
    workspaceId,
    title: input.title ?? "",
    iconJson: input.icon ?? null,
    coverJson: input.cover ?? null,
    fullWidth: look?.fullWidth ? 1 : 0,
    smallText: look?.smallText ? 1 : 0,
    font: look?.font ?? "default",
    styleJson: look?.style ?? null,
    locked: 0,
    sortIndex,
    createdBy: input.actorId,
    lastEditedBy: input.actorId,
    lastEditedAt: now,
    archived: 0,
    propertiesCacheJson: input.isTemplate ? { __is_template: true } : {},
    createdAt: now,
    updatedAt: now,
  };

  await db().batch([
    db().insert(pages).values(row),
    db().insert(pageDocuments).values({
      pageId: id,
      snapshotJson: [],
      plainText: "",
      snapshotVersion: "0",
      updatedAt: now,
    }),
  ] as [any, ...any[]]);

  // None of these depend on each other: one round trip's wait instead of four.
  const [created] = await Promise.all([
    getPage(id),
    recordActivity({
      actorId: input.actorId,
      workspaceId,
      pageId: id,
      teamspaceId,
      kind: "page.created",
      payload: { title: row.title },
    }),
    enqueue({ type: "materialise_shares", pageId: input.parentId ?? id }),
    enqueue({ type: "index_page", pageId: id }),
  ]);
  if (input.parentType !== "database") notifyPagesChanged(workspaceId, [id], [input.parentId]);
  return created!;
}

export type UpdatePageInput = Partial<{
  title: string;
  description: string;
  icon: any;
  cover: any;
  fullWidth: boolean;
  smallText: boolean;
  font: "default" | "serif" | "mono";
  style: Partial<PageStyle> | null;
  locked: boolean;
}>;

export async function updatePage(
  pageId: string,
  patch: UpdatePageInput,
  actorId: string,
): Promise<PageRow> {
  const page = await requirePage(pageId);
  const now = nowIso();
  const set: Record<string, unknown> = { updatedAt: now, lastEditedAt: now, lastEditedBy: actorId };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.icon !== undefined) set.iconJson = patch.icon;
  if (patch.cover !== undefined) set.coverJson = patch.cover;
  if (patch.fullWidth !== undefined) set.fullWidth = patch.fullWidth ? 1 : 0;
  if (patch.smallText !== undefined) set.smallText = patch.smallText ? 1 : 0;
  if (patch.font !== undefined) set.font = patch.font;
  if (patch.style !== undefined) set.styleJson = patch.style;
  if (patch.locked !== undefined) set.locked = patch.locked ? 1 : 0;

  await db().update(pages).set(set).where(eq(pages.id, pageId));

  if (patch.title !== undefined && patch.title !== page.title)
    await recordActivity({
      actorId,
      pageId,
      kind: "page.renamed",
      payload: { from: page.title, to: patch.title },
    });
  if (patch.icon !== undefined)
    await recordActivity({ actorId, pageId, kind: "page.icon_changed", payload: {} });
  if (patch.cover !== undefined)
    await recordActivity({ actorId, pageId, kind: "page.cover_changed", payload: {} });
  if (patch.locked !== undefined)
    await recordActivity({
      actorId,
      pageId,
      kind: "page.locked",
      payload: { locked: !!patch.locked },
    });

  if (page.databaseId && patch.title !== undefined) {
    const dbRow = await db().query.databases.findFirst({
      where: eq(databases.pageId, page.databaseId),
    });
    if (dbRow) {
      const { setPropertyValues } = await import("./values");
      await setPropertyValues(
        pageId,
        page.databaseId,
        { [dbRow.titlePropertyId]: [{ type: "text", text: patch.title, styles: {} }] },
        actorId,
        { skipRecompute: false },
      );
    }
  }

  await enqueue({ type: "index_page", pageId });
  if (page.databaseId && (patch.title !== undefined || patch.icon !== undefined)) {
    const rowDatabaseId = page.databaseId;
    publishRowsLazily(actorId, rowDatabaseId, async () => {
      const { loadRow } = await import("./rows");
      const row = await loadRow(pageId, rowDatabaseId);
      const owner = await db().query.databases.findFirst({
        where: eq(databases.pageId, rowDatabaseId),
      });
      return row ? [changedRecord(row, owner ? [owner.titlePropertyId] : [])] : [];
    });
  }
  if (!page.databaseId && (patch.title !== undefined || patch.icon !== undefined))
    notifyPagesChanged(page.workspaceId, [pageId], [page.parentId]);
  return (await getPage(pageId))!;
}

export async function movePage(
  pageId: string,
  target: { parentType: PageRow["parentType"]; parentId: string | null; index?: number },
  actorId: string,
): Promise<PageRow> {
  const page = await requirePage(pageId);
  if (isAgentPage(page) || target.parentType === "agent")
    throw badRequest("An agent’s page can’t be moved. It stays with its agent.");
  if (target.parentId === pageId) throw badRequest("A page cannot be moved inside itself");
  const { teamspaceId, databaseId, workspaceId } = await resolveParent(
    target.parentType,
    target.parentId,
    page.workspaceId,
  );
  if (!workspaceId || workspaceId !== page.workspaceId)
    throw badRequest("Pages cannot be moved to another workspace");
  if (target.parentId) {
    const descendants = await descendantPageIds(pageId, 5000);
    if (descendants.includes(target.parentId))
      throw badRequest("A page cannot be moved inside one of its own sub-pages");
  }

  const siblings = await all<{ id: string; sort_index: number }>(
    "SELECT id, sort_index FROM pages WHERE workspace_id = ? AND parent_type = ? AND parent_id IS ? AND id <> ? ORDER BY sort_index",
    [workspaceId, target.parentType, target.parentId, pageId],
  );
  const index = target.index ?? siblings.length;
  const prev = index > 0 ? (siblings[index - 1]?.sort_index ?? null) : null;
  const next = index < siblings.length ? (siblings[index]?.sort_index ?? null) : null;
  const sortIndex = between(prev, next);
  const now = nowIso();

  await db()
    .update(pages)
    .set({
      parentType: target.parentType,
      parentId: target.parentId,
      teamspaceId,
      databaseId,
      sortIndex,
      updatedAt: now,
      // A private page belongs to its creator alone, so moving someone else's page into your
      // Private makes it yours: otherwise it would vanish for you (owners and admins included)
      // and turn up in the author's Private section.
      ...(target.parentType === "workspace_private" ? { createdBy: actorId } : {}),
    })
    .where(eq(pages.id, pageId));
  await bumpPermissionVersion();

  const descendants = await descendantPageIds(pageId, 20000);
  for (const slice of chunked(descendants))
    await db().update(pages).set({ teamspaceId, updatedAt: now }).where(inArray(pages.id, slice));

  await recordActivity({
    actorId,
    pageId,
    kind: "page.moved",
    payload: { from: { parentType: page.parentType, parentId: page.parentId }, to: target },
  });
  await enqueue({ type: "materialise_shares", pageId });
  if (target.parentType !== "database" || page.parentType !== "database")
    notifyPagesChanged(workspaceId, [pageId], [page.parentId, target.parentId]);
  return (await getPage(pageId))!;
}

export async function reorderPages(
  workspaceId: string,
  parentType: PageRow["parentType"],
  parentId: string | null,
  orderedIds: string[],
): Promise<void> {
  if (!orderedIds.length) return;
  const now = nowIso();
  const numbered = renumber(orderedIds);
  await db().batch(
    numbered.map(({ item, sortIndex }) =>
      db()
        .update(pages)
        .set({ sortIndex, updatedAt: now })
        .where(
          and(
            eq(pages.id, item),
            eq(pages.workspaceId, workspaceId),
            eq(pages.parentType, parentType),
            parentId === null ? isNull(pages.parentId) : eq(pages.parentId, parentId),
          ),
        ),
    ) as [any, ...any[]],
  );
  if (parentType !== "database") notifyPagesChanged(workspaceId, orderedIds, [parentId]);
}

export async function archivePage(
  pageId: string,
  actorId: string,
  archived = true,
  options: {
    quiet?: boolean;
    /** Set only by archiving or restoring the agent itself: its page goes where it goes. */
    withAgent?: boolean;
  } = {},
): Promise<void> {
  const target = await getPage(pageId);
  if (target && isAgentPage(target) && !options.withAgent)
    throw badRequest(
      "An agent’s page can’t be moved to Trash or restored on its own. It follows its agent.",
    );
  if (!archived && target?.workspaceId && target.archived && !(target && isAgentPage(target)))
    await assertPageCapacity(target.workspaceId);
  const now = nowIso();
  await db()
    .update(pages)
    .set({
      archived: archived ? 1 : 0,
      archivedAt: archived ? now : null,
      archivedBy: archived ? actorId : null,
      // A restore also brings back a page that was discarded as unused (see ./discard.ts).
      ...(archived ? {} : { deletedPermanentlyAt: null }),
      updatedAt: now,
    })
    .where(eq(pages.id, pageId));
  // An agent's page going with its agent is the agent's news, not an entry in Updates.
  if (!(target && isAgentPage(target)))
    await recordActivity({
      actorId,
      pageId,
      kind: archived ? "page.archived" : "page.restored",
      payload: {},
    });
  await enqueue({ type: "archive_subtree", pageId, archived, actorId });
  await enqueue({ type: "index_page", pageId });
  // Tabs already open on this page stop (or resume) writing; new ones are admitted read-only.
  if (env().PAGE_DOC)
    waitUntil(
      setPageArchived(pageId, archived).catch((e) => console.error("archive signal failed", e)),
    );
  // Rollups in other databases count this row only while it is live.
  if (target?.parentType === "database" && target.parentId)
    await enqueue({ type: "recompute", databaseId: target.parentId, pageIds: [pageId], depth: 0 });
  if (target && target.parentType !== "database")
    notifyPagesChanged(target.workspaceId, [pageId], [target.parentId]);
  else if (target?.parentId && !options.quiet) {
    if (archived) publishRowsDeleted(actorId, target.parentId, [pageId]);
    else publishResync(actorId, target.parentId);
  }
}

export async function archiveSubtree(
  pageId: string,
  archived: boolean,
  actorId: string | null,
): Promise<number> {
  const ids = await descendantPageIds(pageId, 20000);
  if (!ids.length) return 0;
  const now = nowIso();
  for (const slice of chunked(ids)) {
    await db()
      .update(pages)
      .set({
        archived: archived ? 1 : 0,
        archivedAt: archived ? now : null,
        archivedBy: archived ? actorId : null,
        updatedAt: now,
      })
      .where(inArray(pages.id, slice));
  }
  // Sub-pages leave search with the parent and come back with it on restore.
  for (const slice of chunked(ids, 100))
    await enqueueMany(slice.map((id) => ({ type: "index_page" as const, pageId: id })));
  return ids.length;
}

export async function deletePagePermanently(pageId: string): Promise<void> {
  const doomed = await getPage(pageId);
  const ids = [pageId, ...(await descendantPageIds(pageId, 20000))];
  for (const slice of chunked(ids)) {
    await db().batch([
      db().delete(pages).where(inArray(pages.id, slice)),
      db().delete(pageDocuments).where(inArray(pageDocuments.pageId, slice)),
      db().delete(propertyValues).where(inArray(propertyValues.pageId, slice)),
      db().delete(pageBlockIndex).where(inArray(pageBlockIndex.pageId, slice)),
      db().delete(pageReminders).where(inArray(pageReminders.pageId, slice)),
      db().delete(pageShares).where(inArray(pageShares.pageId, slice)),
      db().delete(publishedPages).where(inArray(publishedPages.pageId, slice)),
      db().delete(pageFavorites).where(inArray(pageFavorites.pageId, slice)),
      db().delete(pageVisits).where(inArray(pageVisits.pageId, slice)),
      db().delete(pageViewDaily).where(inArray(pageViewDaily.pageId, slice)),
      db().delete(pageViewerDaily).where(inArray(pageViewerDaily.pageId, slice)),
      db().delete(relations).where(inArray(relations.fromPageId, slice)),
      db().delete(relations).where(inArray(relations.toPageId, slice)),
      db().delete(calendarFeeds).where(inArray(calendarFeeds.databaseId, slice)),
      db().delete(databaseSources).where(inArray(databaseSources.containerId, slice)),
      db().delete(databaseSources).where(inArray(databaseSources.sourceId, slice)),
      db().delete(views).where(inArray(views.containerId, slice)),
    ] as [any, ...any[]]);
  }
  if (doomed && doomed.parentType !== "database")
    notifyPagesChanged(doomed.workspaceId, [pageId], [doomed.parentId]);
}

export async function duplicatePage(
  pageId: string,
  actorId: string,
  options: {
    parentType?: PageRow["parentType"];
    parentId?: string | null;
    withChildren?: boolean;
    titleSuffix?: string;
  } = {},
): Promise<PageRow> {
  const source = await requirePage(pageId);
  if (isAgentPage(source))
    throw badRequest("An agent’s page can’t be duplicated. Each agent has just the one.");
  if (source.workspaceId)
    await assertPageCapacity(
      source.workspaceId,
      options.withChildren === false ? 1 : await copyableCount(pageId),
    );
  const copied: CopiedSchemas = new Map();
  const copy = await copyPage(source, actorId, options, copied);
  await rewireCopiedProperties(copied);
  return copy;
}

/**
 * A copied property keeps its config verbatim, so a relation still pointed at the original
 * database (and its two-way mirror) and a rollup still read the original's relation. Once every
 * schema in the copied tree exists, point them at the copies. A relation to a database outside
 * the tree keeps its target but becomes one-way: its mirror belongs to the original.
 */
async function rewireCopiedProperties(copied: CopiedSchemas): Promise<void> {
  if (!copied.size) return;
  const databaseIds = new Map([...copied].map(([from, c]) => [from, c.id]));
  const propertyIds = new Map<string, string>();
  for (const c of copied.values()) for (const [from, to] of c.ids) propertyIds.set(from, to);

  const now = nowIso();
  for (const { id: databaseId } of copied.values()) {
    const wired = await db()
      .select()
      .from(properties)
      .where(
        and(
          eq(properties.databaseId, databaseId),
          inArray(properties.type, ["relation", "rollup"]),
        ),
      );
    const updates = wired.flatMap((p) => {
      const config = { ...(p.configJson ?? {}) } as Record<string, any>;
      if (p.type === "relation") {
        const target = config.targetDatabaseId as string | null | undefined;
        const inTree = !!target && databaseIds.has(target);
        if (inTree) config.targetDatabaseId = databaseIds.get(target)!;
        if (config.syncedPropertyId) {
          if (inTree) config.syncedPropertyId = propertyIds.get(config.syncedPropertyId) ?? null;
          else config.syncedPropertyId = null;
        }
        if (!config.syncedPropertyId) config.twoWay = false;
      } else {
        for (const key of ["relationPropertyId", "targetPropertyId"])
          if (config[key]) config[key] = propertyIds.get(config[key]) ?? config[key];
      }
      return JSON.stringify(config) === JSON.stringify(p.configJson ?? {})
        ? []
        : [
            db()
              .update(properties)
              .set({ configJson: config, updatedAt: now })
              .where(eq(properties.id, p.id)),
          ];
    });
    if (updates.length) await db().batch(updates as [any, ...any[]]);
    await rebuildDependencyGraph(databaseId);
  }
}

async function copyableCount(rootId: string): Promise<number> {
  const row = await first<{ n: number }>(
    `WITH RECURSIVE tree(id, depth) AS (
       SELECT id, 0 FROM pages WHERE id = ?
       UNION ALL
       SELECT c.id, tree.depth + 1 FROM pages c JOIN tree ON c.parent_id = tree.id
       WHERE c.parent_type IN ('page','database') AND c.archived = 0 AND tree.depth < 64
     ) SELECT COUNT(*) AS n FROM tree`,
    [rootId],
  );
  return row?.n ?? 1;
}

type CopiedSchemas = Map<string, { id: string; ids: Map<string, string> }>;

const remapIds = <T>(value: T, ids: Map<string, string>): T => {
  if (typeof value === "string") return (ids.get(value) ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => remapIds(v, ids)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [ids.get(k) ?? k, remapIds(v, ids)]),
    ) as T;
  return value;
};

async function copyPage(
  source: PageRow,
  actorId: string,
  options: {
    parentType?: PageRow["parentType"];
    parentId?: string | null;
    withChildren?: boolean;
    titleSuffix?: string;
  },
  copied: CopiedSchemas = new Map(),
): Promise<PageRow> {
  const pageId = source.id;
  const now = nowIso();
  const newPageId = newId();
  const parentType = options.parentType ?? source.parentType;
  const parentId = options.parentId ?? source.parentId;
  const { teamspaceId, databaseId, workspaceId } = await resolveParent(
    parentType,
    parentId,
    source.workspaceId,
  );
  if (!workspaceId || workspaceId !== source.workspaceId)
    throw badRequest("Pages cannot be copied to another workspace");
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  // Whiteboard drawings live in the Yjs state, not the snapshot: carry just those over so
  // the copy's document still seeds from the snapshot.
  const boardIds = whiteboardBlockIds(doc?.snapshotJson);
  const boards = boardIds.size
    ? (await import("@/lib/whiteboard/ydoc")).boardsOnlyState(
        doc?.yjsState as Uint8Array | ArrayBuffer | null,
        boardIds,
      )
    : null;

  await db().batch([
    db()
      .insert(pages)
      .values({
        ...source,
        id: newPageId,
        parentType,
        parentId,
        teamspaceId,
        databaseId,
        workspaceId,
        // An untitled page's copy is named the way the page shows: "<first line> (copy)",
        // else "Untitled (copy)", never " (copy)".
        title:
          options.titleSuffix === undefined
            ? `${pageTitleText(source.title, source.firstLine)} (copy)`
            : `${source.title}${options.titleSuffix}`,
        sortIndex: source.sortIndex + 1,
        createdBy: actorId,
        lastEditedBy: actorId,
        lastEditedAt: now,
        createdAt: now,
        updatedAt: now,
        archived: 0,
        archivedAt: null,
        archivedBy: null,
      }),
    db()
      .insert(pageDocuments)
      .values({
        pageId: newPageId,
        snapshotJson: doc?.snapshotJson ?? [],
        ...(boards ? { yjsState: boards.slice().buffer } : {}),
        plainText: doc?.plainText ?? "",
        snapshotVersion: "0",
        updatedAt: now,
      }),
  ] as [any, ...any[]]);

  const valueRows = await all<any>("SELECT * FROM property_values WHERE page_id = ?", [pageId]);
  if (valueRows.length) {
    await db().batch(
      valueRows.map((r) =>
        db()
          .insert(propertyValues)
          .values({
            pageId: newPageId,
            propertyId: r.property_id,
            valueJson: r.value_json ? JSON.parse(r.value_json) : null,
            valueText: r.value_text,
            valueNumber: r.value_number,
            valueDate: r.value_date,
            valueDateEnd: r.value_date_end,
            updatedAt: now,
          }),
      ) as [any, ...any[]],
    );
  }

  if (source.kind === "database")
    copied.set(pageId, {
      id: newPageId,
      ids: await duplicateDatabaseSchema(pageId, newPageId, actorId, now),
    });
  await copyPageFileRefs(pageId, newPageId);

  if (options.withChildren !== false) {
    const children = await db()
      .select()
      .from(pages)
      .where(
        and(
          eq(pages.parentId, pageId),
          inArray(pages.parentType, ["page", "database"]),
          eq(pages.archived, 0),
        ),
      )
      .orderBy(asc(pages.sortIndex));
    for (const child of children)
      await copyPage(
        child,
        actorId,
        {
          parentType:
            source.kind === "database" && child.parentType === "database" ? "database" : "page",
          parentId: newPageId,
          titleSuffix: "",
        },
        copied,
      );
  }
  if (source.kind === "database") await duplicateDataSources(pageId, newPageId, actorId, copied);

  await recordActivity({
    actorId,
    workspaceId,
    pageId: newPageId,
    kind: "page.created",
    payload: { duplicatedFrom: pageId },
  });
  await enqueue({ type: "index_page", pageId: newPageId });
  if (parentType !== "database") notifyPagesChanged(workspaceId, [newPageId], [parentId]);
  return (await getPage(newPageId))!;
}

async function duplicateDatabaseSchema(
  sourceId: string,
  targetId: string,
  actorId: string,
  now: string,
): Promise<Map<string, string>> {
  const src = await db().query.databases.findFirst({ where: eq(databases.pageId, sourceId) });
  if (!src) return new Map();
  const props = await db().select().from(properties).where(eq(properties.databaseId, sourceId));
  const propIdMap = new Map<string, string>();
  const optionIdMap = new Map<string, string>();
  const stmts: any[] = [];

  for (const p of props) {
    const newPropId = newId();
    propIdMap.set(p.id, newPropId);
    stmts.push(
      db()
        .insert(properties)
        .values({ ...p, id: newPropId, databaseId: targetId, createdAt: now, updatedAt: now }),
    );
    const opts = await db().select().from(selectOptions).where(eq(selectOptions.propertyId, p.id));
    for (const o of opts) {
      const newOptId = newId();
      optionIdMap.set(o.id, newOptId);
      stmts.push(
        db()
          .insert(selectOptions)
          .values({ ...o, id: newOptId, propertyId: newPropId, createdAt: now, updatedAt: now }),
      );
    }
  }

  stmts.push(
    db()
      .insert(databases)
      .values({
        pageId: targetId,
        isInline: src.isInline,
        descriptionJson: src.descriptionJson,
        titlePropertyId: propIdMap.get(src.titlePropertyId) ?? newId(),
        nextId: 1,
        depGraphJson: null,
        timeDependent: src.timeDependent,
        sourceTitle: src.sourceTitle,
        createdAt: now,
        updatedAt: now,
      }),
  );

  const ids = new Map([...propIdMap, ...optionIdMap]);
  const viewRows = await db()
    .select()
    .from(views)
    .where(and(eq(views.databaseId, sourceId), isNull(views.containerId)));
  for (const v of viewRows)
    stmts.push(
      db()
        .insert(views)
        .values(copiedView(v, ids, actorId, now, { databaseId: targetId })),
    );

  await db().batch(stmts as [any, ...any[]]);
  return ids;
}

function copiedView(
  v: typeof views.$inferSelect,
  ids: Map<string, string>,
  actorId: string,
  now: string,
  target: { databaseId?: string; containerId?: string | null } = {},
): typeof views.$inferInsert {
  return {
    ...v,
    id: newId(),
    databaseId: target.databaseId ?? v.databaseId,
    containerId: target.containerId === undefined ? v.containerId : target.containerId,
    filterJson: remapIds(v.filterJson, ids),
    sortsJson: remapIds(v.sortsJson, ids),
    groupJson: remapIds(v.groupJson, ids),
    subGroupJson: remapIds(v.subGroupJson, ids),
    visiblePropertiesJson: remapIds(v.visiblePropertiesJson, ids),
    optionsJson: remapIds(v.optionsJson, ids),
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  };
}

async function duplicateDataSources(
  sourceId: string,
  targetId: string,
  actorId: string,
  copied: CopiedSchemas,
): Promise<void> {
  const links = await db()
    .select()
    .from(databaseSources)
    .where(eq(databaseSources.containerId, sourceId));
  if (!links.length) return;
  const now = nowIso();
  const own = copied.get(sourceId)?.ids ?? new Map<string, string>();
  const stmts: any[] = [];
  for (const link of links) {
    const child = copied.get(link.sourceId);
    stmts.push(
      db()
        .insert(databaseSources)
        .values({
          ...link,
          containerId: targetId,
          sourceId: child?.id ?? link.sourceId,
          createdBy: actorId,
          createdAt: now,
          updatedAt: now,
        }),
    );
  }
  const hosted = await db().select().from(views).where(eq(views.containerId, sourceId));
  for (const v of hosted) {
    if (v.ownerBlockId) continue;
    const child = copied.get(v.databaseId);
    const ids = new Map([...own, ...(child?.ids ?? [])]);
    stmts.push(
      db()
        .insert(views)
        .values(
          copiedView(v, ids, actorId, now, {
            databaseId: child?.id ?? v.databaseId,
            containerId: targetId,
          }),
        ),
    );
  }
  await db().batch(stmts as [any, ...any[]]);
}

export async function pageChildren(pageId: string, includeArchived = false) {
  return all<any>(
    `SELECT id, title, first_line, icon_json, kind, sort_index, archived FROM pages WHERE parent_id = ? AND parent_type IN ('page','database') ${
      includeArchived ? "" : "AND archived = 0"
    } ORDER BY sort_index`,
    [pageId],
  );
}

const MAX_ANCESTORS = 64;

export async function pageAncestors(pageId: string): Promise<PageRow[]> {
  const rows = await db()
    .select()
    .from(pages)
    .where(
      sql`${pages.id} IN (WITH RECURSIVE chain(id, parent_id, parent_type, depth) AS (
        SELECT s.id, s.parent_id, s.parent_type, 0 FROM pages s WHERE s.id = ${pageId}
        UNION ALL
        SELECT p.id, p.parent_id, p.parent_type, chain.depth + 1
        FROM chain JOIN pages p ON p.id = chain.parent_id
        WHERE chain.parent_type IN ('page','database') AND chain.depth < ${MAX_ANCESTORS}
      ) SELECT id FROM chain)`,
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const chain: PageRow[] = [];
  let current = byId.get(pageId);
  let guard = 0;
  while (
    current?.parentId &&
    ["page", "database"].includes(current.parentType) &&
    guard++ < MAX_ANCESTORS
  ) {
    const parent = byId.get(current.parentId);
    if (!parent) break;
    chain.unshift(parent);
    current = parent;
  }
  return chain;
}

export async function backlinks(pageId: string) {
  return all<any>(
    `SELECT DISTINCT p.id, p.title, p.first_line, p.icon_json, p.teamspace_id
     FROM pages me
     JOIN page_block_index b ON b.ref_page_id = me.id
     JOIN pages p ON p.id = b.page_id AND p.workspace_id = me.workspace_id
     WHERE me.id = ? AND p.archived = 0 AND p.id <> me.id`,
    [pageId],
  );
}

export async function recordVisit(userId: string, pageId: string): Promise<void> {
  const now = nowIso();
  await Promise.all([
    db()
      .insert(pageVisits)
      .values({ userId, pageId, visitedAt: now })
      .onConflictDoUpdate({
        target: [pageVisits.userId, pageVisits.pageId],
        set: { visitedAt: now },
      }),
    recordPageView(userId, pageId),
  ]);
}

/**
 * The pages a person visited most recently, with who last edited each and when, so Home can say
 * "Sam edited · 2h ago" when someone else changed a page after your last look.
 */
export async function recentPages(userId: string, limit: number, workspaceId: string) {
  return all<any>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.cover_json, p.kind, p.parent_type, p.teamspace_id, v.visited_at,
            p.last_edited_at, p.last_edited_by, COALESCE(u.global_name, u.username) AS editor_name
     FROM page_visits v JOIN pages p ON p.id = v.page_id
     LEFT JOIN users u ON u.id = p.last_edited_by
     WHERE v.user_id = ? AND p.workspace_id = ? AND p.archived = 0 AND ${NOT_MAIL_SQL("p")}
     ORDER BY v.visited_at DESC LIMIT ?`,
    [userId, workspaceId, limit],
  );
}

/**
 * Pages other people edited most recently, with the editor's display name. Pages you visited
 * that changed since your last visit come first (`changed_since_visit`), newest first, then the
 * rest of the latest edits.
 */
const EDITS_SCAN_LIMIT = 1024;

export async function teammateEdits(userId: string, workspaceId: string, limit: number) {
  const viewer = { id: userId } as SessionUser;
  const changedRows = await all<any>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.last_edited_at, v.visited_at,
            COALESCE(u.global_name, u.username) AS editor_name
     FROM page_visits v JOIN pages p ON p.id = v.page_id
     JOIN users u ON u.id = p.last_edited_by
     WHERE v.user_id = ? AND p.workspace_id = ? AND p.archived = 0
       AND p.last_edited_by != ? AND p.last_edited_at > v.visited_at
       AND ${NOT_MAIL_SQL("p")}
     ORDER BY p.last_edited_at DESC LIMIT ?`,
    [userId, workspaceId, userId, limit],
  );
  const changedVisible = await filterVisiblePageIds(viewer, [
    ...new Set(changedRows.map((r) => r.id)),
  ]);
  const changed = changedRows.filter((r) => changedVisible.has(r.id));
  // Other people's recent edits are often in their own Private pages, which this person can't
  // open: keep reading older edits until enough visible ones turn up, rather than filtering
  // a fixed handful and showing an empty list.
  const latest: any[] = [];
  let offset = 0;
  let batch = Math.max(limit * 2, 24);
  while (latest.length < limit && offset < EDITS_SCAN_LIMIT) {
    const rows = await all<any>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.last_edited_at,
              COALESCE(u.global_name, u.username) AS editor_name
       FROM pages p JOIN users u ON u.id = p.last_edited_by
       WHERE p.workspace_id = ? AND p.archived = 0 AND p.last_edited_by != ?
         AND p.last_edited_at IS NOT NULL
       ORDER BY p.last_edited_at DESC, p.id LIMIT ? OFFSET ?`,
      [workspaceId, userId, batch, offset],
    );
    const visible = await filterVisiblePageIds(viewer, [...new Set(rows.map((r) => r.id))]);
    latest.push(...rows.filter((r) => visible.has(r.id)));
    if (rows.length < batch) break;
    offset += batch;
    batch = Math.min(batch * 2, EDITS_SCAN_LIMIT - offset);
  }
  return leadWithChanged(changed, latest, limit);
}

export async function toggleFavorite(userId: string, pageId: string): Promise<boolean> {
  const existing = await db().query.pageFavorites.findFirst({
    where: and(eq(pageFavorites.userId, userId), eq(pageFavorites.pageId, pageId)),
  });
  if (existing) {
    await db()
      .delete(pageFavorites)
      .where(and(eq(pageFavorites.userId, userId), eq(pageFavorites.pageId, pageId)));
    return false;
  }
  const rows = await all<{ mx: number | null }>(
    "SELECT MAX(sort_index) AS mx FROM page_favorites WHERE user_id = ?",
    [userId],
  );
  await db()
    .insert(pageFavorites)
    .values({ userId, pageId, sortIndex: (rows[0]?.mx ?? 0) + 1024 });
  return true;
}

export async function favoritePages(userId: string, workspaceId: string) {
  // CROSS JOIN pins the join order: without fresh statistics SQLite preferred walking
  // every live page in the workspace (workspace_id, archived) and probing favorites.
  return all<any>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.parent_type, f.sort_index FROM page_favorites f
     CROSS JOIN pages p ON p.id = f.page_id
     WHERE f.user_id = ? AND p.workspace_id = ? AND p.archived = 0 ORDER BY f.sort_index`,
    [userId, workspaceId],
  );
}

const UPCOMING_SCAN_LIMIT = 2048;

export async function upcomingPages(
  user: SessionUser,
  from: string,
  to: string,
  limit = 8,
  workspaceId?: string | null,
): Promise<
  { id: string; title: string; first_line: string; icon_json: string | null; value_date: string }[]
> {
  type Upcoming = {
    id: string;
    title: string;
    first_line: string;
    icon_json: string | null;
    value_date: string;
  };
  const out: Upcoming[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let batch = limit * 8;
  while (out.length < limit && offset < UPCOMING_SCAN_LIMIT) {
    const rows = await all<Upcoming>(
      `SELECT p.id, p.title, p.first_line, p.icon_json, pv.value_date
       FROM property_values pv
       JOIN properties pr ON pr.id = pv.property_id AND pr.type = 'date'
       JOIN pages p ON p.id = pv.page_id
       WHERE p.archived = 0 AND ${NOT_MAIL_SQL("p")} AND pv.value_date >= ? AND pv.value_date <= ?${workspaceId ? " AND p.workspace_id = ?" : ""}
       ORDER BY pv.value_date, pv.page_id, pv.property_id LIMIT ? OFFSET ?`,
      workspaceId ? [from, to, workspaceId, batch, offset] : [from, to, batch, offset],
    );
    const visible = await filterVisiblePageIds(user, [...new Set(rows.map((r) => r.id))]);
    // One line per page, at its nearest date (rows come date first): a row with two date
    // properties in range isn't listed twice.
    for (const r of rows) {
      if (!visible.has(r.id) || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push(r);
    }
    if (rows.length < batch) break;
    offset += batch;
    batch = Math.min(batch * 2, UPCOMING_SCAN_LIMIT - offset);
  }
  return out.slice(0, limit);
}

export async function onlyVisible<T extends { id: string }>(
  user: SessionUser | null,
  rows: T[],
): Promise<T[]> {
  const visible = await filterVisiblePageIds(user, [...new Set(rows.map((r) => r.id))]);
  return rows.filter((r) => visible.has(r.id));
}

export async function visiblePageTitle(
  user: SessionUser | null,
  pageId: string,
): Promise<string | null> {
  const [level, page] = await Promise.all([resolvePagePermission(user, pageId), getPage(pageId)]);
  if (level === "none") return null;
  return page ? pageTitleText(page.title, page.firstLine) : null;
}

export async function pageChromeState(
  userId: string | null,
  pageId: string,
): Promise<{ favorite: boolean; published: boolean; openThreads: number }> {
  const [favorite, published, openThreads] = await Promise.all([
    userId
      ? db().query.pageFavorites.findFirst({
          where: and(eq(pageFavorites.userId, userId), eq(pageFavorites.pageId, pageId)),
        })
      : null,
    db().query.publishedPages.findFirst({ where: eq(publishedPages.pageId, pageId) }),
    openThreadCount(pageId),
  ]);
  return { favorite: !!favorite, published: !!published, openThreads };
}

export async function trashedPages(workspaceId: string, limit = 200) {
  return all<any>(
    `SELECT p.id, p.title, p.first_line, p.icon_json, p.kind, p.archived_at, p.archived_by, p.teamspace_id, p.parent_id, p.parent_type
     FROM pages p WHERE p.workspace_id = ? AND p.archived = 1 AND p.deleted_permanently_at IS NULL AND p.parent_type <> 'agent'
     AND (p.parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM pages pp WHERE pp.id = p.parent_id AND pp.archived = 1))
     ORDER BY p.archived_at DESC LIMIT ?`,
    [workspaceId, limit],
  );
}

export async function workspaceTemplates(workspaceId: string, limit = 200) {
  return all<any>(
    `SELECT p.id, p.title, p.icon_json, p.database_id, dp.title AS database_title
     FROM pages p
     JOIN pages dp ON dp.id = p.database_id AND dp.workspace_id = p.workspace_id AND dp.archived = 0
     WHERE p.workspace_id = ? AND p.archived = 0 AND p.database_id IS NOT NULL
     AND json_extract(p.properties_cache_json, '$.__is_template') = 1
     ORDER BY p.created_at DESC LIMIT ?`,
    [workspaceId, limit],
  );
}

export { pages, db, eq, and, desc, asc, isNull, or, sql, inArray };
