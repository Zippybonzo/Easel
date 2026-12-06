import { badRequest, conflict, notFound } from "@/lib/errors";
import { newId, slugify } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { type SessionUser, boundWorkspaceId } from "../../auth/session";
import { sessionUserById } from "../../files";
import { SHARE_DELAY_SECONDS } from "../../notifications/deferred";
import {
  bumpPermissionVersion,
  requirePermission,
  resolvePagePermissions,
} from "../../permissions/resolve";
import { atLeast } from "../../permissions/types";
import { enqueue } from "../../queue/producer";
import {
  activeMemberIds,
  getMembership,
  getWorkspaceById,
  getWorkspaceBySlug,
  isUsable,
} from "../../tenancy/workspaces";
import { publicSharingEnabled } from "../../workspace-policy";
import { all, db, first, run } from "../client";
import { type ShareRole, accessRequests, pageShares, pages, publishedPages } from "../schema";
import { recordActivity } from "./activity";
import { workspaceOfPage } from "./lookup";

export async function listShares(pageId: string) {
  const rows = await all<any>(
    `SELECT s.*, u.username, u.global_name, u.avatar_url, m.role AS member_role, t.name AS teamspace_name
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
    guest: r.subject_type === "user" && r.member_role === "guest",
  }));
}

/**
 * Where a page sits, for what Share can honestly offer: a private page (or anything beneath
 * one) opens only for its private owner and people shared with it by name, so "Everyone in the
 * workspace" and teamspaces do nothing there; elsewhere a teamspace share only changes what
 * the page's own teamspace grants (docs/permissions.md).
 */
export async function shareScope(
  pageId: string,
): Promise<{ private: boolean; teamspaceId: string | null }> {
  const root = await first<{ parent_type: string; teamspace_id: string | null }>(
    `WITH RECURSIVE chain(id, parent_type, parent_id, teamspace_id, depth) AS (
       SELECT id, parent_type, parent_id, teamspace_id, 0 FROM pages WHERE id = ?
       UNION ALL
       SELECT p.id, p.parent_type, p.parent_id, p.teamspace_id, chain.depth + 1
       FROM pages p JOIN chain ON p.id = chain.parent_id
       WHERE chain.parent_type IN ('page','database') AND chain.depth < 64
     )
     SELECT parent_type, teamspace_id FROM chain ORDER BY depth DESC LIMIT 1`,
    [pageId],
  );
  const isPrivate = root?.parent_type === "workspace_private";
  return { private: isPrivate, teamspaceId: isPrivate ? null : (root?.teamspace_id ?? null) };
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
    if (role !== "full") await assertKeepsFullAccess(pageId, subjectId);
    // A guest never gets more than "Can edit" (the resolver caps it too): store what applies.
    if (role === "full" && (await getMembership(workspaceId, subjectId))?.role === "guest")
      role = "edit";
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
  await resyncRowRoom(pageId, actorId);
  // Sharing with someone who asked for the page answers their request.
  if (subjectType === "user")
    await run(
      "UPDATE access_requests SET status = 'granted', updated_at = ? WHERE page_id = ? AND user_id = ? AND status = 'pending'",
      [now, pageId, subjectId],
    );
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

export type RestrictionMode = "off" | "hidden" | "comment";

/**
 * Who can see a database row just changed: everyone with the database open refetches, so the
 * row appears, disappears or locks for them without a reload.
 */
async function resyncRowRoom(pageId: string, actorId: string | null): Promise<void> {
  const row = await first<{ database_id: string | null }>(
    "SELECT database_id FROM pages WHERE id = ? AND parent_type = 'database'",
    [pageId],
  );
  if (!row?.database_id) return;
  const { publishDatabaseDelta } = await import("../../collab/publish");
  publishDatabaseDelta(actorId, row.database_id, { kind: "resync" });
}

/** The page's own restriction, if it has one (an inherited one is changed where it was set). */
export async function restrictionOf(pageId: string): Promise<{
  mode: Exclude<RestrictionMode, "off">;
  inherited: boolean;
  sourcePageId: string | null;
} | null> {
  const row = await first<{ role: string; inherited: number; source_page_id: string | null }>(
    "SELECT role, inherited, source_page_id FROM page_shares WHERE page_id = ? AND subject_type = 'restricted' AND subject_id = ''",
    [pageId],
  );
  if (!row) return null;
  return {
    mode: row.role === "none" ? "hidden" : "comment",
    inherited: !!row.inherited,
    sourcePageId: row.source_page_id,
  };
}

/**
 * Limits a page (and everything under it) to the people added to it by name, or lifts that.
 * Whoever restricts it is added with full access first, so nobody restricts a page out from
 * under themselves.
 */
export async function setRestriction(
  pageId: string,
  mode: RestrictionMode,
  actorId: string,
): Promise<void> {
  if (mode === "off") {
    await db()
      .delete(pageShares)
      .where(
        and(
          eq(pageShares.pageId, pageId),
          eq(pageShares.subjectType, "restricted"),
          eq(pageShares.subjectId, ""),
          eq(pageShares.inherited, 0),
        ),
      );
  } else {
    const own = await first<{ role: string }>(
      "SELECT role FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND subject_id = ? AND inherited = 0",
      [pageId, actorId],
    );
    if (own?.role !== "full")
      await setShare(pageId, "user", actorId, "full", actorId, { notify: false });
    const now = nowIso();
    const role = mode === "hidden" ? "none" : "comment";
    await db()
      .insert(pageShares)
      .values({
        pageId,
        subjectType: "restricted",
        subjectId: "",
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
  }
  await enqueue({ type: "materialise_shares", pageId });
  await bumpPermissionVersion();
  await resyncRowRoom(pageId, actorId);
}

/**
 * A restricted page keeps at least one person added with full access, or nobody could ever
 * change it again (workspace owners don't see past a restriction either).
 */
async function assertKeepsFullAccess(pageId: string, losingUserId: string): Promise<void> {
  const restricted = await first(
    "SELECT 1 AS ok FROM page_shares WHERE page_id = ? AND subject_type = 'restricted' AND inherited = 0",
    [pageId],
  );
  if (!restricted) return;
  const others = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND role = 'full' AND inherited = 0 AND subject_id != ?",
    [pageId, losingUserId],
  );
  if (!others?.n)
    throw conflict(
      "This page is restricted, so someone added to it needs full access. Give another person full access first, or lift the restriction.",
    );
}

export async function removeShare(
  pageId: string,
  subjectType: string,
  subjectId: string,
): Promise<void> {
  if (subjectType === "user") await assertKeepsFullAccess(pageId, subjectId);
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
  await resyncRowRoom(pageId, null);
}

export async function publishPage(
  pageId: string,
  actorId: string,
  options: { slug?: string; allowSearchEngines?: boolean; allowDuplicate?: boolean } = {},
) {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page?.workspaceId) throw notFound("Page not found");
  // An agent's page holds what it remembers from working for people: it stays in the workspace.
  if (page.parentType === "agent")
    throw badRequest("An agent’s personality and memory page can’t be published to the web.");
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

type AccessRequestRow = {
  id: string;
  page_id: string;
  user_id: string;
  message: string | null;
  status: AccessRequestStatus;
  created_at: string;
  updated_at: string;
};

export type AccessRequestStatus = "pending" | "granted" | "denied";

export const ACCESS_REQUEST_MESSAGE_MAX = 500;

/** How many people of one kind are checked as possible approvers. */
const APPROVER_CANDIDATES = 50;

const pageGone = () => notFound("This page does not exist, or you do not have access to it");

const levelOf = async (userId: string, pageId: string) =>
  (await resolvePagePermissions({ id: userId } as SessionUser, [pageId], { skipCache: true })).get(
    pageId,
  ) ?? "none";

/** The newest request this person made for this page, whatever became of it. */
export async function latestAccessRequest(
  pageId: string,
  userId: string,
): Promise<AccessRequestRow | null> {
  return first<AccessRequestRow>(
    "SELECT * FROM access_requests WHERE page_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1",
    [pageId, userId],
  );
}

/**
 * Who hears about a request: people with `full` on the page by the real resolver, so a
 * private page's request reaches its private owner and whoever it is shared with in full,
 * never a workspace owner or admin who can't open it. The closest people (shared in full,
 * the page's own creators, the teamspace's owners) are asked first; workspace owners and
 * admins only when none of those can approve.
 */
export async function accessApprovers(pageId: string, requesterId: string): Promise<string[]> {
  const page = await first<{ workspace_id: string | null; teamspace_id: string | null }>(
    "SELECT workspace_id, teamspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id) return [];
  const closest = await all<{ user_id: string }>(
    `WITH RECURSIVE chain(id, parent_type, parent_id, created_by, depth) AS (
       SELECT id, parent_type, parent_id, created_by, 0 FROM pages WHERE id = ?
       UNION ALL
       SELECT p.id, p.parent_type, p.parent_id, p.created_by, chain.depth + 1
       FROM pages p JOIN chain ON p.id = chain.parent_id
       WHERE chain.parent_type IN ('page','database') AND chain.depth < 64
     )
     SELECT created_by AS user_id FROM chain WHERE created_by IS NOT NULL
     UNION SELECT subject_id FROM page_shares
       WHERE page_id = ? AND subject_type = 'user' AND role = 'full'
     UNION SELECT user_id FROM teamspace_members WHERE teamspace_id = ? AND role = 'owner'`,
    [pageId, pageId, page.teamspace_id ?? ""],
  );
  const admins = await all<{ user_id: string }>(
    "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role IN ('owner','admin')",
    [page.workspace_id],
  );
  for (const tier of [closest, admins]) {
    const ids = [...new Set(tier.map((r) => r.user_id))]
      .filter((id) => id !== requesterId)
      .sort()
      .slice(0, APPROVER_CANDIDATES);
    const active = await activeMemberIds(page.workspace_id, ids);
    const approvers: string[] = [];
    for (const id of ids)
      if (active.has(id) && (await levelOf(id, pageId)) === "full") approvers.push(id);
    if (approvers.length) return approvers;
  }
  return [];
}

export type AccessRequestOutcome =
  | { status: "pending"; requestId: string; requestedAt: string }
  | { status: "no_approvers" };

/**
 * A member (or guest) who can't open a page asks for it. One request per person and page:
 * asking again updates it rather than adding another, and each approver hears about it at
 * most once a day (`ACCESS_REQUEST_REPEAT_WINDOW_MS`, applied when the notification goes out).
 */
export async function requestAccess(
  pageId: string,
  userId: string,
  message?: string | null,
): Promise<AccessRequestOutcome> {
  const page = await first<{
    workspace_id: string | null;
    archived: number;
    deleted_permanently_at: string | null;
  }>("SELECT workspace_id, archived, deleted_permanently_at FROM pages WHERE id = ?", [pageId]);
  if (!page?.workspace_id || page.archived || page.deleted_permanently_at) throw pageGone();
  const workspace = await getWorkspaceById(page.workspace_id);
  if (!workspace || !isUsable(workspace)) throw pageGone();
  if (!(await activeMemberIds(page.workspace_id, [userId])).has(userId)) throw pageGone();
  if ((await levelOf(userId, pageId)) !== "none") throw conflict("You can already open this page");

  const approvers = await accessApprovers(pageId, userId);
  if (!approvers.length) return { status: "no_approvers" };

  const note = message?.trim().slice(0, ACCESS_REQUEST_MESSAGE_MAX) || null;
  const now = nowIso();
  const existing = await latestAccessRequest(pageId, userId);
  let requestId: string;
  let requestedAt = now;
  const reopened = !!existing && existing.status !== "pending";
  if (existing?.status === "pending") {
    requestId = existing.id;
    requestedAt = existing.created_at;
    await run(
      "UPDATE access_requests SET message = COALESCE(?, message), updated_at = ? WHERE id = ?",
      [note, now, requestId],
    );
  } else if (existing) {
    // Asking again after a refusal, or after access was taken away, reopens the same request.
    requestId = existing.id;
    await run(
      "UPDATE access_requests SET status = 'pending', message = ?, created_at = ?, updated_at = ? WHERE id = ?",
      [note, now, now, requestId],
    );
  } else {
    requestId = newId();
    await db().insert(accessRequests).values({
      id: requestId,
      pageId,
      userId,
      message: note,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const approver of approvers)
    await enqueue({
      type: "notify",
      userId: approver,
      kind: "access_request",
      pageId,
      actorId: userId,
      payload: {
        requestId,
        ...(note ? { message: note } : {}),
        // Asking again after an answer is news, so it isn't held to the once-a-day rule.
        ...(reopened ? { reopened: true } : {}),
      },
    });
  return { status: "pending", requestId, requestedAt };
}

export type AccessRequestResolution = {
  status: AccessRequestStatus;
  role: ShareRole | null;
  /** Approving changed nothing: the person could already open the page with that role. */
  alreadyHadAccess?: boolean;
  /** Someone else answered first (an approval stands over a late Deny; an Undo of an answer that was replaced does nothing). */
  alreadyAnswered?: boolean;
};

/**
 * An approver with `full` on the page approves (sharing it with the requester), declines, or
 * undoes either (`pending`), which takes back the share that approving made. Approving never
 * lowers access the requester has gained since asking, and a guest gets at most "Can edit".
 */
export async function resolveAccessRequest(
  requestId: string,
  status: AccessRequestStatus,
  role: ShareRole,
  actorId: string,
  /** For `pending` (Undo): the answer being undone. If the request has since been answered differently, nothing changes. */
  undoing?: "granted" | "denied",
): Promise<AccessRequestResolution> {
  const req = await db().query.accessRequests.findFirst({
    where: eq(accessRequests.id, requestId),
  });
  if (!req) throw notFound("Request not found");
  await requirePermission(await sessionUserById(actorId), req.pageId, "full");
  const workspaceId = await workspaceOfPage(req.pageId);
  const setStatus = (next: AccessRequestStatus) =>
    db()
      .update(accessRequests)
      .set({ status: next, updatedAt: nowIso() })
      .where(eq(accessRequests.id, requestId));

  // The request is dealt with for everyone who was asked, not only the one who answered:
  // their Inbox items go read (and unread again if the answer is undone).
  const markAnswered = (read: boolean) =>
    run(
      read
        ? `UPDATE notifications SET read_at = ? WHERE kind = 'access_request'
           AND page_id = ? AND actor_id = ? AND read_at IS NULL`
        : `UPDATE notifications SET read_at = NULL WHERE kind = 'access_request'
           AND page_id = ? AND actor_id = ? AND read_at IS NOT NULL AND created_at >= ?`,
      read ? [nowIso(), req.pageId, req.userId] : [req.pageId, req.userId, req.createdAt],
    );
  if (status === "pending") {
    if (undoing && req.status !== undoing)
      return { status: req.status, role: null, alreadyAnswered: true };
    if (req.status === "granted") {
      const direct = await first(
        "SELECT 1 AS ok FROM page_shares WHERE page_id = ? AND subject_type = 'user' AND subject_id = ? AND inherited = 0",
        [req.pageId, req.userId],
      );
      if (direct) await removeShare(req.pageId, "user", req.userId);
    }
    await setStatus("pending");
    await markAnswered(false);
    return { status: "pending", role: null };
  }
  if (status === "denied") {
    // Someone approved while this approver's list was open: the approval stands.
    if (req.status === "granted")
      return { status: "granted", role: null, alreadyHadAccess: true, alreadyAnswered: true };
    await setStatus("denied");
    await markAnswered(true);
    return { status: "denied", role: null };
  }

  const membership = workspaceId ? await getMembership(workspaceId, req.userId) : null;
  const given: ShareRole = membership?.role === "guest" && role === "full" ? "edit" : role;
  const alreadyHadAccess = atLeast(await levelOf(req.userId, req.pageId), given);
  if (!alreadyHadAccess) {
    // The requester hears "access granted" below; no second "shared" notification. It waits
    // like a share does, so Undo takes it back before they hear about it.
    await setShare(req.pageId, "user", req.userId, given, actorId, { notify: false });
    await enqueue(
      {
        type: "notify",
        userId: req.userId,
        kind: "access_granted",
        pageId: req.pageId,
        actorId,
        payload: { role: given, requestId },
      },
      SHARE_DELAY_SECONDS,
    );
  }
  await setStatus("granted");
  await markAnswered(true);
  return { status: "granted", role: given, alreadyHadAccess };
}

export async function pendingAccessRequests(pageId: string) {
  return all<any>(
    `SELECT a.*, u.username, u.global_name, u.avatar_url, m.role AS member_role
     FROM pages p
     JOIN access_requests a ON a.page_id = p.id AND a.status = 'pending'
     JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = a.user_id AND m.status = 'active'
     JOIN users u ON u.id = m.user_id
     WHERE p.id = ?
     ORDER BY a.created_at`,
    [pageId],
  );
}

/**
 * What the "no access" screen may show instead of "Page not found": only for a page that
 * exists, isn't in Trash, and belongs to a workspace the viewer is an active member of.
 * Null means "not found". Nothing about the page itself is returned.
 */
export async function noAccessState(
  user: SessionUser,
  pageId: string,
): Promise<{
  workspaceId: string;
  request: {
    status: Exclude<AccessRequestStatus, "granted">;
    requestedAt: string;
    updatedAt: string;
  } | null;
} | null> {
  if (user.inspect) return null;
  const page = await first<{
    workspace_id: string | null;
    archived: number;
    deleted_permanently_at: string | null;
  }>("SELECT workspace_id, archived, deleted_permanently_at FROM pages WHERE id = ?", [pageId]);
  if (!page?.workspace_id || page.archived || page.deleted_permanently_at) return null;
  const bound = boundWorkspaceId(user);
  if (bound && bound !== page.workspace_id) return null;
  const workspace = await getWorkspaceById(page.workspace_id);
  if (!workspace || !isUsable(workspace)) return null;
  if (!(await activeMemberIds(page.workspace_id, [user.id])).has(user.id)) return null;
  const latest = await latestAccessRequest(pageId, user.id);
  return {
    workspaceId: page.workspace_id,
    // A granted request the person can't use any more (access was taken away) starts over.
    request:
      latest && latest.status !== "granted"
        ? { status: latest.status, requestedAt: latest.created_at, updatedAt: latest.updated_at }
        : null,
  };
}

export type RowAccess = {
  id: string;
  mode: RestrictionMode;
  /** People added to it by name (their own share on it), with how they were added. */
  people: { id: string; name: string; avatarUrl: string | null; role: ShareRole }[];
};

/** Who each of these pages is restricted to, for the Restrict dialog. */
export async function accessOfPages(pageIds: string[]): Promise<RowAccess[]> {
  if (!pageIds.length) return [];
  const rows = await all<{
    page_id: string;
    subject_type: string;
    subject_id: string;
    role: string;
    name: string | null;
    avatar_url: string | null;
  }>(
    `SELECT s.page_id, s.subject_type, s.subject_id, s.role,
            COALESCE(u.global_name, u.username) AS name, u.avatar_url
       FROM page_shares s LEFT JOIN users u ON u.id = s.subject_id AND s.subject_type = 'user'
      WHERE s.inherited = 0 AND s.subject_type IN ('restricted', 'user')
        AND s.page_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(pageIds)],
  );
  const out = new Map<string, RowAccess>(
    pageIds.map((id) => [id, { id, mode: "off" as RestrictionMode, people: [] }]),
  );
  for (const r of rows) {
    const entry = out.get(r.page_id);
    if (!entry) continue;
    if (r.subject_type === "restricted") entry.mode = r.role === "none" ? "hidden" : "comment";
    else
      entry.people.push({
        id: r.subject_id,
        name: r.name ?? "Someone",
        avatarUrl: r.avatar_url,
        role: r.role as ShareRole,
      });
  }
  return [...out.values()];
}

/**
 * Restricts many pages (database rows, usually) at once, or lifts it. With a restriction, the
 * people named become exactly the ones added to each page: added with edit access if they
 * weren't, and anyone else added by name is taken off. Whoever does it always stays on with full
 * access, so a page can't be restricted to nobody.
 */
export async function restrictPages(
  pageIds: string[],
  input: { mode: RestrictionMode; members: string[] },
  actorId: string,
): Promise<void> {
  const current = new Map((await accessOfPages(pageIds)).map((a) => [a.id, a]));
  const wanted = new Set(input.members.filter((id) => id !== actorId));
  for (const pageId of pageIds) {
    await setRestriction(pageId, input.mode, actorId);
    if (input.mode === "off") continue;
    const had = current.get(pageId)?.people ?? [];
    for (const id of wanted)
      if (!had.some((p) => p.id === id))
        await setShare(pageId, "user", id, "edit", actorId, { notify: false });
    for (const person of had)
      if (person.id !== actorId && !wanted.has(person.id))
        await removeShare(pageId, "user", person.id);
  }
}
