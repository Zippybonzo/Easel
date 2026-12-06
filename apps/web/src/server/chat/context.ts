import { forbidden } from "@/lib/errors";
import { requireWorkspaceContext } from "../tenancy/context";
import type { ChatCtx } from "./access";

/**
 * The chat context for an API request. Kept apart from `access.ts`, which the Worker's socket
 * route also loads outside Next (and so can't import `next/headers`).
 */
export async function requireChat(options: { workspaceId?: string | null } = {}): Promise<ChatCtx> {
  const ws = await requireWorkspaceContext({ workspaceId: options.workspaceId });
  if (ws.role === "guest") throw forbidden("Easel Chat isn’t available to guests");
  if (ws.workspace.settingsJson.chatEnabled === false)
    throw forbidden("Easel Chat is turned off in this workspace");
  return { user: ws.user, workspaceId: ws.workspace.id, role: ws.role };
}
