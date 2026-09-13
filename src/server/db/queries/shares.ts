import { newId, slugify } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { bumpPermissionVersion } from "../../permissions/resolve";
import { enqueue } from "../../queue/producer";
import { all, db } from "../client";
import { type ShareRole, accessRequests, pageShares, pages, publishedPages } from "../schema";
import { recordActivity } from "./activity";

export async function listShares(pageId: string) {
  const rows = await all<any>(
    `SELECT s.*, u.username, u.global_name, u.avatar_url, t.name AS teamspace_name
     FROM page_shares s LEFT JOIN users u ON u.id = s.subject_id AND s.subject_type = 'user'
     LEFT JOIN teamspaces t ON t.id = s.subject_id AND s.subject_type = 'teamspace'
     WHERE s.page_id = ?`,
    [pageId],
  );
  return rows.map((r) => ({
    pageId: r.page_id,
    subjectType: r.subject_type,
    subjectId: r.subject_id,
    role: r.role,
    inherited: !!r.inherited,
    sourcePageId: r.source_page_id,
    name: r.global_name || r.username || r.teamspace_name || null,
    avatarUrl: r.avatar_url ?? null,
  }));
}

export async function setShare(
  pageId: string,
  subjectType: "user" | "teamspace" | "everyone" | "public",
  subjectId: string,
  role: ShareRole,
  actorId: string,
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(pageShares)
    .values({
      pageId,
      subjectType,
      subjectId: subjectId || "",
      role,
      inherited: 0,
      sourcePageId: pageId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [pageShares.pageId, pageShares.subjectType, pageShares.subjectId],
      set: { role, inherited: 0, sourcePageId: pageId, updatedAt: now },
    });
  await enqueue({ type: "materialise_shares", pageId });
  await bumpPermissionVersion(subjectType === "user" ? subjectId : undefined);
  if (subjectType !== "user") await bumpPermissionVersion();
  if (subjectType === "user")
    await enqueue({
      type: "notify",
      userId: subjectId,
      kind: "page_shared",
      pageId,
      actorId,
      payload: { role },
    });
}

export async function removeShare(
  pageId: string,
  subjectType: string,
  subjectId: string,
): Promise<void> {
  await db()
    .delete(pageShares)
    .where(
      and(
        eq(pageShares.pageId, pageId),
        eq(pageShares.subjectType, subjectType as any),
        eq(pageShares.subjectId, subjectId || ""),
      ),
    );
  await enqueue({ type: "materialise_shares", pageId });
  await bumpPermissionVersion(subjectType === "user" ? subjectId : undefined);
  if (subjectType !== "user") await bumpPermissionVersion();
}

export async function publishPage(
  pageId: string,
  actorId: string,
  options: { slug?: string; allowSearchEngines?: boolean; allowDuplicate?: boolean } = {},
) {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  const base = options.slug || slugify(page?.title || "page");
  let slug = base;
  let n = 2;
  while (
    await db().query.publishedPages.findFirst({
      where: and(eq(publishedPages.slug, slug)),
    })
  ) {
    const existing = await db().query.publishedPages.findFirst({
      where: eq(publishedPages.slug, slug),
    });
    if (existing?.pageId === pageId) break;
    slug = `${base}-${n++}`;
  }
  const now = nowIso();
  await db()
    .insert(publishedPages)
    .values({
      pageId,
      slug,
      allowSearchEngines: options.allowSearchEngines ? 1 : 0,
      allowDuplicate: options.allowDuplicate ? 1 : 0,
      publishedBy: actorId,
      publishedAt: now,
    })
    .onConflictDoUpdate({
      target: publishedPages.pageId,
      set: {
        slug,
        allowSearchEngines: options.allowSearchEngines ? 1 : 0,
        allowDuplicate: options.allowDuplicate ? 1 : 0,
        publishedAt: now,
      },
    });
  await recordActivity({ actorId, pageId, kind: "page.published", payload: { slug } });
  await bumpPermissionVersion();
  return { slug };
}

export async function unpublishPage(pageId: string, actorId: string): Promise<void> {
  await db().delete(publishedPages).where(eq(publishedPages.pageId, pageId));
  await recordActivity({ actorId, pageId, kind: "page.unpublished", payload: {} });
  await bumpPermissionVersion();
}

export async function publishedInfo(pageId: string) {
  return db().query.publishedPages.findFirst({ where: eq(publishedPages.pageId, pageId) });
}

export async function pageBySlug(slug: string) {
  return db().query.publishedPages.findFirst({ where: eq(publishedPages.slug, slug) });
}

export async function requestAccess(
  pageId: string,
  userId: string,
  message?: string,
): Promise<void> {
  const now = nowIso();
  await db()
    .insert(accessRequests)
    .values({
      id: newId(),
      pageId,
      userId,
      message: message ?? null,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
  const owners = await all<{ subject_id: string }>(
    "SELECT subject_id FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND role = 'full'",
    [pageId],
  );
  const admins = await all<{ id: string }>(
    "SELECT id FROM users WHERE role IN ('owner','admin') AND disabled = 0",
  );
  const targets = new Set([...owners.map((o) => o.subject_id), ...admins.map((a) => a.id)]);
  for (const target of targets)
    await enqueue({
      type: "notify",
      userId: target,
      kind: "access_request",
      pageId,
      actorId: userId,
      payload: { message },
    });
}

export async function resolveAccessRequest(
  requestId: string,
  status: "granted" | "denied",
  role: ShareRole,
  actorId: string,
): Promise<void> {
  const req = await db().query.accessRequests.findFirst({
    where: eq(accessRequests.id, requestId),
  });
  if (!req) return;
  await db()
    .update(accessRequests)
    .set({ status, updatedAt: nowIso() })
    .where(eq(accessRequests.id, requestId));
  if (status === "granted") {
    await setShare(req.pageId, "user", req.userId, role, actorId);
    await enqueue({
      type: "notify",
      userId: req.userId,
      kind: "access_granted",
      pageId: req.pageId,
      actorId,
      payload: { role },
    });
  }
}

export async function pendingAccessRequests(pageId: string) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url FROM access_requests a
     JOIN users u ON u.id = a.user_id WHERE a.page_id = ? AND a.status = 'pending'`,
    [pageId],
  );
}
