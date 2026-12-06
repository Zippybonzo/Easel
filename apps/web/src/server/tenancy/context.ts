import { forbidden, notFound, unauthorized } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { type AuthContext, getAuth } from "../auth/current-user";
import { localGet, localSet } from "../cache/local";
import { waitUntil } from "../cf";
import { db } from "../db/client";
import { type WorkspaceRole, workspaceMembers } from "../db/schema";
import { roleAtLeast } from "./membership";
import {
  type MembershipRecord,
  type WorkspaceRecord,
  getMembership,
  getWorkspaceById,
  getWorkspaceBySlug,
  listUserWorkspaces,
} from "./workspaces";

export const WORKSPACE_HEADER = "x-easel-workspace";
export const WORKSPACE_COOKIE = "easel_ws";

export type WorkspaceContext = AuthContext & {
  workspace: WorkspaceRecord;
  membership: MembershipRecord;
  role: WorkspaceRole;
};

const ACTIVE_WRITE_INTERVAL_MS = 15 * 60_000;

function touchActive(workspaceId: string, userId: string): void {
  const key = `active:${workspaceId}:${userId}`;
  if (localGet<boolean>(key)) return;
  localSet(key, true, ACTIVE_WRITE_INTERVAL_MS);
  waitUntil(
    db()
      .update(workspaceMembers)
      .set({ lastActiveAt: nowIso() })
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      )
      .then(() => undefined),
  );
}

export async function requestedWorkspaceId(): Promise<string | null> {
  const h = await headers();
  const fromHeader = h.get(WORKSPACE_HEADER);
  if (fromHeader) return fromHeader;
  const store = await cookies();
  return store.get(WORKSPACE_COOKIE)?.value ?? null;
}

export async function fallbackWorkspaceId(userId: string): Promise<string | null> {
  const mine = await listUserWorkspaces(userId);
  const usable = mine
    .filter((m) => m.membership.status === "active" && m.workspace.status === "active")
    .sort(
      (a, b) =>
        b.workspace.isDefault - a.workspace.isDefault ||
        (b.membership.lastActiveAt ?? "").localeCompare(a.membership.lastActiveAt ?? ""),
    );
  return usable[0]?.workspace.id ?? null;
}

export type WorkspaceAccessError = "not_member" | "membership_inactive" | "workspace_unavailable";

export async function workspaceAccess(
  auth: AuthContext,
  ws: WorkspaceRecord | null,
): Promise<{ membership: MembershipRecord } | { error: WorkspaceAccessError }> {
  if (!ws) return { error: "not_member" };
  const membership = await getMembership(ws.id, auth.user.id);
  if (!membership) return { error: "not_member" };
  if (membership.status !== "active") return { error: "membership_inactive" };
  if (ws.status !== "active") return { error: "workspace_unavailable" };
  return { membership };
}

export async function requireWorkspaceContext(
  options: { workspaceId?: string | null; slug?: string; minRole?: WorkspaceRole } = {},
): Promise<WorkspaceContext> {
  const auth = await getAuth();
  if (!auth) throw unauthorized();
  let ws: WorkspaceRecord | null = null;
  if (options.slug) ws = await getWorkspaceBySlug(options.slug);
  else {
    const id =
      options.workspaceId ??
      auth.tokenWorkspaceId ??
      auth.user.inspect?.workspaceId ??
      (await requestedWorkspaceId()) ??
      (await fallbackWorkspaceId(auth.user.id));
    ws = id ? await getWorkspaceById(id) : null;
    if (!ws && !options.workspaceId && !auth.tokenWorkspaceId) {
      const fallback = await fallbackWorkspaceId(auth.user.id);
      ws = fallback ? await getWorkspaceById(fallback) : null;
    }
  }
  if (auth.tokenWorkspaceId && ws && ws.id !== auth.tokenWorkspaceId)
    throw forbidden("This token belongs to a different workspace");
  if (auth.user.inspect && ws && ws.id !== auth.user.inspect.workspaceId)
    throw notFound("Workspace not found");
  if (!ws) throw notFound("Workspace not found");
  const access = await workspaceAccess(auth, ws);
  if ("error" in access) {
    if (access.error === "not_member") throw notFound("Workspace not found");
    throw forbidden(
      access.error === "workspace_unavailable"
        ? "This workspace is unavailable"
        : "Your access to this workspace is paused",
    );
  }
  const role = access.membership.role;
  if (options.minRole && !roleAtLeast(role, options.minRole)) throw forbidden();
  if (!auth.user.inspect) touchActive(ws.id, auth.user.id);
  return { ...auth, workspace: ws, membership: access.membership, role };
}

export const requireWorkspaceAdmin = (
  options: { workspaceId?: string | null; slug?: string } = {},
) => requireWorkspaceContext({ ...options, minRole: "admin" });

export const isWorkspaceAdmin = (ctx: { role: WorkspaceRole }) => roleAtLeast(ctx.role, "admin");
