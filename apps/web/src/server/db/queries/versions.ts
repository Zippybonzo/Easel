import { notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { dayKey, nowIso } from "@/lib/time";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { defaultSettings } from "../../tenancy/workspaces";
import { all, db, first } from "../client";
import { type VersionReason, pageDocuments, pageVersions, pages } from "../schema";
import { recordActivity } from "./activity";
import { loadRow } from "./rows";

export { captureSessionVersion } from "./version-capture";

export type VersionAuthor = { id: string; name: string; avatarUrl: string | null };

export type VersionSummary = {
  id: string;
  createdAt: string;
  createdBy: string | null;
  reason: VersionReason;
  title: string;
  author: VersionAuthor | null;
};

export type VersionDetail = Omit<VersionSummary, "reason"> & {
  pageId: string;
  reason: VersionReason | "current";
  icon: unknown;
  cover: unknown;
  description: string;
  blocks: unknown[];
  properties: Record<string, unknown>;
};

type VersionContent = {
  snapshotJson: unknown;
  propertiesJson: unknown;
  title: string | null;
  iconJson: unknown;
  coverJson: unknown;
  description: string | null;
};

const stable = (value: unknown): string => JSON.stringify(value ?? null);

export function sameVersionContent(a: VersionContent, b: VersionContent): boolean {
  return (
    stable(a.snapshotJson ?? []) === stable(b.snapshotJson ?? []) &&
    (a.title ?? "") === (b.title ?? "") &&
    stable(a.iconJson) === stable(b.iconJson) &&
    stable(a.coverJson) === stable(b.coverJson) &&
    (a.description ?? "") === (b.description ?? "") &&
    stable(a.propertiesJson ?? {}) === stable(b.propertiesJson ?? {})
  );
}

async function latestVersion(pageId: string) {
  return db().query.pageVersions.findFirst({
    where: eq(pageVersions.pageId, pageId),
    orderBy: [desc(pageVersions.createdAt), desc(pageVersions.id)],
  });
}

export async function createVersion(input: {
  pageId: string;
  actorId: string | null;
  reason?: VersionReason;
  /** Return the latest version instead of writing a duplicate of it. */
  skipIfUnchanged?: boolean;
}): Promise<string> {
  return (await saveVersion(input)).id;
}

export async function saveVersion(input: {
  pageId: string;
  actorId: string | null;
  reason?: VersionReason;
  skipIfUnchanged?: boolean;
}): Promise<{ id: string; created: boolean }> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, input.pageId) });
  if (!page) throw notFound("Page not found");
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, input.pageId),
  });
  const row = page.databaseId ? await loadRow(input.pageId, page.databaseId) : null;
  const content: VersionContent = {
    snapshotJson: doc?.snapshotJson ?? [],
    propertiesJson: row?.values ?? {},
    title: page.title,
    iconJson: page.iconJson,
    coverJson: page.coverJson,
    description: page.description ?? "",
  };
  if (input.skipIfUnchanged) {
    const latest = await latestVersion(input.pageId);
    if (latest && sameVersionContent(latest, content)) return { id: latest.id, created: false };
  }
  const id = newId();
  await db()
    .insert(pageVersions)
    .values({
      id,
      pageId: input.pageId,
      snapshotJson: content.snapshotJson as any[],
      propertiesJson: content.propertiesJson as Record<string, any>,
      title: page.title,
      iconJson: page.iconJson,
      coverJson: page.coverJson,
      description: page.description ?? "",
      plainText: doc?.plainText ?? "",
      createdBy: input.actorId,
      createdAt: nowIso(),
      reason: input.reason ?? "interval",
    });
  return { id, created: true };
}

const LIST_LIMIT = 50;

type VersionRow = {
  id: string;
  created_at: string;
  created_by: string | null;
  reason: VersionReason;
  title: string | null;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
};

const author = (row: {
  created_by: string | null;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
}): VersionAuthor | null =>
  row.created_by
    ? {
        id: row.created_by,
        name: row.global_name || row.username || "Unknown",
        avatarUrl: row.avatar_url,
      }
    : null;

export const versionCursor = (v: { createdAt: string; id: string }): string =>
  `${v.createdAt}|${v.id}`;

function parseCursor(cursor: string | null | undefined): { at: string; id: string } | null {
  if (!cursor) return null;
  const split = cursor.lastIndexOf("|");
  if (split <= 0) return null;
  return { at: cursor.slice(0, split), id: cursor.slice(split + 1) };
}

export async function listVersions(
  pageId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<{ versions: VersionSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? LIST_LIMIT)), 200);
  const after = parseCursor(options.cursor);
  const rows = await all<VersionRow>(
    `SELECT v.id, v.created_at, v.created_by, v.reason, v.title, u.username, u.global_name, u.avatar_url
     FROM page_versions v LEFT JOIN users u ON u.id = v.created_by
     WHERE v.page_id = ?${after ? " AND (v.created_at < ? OR (v.created_at = ? AND v.id < ?))" : ""}
     ORDER BY v.created_at DESC, v.id DESC LIMIT ?`,
    after ? [pageId, after.at, after.at, after.id, limit + 1] : [pageId, limit + 1],
  );
  const versions = rows.slice(0, limit).map(
    (r): VersionSummary => ({
      id: r.id,
      createdAt: r.created_at,
      createdBy: r.created_by,
      reason: r.reason,
      title: r.title ?? "",
      author: author(r),
    }),
  );
  const last = versions.at(-1);
  return { versions, nextCursor: rows.length > limit && last ? versionCursor(last) : null };
}

export async function getVersion(versionId: string) {
  const v = await db().query.pageVersions.findFirst({ where: eq(pageVersions.id, versionId) });
  if (!v) throw notFound("Version not found");
  return v;
}

async function authorById(userId: string | null): Promise<VersionAuthor | null> {
  if (!userId) return null;
  const row = await first<{
    username: string | null;
    global_name: string | null;
    avatar_url: string | null;
  }>("SELECT username, global_name, avatar_url FROM users WHERE id = ?", [userId]);
  return row ? author({ created_by: userId, ...row }) : null;
}

export async function versionDetail(pageId: string, versionId: string): Promise<VersionDetail> {
  const v = await getVersion(versionId);
  if (v.pageId !== pageId) throw notFound("Version not found");
  return {
    id: v.id,
    pageId: v.pageId,
    createdAt: v.createdAt,
    createdBy: v.createdBy,
    reason: v.reason,
    title: v.title ?? "",
    icon: v.iconJson ?? null,
    cover: v.coverJson ?? null,
    description: v.description ?? "",
    blocks: Array.isArray(v.snapshotJson) ? v.snapshotJson : [],
    properties: v.propertiesJson ?? {},
    author: await authorById(v.createdBy),
  };
}

/** The live page in the same shape as a version, so history can compare against it. */
export async function currentDetail(pageId: string): Promise<VersionDetail> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page) throw notFound("Page not found");
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  const row = page.databaseId ? await loadRow(pageId, page.databaseId) : null;
  return {
    id: "current",
    pageId,
    createdAt: page.lastEditedAt ?? doc?.updatedAt ?? page.updatedAt,
    // Generated pages (the onboarding starter page) have no last editor until someone edits.
    createdBy: page.lastEditedBy ?? page.createdBy ?? null,
    reason: "current",
    title: page.title ?? "",
    icon: page.iconJson ?? null,
    cover: page.coverJson ?? null,
    description: page.description ?? "",
    blocks: Array.isArray(doc?.snapshotJson) ? doc.snapshotJson : [],
    properties: row?.values ?? {},
    author: await authorById(page.lastEditedBy ?? page.createdBy ?? null),
  };
}

export async function lastVersionAt(pageId: string): Promise<string | null> {
  const rows = await all<{ created_at: string }>(
    "SELECT created_at FROM page_versions WHERE page_id = ? ORDER BY created_at DESC LIMIT 1",
    [pageId],
  );
  return rows[0]?.created_at ?? null;
}

export async function restoreVersion(
  versionId: string,
  actorId: string,
): Promise<{ pageId: string; snapshot: any[]; previousVersionId: string }> {
  const version = await getVersion(versionId);
  const previousVersionId = await createVersion({
    pageId: version.pageId,
    actorId,
    reason: "pre_restore",
    skipIfUnchanged: true,
  });
  const now = nowIso();
  await db().batch([
    db()
      .update(pages)
      .set({
        title: version.title ?? "",
        iconJson: version.iconJson,
        coverJson: version.coverJson,
        ...(version.description !== null ? { description: version.description } : {}),
        lastEditedBy: actorId,
        lastEditedAt: now,
        updatedAt: now,
      })
      .where(eq(pages.id, version.pageId)),
    db()
      .update(pageDocuments)
      .set({
        snapshotJson: version.snapshotJson ?? [],
        plainText: version.plainText ?? "",
        yjsState: null,
        updatedAt: now,
      })
      .where(eq(pageDocuments.pageId, version.pageId)),
  ] as [any, ...any[]]);

  if (version.propertiesJson && Object.keys(version.propertiesJson).length) {
    const page = await db().query.pages.findFirst({ where: eq(pages.id, version.pageId) });
    if (page?.databaseId) {
      const { setPropertyValues } = await import("./values");
      await setPropertyValues(version.pageId, page.databaseId, version.propertiesJson, actorId);
    }
  }

  await createVersion({ pageId: version.pageId, actorId, reason: "restore" });
  await recordActivity({
    actorId,
    pageId: version.pageId,
    kind: "version.restored",
    payload: { versionId },
  });
  return {
    pageId: version.pageId,
    snapshot: (version.snapshotJson ?? []) as any[],
    previousVersionId,
  };
}

export async function compactVersions(
  retention: {
    fullDays: number;
    dailyDays: number;
    weeklyDays: number;
  },
  workspaceId?: string,
): Promise<number> {
  const now = Date.now();
  const fullCutoff = new Date(now - retention.fullDays * 86400000).toISOString();
  const dailyCutoff = new Date(now - retention.dailyDays * 86400000).toISOString();
  const weeklyCutoff = new Date(now - retention.weeklyDays * 86400000).toISOString();
  const scope = workspaceId ? " AND page_id IN (SELECT id FROM pages WHERE workspace_id = ?)" : "";
  const scoped = (...params: unknown[]) => (workspaceId ? [...params, workspaceId] : params);

  const deleted = await all<{ id: string }>(
    `DELETE FROM page_versions WHERE created_at < ? AND reason = 'interval'${scope} RETURNING id`,
    scoped(weeklyCutoff),
  );

  const dailyCandidates = await all<{ id: string; page_id: string; created_at: string }>(
    `SELECT id, page_id, created_at FROM page_versions
     WHERE created_at < ? AND created_at >= ? AND reason = 'interval'${scope} ORDER BY page_id, created_at DESC`,
    scoped(fullCutoff, dailyCutoff),
  );
  const keepDaily = new Set<string>();
  const seenDay = new Set<string>();
  for (const v of dailyCandidates) {
    const key = `${v.page_id}:${dayKey(v.created_at)}`;
    if (!seenDay.has(key)) {
      seenDay.add(key);
      keepDaily.add(v.id);
    }
  }
  const dropDaily = dailyCandidates.filter((v) => !keepDaily.has(v.id)).map((v) => v.id);

  const weeklyCandidates = await all<{ id: string; page_id: string; created_at: string }>(
    `SELECT id, page_id, created_at FROM page_versions
     WHERE created_at < ? AND created_at >= ? AND reason = 'interval'${scope} ORDER BY page_id, created_at DESC`,
    scoped(dailyCutoff, weeklyCutoff),
  );
  const keepWeekly = new Set<string>();
  const seenWeek = new Set<string>();
  for (const v of weeklyCandidates) {
    const d = new Date(v.created_at);
    const week = `${d.getUTCFullYear()}-${Math.floor(d.getUTCDate() / 7)}-${d.getUTCMonth()}`;
    const key = `${v.page_id}:${week}`;
    if (!seenWeek.has(key)) {
      seenWeek.add(key);
      keepWeekly.add(v.id);
    }
  }
  const dropWeekly = weeklyCandidates.filter((v) => !keepWeekly.has(v.id)).map((v) => v.id);

  const toDrop = [...dropDaily, ...dropWeekly];
  for (let i = 0; i < toDrop.length; i += 90) {
    const slice = toDrop.slice(i, i + 90);
    await db()
      .delete(pageVersions)
      .where(
        and(
          gte(pageVersions.createdAt, "0"),
          eq(pageVersions.reason, "interval"),
          inArray(pageVersions.id, slice),
        ),
      );
  }
  return deleted.length + toDrop.length;
}

export async function compactAllVersions(): Promise<number> {
  const workspaces = await all<{ id: string; settings_json: string | null }>(
    "SELECT id, settings_json FROM workspace WHERE status <> 'deleted'",
  );
  let removed = 0;
  for (const ws of workspaces) {
    const settings = ws.settings_json ? JSON.parse(ws.settings_json) : null;
    removed += await compactVersions(
      settings?.versionRetention ?? defaultSettings().versionRetention,
      ws.id,
    );
  }
  const orphans = await all<{ id: string }>(
    "DELETE FROM page_versions WHERE NOT EXISTS (SELECT 1 FROM pages WHERE pages.id = page_versions.page_id) RETURNING id",
  );
  return removed + orphans.length;
}

export { pageVersions, desc, lt };
