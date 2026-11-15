import { notFound } from "@/lib/errors";
import { canEditAgent, getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { effectiveRunStatus } from "@/server/ai/run-live";
import { type RouteContext, json, route } from "@/server/api/handler";
import { all, first } from "@/server/db/client";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** One run and the conversation it left behind: what it was asked, which steps it took, what it said. */
export const GET = route(
  async (_request, { params }: RouteContext<{ agentId: string; runId: string }>) => {
    const { agentId, runId } = await params;
    const ctx = await requireWorkspaceContext();
    await requireAi(ctx, "customAgents");
    const agent = await getAgentFor(ctx, agentId);
    const run = await first<{
      id: string;
      thread_id: string | null;
      user_id: string | null;
      status: string;
      error: string | null;
      trigger: string;
      started_at: string;
    }>(
      "SELECT id, thread_id, user_id, status, error, trigger, started_at FROM ai_runs WHERE id = ? AND agent_id = ? AND workspace_id = ?",
      [runId, agent.id, ctx.workspace.id],
    );
    if (!run || (!canEditAgent(agent, ctx) && run.user_id !== ctx.user.id))
      throw notFound("Run not found");
    const messages = run.thread_id
      ? await all<{ id: string; role: string; parts_json: string; created_at: string }>(
          "SELECT id, role, parts_json, created_at FROM ai_messages WHERE thread_id = ? AND workspace_id = ? ORDER BY id LIMIT 40",
          [run.thread_id, ctx.workspace.id],
        )
      : [];
    return json({
      run: {
        id: run.id,
        ...effectiveRunStatus(run),
        trigger: run.trigger,
        startedAt: run.started_at,
      },
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: (() => {
          try {
            return JSON.parse(m.parts_json);
          } catch {
            return [];
          }
        })(),
        createdAt: m.created_at,
      })),
    });
  },
);
