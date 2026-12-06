import { forbidden } from "@/lib/errors";
import { sessionUserById } from "../../files";
import { getMembership, getWorkspaceById, isUsable } from "../../tenancy/workspaces";
import type { AgentActor, AgentScope } from "../agent/types";
import { type AgentRow, normaliseConfig } from "./store";

/**
 * Who an agent run acts as. This is the main security decision of custom agents:
 *
 *  - A person asking (chat, an embedded agent, "Run now", a sub-agent call from their chat) →
 *    the agent acts AS THAT PERSON. It sees and changes only what they could, whatever its
 *    creator could reach. It can never show someone a page they cannot open.
 *  - Nobody asking (schedule, page or row event, comment mention, webhook) → the agent acts AS
 *    ITS CREATOR, with their current access. If the creator has left the workspace (or been
 *    paused or banned) the agent does not run: it is switched off and its owners are told.
 *
 * In both cases the agent's own scope narrows the actor further. Nothing an agent reads (page
 * text, a webhook body, a tool result) can change who it acts as or widen its scope.
 */

export type ActorLookup =
  | { ok: true; actor: AgentActor }
  | { ok: false; reason: "left" | "paused" | "banned" | "workspace" };

/** The person as an actor in this workspace, if they are an active member right now. */
export async function lookupActor(workspaceId: string, userId: string): Promise<ActorLookup> {
  const ws = await getWorkspaceById(workspaceId);
  if (!ws || !isUsable(ws)) return { ok: false, reason: "workspace" };
  const membership = await getMembership(workspaceId, userId);
  if (!membership) return { ok: false, reason: "left" };
  if (membership.status !== "active") return { ok: false, reason: "paused" };
  const user = await sessionUserById(userId);
  if (!user) return { ok: false, reason: "banned" };
  return { ok: true, actor: { user, role: membership.role } };
}

export const ACTOR_REASON: Record<Exclude<ActorLookup, { ok: true }>["reason"], string> = {
  left: "its creator is no longer a member of this workspace",
  paused: "its creator’s access to this workspace is paused",
  banned: "its creator’s account is no longer active",
  workspace: "this workspace is unavailable",
};

/** The further limit an agent's own settings put on whoever runs it. Null is no extra limit. */
export function scopeOf(row: Pick<AgentRow, "configJson">): AgentScope | null {
  const { access } = normaliseConfig(row.configJson);
  if (access.scope !== "selected") return null;
  return { pageIds: [...access.pageIds], teamspaceIds: [...access.teamspaceIds] };
}

/**
 * The scope of a sub-agent run: never wider than its caller's. With two limits, only what both
 * name outright is kept (a page that is merely somewhere under the caller's pages is not
 * assumed to be inside them). Returns "none" when nothing is left.
 */
export function narrowScope(
  parent: AgentScope | null,
  own: AgentScope | null,
): AgentScope | null | "none" {
  if (!parent) return own;
  if (!own) return parent;
  const pageIds = own.pageIds.filter((id) => parent.pageIds.includes(id));
  const teamspaceIds = own.teamspaceIds.filter((id) => parent.teamspaceIds.includes(id));
  return pageIds.length || teamspaceIds.length ? { pageIds, teamspaceIds } : "none";
}

/** A person may run a workspace agent; a private one only its creator. */
export function assertMayRun(
  row: Pick<AgentRow, "visibility" | "createdBy"> & {
    enabled: boolean | number;
    archived: boolean | number;
  },
  actor: AgentActor,
  options: { draft?: boolean } = {},
): void {
  if (row.archived) throw forbidden("This agent has been archived");
  if (row.visibility === "private" && row.createdBy !== actor.user.id)
    throw forbidden("This agent is private to its creator");
  if (!options.draft && !row.enabled) throw forbidden("This agent is switched off");
}
