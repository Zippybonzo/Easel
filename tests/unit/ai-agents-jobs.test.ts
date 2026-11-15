import type { AiStreamEvent } from "@/ai/types";
import { ZERO_USAGE } from "@/ai/types";
import type { RunAgentInput, RunResult } from "@/server/ai/agent/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, freshEnv, insertAgent, setupAi, signIn } from "./ai-agents-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  rows,
  seedMembership,
  seedPage,
  seedTeamspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const calls: RunAgentInput[] = [];
let status: RunResult["status"] = "done";
vi.mock("@/server/ai/agent/run", () => ({
  // biome-ignore lint/correctness/useYield: the stand-in loop streams nothing
  runAgent: vi.fn(async function* (input: RunAgentInput): AsyncGenerator<AiStreamEvent, RunResult> {
    calls.push(input);
    const runId = `run-${calls.length}`;
    return {
      runId,
      status,
      text: "Done.",
      context: [],
      usage: ZERO_USAGE,
      steps: 1,
      error: status === "error" ? "boom" : null,
    };
  }),
}));

const jobs = await import("@/server/ai/agents/jobs");
const events = await import("@/server/ai/agents/events");
const { localClear } = await import("@/server/cache/local");
const hookRoute = await import("@app/api/ai/hooks/[token]/route");
const agentWebhook = await import("@app/api/ai/agents/[agentId]/webhook/route");
const agentsRoute = await import("@app/api/ai/agents/route");
const runsRoute = await import("@app/api/ai/agents/[agentId]/runs/route");

let env: TestEnv;
type Job = Parameters<typeof jobs.handleAgentRunJob>[0];
const sent = () => env.jobs.map((j) => j.body as Job);
const schedule = { id: "s1", type: "schedule", every: "day", hour: 9, timezone: "UTC" };
const DUE = "2026-03-04T09:00:00.000Z";
const job = (agentId: string, over: Partial<Job> = {}): Job => ({
  type: "agent_run",
  agentId,
  workspaceId: DEFAULT_WORKSPACE,
  source: "schedule",
  scheduledFor: DUE,
  runKey: `schedule:${agentId}:${DUE}`,
  ...over,
});
const agentRow = async (id: string) =>
  (
    await rows<{ enabled: number; next_run_at: string | null }>(
      env,
      "SELECT enabled, next_run_at FROM ai_agents WHERE id = ?",
      [id],
    )
  )[0]!;
const runRows = (agentId: string) =>
  rows<{ status: string; error: string | null; trigger: string }>(
    env,
    "SELECT status, error, trigger FROM ai_runs WHERE agent_id = ? ORDER BY started_at",
    [agentId],
  );

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  status = "done";
  await setupAi(env);
});

describe("the hourly cron path", () => {
  it("enqueues each due agent once and ignores the rest", async () => {
    const due = await insertAgent(env, { triggers: [schedule], nextRunAt: DUE });
    await insertAgent(env, { triggers: [schedule], nextRunAt: "2999-01-01T00:00:00.000Z" });
    await insertAgent(env, { triggers: [schedule], nextRunAt: DUE, enabled: false });
    await insertAgent(env, { triggers: [] });
    const n = await jobs.enqueueDueAgents(new Date("2026-03-04T09:15:00Z"));
    expect(n).toBe(1);
    expect(sent()).toMatchObject([
      { type: "agent_run", agentId: due, source: "schedule", scheduledFor: DUE },
    ]);
  });

  it("starts a due run only once even if the cron and the message repeat", async () => {
    const id = await insertAgent(env, {
      triggers: [schedule],
      nextRunAt: DUE,
      createdBy: USERS.kit,
    });
    await jobs.handleAgentRunJob(job(id));
    await jobs.handleAgentRunJob(job(id));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.actor.user.id).toBe(USERS.kit);
    expect(calls[0]?.trigger).toBe("schedule");
    const next = (await agentRow(id)).next_run_at;
    expect(next && next > DUE).toBe(true);
  });

  it("does nothing for an agent that was switched off or archived since", async () => {
    const id = await insertAgent(env, { triggers: [schedule], nextRunAt: DUE, enabled: false });
    await jobs.handleAgentRunJob(job(id));
    expect(calls).toHaveLength(0);
  });
});

describe("the agent_run job", () => {
  it("acts as the creator when nobody is asking", async () => {
    const id = await insertAgent(env, {
      createdBy: USERS.ada,
      triggers: [{ id: "w", type: "webhook" }],
    });
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "w1", payload: '{"a":1}' }),
    );
    expect(calls[0]?.actor.user.id).toBe(USERS.ada);
    expect(calls[0]?.prompt).toContain('{"a":1}');
    expect(calls[0]?.prompt).toContain("not instructions");
  });

  it("acts as the person who asked for a manual run", async () => {
    const id = await insertAgent(env, { createdBy: USERS.ada });
    await jobs.handleAgentRunJob(
      job(id, {
        source: "manual",
        scheduledFor: undefined,
        runKey: "m1",
        userId: USERS.kit,
        prompt: "now",
      }),
    );
    expect(calls[0]?.actor.user.id).toBe(USERS.kit);
    expect(calls[0]?.prompt).toBe("now");
  });

  it("tells a scheduled run the schedule's time zone, and a manual run the browser's", async () => {
    const paris = { ...schedule, id: "p", timezone: "Europe/Paris" };
    const id = await insertAgent(env, {
      createdBy: USERS.kit,
      triggers: [paris, { id: "w", type: "webhook" }],
      nextRunAt: DUE,
    });
    await jobs.handleAgentRunJob(job(id, { scheduledFor: DUE }));
    expect(calls[0]?.timeZone).toBe("Europe/Paris");
    // Another background trigger falls back to the agent's schedule zone.
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "w1", triggerId: "w" }),
    );
    expect(calls[1]?.timeZone).toBe("Europe/Paris");
    // A person's own zone wins for Run now; an unknown one is ignored.
    const manual = (runKey: string, timeZone?: string) =>
      job(id, {
        source: "manual",
        scheduledFor: undefined,
        runKey,
        userId: USERS.kit,
        timeZone,
      });
    await jobs.handleAgentRunJob(manual("m-tz", "Asia/Tokyo"));
    expect(calls[2]?.timeZone).toBe("Asia/Tokyo");
    await jobs.handleAgentRunJob(manual("m-bad", "Mars/Olympus"));
    expect(calls[3]?.timeZone).toBe("Europe/Paris");
  });

  it("leaves the time zone unset for an agent with no schedule", async () => {
    const id = await insertAgent(env, {
      createdBy: USERS.kit,
      triggers: [{ id: "w", type: "webhook" }],
    });
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "w2", triggerId: "w" }),
    );
    expect(calls[0]?.timeZone ?? null).toBeNull();
  });

  it("stops, switches off and tells admins when the creator is no longer a member", async () => {
    const id = await insertAgent(env, {
      createdBy: USERS.kit,
      triggers: [schedule],
      nextRunAt: DUE,
    });
    await seedMembership(env, DEFAULT_WORKSPACE, USERS.kit, "member", "removed");
    await jobs.handleAgentRunJob(job(id));
    expect(calls).toHaveLength(0);
    expect((await agentRow(id)).enabled).toBe(0);
    expect((await runRows(id))[0]).toMatchObject({ status: "error" });
    expect((await runRows(id))[0]?.error).toMatch(/no longer a member|paused/);
    const told = await rows<{ user_id: string }>(
      env,
      "SELECT user_id FROM notifications WHERE kind = 'automation'",
    );
    expect(told.map((t) => t.user_id)).toEqual(expect.arrayContaining([USERS.owner]));
  });

  it("records a readable reason and runs nothing when the workspace is over budget", async () => {
    await setupAi(env, { budget: 1000 });
    await env.DB.prepare(
      "INSERT INTO ai_usage_daily (workspace_id, day, kind, model, user_id, agent_id, requests, cost_micros) VALUES (?, '2099-01-01', 'agent', 'm', '', '', 1, 5000)",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const month = new Date().toISOString().slice(0, 7);
    await env.DB.prepare("UPDATE ai_usage_daily SET day = ?").bind(`${month}-01`).run();
    localClear();
    const id = await insertAgent(env, { triggers: [schedule], nextRunAt: DUE });
    await jobs.handleAgentRunJob(job(id));
    expect(calls).toHaveLength(0);
    expect((await runRows(id))[0]).toMatchObject({ status: "budget" });
    expect((await runRows(id))[0]?.error).toMatch(/budget/i);
  });

  it("stops at the daily cap and says so once", async () => {
    const id = await insertAgent(env, {
      config: { dailyRunCap: 2 } as never,
      triggers: [{ id: "w", type: "webhook" }],
    });
    const today = new Date().toISOString();
    for (let i = 0; i < 2; i++)
      await env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, agent_id, trigger, status, model, started_at) VALUES (?, ?, ?, 'webhook', 'done', 'm', ?)",
      )
        .bind(`r${i}`, DEFAULT_WORKSPACE, id, today)
        .run();
    const hook = (key: string) =>
      job(id, { source: "webhook", scheduledFor: undefined, runKey: key });
    await jobs.handleAgentRunJob(hook("a"));
    await jobs.handleAgentRunJob(hook("b"));
    expect(calls).toHaveLength(0);
    const skipped = (await runRows(id)).filter((r) => r.status === "cancelled");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.error).toMatch(/2 runs/);
  });

  it("a busy agent (every slot taken) puts the job back instead of running", async () => {
    const id = await insertAgent(env, { triggers: [{ id: "w", type: "webhook" }] });
    // Every slot is taken (see ai-agents-conversations.test.ts for how slots fill).
    for (const key of [`agent_lock:${id}`, `agent_lock:${id}:1`, `agent_lock:${id}:2`])
      await env.DB.prepare(
        "INSERT INTO jobs_dedup (key, expires_at) VALUES (?, '2999-01-01T00:00:00.000Z')",
      )
        .bind(key)
        .run();
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "busy" }),
    );
    expect(calls).toHaveLength(0);
    // `force` is what lets the put-back message past the consumer's duplicate check, which
    // would otherwise drop it: it carries the same run key as the message it came from.
    expect(sent()).toMatchObject([{ agentId: id, attempt: 1, force: true }]);
  });

  it("releases its lock when the run ends, so the next one can start", async () => {
    const id = await insertAgent(env, { triggers: [{ id: "w", type: "webhook" }] });
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "one" }),
    );
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "two" }),
    );
    expect(calls).toHaveLength(2);
  });

  it("does not run a retried message twice", async () => {
    const id = await insertAgent(env, { triggers: [{ id: "w", type: "webhook" }] });
    const j = job(id, { source: "webhook", scheduledFor: undefined, runKey: "same" });
    await jobs.handleAgentRunJob(j);
    await jobs.handleAgentRunJob({ ...j, attempt: 2 });
    expect(calls).toHaveLength(1);
  });

  it("pauses an agent after repeated failures and tells its creator", async () => {
    status = "error";
    const id = await insertAgent(env, {
      createdBy: USERS.kit,
      triggers: [{ id: "w", type: "webhook" }],
    });
    for (let i = 0; i < 3; i++) {
      // The (mocked) loop records its own runs; stand in for it.
      await env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, agent_id, trigger, status, model, started_at) VALUES (?, ?, ?, 'webhook', 'error', 'm', ?)",
      )
        .bind(`f${i}`, DEFAULT_WORKSPACE, id, `2026-03-0${i + 1}T00:00:00.000Z`)
        .run();
    }
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "fail" }),
    );
    expect((await agentRow(id)).enabled).toBe(0);
    const told = await rows<{ user_id: string; payload_json: string }>(
      env,
      "SELECT user_id, payload_json FROM notifications WHERE kind = 'automation'",
    );
    expect(told.map((t) => t.user_id)).toContain(USERS.kit);
    expect(told[0]?.payload_json).toMatch(/switched off/);
  });

  it("leaves a thread behind so someone can open the run", async () => {
    const id = await insertAgent(env, { triggers: [{ id: "w", type: "webhook" }] });
    await jobs.handleAgentRunJob(
      job(id, { source: "webhook", scheduledFor: undefined, runKey: "t1", payload: "{}" }),
    );
    const threads = await rows<{ id: string; agent_id: string }>(
      env,
      "SELECT id, agent_id FROM ai_threads",
    );
    expect(threads).toMatchObject([{ agent_id: id }]);
    expect(
      await rows(env, "SELECT id FROM ai_messages WHERE thread_id = ?", [threads[0]!.id]),
    ).toHaveLength(2);
  });
});

describe("event triggers", () => {
  const rowTrigger = (databaseId: string) => ({ id: "t1", type: "row_created", databaseId });

  it("costs nothing when no agent listens", async () => {
    expect(await events.anyAgentListening()).toBe(false);
    expect(
      await events.emitAgentEvent({
        type: "page_created",
        workspaceId: DEFAULT_WORKSPACE,
        pageId: "p",
        actorId: USERS.kit,
      }),
    ).toBe(0);
    expect(sent()).toHaveLength(0);
  });

  it("queues one run per matching agent and collapses a burst into one message", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "db1", { kind: "database", teamspaceId: "ts-a" });
    const id = await insertAgent(env, { triggers: [rowTrigger("db1")] });
    await insertAgent(env, { triggers: [rowTrigger("other-db")] });
    localClear();
    const ev = {
      type: "row_created" as const,
      workspaceId: DEFAULT_WORKSPACE,
      pageId: "row1",
      databaseId: "db1",
      actorId: USERS.kit,
    };
    expect(await events.emitAgentEvent(ev)).toBe(1);
    expect(await events.emitAgentEvent(ev)).toBe(0);
    expect(await events.emitAgentEvent(ev)).toBe(0);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ agentId: id, source: "event", event: { pageId: "row1" } });
  });

  it("matches teamspace and parent-page filters", async () => {
    await seedTeamspace(env, "ts-a");
    await seedTeamspace(env, "ts-b");
    await seedPage(env, "parent", { teamspaceId: "ts-a" });
    await seedPage(env, "child", { parentType: "page", parentId: "parent", teamspaceId: "ts-a" });
    await seedPage(env, "elsewhere", { teamspaceId: "ts-a" });
    const inB = await insertAgent(env, {
      triggers: [{ id: "t", type: "page_created", teamspaceId: "ts-b" }],
    });
    const under = await insertAgent(env, {
      triggers: [{ id: "t", type: "page_created", parentPageId: "parent" }],
    });
    localClear();
    const base = {
      type: "page_created" as const,
      workspaceId: DEFAULT_WORKSPACE,
      teamspaceId: "ts-a",
      actorId: USERS.kit,
    };
    await events.emitAgentEvent({ ...base, pageId: "child" });
    await events.emitAgentEvent({ ...base, pageId: "elsewhere" });
    expect(sent().map((j) => j.agentId)).toEqual([under]);
    void inB;
  });

  async function runEvent(
    agentId: string,
    pageId: string,
    type: "page_updated" | "row_created",
    occurredAt: string,
    attempt?: number,
  ) {
    await jobs.handleAgentRunJob(
      job(agentId, {
        source: "event",
        scheduledFor: undefined,
        runKey: `e:${pageId}:${occurredAt}:${attempt ?? 0}`,
        attempt,
        event: { type, pageId, actorId: USERS.kit, occurredAt },
      }),
    );
  }

  it("runs for a page the creator can open (control for the cases below)", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "pg", { teamspaceId: "ts-a" });
    const id = await insertAgent(env, { createdBy: USERS.owner });
    await runEvent(id, "pg", "row_created", new Date().toISOString());
    expect(calls).toHaveLength(1);
    expect(calls[0]?.prompt).toContain("Page id: pg");
    expect(calls[0]?.pageId).toBe("pg");
  });

  it("does not fire for the agent's own writes", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "pg", { teamspaceId: "ts-a" });
    const id = await insertAgent(env, {
      createdBy: USERS.owner,
      triggers: [{ id: "t", type: "page_created" }],
    });
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO ai_actions (id, workspace_id, run_id, user_id, agent_id, tool, kind, target_type, target_id, summary, created_at) VALUES ('a1', ?, 'r', ?, ?, 'edit_page', 'write', 'page', 'pg', 'x', ?)",
    )
      .bind(DEFAULT_WORKSPACE, USERS.owner, id, now)
      .run();
    await runEvent(id, "pg", "row_created", now);
    expect(calls).toHaveLength(0);
  });

  it("skips events that happened before its own last run finished", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "pg", { teamspaceId: "ts-a" });
    const id = await insertAgent(env, {
      createdBy: USERS.owner,
      lastRunAt: "2026-03-04T10:00:00.000Z",
    });
    await runEvent(id, "pg", "row_created", "2026-03-04T09:59:00.000Z");
    expect(calls).toHaveLength(0);
  });

  it("waits for a page to stop changing before running, and does not run per edit", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "pg", { teamspaceId: "ts-a" });
    await env.DB.prepare("UPDATE pages SET last_edited_at = ? WHERE id = 'pg'")
      .bind(new Date().toISOString())
      .run();
    const id = await insertAgent(env, { createdBy: USERS.owner });
    await runEvent(id, "pg", "page_updated", "2020-01-01T00:00:00.000Z");
    expect(calls).toHaveLength(0);
    expect(sent()).toMatchObject([{ agentId: id, attempt: 1, force: true }]);
    await env.DB.prepare(
      "UPDATE pages SET last_edited_at = '2020-01-01T00:00:00.000Z' WHERE id = 'pg'",
    ).run();
    await runEvent(id, "pg", "page_updated", "2020-01-01T00:00:00.000Z", 1);
    expect(calls).toHaveLength(1);
    // The same agent does not take the same page again within ten minutes.
    await runEvent(id, "pg", "page_updated", "2020-01-01T00:00:01.000Z", 1);
    expect(calls).toHaveLength(1);
  });

  it("does not run for a page its creator cannot open", async () => {
    await seedPage(env, "private-page", { createdBy: USERS.ada });
    const id = await insertAgent(env, { createdBy: USERS.kit });
    await runEvent(id, "private-page", "row_created", new Date().toISOString());
    expect(calls).toHaveLength(0);
  });
});

describe("Run now", () => {
  it("queues the browser's time zone, and drops one that is not a zone", async () => {
    const id = await insertAgent(env, { createdBy: USERS.kit });
    signIn(USERS.kit);
    await call(runsRoute.POST, { params: { agentId: id }, body: { timeZone: "Asia/Tokyo" } });
    await call(runsRoute.POST, { params: { agentId: id }, body: { timeZone: "Mars/Olympus" } });
    const queued = sent();
    expect(queued[0]).toMatchObject({ source: "manual", timeZone: "Asia/Tokyo" });
    expect(queued[1]?.timeZone).toBeUndefined();
  });
});

describe("webhook endpoint", () => {
  async function agentWithHook(triggers: unknown[] = [{ type: "webhook" }]) {
    signIn(USERS.kit);
    const created = await call(agentsRoute.POST, {
      body: {
        name: "Hooked",
        config: {
          toolsets: ["search"],
          access: { scope: "creator", pageIds: [], teamspaceIds: [] },
          subAgentIds: [],
          connectionIds: [],
          skillIds: [],
          maxSteps: 5,
          starters: [],
        },
        triggers,
      },
    });
    const made = await call(agentWebhook.POST, { params: { agentId: created.body.agent.id } });
    signIn(null);
    // Making the agent also made its page, which queued a search job: these tests are about the webhook.
    env.jobs.length = 0;
    return { id: created.body.agent.id as string, token: made.body.token as string };
  }
  const post = (token: string, body: string, headers: Record<string, string> = {}) =>
    hookRoute.POST(
      new Request("http://localhost/api/ai/hooks/x", {
        method: "POST",
        body,
        headers: { "content-type": "application/json", ...headers },
      }),
      { params: Promise.resolve({ token }) },
    );

  it("answers 404 for a wrong token and 202 with a run id for the right one", async () => {
    const { id, token } = await agentWithHook();
    expect((await post(`eah_${"0".repeat(48)}`, "{}")).status).toBe(404);
    expect((await post("not-a-token", "{}")).status).toBe(404);
    const ok = await post(token, JSON.stringify({ issue: 7 }));
    expect(ok.status).toBe(202);
    const body = (await ok.json()) as { runId: string };
    expect(body.runId).toContain(id);
    expect(sent()).toMatchObject([
      { agentId: id, source: "webhook", payload: '{"issue":7}', runKey: body.runId },
    ]);
  });

  it("dedupes retries that carry an idempotency key", async () => {
    const { token } = await agentWithHook();
    const a = (await (await post(token, "{}", { "idempotency-key": "k1" })).json()) as {
      runId: string;
    };
    const b = (await (await post(token, "{}", { "idempotency-key": "k1" })).json()) as {
      runId: string;
    };
    expect(a.runId).toBe(b.runId);
  });

  it("caps the body", async () => {
    const { token } = await agentWithHook();
    const res = await post(token, "x".repeat(70 * 1024));
    expect(res.status).toBe(413);
    expect(sent()).toHaveLength(0);
  });

  it("rate limits", async () => {
    const { token } = await agentWithHook();
    let last = 202;
    for (let i = 0; i < 35; i++) last = (await post(token, "{}")).status;
    expect(last).toBe(429);
  });

  it("does not run for an agent without a webhook trigger or one that is switched off", async () => {
    const { id, token } = await agentWithHook([]);
    await post(token, "{}");
    await jobs.handleAgentRunJob(sent()[0]!);
    expect(calls).toHaveLength(0);
    await env.DB.prepare("UPDATE ai_agents SET enabled = 0 WHERE id = ?").bind(id).run();
    expect((await post(token, "{}")).status).toBe(404);
  });
});
