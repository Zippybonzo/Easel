import { notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { dayKey, nowIso } from "@/lib/time";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { defaultSettings } from "../../tenancy/workspaces";
import { all, db } from "../client";
import { type VersionReason, pageDocuments, pageVersions, pages } from "../schema";
import { recordActivity } from "./activity";
import { loadRow } from "./rows";

export async function createVersion(input: {
  pageId: string;
  actorId: string | null;
  reason?: VersionReason;
}): Promise<string> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, input.pageId) });
  if (!page) throw notFound("Page not found");
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, input.pageId),
  });
  const row = page.databaseId ? await loadRow(input.pageId, page.databaseId) : null;
  const id = newId();
  await db()
    .insert(pageVersions)
    .values({
      id,
      pageId: input.pageId,
      snapshotJson: doc?.snapshotJson ?? [],
      propertiesJson: row?.values ?? {},
      title: page.title,
      iconJson: page.iconJson,
      coverJson: page.coverJson,
      plainText: doc?.plainText ?? "",
      createdBy: input.actorId,
      createdAt: nowIso(),
      reason: input.reason ?? "interval",
    });
  return id;
}

export async function listVersions(pageId: string, limit = 200) {
  const rows = await all<any>(
    `SELECT v.id, v.created_at, v.created_by, v.reason, v.title, u.username, u.global_name, u.avatar_url
     FROM page_versions v LEFT JOIN users u ON u.id = v.created_by
     WHERE v.page_id = ? ORDER BY v.created_at DESC LIMIT ?`,
    [pageId, limit],
  );
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const key = dayKey(r.created_at);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([day, versions]) => ({ day, versions }));
}

export async function getVersion(versionId: string) {
  const v = await db().query.pageVersions.findFirst({ where: eq(pageVersions.id, versionId) });
  if (!v) throw notFound("Version not found");
  return v;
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
): Promise<{ pageId: string; snapshot: any[] }> {
  const version = await getVersion(versionId);
  await createVersion({ pageId: version.pageId, actorId, reason: "pre_restore" });
  const now = nowIso();
  await db().batch([
    db()
      .update(pages)
      .set({
        title: version.title ?? "",
        iconJson: version.iconJson,
        coverJson: version.coverJson,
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
  return { pageId: version.pageId, snapshot: (version.snapshotJson ?? []) as any[] };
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
