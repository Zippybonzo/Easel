import { notFound } from "@/lib/errors";
import { requireAuthContext } from "../api/handler";
import { first } from "../db/client";
import { requirePermission } from "../permissions/resolve";
import type { PermissionLevel } from "../permissions/types";
import { type WorkspaceContext, requireWorkspaceContext } from "../tenancy/context";

export async function requirePageContext(
  pageId: string,
  required: PermissionLevel,
): Promise<WorkspaceContext & { level: PermissionLevel; workspaceId: string }> {
  const { user } = await requireAuthContext();
  const level = await requirePermission(user, pageId, required);
  const page = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id) throw notFound("Page not found");
  const ctx = await requireWorkspaceContext({ workspaceId: page.workspace_id });
  return { ...ctx, level, workspaceId: page.workspace_id };
}
