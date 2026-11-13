import { notFound } from "@/lib/errors";
import { newId, slugify } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { sessionUserById } from "../../files";
import { SHARE_DELAY_SECONDS } from "../../notifications/deferred";
import { bumpPermissionVersion, requirePermission } from "../../permissions/resolve";
import { enqueue } from "../../queue/producer";
import {
  activeMemberIds,
  getWorkspaceById,
  getWorkspaceBySlug,
  isUsable,
} from "../../tenancy/workspaces";
import { publicSharingEnabled } from "../../workspace-policy";
import { all, db, first } from "../client";
import { type ShareRole, accessRequests, pageShares, pages, publishedPages } from "../schema";
import { recordActivity } from "./activity";
import { workspaceOfPage } from "./lookup";

export async function listShares(pageId: string) {
  const rows = await all<any>(
    `SELECT s.*, u.username, u.global_name, u.avatar_url, t.name AS teamspace_name
     FROM pages p JOIN page_shares s ON s.page_id = p.id
     LEFT JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = s.subject_id AND s.subject_type = 'user'
     LEFT JOIN users u ON u.id = m.user_id
     LEFT JOIN teamspaces t ON t.id = s.subject_id AND s.subject_type = 'teamspace' AND t.workspace_id = p.workspace_id
     WHERE p.id = ?`,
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
  options: { notify?: boolean } = {},
): Promise<void> {
  const workspaceId = await workspaceOfPage(pageId);
  if (!workspaceId) throw notFound("Page not found");
  // Changing someone's role on a page they already have is not news.
  const alreadyShared =
    subjectType === "user" &&
    !!(await first(
      "SELECT 1 AS ok FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND subject_id = ?",
      [pageId, subjectId],
    ));
  if (subjectType === "user") {
    if (!(await activeMemberIds(workspaceId, [subjectId])).has(subjectId))
      throw notFound("That person is not a member of this workspace");
  } else if (subjectType === "teamspace") {
    if (
      !(await first("SELECT 1 AS ok FROM teamspaces WHERE id = ? AND workspace_id = ?", [
        subjectId,
        workspaceId,
      ]))
    )
      throw notFound("That teamspace does not exist in this workspace");
  }
  const subject = subjectType === "user" || subjectType === "teamspace" ? subjectId : "";
  const now = nowIso();
  await db()
    .insert(pageShares)
    .values({
      pageId,
      subjectType,
      subjectId: subject,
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
  // Held back a moment and dropped if the share is gone by then, so "Shared with Kit · Undo"
  // takes it back before Kit hears about it.
  if (subjectType === "user" && options.notify !== false && !alreadyShared && subjectId !== actorId)
    await enqueue(
      {
        type: "notify",
        userId: subjectId,
        kind: "page_shared",
        pageId,
        actorId,
        payload: { role },
      },
      SHARE_DELAY_SECONDS,
    );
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
  if (!page?.workspaceId) throw notFound("Page not found");
  const base = slugify(options.slug || page.title || "page");
  let slug = base;
  let n = 2;
  while (true) {
    const existing = await db().query.publishedPages.findFirst({
      where: and(eq(publishedPages.workspaceId, page.workspaceId), eq(publishedPages.slug, slug)),
    });
    if (!existing || existing.pageId === pageId) break;
    slug = `${base}-${n++}`;
  }
  const now = nowIso();
  await db()
    .insert(publishedPages)
    .values({
      pageId,
      workspaceId: page.workspaceId,
      slug,
      allowSearchEngines: options.allowSearchEngines ? 1 : 0,
      allowDuplicate: options.allowDuplicate ? 1 : 0,
      publishedBy: actorId,
      publishedAt: now,
    })
    .onConflictDoUpdate({
      target: publishedPages.pageId,
      set: {
        workspaceId: page.workspaceId,
        slug,
        allowSearchEngines: options.allowSearchEngines ? 1 : 0,
        allowDuplicate: options.allowDuplicate ? 1 : 0,
        publishedAt: now,
      },
    });
  await recordActivity({ actorId, pageId, kind: "page.published", payload: { slug } });
  await bumpPermissionVersion();
  return { slug, path: await publicPagePath(page.workspaceId, slug) };
}

export async function unpublishPage(pageId: string, actorId: string): Promise<void> {
  await db().delete(publishedPages).where(eq(publishedPages.pageId, pageId));
  await recordActivity({ actorId, pageId, kind: "page.unpublished", payload: {} });
  await bumpPermissionVersion();
}

export async function publishedInfo(pageId: string) {
  return db().query.publishedPages.findFirst({ where: eq(publishedPages.pageId, pageId) });
}

export async function publicPagePath(workspaceId: string, slug: string): Promise<string | null> {
  const workspace = await getWorkspaceById(workspaceId);
  return workspace ? `/p/${workspace.slug}/${slug}` : null;
}

export async function pageByWorkspaceSlug(workspaceSlug: string, slug: string) {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace || !isUsable(workspace) || !publicSharingEnabled(workspace.settingsJson))
    return null;
  const published = await db().query.publishedPages.findFirst({
    where: and(eq(publishedPages.workspaceId, workspace.id), eq(publishedPages.slug, slug)),
  });
  return published ? { published, workspace } : null;
}

export async function pageByLegacySlug(slug: string) {
  const published = await db().query.publishedPages.findFirst({
    where: eq(publishedPages.legacySlug, slug),
  });
  if (!published?.workspaceId) return null;
  const workspace = await getWorkspaceById(published.workspaceId);
  if (!workspace || !isUsable(workspace) || !publicSharingEnabled(workspace.settingsJson))
    return null;
  return { published, workspace };
}

export async function requestAccess(
  pageId: string,
  userId: string,
  message?: string,
): Promise<void> {
  const workspaceId = await workspaceOfPage(pageId);
  if (!workspaceId || !(await activeMemberIds(workspaceId, [userId])).has(userId))
    throw notFound("This page does not exist, or you do not have access to it");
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
  const targets = await all<{ user_id: string }>(
    `SELECT s.subject_id AS user_id FROM page_shares s
     JOIN workspace_members m ON m.user_id = s.subject_id AND m.workspace_id = ? AND m.status = 'active'
     WHERE s.page_id = ? AND s.subject_type = 'user' AND s.role = 'full'
     UNION
     SELECT user_id FROM workspace_members
     WHERE workspace_id = ? AND status = 'active' AND role IN ('owner','admin')`,
    [workspaceId, pageId, workspaceId],
  );
  for (const target of targets)
    if (target.user_id !== userId)
      await enqueue({
        type: "notify",
        userId: target.user_id,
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
  if (!req) throw notFound("Request not found");
  await requirePermission(await sessionUserById(actorId), req.pageId, "full");
  if (status === "granted") {
    // The requester hears "access granted" below; no second "shared" notification.
    await setShare(req.pageId, "user", req.userId, role, actorId, { notify: false });
    await enqueue({
      type: "notify",
      userId: req.userId,
      kind: "access_granted",
      pageId: req.pageId,
      actorId,
      payload: { role },
    });
  }
  await db()
    .update(accessRequests)
    .set({ status, updatedAt: nowIso() })
    .where(eq(accessRequests.id, requestId));
}

export async function pendingAccessRequests(pageId: string) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url
     FROM pages p
     JOIN access_requests a ON a.page_id = p.id AND a.status = 'pending'
     JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = a.user_id AND m.status = 'active'
     JOIN users u ON u.id = m.user_id
     WHERE p.id = ?`,
    [pageId],
  );
}
