import type { AiStreamEvent } from "@/ai/types";
import { ZERO_USAGE } from "@/ai/types";
import type { RunAgentInput, RunResult, ToolContext } from "@/server/ai/agent/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, fakeUser, freshEnv, insertAgent, setupAi, signIn } from "./ai-agents-support";
import { DEFAULT_WORKSPACE, type TestEnv, call, rows } from "./support/harness";

/**
 * Every run of an agent leaves a conversation that can be read, and it can be read while the
 * run is still going: background runs (a schedule, a watch, a message) and an agent another
 * agent asked for help open theirs before they start. The run log shows each run's own part of
 * a conversation, not the conversation's first turn.
 */

vi.mock("next/headers", () => import("./support/next-headers"));
const calls: RunAgentInput[] = [];
let steps: AiStreamEvent[] = [];
let during: ((input: RunAgentInput) => Promise<void>) | null = null;
vi.mock("@/server/ai/agent/run", () => ({
  runAgent: vi.fn(async function* (input: RunAgentInput): AsyncGenerator<AiStreamEvent, RunResult> {
    calls.push(input);
    for (const step of steps) yield step;
    await during?.(input);
    return {
      runId: `run-${calls.length}`,
      status: "done",
      text: "All done.",
      context: [{ role: "assistant", content: "All done." }],
      usage: ZERO_USAGE,
      steps: 1,
      error: null,
    };
  }),
}));

const jobs = await import("@/server/ai/agents/jobs");
const { runThreadTiming } = await import("@/server/ai/agents/thread");
// Every event is saved at once here, rather than every couple of seconds.
runThreadTiming.progressMs = 0;
const { subAgentTools } = await import("@/server/ai/agents/run");
const { handleSubcallJob } = await import("@/server/ai/agents/subcall");
const { resolveAi } = await import("@/server/ai/config");
const runRoute = await import("@app/api/ai/agents/[agentId]/runs/[runId]/route");
const threadRoute = await import("@app/api/ai/threads/[threadId]/route");

let env: TestEnv;
const DUE = "2026-03-04T09:00:00.000Z";
const schedule = { id: "s1", type: "schedule", every: "day", hour: 9, timezone: "UTC" };
type Job = Parameters<typeof jobs.handleAgentRunJob>[0];
const job = (agentId: string, at = DUE): Job => ({
  type: "agent_run",
  agentId,
  workspaceId: DEFAULT_WORKSPACE,
  source: "schedule",
  scheduledFor: at,
  runKey: `schedule:${agentId}:${at}`,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const textOf = (parts: string) => JSON.parse(parts)[0] as { text?: string; parts?: unknown[] };

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  steps = [];
  during = null;
  await setupAi(env);
});

describe("a background run's conversation", () => {
  it("is there while the run works, with its finished steps, and complete afterwards", async () => {
    const id = await insertAgent(env, { triggers: [schedule], nextRunAt: DUE });
    steps = [
      { t: "tool", id: "c1", name: "search", label: "Searching", state: "running" },
      { t: "tool", id: "c1", name: "search", label: "Searching", state: "done", detail: "3 pages" },
      { t: "tool", id: "c2", name: "read_page", label: "Reading", state: "running" },
    ];
    let seen: { role: string; parts_json: string; run_id: string | null }[] = [];
    during = async () => {
      await settle();
      seen = await rows(env, "SELECT role, parts_json, run_id FROM ai_messages ORDER BY id");
    };
    await jobs.handleAgentRunJob(job(id));

    // Mid-run: the question, and the reply so far: the finished step, and the one in progress
    // (someone following along sees it happen; it is settled if the run dies).
    expect(seen.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(textOf(seen[0]!.parts_json).text).toBeTruthy();
    const sofar = JSON.stringify(textOf(seen[1]!.parts_json).parts);
    expect(sofar).toContain("3 pages");
    expect(sofar).toMatch(/"name":"read_page"[^}]*"state":"running"/);
    expect(seen[1]!.run_id).toBeNull();

    // Afterwards: one reply, final, tied to its run.
    const after = await rows<{ role: string; parts_json: string; run_id: string | null }>(
      env,
      "SELECT role, parts_json, run_id FROM ai_messages ORDER BY id",
    );
    expect(after.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(after[1]!.run_id).toBe("run-1");
    expect(after[1]!.parts_json).toContain("All done.");
    // The run points at the conversation it opened.
    expect(calls[0]?.threadId).toBeTruthy();
    expect((await rows(env, "SELECT id FROM ai_threads"))[0]).toEqual({ id: calls[0]?.threadId });
  });

  it("in a continuing conversation, shows the run its history once, without its own question", async () => {
    const id = await insertAgent(env, {
      triggers: [schedule],
      nextRunAt: DUE,
      config: { conversation: "continuous" },
    });
    await jobs.handleAgentRunJob(job(id));
    // The schedule moves on from now, so the next firing is whatever it now says.
    const [{ next_run_at: next }] = await rows<{ next_run_at: string }>(
      env,
      "SELECT next_run_at FROM ai_agents WHERE id = ?",
      [id],
    );
    await jobs.handleAgentRunJob(job(id, next));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.threadId).toBe(calls[0]?.threadId);
    // The first run's question and answer, and nothing of the second run's question.
    const history = calls[1]?.history ?? [];
    expect(history.filter((m) => m.role === "user")).toHaveLength(1);
    expect(history.filter((m) => m.role === "assistant")).toHaveLength(1);
    expect(await rows(env, "SELECT role FROM ai_messages ORDER BY id")).toHaveLength(4);
  });

  it("can be followed: the thread says a run is still writing it", async () => {
    const id = await insertAgent(env, { triggers: [schedule], nextRunAt: DUE });
    let working: unknown = null;
    during = async (input) => {
      // The real loop records its run as it starts; the stand-in does it by hand.
      await env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, thread_id, agent_id, user_id, trigger, status, model, steps, started_at) VALUES ('live', ?, ?, ?, ?, 'schedule', 'running', 'm', 0, ?)",
      )
        .bind(DEFAULT_WORKSPACE, input.threadId, id, USERS.kit, new Date().toISOString())
        .run();
      signIn(USERS.kit);
      const res = await call(threadRoute.GET, { params: { threadId: input.threadId as string } });
      working = res.body.working;
    };
    await jobs.handleAgentRunJob(job(id));
    expect(working).toBe(true);
  });
});

describe("an agent asked by another agent", () => {
  it("works in its one conversation when it keeps one, as a section of it, reading what came before", async () => {
    // Never chose: one conversation is the default.
    const target = await insertAgent(env, { name: "Document Reviewer" });
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, agent_id, kind, title, model, archived, unread, last_message_at, created_at, updated_at) VALUES ('t-main', ?, ?, ?, 'agent', 'Document Reviewer', 'm', 0, 0, '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE, USERS.ada, target)
      .run();
    await env.DB.prepare(
      "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES ('01J0000000000000000000000A', 't-main', ?, 'user', '[{\"text\":\"earlier\"}]', ?, '2026-01-01')",
    )
      .bind(
        DEFAULT_WORKSPACE,
        JSON.stringify([{ role: "user", content: "remember the blue logo" }]),
      )
      .run();
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const actor = { user: fakeUser(USERS.ada), role: "member" as const };
    const [tool] = await subAgentTools({ ai, actor, agentId: null, depth: 0 });
    const linked: string[] = [];
    await tool!.run({ agent: "document_reviewer", request: "Review the mod guidelines, v2" }, {
      ai,
      actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "parent-run",
      agentId: null,
      pageId: null,
      scope: null,
      depth: 0,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
      linkThread: (id: string) => linked.push(id),
    } as ToolContext);
    // Into its own thread, not a new one, and the step links there.
    expect(linked).toEqual(["t-main"]);
    expect(await rows(env, "SELECT id FROM ai_threads WHERE agent_id = ?", [target])).toHaveLength(
      1,
    );
    const [question] = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE thread_id = 't-main' AND role = 'user' ORDER BY id DESC LIMIT 1",
    );
    expect(JSON.parse(question!.parts_json)[0]).toMatchObject({
      text: "Review the mod guidelines, v2",
      run: { kind: "message", label: "Asked by Easel Agent" },
    });
    // It reads what came before there, and not its own question twice.
    const history = JSON.stringify(calls[0]?.history ?? []);
    expect(history).toContain("remember the blue logo");
    expect(history).not.toContain("Review the mod guidelines");
  });

  it("gets a conversation of its own, linked from the step that asked", async () => {
    const target = await insertAgent(env, {
      name: "Document Reviewer",
      config: { conversation: "threads" },
    });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const actor = { user: fakeUser(USERS.ada), role: "member" as const };
    const [tool] = await subAgentTools({ ai, actor, agentId: null, depth: 0 });
    expect(tool?.name).toBe("call_agent");

    const linked: string[] = [];
    const ctx = {
      ai,
      actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "parent-run",
      agentId: null,
      pageId: null,
      scope: null,
      depth: 0,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
      linkThread: (id: string) => linked.push(id),
    } as ToolContext;
    const out = await tool!.run(
      { agent: "document_reviewer", request: "Review the mod guidelines, v2" },
      ctx,
    );
    expect(out.isError).toBeFalsy();
    expect(out.content).toBe("All done.");

    expect(linked).toHaveLength(1);
    expect(calls[0]?.threadId).toBe(linked[0]);
    // A fresh conversation: it must not read its own question back as history.
    expect(calls[0]?.history).toEqual([]);
    const [thread] = await rows<{ user_id: string; agent_id: string; title: string }>(
      env,
      "SELECT user_id, agent_id, title FROM ai_threads WHERE id = ?",
      [linked[0]],
    );
    expect(thread).toMatchObject({ user_id: USERS.ada, agent_id: target });
    expect(thread?.title).toMatch(/^Asked by Easel Agent: Review the mod guidelines/);
    const messages = await rows<{ role: string; parts_json: string; run_id: string | null }>(
      env,
      "SELECT role, parts_json, run_id FROM ai_messages WHERE thread_id = ? ORDER BY id",
      [linked[0]],
    );
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(textOf(messages[0]!.parts_json).text).toBe("Review the mod guidelines, v2");
    expect(messages[1]!.run_id).toBe("run-1");
  });

  it("from a reply in a conversation's object, runs in the queue while the object sleeps", async () => {
    const target = await insertAgent(env, { name: "Document Reviewer" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const actor = { user: fakeUser(USERS.ada), role: "member" as const };
    const [tool] = await subAgentTools({ ai, actor, agentId: null, depth: 0 });
    const linked: string[] = [];
    const ctx = {
      ai,
      actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "parent-run",
      agentId: null,
      threadId: "01PARENTCONVERSATION000001",
      pageId: null,
      scope: null,
      depth: 0,
      canPark: true,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
      linkThread: (id: string) => linked.push(id),
    } as ToolContext;
    const out = await tool!.run(
      { agent: "document_reviewer", request: "Review the mod guidelines, v2" },
      ctx,
    );
    // Nothing ran here: the step points at the conversation the queue will write.
    expect(calls).toHaveLength(0);
    expect(linked).toHaveLength(1);
    const job = out.parked!.job as Parameters<typeof handleSubcallJob>[0];
    expect(job).toMatchObject({
      type: "agent_subcall",
      conversationId: "01PARENTCONVERSATION000001",
      call: {
        agentId: target,
        request: "Review the mod guidelines, v2",
        parentRunId: "parent-run",
      },
      thread: { threadId: linked[0] },
    });
    // Its run is reserved at once, so its conversation reads as working while it waits its turn.
    const reserved = job.call.runId;
    expect(reserved).toBeTruthy();
    const { threadRunRecorded } = await import("@/server/ai/run-live");
    expect(await threadRunRecorded(DEFAULT_WORKSPACE, linked[0]!)).toBe(true);
    // Plain JSON, as the queue carries it.
    const sent = JSON.parse(JSON.stringify({ ...job, callId: "call-1" }));
    await handleSubcallJob(sent);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.threadId).toBe(linked[0]);
    expect(calls[0]?.trigger).toBe("subagent");
    // The run takes the reserved row over rather than leaving a second one behind.
    expect(calls[0]?.runId).toBe(reserved);
    const messages = await rows<{ role: string; run_id: string | null }>(
      env,
      "SELECT role, run_id FROM ai_messages WHERE thread_id = ? ORDER BY id",
      [linked[0]],
    );
    expect(messages).toEqual([
      { role: "user", run_id: null },
      { role: "assistant", run_id: "run-1" },
    ]);
  });

  it("a call that never reached the queue is closed, and the caller is told", async () => {
    await insertAgent(env, { name: "Document Reviewer" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const actor = { user: fakeUser(USERS.ada), role: "member" as const };
    const [tool] = await subAgentTools({ ai, actor, agentId: null, depth: 0 });
    const linked: string[] = [];
    const out = await tool!.run({ agent: "document_reviewer", request: "Review it" }, {
      ai,
      actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "parent-run",
      agentId: null,
      threadId: "01PARENTCONVERSATION000003",
      pageId: null,
      scope: null,
      depth: 0,
      canPark: true,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
      linkThread: (id: string) => linked.push(id),
    } as ToolContext);
    const job = out.parked!.job as Parameters<typeof handleSubcallJob>[0];
    const { abandonSubcall } = await import("@/server/ai/agents/subcall");
    const result = await abandonSubcall(job, "the queue was down");
    expect(result).toMatchObject({ isError: true, threadId: linked[0] });
    expect(result.content).toMatch(/Document Reviewer couldn’t run: the queue was down/);
    expect(calls).toHaveLength(0);
    const [run] = await rows<{ status: string }>(env, "SELECT status FROM ai_runs WHERE id = ?", [
      job.call.runId,
    ]);
    expect(run?.status).toBe("error");
    const replies = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE thread_id = ? AND role = 'assistant'",
      [linked[0]],
    );
    expect(replies[0]?.parts_json).toMatch(/the queue was down/);
  });

  it("a queued agent whose job fails before it runs leaves no run looking busy", async () => {
    await insertAgent(env, { name: "Document Reviewer" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const actor = { user: fakeUser(USERS.ada), role: "member" as const };
    const [tool] = await subAgentTools({ ai, actor, agentId: null, depth: 0 });
    const out = await tool!.run({ agent: "document_reviewer", request: "Review it" }, {
      ai,
      actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "parent-run",
      agentId: null,
      threadId: "01PARENTCONVERSATION000002",
      pageId: null,
      scope: null,
      depth: 0,
      canPark: true,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
    } as ToolContext);
    const job = out.parked!.job as Parameters<typeof handleSubcallJob>[0];
    // The agent was deleted while the job waited in the queue.
    await env.DB.prepare("DELETE FROM ai_agents WHERE id = ?").bind(job.call.agentId).run();
    await handleSubcallJob(JSON.parse(JSON.stringify({ ...job, callId: "call-1" })));
    expect(calls).toHaveLength(0);
    const [run] = await rows<{ status: string; error: string | null }>(
      env,
      "SELECT status, error FROM ai_runs WHERE id = ?",
      [job.call.runId],
    );
    expect(run?.status).toBe("error");
    expect(run?.error).toMatch(/couldn’t run/);
  });
});

describe("the run log", () => {
  async function seedConversation(agentId: string) {
    const thread = "01THREAD000000000000000001";
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, agent_id, kind, title, archived, unread, last_message_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'agent', 'Chat', 0, 0, ?, ?, ?)",
    )
      .bind(thread, DEFAULT_WORKSPACE, USERS.kit, agentId, DUE, DUE, DUE)
      .run();
    const message = (id: string, role: string, text: string, at: string, runId: string | null) =>
      env.DB.prepare(
        "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          id,
          thread,
          DEFAULT_WORKSPACE,
          role,
          JSON.stringify(
            role === "user" ? [{ text }] : [{ parts: [{ type: "text", text }], cites: [] }],
          ),
          runId,
          at,
        )
        .run();
    const run = (id: string, status: string, at: string) =>
      env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, thread_id, agent_id, user_id, trigger, status, model, steps, started_at) VALUES (?, ?, ?, ?, ?, 'chat', ?, 'm', 1, ?)",
      )
        .bind(id, DEFAULT_WORKSPACE, thread, agentId, USERS.kit, status, at)
        .run();
    const t = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    await message("01M0000000000000000000000A", "user", "Watch the applications", t(10), null);
    await run("first", "done", t(10));
    await message("01M0000000000000000000000B", "assistant", "Noted, watching", t(9), "first");
    await message("01M0000000000000000000000C", "user", "Any news?", t(1), null);
    await run("second", "running", t(1));
    await message("01M0000000000000000000000D", "assistant", "Checking now", t(1), null);
    return thread;
  }

  it("shows each run its own question and reply, not the conversation's first turn", async () => {
    const id = await insertAgent(env, {});
    const thread = await seedConversation(id);
    signIn(USERS.kit);
    const first = await call(runRoute.GET, { params: { agentId: id, runId: "first" } });
    expect(first.status).toBe(200);
    expect(first.body.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    expect(first.body.messages[0].parts[0].text).toBe("Watch the applications");
    expect(JSON.stringify(first.body.messages[1].parts)).toContain("Noted, watching");

    const second = await call(runRoute.GET, { params: { agentId: id, runId: "second" } });
    expect(second.body.run.status).toBe("running");
    expect(second.body.messages[0].parts[0].text).toBe("Any news?");
    // Its reply so far, which has no run id until it is finished.
    expect(JSON.stringify(second.body.messages[1].parts)).toContain("Checking now");
    expect(second.body.thread).toEqual({ id: thread, mine: true });
  });

  it("only lets the conversation's owner open it", async () => {
    const id = await insertAgent(env, { createdBy: USERS.admin });
    await seedConversation(id);
    signIn(USERS.admin);
    const res = await call(runRoute.GET, { params: { agentId: id, runId: "first" } });
    expect(res.body.thread.mine).toBe(false);
  });
});
