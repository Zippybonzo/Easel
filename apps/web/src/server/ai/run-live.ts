import { all, first } from "../db/client";
import { agentRunStub } from "../durable-objects/client";

/**
 * Whether a conversation has a reply being written right now, asked as cheaply as possible.
 *
 * A conversation's live run is held by its `AgentRun` Durable Object, but most of the time
 * nothing is running, and asking the object wakes it (a request, and a moment of billed
 * duration) just to hear "no". Every run writes its `ai_runs` row as `running` when it starts and
 * closes it when it ends, so D1 answers the common case. Only when D1 says a run is going does
 * the object get asked: an object evicted mid-run (a deploy) leaves its row saying `running`,
 * and the object, which knows it isn't, has the final word.
 */

/** Longer than any run is allowed to go on for; older `running` rows are runs that died. */
const RUN_WINDOW_MS = 30 * 60_000;

/** True when D1 has a run on this thread that started recently and hasn't finished. */
export async function threadRunRecorded(workspaceId: string, threadId: string): Promise<boolean> {
  const since = new Date(Date.now() - RUN_WINDOW_MS).toISOString();
  const row = await first<{ n: number }>(
    `SELECT 1 AS n FROM ai_runs
      WHERE workspace_id = ? AND started_at >= ? AND thread_id = ? AND status = 'running'
      LIMIT 1`,
    [workspaceId, since, threadId],
  );
  return !!row;
}

/**
 * Agents a reply in this conversation started without waiting (`start_agent_task`) that are
 * still at work, by name: their answers come back here, so the conversation is worth watching.
 * D1 alone; nothing is woken to ask.
 */
export async function threadAgentsOut(workspaceId: string, threadId: string): Promise<string[]> {
  const since = new Date(Date.now() - RUN_WINDOW_MS).toISOString();
  const rows = await all<{ name: string | null }>(
    `SELECT DISTINCT a.name AS name FROM ai_runs c
       JOIN ai_runs p ON p.id = c.parent_run_id
       LEFT JOIN ai_agents a ON a.id = c.agent_id
      WHERE p.workspace_id = ? AND p.thread_id = ? AND c.status = 'running'
        AND c.trigger = 'subagent' AND c.started_at >= ?
      LIMIT 5`,
    [workspaceId, threadId, since],
  ).catch(() => []);
  return rows.map((r) => r.name ?? "An agent");
}

/**
 * Whether the conversation is answering now. D1 first; the Durable Object only to confirm a
 * run D1 knows about. Without the binding (unit tests, `next dev`), D1's answer stands.
 */
export async function threadRunLive(workspaceId: string, threadId: string): Promise<boolean> {
  if (!(await threadRunRecorded(workspaceId, threadId))) return false;
  const stub = agentRunStub(threadId);
  if (!stub) return true;
  try {
    const status = (await (await stub.fetch("https://do/status")).json()) as {
      running?: boolean;
    };
    return !!status.running;
  } catch {
    return true;
  }
}

/**
 * A run as people should see it. A run that is killed outright (a deploy, a platform limit)
 * never reaches the end of its loop, so its row keeps saying `running`; past the longest a run
 * can last, it is shown as what it is: stopped before it finished.
 */
export function effectiveRunStatus(run: {
  status: string;
  started_at: string;
  error: string | null;
}): {
  status: string;
  error: string | null;
} {
  if (run.status !== "running" || Date.parse(run.started_at) > Date.now() - RUN_WINDOW_MS)
    return { status: run.status, error: run.error };
  return {
    status: "error",
    error:
      "It stopped before it finished, so it couldn’t record how it ended. Anything it changed before then is in the activity log.",
  };
}
