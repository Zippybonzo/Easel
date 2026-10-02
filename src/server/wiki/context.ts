import { notFound } from "@/lib/errors";
import { requireAuthContext } from "../api/handler";
import { workspaceOfPage } from "../db/queries/lookup";
import { requirePermission } from "../permissions/resolve";
import type { PermissionLevel } from "../permissions/types";
import { type WorkspaceContext, requireWorkspaceContext } from "../tenancy/context";

export async function requirePageContext(
  pageId: string,
  required: PermissionLevel,
): Promise<WorkspaceContext & { level: PermissionLevel; workspaceId: string }> {
  const { user } = await requireAuthContext();
  const level = await requirePermission(user, pageId, required);
  const workspaceId = await workspaceOfPage(pageId);
  if (!workspaceId) throw notFound("Page not found");
  const ctx = await requireWorkspaceContext({ workspaceId });
  return { ...ctx, level, workspaceId };
}
