import { notFound } from "@/lib/errors";
import { forbidden } from "@/lib/errors";
import type { SessionUser } from "./auth/session";
import { first } from "./db/client";
import { getMembership, getWorkspaceById } from "./tenancy/workspaces";
import { publicSharingEnabled, requireCanExport, requireCanPublish } from "./workspace-policy";

async function pageWorkspace(pageId: string) {
  const row = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  const ws = row?.workspace_id ? await getWorkspaceById(row.workspace_id) : null;
  if (!ws) throw notFound("Page not found");
  return ws;
}

async function roleIn(workspaceId: string, userId: string) {
  const membership = await getMembership(workspaceId, userId);
  return membership?.status === "active" ? membership.role : null;
}

export async function requirePublishAllowed(user: SessionUser, pageId: string): Promise<void> {
  const ws = await pageWorkspace(pageId);
  requireCanPublish(ws.settingsJson, await roleIn(ws.id, user.id));
}

export async function requirePublicShareAllowed(pageId: string): Promise<void> {
  const ws = await pageWorkspace(pageId);
  if (!publicSharingEnabled(ws.settingsJson))
    throw forbidden("Public links are turned off in this workspace");
}

export async function requireExportAllowed(user: SessionUser, pageId: string): Promise<void> {
  const ws = await pageWorkspace(pageId);
  requireCanExport(ws.settingsJson, await roleIn(ws.id, user.id));
}
