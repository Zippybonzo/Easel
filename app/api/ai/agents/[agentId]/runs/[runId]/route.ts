import { notFound } from "@/lib/errors";
import { canEditAgent, getAgentFor } from "@/server/ai/agents/store";
import { requireAi } from "@/server/ai/config";
import { effectiveRunStatus } from "@/server/ai/run-live";
import { type RouteContext, json, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type MessageRow = { id: string; role: string; parts_json: string; created_at: string };

/**
 * One run and its part of the conversation: what it was asked, which steps it took, what it
 * said. A conversation holds many runs (every turn of a chat, every firing of an agent with a
 * continuing thread), so the run's own messages are picked out: its reply by `run_id`, and the
 * question just before it. A run still going has no `run_id` on its reply yet; its reply so far
 * is the one written after its question.
 */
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
    const status = effectiveRunStatus(run);
    const messages = run.thread_id
      ? await runMessages(ctx.workspace.id, run.thread_id, run.id, run.started_at, status.status)
      : [];
    const thread = run.thread_id
      ? await first<{ user_id: string }>(
          "SELECT user_id FROM ai_threads WHERE id = ? AND workspace_id = ?",
          [run.thread_id, ctx.workspace.id],
        )
      : null;
    return json({
      run: {
        id: run.id,
        ...status,
        trigger: run.trigger,
        startedAt: run.started_at,
      },
      // Only the person it belongs to can open the conversation itself.
      thread:
        thread && run.thread_id
          ? { id: run.thread_id, mine: thread.user_id === ctx.user.id }
          : null,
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

/** How far before a run's start its question may have been written (queued, then picked up). */
const QUESTION_LEAD_MS = 60_000;

async function runMessages(
  workspaceId: string,
  threadId: string,
  runId: string,
  startedAt: string,
  status: string,
): Promise<MessageRow[]> {
  const started = Date.parse(startedAt);
  const earliest = new Date(started - QUESTION_LEAD_MS).toISOString();
  let reply = await first<MessageRow>(
    `SELECT id, role, parts_json, created_at FROM ai_messages
      WHERE thread_id = ? AND workspace_id = ? AND run_id = ? AND role = 'assistant'
      ORDER BY id LIMIT 1`,
    [threadId, workspaceId, runId],
  );
  // The question: the person's message just before the reply, or, with no reply yet, the last
  // one written by the time the run started. Never one from an earlier run: it must be recent.
  const question = await first<MessageRow>(
    `SELECT id, role, parts_json, created_at FROM ai_messages
      WHERE thread_id = ? AND workspace_id = ? AND role = 'user' AND created_at >= ?
        AND ${reply ? "id < ?" : "created_at <= ?"}
      ORDER BY id DESC LIMIT 1`,
    [threadId, workspaceId, earliest, reply ? reply.id : new Date(started + 5_000).toISOString()],
  );
  if (!reply && question && status === "running")
    reply = await first<MessageRow>(
      `SELECT id, role, parts_json, created_at FROM ai_messages
        WHERE thread_id = ? AND workspace_id = ? AND role = 'assistant' AND run_id IS NULL AND id > ?
        ORDER BY id LIMIT 1`,
      [threadId, workspaceId, question.id],
    );
  return [question, reply].filter((m): m is MessageRow => !!m);
}
