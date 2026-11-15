import { EASEL_AGENT_ID, EASEL_AGENT_NAME, agentUsableBy } from "@/server/ai/agents/mentions";
import { normaliseConfig } from "@/server/ai/agents/store";
import { resolveAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { aiAgents } from "@/server/db/schema";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { and, eq } from "drizzle-orm";

/**
 * The agents this person can @-mention, for the comment box and the page editor’s @ menu: Easel
 * Agent when they have it, and the workspace’s custom agents they may use when those are on.
 * Guests get none. Nothing here is a permission by itself: a mention is checked again, as the
 * person, when it is sent.
 */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const ai = await resolveAi(ctx.workspace.id, ctx.role);
  const agents: { id: string; name: string; icon: string | null }[] = [];
  if (ai.reason !== null || ctx.role === "guest") return json({ agents });
  if (ai.features.agent) agents.push({ id: EASEL_AGENT_ID, name: EASEL_AGENT_NAME, icon: null });
  if (ai.features.customAgents) {
    const rows = await db()
      .select()
      .from(aiAgents)
      .where(
        and(
          eq(aiAgents.workspaceId, ctx.workspace.id),
          eq(aiAgents.enabled, 1),
          eq(aiAgents.archived, 0),
        ),
      )
      .limit(120);
    for (const row of rows)
      if (agentUsableBy(row, ctx.user.id) && normaliseConfig(row.configJson).mentionReply !== "off")
        agents.push({ id: row.id, name: row.name, icon: row.icon });
  }
  return json({ agents });
});
