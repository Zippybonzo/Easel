import { forbidden } from "@/lib/errors";
import type { WorkspaceRole } from "../db/schema";
import { requireWorkspaceContext } from "../tenancy/context";
import type { MailCtx } from "./store";

/** The signed-in member as Mail sees them. Guests have no mailbox here. */
export async function requireMail(
  options: { workspaceId?: string | null } = {},
): Promise<
  MailCtx & { role: WorkspaceRole; ws: Awaited<ReturnType<typeof requireWorkspaceContext>> }
> {
  const ws = await requireWorkspaceContext(options);
  if (ws.role === "guest") throw forbidden("Mail isn’t available to guests");
  return { workspaceId: ws.workspace.id, userId: ws.user.id, role: ws.role, ws };
}
