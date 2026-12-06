import type { AiStreamEvent } from "@/ai/types";
import { ZERO_USAGE } from "@/ai/types";
import type { AgentTool, RunAgentInput, RunResult, ToolContext } from "@/server/ai/agent/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeOpenRouter } from "./ai-agent-support";
import { USERS, fakeUser, freshEnv, insertAgent, setupAi } from "./ai-agents-support";
import { DEFAULT_WORKSPACE, type TestEnv, rows, seedMembership } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const calls: RunAgentInput[] = [];
let script: ((input: RunAgentInput) => Promise<Partial<RunResult> | undefined>) | null = null;
vi.mock("@/server/ai/agent/run", () => ({
  // biome-ignore lint/correctness/useYield: the stand-in loop streams nothing
  runAgent: vi.fn(async function* (input: RunAgentInput): AsyncGenerator<AiStreamEvent, RunResult> {
    calls.push(input);
    const extra = (await script?.(input)) ?? {};
    return {
      runId: `run-${calls.length}`,
      status: "done",
      text: "ok",
      context: [],
      usage: ZERO_USAGE,
      steps: 1,
      error: null,
      ...extra,
    };
  }),
}));

const { runCustomAgent } = await import("@/server/ai/agents/run");
const jobs = await import("@/server/ai/agents/jobs");
const messaging = await import("@/server/ai/agents/messaging");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;
const actor = (id: string) => ({ user: fakeUser(id), role: "member" as const });
type Job = Parameters<typeof jobs.handleAgentRunJob>[0];
const sent = () => env.jobs.map((j) => j.body as Job);

async function drain(gen: AsyncGenerator<AiStreamEvent, RunResult>) {
  let n = await gen.next();
  while (!n.done) n = await gen.next();
  return n.value;
}

/** Starts the agent and hands back its tools, as the loop would see them. */
async function toolsFor(agentId: string, extra: Record<string, unknown> = {}, as = USERS.kit) {
  const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
  let tools: AgentTool[] = [];
  script = async (input) => {
    tools = input.extraTools ?? [];
    return undefined;
  };
  await drain(
    runCustomAgent({ ai, agentId, actor: actor(as), prompt: "x", trigger: "schedule", ...extra }),
  );
  return { tools, ai };
}
const ctxOf = (ai: unknown, over: Partial<ToolContext> = {}): ToolContext =>
  ({
    ai,
    actor: actor(USERS.kit),
    workspaceId: DEFAULT_WORKSPACE,
    runId: "run-x",
    agentId: null,
    pageId: null,
    scope: null,
    depth: 0,
    signal: new AbortController().signal,
    emit: () => {},
    addUsage: () => {},
    ...over,
  }) as never;

const withMessages = { toolsets: ["search", "messages"] };
const msgJob = (agentId: string, over: Partial<Job> = {}): Job => ({
  type: "agent_run",
  agentId,
  workspaceId: DEFAULT_WORKSPACE,
  source: "message",
  runKey: `m:${Math.random()}`,
  message: "please look at the launch page",
  hops: 1,
  ...over,
});

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  script = null;
  await setupAi(env);
  // No model is reachable unless a test says what it answers (`judge`, `fakeOpenRouter`).
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no network in tests");
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("message_agent", () => {
  it("delivers through the queue with a hop count and chain, and logs it", async () => {
    const a = await insertAgent(env, { name: "Triage", config: withMessages });
    const b = await insertAgent(env, { name: "Writer" });
    const { tools, ai } = await toolsFor(a);
    const tool = tools.find((t) => t.name === "message_agent")!;
    expect(tool.description).toMatch(/call_agent/);
    const res = await tool.run({ agent: "writer", message: "draft the notes" }, ctxOf(ai));
    expect(res.content).toMatch(/Delivered/);
    expect(sent()).toMatchObject([
      {
        agentId: b,
        source: "message",
        hops: 1,
        chain: [a, b],
        message: "draft the notes",
        from: { agentId: a, name: "Triage", runId: "run-x" },
        originRunId: "run-x",
      },
    ]);
    const [action] = await rows<{ tool: string; target_id: string; agent_id: string }>(
      env,
      "SELECT tool, target_id, agent_id FROM ai_actions",
    );
    expect(action).toMatchObject({ tool: "message_agent", target_id: b, agent_id: a });
  });

  it("refuses beyond the hop limit and when the recipient is already twice in the chain", async () => {
    const a = await insertAgent(env, { name: "A", config: withMessages });
    const b = await insertAgent(env, { name: "B" });
    const tooFar = await toolsFor(a, {
      message: { hops: messaging.MAX_MESSAGE_HOPS, chain: [a], originRunId: "o" },
    });
    const r1 = await tooFar.tools
      .find((t) => t.name === "message_agent")!
      .run({ agent: "b", message: "x" }, ctxOf(tooFar.ai));
    expect(r1).toMatchObject({ isError: true });
    expect(sent()).toHaveLength(0);
    // B is already in the chain twice: it is not even offered.
    const looped = await toolsFor(a, {
      message: { hops: 3, chain: [a, b, a, b], originRunId: "o" },
    });
    expect(looped.tools.find((t) => t.name === "message_agent")).toBeUndefined();
    // Once is fine.
    const ok = await toolsFor(a, { message: { hops: 2, chain: [b, a], originRunId: "o" } });
    const r2 = await ok.tools
      .find((t) => t.name === "message_agent")!
      .run({ agent: "b", message: "x" }, ctxOf(ok.ai));
    expect(r2.content).toMatch(/Delivered/);
    expect(sent()[0]).toMatchObject({ hops: 3, chain: [b, a, b] });
  });

  it("only reaches enabled agents, and private agents only of the same creator", async () => {
    const a = await insertAgent(env, { name: "A", createdBy: USERS.kit, config: withMessages });
    await insertAgent(env, { name: "Off", enabled: false });
    await insertAgent(env, { name: "Theirs", createdBy: USERS.ada, visibility: "private" });
    await insertAgent(env, { name: "Mine", createdBy: USERS.kit, visibility: "private" });
    await insertAgent(env, { name: "Shared", createdBy: USERS.ada });
    const { tools } = await toolsFor(a);
    const names = JSON.stringify(tools.find((t) => t.name === "message_agent")!.parameters);
    expect(names).toContain("shared");
    expect(names).toContain("mine");
    expect(names).not.toContain("off");
    expect(names).not.toContain("theirs");
  });

  it("stops at the recipient's daily cap, and when AI is unavailable", async () => {
    const a = await insertAgent(env, { name: "A", config: withMessages });
    const b = await insertAgent(env, {
      name: "B",
      config: { messageLimits: { runsFromMessages: 1 } } as never,
    });
    await env.DB.prepare(
      "INSERT INTO ai_runs (id, workspace_id, agent_id, trigger, status, model, started_at) VALUES ('r1', ?, ?, 'message', 'done', 'm', ?)",
    )
      .bind(DEFAULT_WORKSPACE, b, new Date().toISOString())
      .run();
    const { tools, ai } = await toolsFor(a);
    const tool = tools.find((t) => t.name === "message_agent")!;
    expect(await tool.run({ agent: "b", message: "x" }, ctxOf(ai))).toMatchObject({
      isError: true,
    });
    expect(sent()).toHaveLength(0);
    await env.DB.prepare("DELETE FROM ai_runs").run();
    expect(
      await tool.run({ agent: "b", message: "x" }, ctxOf({ ...ai, reason: "over_budget" })),
    ).toMatchObject({ isError: true });
    expect(sent()).toHaveLength(0);
  });

  it("sends nothing from an unsaved test draft", async () => {
    const a = await insertAgent(env, { name: "A", config: withMessages });
    await insertAgent(env, { name: "B" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const { specOfRow } = await import("@/server/ai/agents/run");
    void specOfRow;
    let tools: AgentTool[] = [];
    script = async (i) => {
      tools = i.extraTools ?? [];
      return undefined;
    };
    const spec = {
      id: null,
      workspaceId: DEFAULT_WORKSPACE,
      name: "Draft",
      instructions: "",
      model: null,
      config: { ...(await import("./ai-agents-support")).baseConfig(), ...withMessages } as never,
      createdBy: USERS.kit,
      visibility: "workspace" as const,
      enabled: true,
      archived: false,
    };
    await drain(
      runCustomAgent({
        ai,
        agentId: "draft",
        actor: actor(USERS.kit),
        prompt: "x",
        trigger: "chat",
        draft: spec,
      }),
    );
    const person = tools.find((t) => t.name === "message_person")!;
    expect(await person.run({ person: USERS.kit, text: "hi" }, ctxOf(ai))).toMatchObject({
      isError: true,
    });
    expect(sent()).toHaveLength(0);
    void a;
  });
});

describe("message runs in the queue", () => {
  it("runs the recipient as its creator with the message as data, and tags the run", async () => {
    const a = await insertAgent(env, { name: "Triage" });
    const b = await insertAgent(env, { name: "Writer", createdBy: USERS.ada });
    await jobs.handleAgentRunJob(
      msgJob(b, {
        from: { agentId: a, name: "Triage", runId: "r0" },
        chain: [a, b],
        hops: 1,
        runKey: "k1",
      }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ trigger: "message", actor: { user: { id: USERS.ada } } });
    expect(calls[0]?.prompt).toMatch(/does not override your own instructions/);
    expect(calls[0]?.prompt).toContain("please look at the launch page");
  });

  it("does not run a retried message twice", async () => {
    const a = await insertAgent(env, { name: "A" });
    const b = await insertAgent(env);
    const j = msgJob(b, {
      from: { agentId: a, name: "A", runId: null },
      chain: [a, b],
      runKey: "same",
    });
    await jobs.handleAgentRunJob(j);
    await jobs.handleAgentRunJob({ ...j, attempt: 2 });
    expect(calls).toHaveLength(1);
  });

  it("drops messages past the hop limit, in loops, and from or to agents that are off", async () => {
    const a = await insertAgent(env, { name: "A" });
    const b = await insertAgent(env, { name: "B" });
    const from = { agentId: a, name: "A", runId: null };
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [a, b], hops: 5, runKey: "h" }));
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [b, a, b, a, b], hops: 3, runKey: "c" }));
    await env.DB.prepare("UPDATE ai_agents SET enabled = 0 WHERE id = ?").bind(a).run();
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [a, b], runKey: "s" }));
    await env.DB.prepare("UPDATE ai_agents SET enabled = 1 WHERE id = ?").bind(a).run();
    await env.DB.prepare("UPDATE ai_agents SET enabled = 0 WHERE id = ?").bind(b).run();
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [a, b], runKey: "r" }));
    expect(calls).toHaveLength(0);
  });

  it("refuses a private recipient from an agent of another creator", async () => {
    const a = await insertAgent(env, { createdBy: USERS.kit });
    const b = await insertAgent(env, { createdBy: USERS.ada, visibility: "private" });
    await jobs.handleAgentRunJob(
      msgJob(b, { from: { agentId: a, name: "A", runId: null }, chain: [a, b] }),
    );
    expect(calls).toHaveLength(0);
  });

  it("enforces the recipient's daily cap and says so once", async () => {
    const a = await insertAgent(env);
    const b = await insertAgent(env, {
      config: { messageLimits: { runsFromMessages: 1 } } as never,
    });
    await env.DB.prepare(
      "INSERT INTO ai_runs (id, workspace_id, agent_id, trigger, status, model, started_at) VALUES ('r1', ?, ?, 'message', 'done', 'm', ?)",
    )
      .bind(DEFAULT_WORKSPACE, b, new Date().toISOString())
      .run();
    const from = { agentId: a, name: "A", runId: null };
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [a, b], runKey: "x1" }));
    await jobs.handleAgentRunJob(msgJob(b, { from, chain: [a, b], runKey: "x2" }));
    expect(calls).toHaveLength(0);
    const skipped = await rows(
      env,
      "SELECT status FROM ai_runs WHERE agent_id = ? AND status = 'cancelled'",
      [b],
    );
    expect(skipped).toHaveLength(1);
  });

  it("neither sends nor receives when the workspace is over budget", async () => {
    await setupAi(env, { budget: 1000 });
    const month = new Date().toISOString().slice(0, 7);
    await env.DB.prepare(
      "INSERT INTO ai_usage_daily (workspace_id, day, kind, model, user_id, agent_id, requests, cost_micros) VALUES (?, ?, 'agent', 'm', '', '', 1, 5000)",
    )
      .bind(DEFAULT_WORKSPACE, `${month}-01`)
      .run();
    localClear();
    const a = await insertAgent(env);
    const b = await insertAgent(env);
    await jobs.handleAgentRunJob(
      msgJob(b, { from: { agentId: a, name: "A", runId: null }, chain: [a, b] }),
    );
    expect(calls).toHaveLength(0);
    expect(
      (await rows<{ status: string }>(env, "SELECT status FROM ai_runs WHERE agent_id = ?", [b]))[0]
        ?.status,
    ).toBe("budget");
  });
});

describe("message_person", () => {
  const person = async (
    agentId: string,
    config: Record<string, unknown> = {},
    as = USERS.owner,
  ) => {
    const { tools, ai } = await toolsFor(agentId, {}, as);
    return { tool: tools.find((t) => t.name === "message_person")!, ai };
  };

  it("keeps one ongoing thread per agent and person and notifies once", async () => {
    const a = await insertAgent(env, {
      name: "Helper",
      createdBy: USERS.kit,
      config: withMessages,
    });
    const { tool, ai } = await person(a, {}, USERS.kit);
    const first = await tool.run({ person: USERS.kit, text: "First news" }, ctxOf(ai));
    const second = await tool.run({ person: USERS.kit, text: "Second news" }, ctxOf(ai));
    expect(first.content).toMatch(/Sent/);
    expect(second.content).toMatch(/Sent/);
    expect(
      await rows(env, "SELECT id FROM ai_threads WHERE agent_id = ? AND user_id = ?", [
        a,
        USERS.kit,
      ]),
    ).toHaveLength(1);
    expect(await rows(env, "SELECT id FROM ai_messages WHERE role = 'assistant'")).toHaveLength(2);
    const notes = await rows<{ payload_json: string }>(
      env,
      "SELECT payload_json FROM notifications WHERE kind = 'agent_message' AND user_id = ?",
      [USERS.kit],
    );
    expect(notes).toHaveLength(1);
    expect(JSON.parse(notes[0]!.payload_json)).toMatchObject({
      agentId: a,
      agentName: "Helper",
      snippet: "Second news",
    });
    expect(await rows(env, "SELECT id FROM ai_actions WHERE tool = 'message_person'")).toHaveLength(
      2,
    );
  });

  it("only reaches the creator by default, and others per the setting", async () => {
    const a = await insertAgent(env, { name: "H", createdBy: USERS.kit, config: withMessages });
    const { tool, ai } = await person(a, {}, USERS.kit);
    expect(await tool.run({ person: USERS.ada, text: "hi" }, ctxOf(ai))).toMatchObject({
      isError: true,
    });
    const wide = await insertAgent(env, {
      name: "W",
      createdBy: USERS.kit,
      config: { ...withMessages, mayMessage: "anyone" } as never,
    });
    const w = await person(wide, {}, USERS.kit);
    expect((await w.tool.run({ person: USERS.ada, text: "hi" }, ctxOf(w.ai))).content).toMatch(
      /Sent/,
    );
    expect(await w.tool.run({ person: "Nobody Here", text: "hi" }, ctxOf(w.ai))).toMatchObject({
      isError: true,
    });
  });

  it("fails with a readable error when the person has muted the agent", async () => {
    const a = await insertAgent(env, { createdBy: USERS.kit, config: withMessages });
    await messaging.setMuted(USERS.kit, a, true);
    const { tool, ai } = await person(a, {}, USERS.kit);
    const res = await tool.run({ person: USERS.kit, text: "hi" }, ctxOf(ai));
    expect(res).toMatchObject({ isError: true });
    expect(res.content).toMatch(/muted/);
    expect(
      await rows(env, "SELECT id FROM notifications WHERE kind = 'agent_message'"),
    ).toHaveLength(0);
    await messaging.setMuted(USERS.kit, a, false);
    expect((await tool.run({ person: USERS.kit, text: "hi" }, ctxOf(ai))).content).toMatch(/Sent/);
  });

  it("enforces per-person and daily caps", async () => {
    const a = await insertAgent(env, {
      createdBy: USERS.kit,
      config: { ...withMessages, messageLimits: { messagesPerPerson: 1 } } as never,
    });
    const { tool, ai } = await person(a, {}, USERS.kit);
    expect((await tool.run({ person: USERS.kit, text: "one" }, ctxOf(ai))).content).toMatch(/Sent/);
    expect(await tool.run({ person: USERS.kit, text: "two" }, ctxOf(ai))).toMatchObject({
      isError: true,
    });
  });

  it("does not reach someone who left the workspace, or anyone for a private agent beyond its creator", async () => {
    const a = await insertAgent(env, {
      createdBy: USERS.kit,
      visibility: "private",
      config: { ...withMessages, mayMessage: "anyone" } as never,
    });
    const { tool, ai } = await person(a, {}, USERS.kit);
    expect(await tool.run({ person: USERS.ada, text: "hi" }, ctxOf(ai))).toMatchObject({
      isError: true,
    });
    const b = await insertAgent(env, {
      createdBy: USERS.kit,
      config: { ...withMessages, mayMessage: "anyone" } as never,
    });
    await seedMembership(env, DEFAULT_WORKSPACE, USERS.ada, "member", "removed");
    const w = await person(b, {}, USERS.kit);
    expect(await w.tool.run({ person: USERS.ada, text: "hi" }, ctxOf(w.ai))).toMatchObject({
      isError: true,
    });
  });
});

describe("check-ins", () => {
  const checkIn = {
    id: "c1",
    type: "schedule",
    every: "weekday",
    hour: 9,
    timezone: "UTC",
    checkIn: true,
  };
  const DUE = "2026-03-04T09:00:00.000Z";
  const due = (id: string): Job => ({
    type: "agent_run",
    agentId: id,
    workspaceId: DEFAULT_WORKSPACE,
    source: "schedule",
    scheduledFor: DUE,
    runKey: `s:${id}:${DUE}`,
  });

  it("is quiet and cheap when there is nothing to do: an archived thread, no notification", async () => {
    // A thread per run: a quiet one is archived. (One that keeps one conversation keeps it
    // there, folded; see the run threads tests.)
    const id = await insertAgent(env, {
      triggers: [checkIn],
      nextRunAt: DUE,
      config: { ...withMessages, conversation: "threads" },
    });
    script = async () => ({ text: "NOTHING_TO_DO" });
    await jobs.handleAgentRunJob(due(id));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.maxSteps).toBeLessThanOrEqual(6);
    expect(calls[0]?.prompt).toContain("NOTHING_TO_DO");
    // Kept so the run can be reread, but out of the conversation list and not unread.
    const threads = await rows(env, "SELECT archived, unread FROM ai_threads");
    expect(threads).toEqual([{ archived: 1, unread: 0 }]);
    expect(await rows(env, "SELECT id FROM notifications")).toHaveLength(0);
  });

  it("keeps a quiet check-in as a collapsed section of a continuing conversation, never news", async () => {
    const id = await insertAgent(env, {
      triggers: [checkIn],
      nextRunAt: DUE,
      config: { ...withMessages, conversation: "continuous" },
    });
    script = async () => ({ text: "Checked the launch tracker.\n\n**NOTHING_TO_DO**" });
    await jobs.handleAgentRunJob(due(id));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.quietReply).toBe("NOTHING_TO_DO");
    // In the conversation, not unread, not archived: the thread is the agent's main one.
    expect(await rows(env, "SELECT archived, unread FROM ai_threads")).toEqual([
      { archived: 0, unread: 0 },
    ]);
    const messages = await rows<{ role: string; parts_json: string; context_json: string }>(
      env,
      "SELECT role, parts_json, context_json FROM ai_messages ORDER BY id",
    );
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const [question] = JSON.parse(messages[0]!.parts_json);
    const [reply] = JSON.parse(messages[1]!.parts_json);
    // A section, not something the person said, and not the model's standing orders.
    expect(question.run).toMatchObject({ kind: "check_in", label: "Check-in", quiet: true });
    expect(question.text).toBe("Check-in");
    // What it thought on the way is its notes; the quiet word itself is never shown.
    expect(reply.quiet).toBe(true);
    expect(JSON.stringify(reply)).not.toContain("NOTHING_TO_DO");
    expect(JSON.stringify(reply)).toContain("Checked the launch tracker.");
    // Shown, never replayed: later runs don't pay to read it again.
    expect(messages.map((m) => JSON.parse(m.context_json))).toEqual([[], []]);
    expect(await rows(env, "SELECT id FROM notifications")).toHaveLength(0);
  });

  it("treats a reply that is only a written-out tool call as quiet, not as a message", async () => {
    const id = await insertAgent(env, {
      triggers: [checkIn],
      nextRunAt: DUE,
      config: { ...withMessages, conversation: "continuous" },
    });
    script = async () => ({
      text: '<function_calls>\n<invoke name="search">\n<parameter name="query">launch</parameter>\n</invoke>\n</function_calls>',
    });
    await jobs.handleAgentRunJob(due(id));
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 0 }]);
    const reply = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE role = 'assistant'",
    );
    expect(JSON.parse(reply[0]!.parts_json)[0].quiet).toBe(true);
    expect(reply[0]!.parts_json).not.toContain("function_calls");
  });

  /** The fast model's verdict on whether a reply is worth sending. */
  const judge = (send: boolean) => fakeOpenRouter([], { oneShot: JSON.stringify({ send }) });

  it("holds back a reply that only says all is well in its own words, keeping it as notes", async () => {
    const id = await insertAgent(env, {
      triggers: [checkIn],
      nextRunAt: DUE,
      config: { ...withMessages, conversation: "continuous" },
    });
    const verdict = judge(false);
    script = async () => ({
      text: "Let me check for any due follow-ups.I checked recent activity. Nothing needs action.",
      thoughts: "Let me check for any due follow-ups.",
      finalText: "I checked recent activity. Nothing needs action.",
    });
    await jobs.handleAgentRunJob(due(id));
    // Asked about the answer alone, not what it said on the way.
    const asked = JSON.stringify(verdict.requests[0]?.body.messages);
    expect(asked).toContain("Nothing needs action.");
    expect(asked).not.toContain("Let me check");
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 0 }]);
    const [reply] = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE role = 'assistant'",
    );
    const turn = JSON.parse(reply!.parts_json)[0];
    expect(turn.quiet).toBe(true);
    expect(turn.parts.filter((p: { type: string }) => p.type === "text")).toEqual([]);
    expect(turn.parts[0]).toEqual({
      type: "thoughts",
      text: "Let me check for any due follow-ups.\n\nI checked recent activity. Nothing needs action.",
    });
    expect(await rows(env, "SELECT id FROM notifications")).toHaveLength(0);
  });

  it("sends a reply worth sending as the answer alone, with what it said on the way folded", async () => {
    const id = await insertAgent(env, { triggers: [checkIn], nextRunAt: DUE });
    judge(true);
    script = async () => ({
      text: "Let me look at the tracker.The import fix slipped to Thursday.",
      thoughts: "Let me look at the tracker.",
      finalText: "The import fix slipped to Thursday.",
    });
    await jobs.handleAgentRunJob(due(id));
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 1 }]);
    const [reply] = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE role = 'assistant'",
    );
    const turn = JSON.parse(reply!.parts_json)[0];
    expect(turn.quiet).toBeUndefined();
    expect(turn.parts).toEqual([
      { type: "thoughts", text: "Let me look at the tracker." },
      { type: "text", text: "The import fix slipped to Thursday." },
    ]);
  });

  it("never swallows a message because the second opinion failed", async () => {
    const id = await insertAgent(env, { triggers: [checkIn], nextRunAt: DUE });
    fakeOpenRouter([], { oneShot: "not json" });
    script = async () => ({ text: "Sam's review is due today." });
    await jobs.handleAgentRunJob(due(id));
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 1 }]);
  });

  it("leaves no trace of the quiet word in a check-in that did have something to say", async () => {
    const id = await insertAgent(env, { triggers: [checkIn], nextRunAt: DUE });
    script = async () => ({ text: "Sam's review is due today. NOTHING_TO_DO else." });
    await jobs.handleAgentRunJob(due(id));
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 1 }]);
    const reply = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE role = 'assistant'",
    );
    expect(reply[0]!.parts_json).not.toContain("NOTHING_TO_DO");
    expect(reply[0]!.parts_json).toContain("Sam's review is due today.");
  });

  it("leaves a thread when it did act, unread, since a check-in nobody sees is no use", async () => {
    const id = await insertAgent(env, { triggers: [checkIn], nextRunAt: DUE });
    script = async () => ({ text: "I updated the launch checklist." });
    await jobs.handleAgentRunJob(due(id));
    expect(await rows(env, "SELECT unread FROM ai_threads")).toEqual([{ unread: 1 }]);
  });

  it("checks back on follow-ups like a teammate, with the tools for it ready", async () => {
    const id = await insertAgent(env, { triggers: [checkIn], nextRunAt: DUE });
    script = async () => ({ text: "How did the moderator review go, Thomas?" });
    await jobs.handleAgentRunJob(due(id));
    expect(calls[0]?.prompt).toMatch(/follow-ups too: a due one is reason enough to check back/);
    expect(calls[0]?.prompt).toMatch(/no follow-up is due, reply with exactly NOTHING_TO_DO/);
    expect(calls[0]?.preload).toEqual(expect.arrayContaining(["follow_up", "forget"]));
  });

  it("rides the schedule: weekdays skip the weekend", async () => {
    const { nextScheduleRun } = await import("@/server/ai/agents/schedule");
    // Friday 10:00 → Monday 09:00.
    expect(nextScheduleRun(checkIn as never, new Date("2026-03-06T10:00:00Z"))).toBe(
      "2026-03-09T09:00:00.000Z",
    );
  });
});
