import { and, eq } from "drizzle-orm";
import { db } from "../../db/client";
import { aiAgents, keepsOneConversation } from "../../db/schema";
import { continuingThreadId } from "../threads";
import { normaliseConfig } from "./store";

/**
 * Whether an agent keeps one continuing conversation per person (`conversation: "continuous"`),
 * and which one it is. Chat entry points ask this before starting a conversation, so the panel,
 * the hub, an embedded agent and an @mention in a page all pick the thread up where it was left.
 */

export async function isContinuous(workspaceId: string, agentId: string): Promise<boolean> {
  const row = await db().query.aiAgents.findFirst({
    where: and(eq(aiAgents.id, agentId), eq(aiAgents.workspaceId, workspaceId)),
    columns: { configJson: true },
  });
  return !!row && keepsOneConversation(normaliseConfig(row.configJson));
}

/** The person's continuing thread with this agent, or null (not continuous, or not started yet). */
export async function resumableThreadId(
  workspaceId: string,
  userId: string,
  agentId: string,
): Promise<string | null> {
  if (!(await isContinuous(workspaceId, agentId))) return null;
  return continuingThreadId(workspaceId, userId, agentId);
}
