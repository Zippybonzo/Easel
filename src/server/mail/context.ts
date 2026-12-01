import { forbidden } from "@/lib/errors";
import type { WorkspaceRole } from "../db/schema";
import { requireWorkspaceContext } from "../tenancy/context";
import { getMembership } from "../tenancy/workspaces";
import { ensureMailHome, mailHome } from "./home";
import type { MailCtx } from "./store";

export type MailContext = MailCtx & {
  role: WorkspaceRole;
  /** The workspace the request came from (where the member is looking). */
  ws: Awaited<ReturnType<typeof requireWorkspaceContext>>;
  /** Whether the member is in their mail's home workspace right now. */
  atHome: boolean;
};

/**
 * The signed-in member as Mail sees them. `workspaceId` is their mail's home workspace, not
 * necessarily the one they are in: mail follows the person. Guests have no mailbox.
 */
export async function requireMail(
  options: { workspaceId?: string | null; create?: boolean } = {},
): Promise<MailContext> {
  const ws = await requireWorkspaceContext({ workspaceId: options.workspaceId });
  if (ws.role === "guest") throw forbidden("Mail isn’t available to guests");
  // Glancing at Mail (the sidebar badge, a row page) must not set anyone up: only using it does.
  const home =
    options.create === false
      ? ((await mailHome(ws.user.id)) ?? {
          userId: ws.user.id,
          workspaceId: ws.workspace.id,
          databaseId: null,
          propsJson: null,
          manageAddresses: 0,
          createdAt: "",
          updatedAt: "",
        })
      : await ensureMailHome(ws.user.id, ws.workspace.id);
  // A home workspace the member has since left can't hold their mail: move it here.
  let homeId = home.workspaceId;
  if (homeId !== ws.workspace.id) {
    const membership = await getMembership(homeId, ws.user.id).catch(() => null);
    if ((!membership || membership.status !== "active") && options.create !== false) {
      const { moveMailHome } = await import("./database");
      homeId = await moveMailHome(ws.user.id, ws.workspace.id);
    }
  }
  return {
    workspaceId: homeId,
    userId: ws.user.id,
    role: ws.role,
    ws,
    atHome: homeId === ws.workspace.id,
  };
}
