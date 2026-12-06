import { notFound, rateLimited } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { safeTimeZone } from "@/server/ai/agent/prompt";
import { assertMayRun } from "@/server/ai/agents/acting";
import { canEditAgent, getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { effectiveRunStatus } from "@/server/ai/run-live";
import { monthOf } from "@/server/ai/usage";
import { type RouteContext, json, parseBody, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { enqueue } from "@/server/queue/producer";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

type Params = RouteContext<{ agentId: string }>;

/**
 * An agent's runs, newest first, and what it has spent this month. Anyone who can change the
 * agent sees every run; anyone else sees only their own. A run another agent asked for counts
 * as this agent's own run (it has its own conversation); other nested runs don't.
 */
export const GET = route(async (_request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  const agent = await getAgentFor(ctx, agentId);
  const editor = canEditAgent(agent, ctx);
  const runs = await all<{
    id: string;
    thread_id: string | null;
    user_id: string | null;
    trigger: string;
    status: string;
    model: string;
    steps: number;
    cost_micros: number;
    summary: string | null;
    error: string | null;
    started_at: string;
    finished_at: string | null;
    name: string | null;
  }>(
    `SELECT r.id, r.thread_id, r.user_id, r.trigger, r.status, r.model, r.steps, r.cost_micros, r.summary, r.error,
            r.started_at, r.finished_at, COALESCE(u.global_name, u.username) AS name
       FROM ai_runs r LEFT JOIN users u ON u.id = r.user_id
      WHERE r.agent_id = ? AND r.workspace_id = ? AND (r.parent_run_id IS NULL OR r.trigger = 'subagent') ${editor ? "" : "AND r.user_id = ?"}
      ORDER BY r.started_at DESC LIMIT 50`,
    editor ? [agent.id, ctx.workspace.id] : [agent.id, ctx.workspace.id, ctx.user.id],
  );
  const month = editor
    ? await all<{ day: string; cost: number; requests: number }>(
        `SELECT day, SUM(cost_micros) AS cost, SUM(requests) AS requests FROM ai_usage_daily
          WHERE workspace_id = ? AND agent_id = ? AND day >= ? GROUP BY day ORDER BY day`,
        [ctx.workspace.id, agent.id, `${monthOf()}-01`],
      )
    : null;
  return json({
    runs: runs.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      trigger: r.trigger,
      ...effectiveRunStatus(r),
      model: r.model,
      steps: r.steps,
      costMicros: r.cost_micros,
      summary: r.summary,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      by: r.user_id ? { id: r.user_id, name: r.name } : null,
    })),
    month: month && {
      costMicros: month.reduce((n, d) => n + (d.cost ?? 0), 0),
      calls: month.reduce((n, d) => n + (d.requests ?? 0), 0),
      byDay: month.map((d) => ({ day: d.day, costMicros: d.cost ?? 0 })),
    },
  });
});

const runBody = z
  .object({
    prompt: z.string().trim().max(4000).optional(),
    /** The browser's IANA time zone; one that isn't recognised is ignored. */
    timeZone: z
      .string()
      .max(64)
      .optional()
      .transform((v) => safeTimeZone(v) ?? undefined),
  })
  .default({});

/** "Run now": queues one run that acts as the person who clicked. */
export const POST = route(async (request, { params }: Params) => {
  const { agentId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "customAgents");
  const input = await parseBody(request, runBody).catch(() => null);
  const agent = await getAgentFor(ctx, agentId);
  if (agent.archived) throw notFound("Agent not found");
  assertMayRun(agent, { user: ctx.user, role: ctx.role });
  if (!ai.features.customAgents) throw notFound("Agent not found");
  if (!(await rateLimit(`agent-manual:${ctx.user.id}`, 10, 60)).ok)
    throw rateLimited("Slow down a moment");
  const runKey = `manual:${agent.id}:${newId()}`;
  await enqueue({
    type: "agent_run",
    agentId: agent.id,
    workspaceId: ctx.workspace.id,
    source: "manual",
    runKey,
    userId: ctx.user.id,
    prompt: input?.prompt,
    timeZone: input?.timeZone,
  });
  return json({ queued: true, runKey }, { status: 202 });
});
