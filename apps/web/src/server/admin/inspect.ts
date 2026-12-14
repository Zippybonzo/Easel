import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso, plusMs } from "@/lib/time";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { INSPECT_COOKIE, SESSION_COOKIE } from "../auth/constants";
import { readSession } from "../auth/session";
import { env } from "../cf";
import { db, first } from "../db/client";
import { adminInspectSessions } from "../db/schema";
import { type PlatformAdminContext, auditEntry, platformAdminAccess } from "../tenancy/platform";

export const INSPECT_TTL_MS = 30 * 60_000;

export async function startInspect(
  actor: PlatformAdminContext,
  input: { workspaceId: string; subjectUserId: string; reason: string },
  ip: string | null,
): Promise<{ redirect: string }> {
  if (!actor.sessionId) throw badRequest("Inspect needs a signed-in browser session");
  const ws = await first<{ id: string; slug: string; status: string }>(
    "SELECT id, slug, status FROM workspace WHERE id = ?",
    [input.workspaceId],
  );
  if (!ws || ws.status === "deleted") throw notFound("Workspace not found");
  const member = await first<{ user_id: string }>(
    "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'",
    [input.workspaceId, input.subjectUserId],
  );
  if (!member) throw badRequest("That person is not an active member of this workspace");

  const id = newId();
  const now = nowIso();
  await db().batch([
    db()
      .insert(adminInspectSessions)
      .values({
        id,
        actorUserId: actor.user.id,
        actorSessionId: actor.sessionId,
        subjectUserId: input.subjectUserId,
        workspaceId: input.workspaceId,
        reason: input.reason,
        createdAt: now,
        expiresAt: plusMs(INSPECT_TTL_MS),
      }),
    auditEntry(actor, {
      action: "inspect.start",
      targetType: "user",
      targetId: input.subjectUserId,
      workspaceId: input.workspaceId,
      reason: input.reason,
      metadata: { inspectId: id },
      ipHash: ip,
      visibleToWorkspace: true,
    }),
  ] as [any, ...any[]]);

  const store = await cookies();
  store.set(INSPECT_COOKIE, id, {
    httpOnly: true,
    secure: env().APP_URL.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge: INSPECT_TTL_MS / 1000,
  });
  return { redirect: `/w/${ws.slug}` };
}

export async function endInspect(ip: string | null): Promise<boolean> {
  const store = await cookies();
  const inspectId = store.get(INSPECT_COOKIE)?.value;
  const sessionId = store.get(SESSION_COOKIE)?.value;
  store.delete(INSPECT_COOKIE);
  if (!inspectId || !sessionId) return false;
  const row = await db().query.adminInspectSessions.findFirst({
    where: eq(adminInspectSessions.id, inspectId),
  });
  if (!row || row.endedAt || row.actorSessionId !== sessionId) return false;
  const found = await readSession(sessionId);
  if (!found || found.user.id !== row.actorUserId) return false;
  const access = (await platformAdminAccess(found.user)) ?? {
    kind: "platform_admin" as const,
    role: "viewer" as const,
  };
  await db().batch([
    db()
      .update(adminInspectSessions)
      .set({ endedAt: nowIso() })
      .where(eq(adminInspectSessions.id, inspectId)),
    auditEntry(
      {
        user: found.user,
        sessionId,
        scopes: null,
        tokenWorkspaceId: null,
        adminKind: access.kind,
        adminRole: access.role,
      },
      {
        action: "inspect.end",
        targetType: "user",
        targetId: row.subjectUserId,
        workspaceId: row.workspaceId,
        metadata: { inspectId },
        ipHash: ip,
        visibleToWorkspace: true,
      },
    ),
  ] as [any, ...any[]]);
  return true;
}
