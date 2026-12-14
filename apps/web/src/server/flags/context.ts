import type { FlagContext } from "@/lib/flags";
import { localCached } from "../cache/local";
import { first } from "../db/client";

const DEFAULT_PLAN = "free";

/**
 * The plan a workspace is on (`workspace.plan_id`), cached briefly. Before plans exist in the
 * database, or for a workspace without one, it is "free".
 */
export async function workspacePlanId(workspaceId: string): Promise<string> {
  return localCached(`wsplan:${workspaceId}`, 30_000, async () => {
    try {
      const row = await first<{ plan_id: string | null }>(
        "SELECT plan_id FROM workspace WHERE id = ?",
        [workspaceId],
      );
      return row?.plan_id || DEFAULT_PLAN;
    } catch {
      return DEFAULT_PLAN;
    }
  });
}

/** A flag context for a person in a workspace, with the workspace's plan filled in. */
export async function flagContext(input: {
  userId?: string | null;
  workspaceId?: string | null;
}): Promise<FlagContext> {
  return {
    userId: input.userId ?? null,
    workspaceId: input.workspaceId ?? null,
    planId: input.workspaceId ? await workspacePlanId(input.workspaceId) : null,
  };
}
