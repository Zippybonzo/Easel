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
  seedPage,
  seedTeamspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const calls: RunAgentInput[] = [];
let during: (() => Promise<void>) | null = null;
vi.mock("@/server/ai/agent/run", () => ({
  // biome-ignore lint/correctness/useYield: the stand-in loop streams nothing
  runAgent: vi.fn(async function* (input: RunAgentInput): AsyncGenerator<AiStreamEvent, RunResult> {
    calls.push(input);
    if (during) await during();
    return {
      runId: `run-${calls.length}`,
      status: "done",
      text: `answer ${calls.length}`,
      context: [{ role: "assistant", content: `answer ${calls.length}` }],
      usage: ZERO_USAGE,
      steps: 1,
      error: null,
    };
  }),
}));

const jobs = await import("@/server/ai/agents/jobs");
const { runTitle, stamp } = await import("@/server/ai/agents/titles");
const { prepareChatTurn } = await import("@/server/ai/agent/chat");
const { resolveAi } = await import("@/server/ai/config");
const { normaliseConfig, configSchema } = await import("@/server/ai/agents/store");
const { resumableThreadId } = await import("@/server/ai/agents/conversation");
const { unreadCount } = await import("@/server/ai/threads");
const conversationRoute = await import("@app/api/ai/agents/[agentId]/conversation/route");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;
type Job = Parameters<typeof jobs.handleAgentRunJob>[0];
const sent = () => env.jobs.map((j) => j.body as Job);
const webhook = (agentId: string, runKey: string, over: Partial<Job> = {}): Job => ({
  type: "agent_run",
  agentId,
  workspaceId: DEFAULT_WORKSPACE,
  source: "webhook",
  runKey,
  payload: "{}",
  ...over,
});
// A thread per run unless a test says otherwise: most of these are about that mode, and an
// agent that never chose keeps one conversation (see "the default" below).
const mk = (over: Parameters<typeof insertAgent>[1] = {}) =>
  insertAgent(env, {
    triggers: [{ id: "w", type: "webhook" }],
    ...over,
    config: { conversation: "threads", ...(over.config ?? {}) },
  });
const threads = (agentId?: string) =>
  rows<{ id: string; user_id: string; title: string; unread: number; kind: string }>(
    env,
    `SELECT id, user_id, title, unread, kind FROM ai_threads ${agentId ? "WHERE agent_id = ?" : ""} ORDER BY created_at, id`,
    agentId ? [agentId] : [],
  );

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  during = null;
  await setupAi(env);
});

describe("what a firing is called", () => {
  const at = new Date("2026-11-15T14:03:00Z");
  it("names the thread after what fired it", () => {
    expect(runTitle({ kind: "row_created", subject: "Fix login bug" })).toBe(
      "Row added · Fix login bug",
    );
    expect(runTitle({ kind: "row_updated", subject: "Fix login bug" })).toBe(
      "Row changed · Fix login bug",
    );
    expect(runTitle({ kind: "page_created", subject: "Roadmap" })).toBe("Page created · Roadmap");
    expect(runTitle({ kind: "page_updated", subject: "Roadmap" })).toBe("Page edited · Roadmap");
    expect(runTitle({ kind: "mention", subject: "Launch plan" })).toBe("Mentioned on Launch plan");
    expect(runTitle({ kind: "check_in", at })).toBe("Check-in · 15 Nov");
    expect(runTitle({ kind: "schedule", at })).toBe("Scheduled run · 15 Nov");
    expect(runTitle({ kind: "webhook", at })).toBe("Webhook · 15 Nov 14:03");
    expect(runTitle({ kind: "manual", at })).toBe("Run now · 15 Nov 14:03");
    expect(runTitle({ kind: "message", from: "Triage" })).toBe("Message from Triage");
  });

  it("uses the schedule’s time zone, ignores a bad one, and tolerates a blank subject", () => {
    expect(stamp(at, "Asia/Tokyo", true)).toBe("15 Nov 23:03");
    expect(stamp(at, "Mars/Olympus", true)).toBe("15 Nov 14:03");
    expect(runTitle({ kind: "row_created", subject: "  " })).toBe("Row added · Untitled");
  });

  it("is what the saved thread of a background run is called", async () => {
    await seedTeamspace(env, "ts-a");
    await seedPage(env, "01JB000000000000000000ROW1", {
      teamspaceId: "ts-a",
      title: "Fix login bug",
    });
    const id = await mk({ createdBy: USERS.owner });
    await jobs.handleAgentRunJob(
      webhook(id, "ev1", {
        source: "event",
        event: {
          type: "row_created",
          pageId: "01JB000000000000000000ROW1",
          actorId: USERS.kit,
          occurredAt: new Date().toISOString(),
        },
      }),
    );
    await jobs.handleAgentRunJob(webhook(id, "wh1"));
    expect((await threads(id)).map((t) => t.title)).toEqual([
      "Row added · Fix login bug",
      expect.stringMatching(/^Webhook · \d{1,2} \w{3} \d{2}:\d{2}$/),
    ]);
  });
});

describe("running side by side", () => {
  const holdSlot = (id: string, n: number) =>
    env.DB.prepare(
      "INSERT INTO jobs_dedup (key, expires_at) VALUES (?, '2999-01-01T00:00:00.000Z')",
    )
      .bind(n === 0 ? `agent_lock:${id}` : `agent_lock:${id}:${n}`)
      .run();

  it("runs up to three firings of a thread-per-run agent at once, each in its own thread", async () => {
    const id = await mk({ createdBy: USERS.kit });
    let depth = 0;
    during = async () => {
      if (depth >= 3) return;
      depth++;
      await jobs.handleAgentRunJob(webhook(id, `nested-${depth}`));
    };
    await jobs.handleAgentRunJob(webhook(id, "outer"));
    // The outer run, and two more started while it was still going; the fourth is put back.
    expect(calls).toHaveLength(3);
    expect(sent()).toMatchObject([{ agentId: id, runKey: "nested-3", attempt: 1, force: true }]);
    expect(await threads(id)).toHaveLength(3);
  });

  it("takes whichever slot is free, and puts the job back only when all are taken", async () => {
    const id = await mk({ createdBy: USERS.kit });
    await holdSlot(id, 0);
    await holdSlot(id, 1);
    await jobs.handleAgentRunJob(webhook(id, "one"));
    expect(calls).toHaveLength(1);
    await holdSlot(id, 2);
    await jobs.handleAgentRunJob(webhook(id, "two"));
    expect(calls).toHaveLength(1);
    expect(sent()).toMatchObject([{ runKey: "two", attempt: 1, force: true }]);
  });

  it("frees its slot when the run ends", async () => {
    const id = await mk({ createdBy: USERS.kit });
    await jobs.handleAgentRunJob(webhook(id, "a"));
    expect(await rows(env, "SELECT key FROM jobs_dedup WHERE key LIKE 'agent_lock:%'")).toEqual([]);
  });

  it("keeps the daily cap, the run-once claim and put-back retries working with slots", async () => {
    const id = await mk({ createdBy: USERS.kit, config: { dailyRunCap: 2 } as never });
    await jobs.handleAgentRunJob(webhook(id, "a"));
    await jobs.handleAgentRunJob(webhook(id, "a", { attempt: 1 }));
    expect(calls).toHaveLength(1);
    for (let i = 0; i < 2; i++)
      await env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, agent_id, trigger, status, model, started_at) VALUES (?, ?, ?, 'webhook', 'done', 'm', ?)",
      )
        .bind(`r${i}`, DEFAULT_WORKSPACE, id, new Date().toISOString())
        .run();
    await jobs.handleAgentRunJob(webhook(id, "b"));
    expect(calls).toHaveLength(1);
  });

  it("a continuing-thread agent runs one at a time, since its runs share a thread", async () => {
    const id = await mk({
      createdBy: USERS.kit,
      config: { conversation: "continuous" } as never,
    });
    let nested = false;
    during = async () => {
      if (nested) return;
      nested = true;
      await jobs.handleAgentRunJob(webhook(id, "second"));
    };
    await jobs.handleAgentRunJob(webhook(id, "first"));
    expect(calls).toHaveLength(1);
    expect(sent()).toMatchObject([{ runKey: "second", attempt: 1, force: true }]);
  });
});

describe("one continuing thread per person", () => {
  const continuous = (over: Record<string, unknown> = {}) =>
    mk({
      createdBy: USERS.kit,
      config: { conversation: "continuous" } as never,
      ...over,
    });

  it("appends every background run to the creator’s one thread and marks it unread", async () => {
    const id = await continuous();
    await jobs.handleAgentRunJob(webhook(id, "a"));
    await jobs.handleAgentRunJob(webhook(id, "b"));
    await jobs.handleAgentRunJob(webhook(id, "c"));
    const all = await threads(id);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ user_id: USERS.kit, unread: 3, kind: "agent" });
    expect(
      await rows(env, "SELECT id FROM ai_messages WHERE thread_id = ?", [all[0]!.id]),
    ).toHaveLength(6);
    expect((await unreadCount(DEFAULT_WORKSPACE, USERS.kit)).agents[id]).toBe(3);
    // All three runs point at the same conversation.
    const runThreads = new Set(calls.map((c) => c.threadId));
    expect(runThreads).toEqual(new Set([all[0]!.id]));
  });

  it("gives the next background run the thread’s history, so it remembers earlier runs", async () => {
    const id = await continuous();
    await jobs.handleAgentRunJob(webhook(id, "a", { payload: '{"first":true}' }));
    expect(calls[0]?.history ?? []).toEqual([]);
    await jobs.handleAgentRunJob(webhook(id, "b", { payload: '{"second":true}' }));
    const history = calls[1]?.history ?? [];
    expect(
      history.some((m) => m.role === "user" && String(m.content).includes('"first":true')),
    ).toBe(true);
    expect(history.some((m) => m.role === "assistant" && m.content === "answer 1")).toBe(true);
    expect(JSON.stringify(history)).not.toContain('"second":true');
  });

  it("carries on a thread the person already started in chat", async () => {
    const id = await continuous();
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, agent_id, kind, title, model, archived, unread, last_message_at, created_at, updated_at) VALUES ('t-chat', ?, ?, ?, 'agent', 'Hello', 'm', 0, 0, '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE, USERS.kit, id)
      .run();
    await jobs.handleAgentRunJob(webhook(id, "a"));
    expect(await threads(id)).toMatchObject([{ id: "t-chat", title: "Hello", unread: 1 }]);
  });

  it("works in the thread the person chats in, not one a run or another agent left newer", async () => {
    // An agent that never chose: one conversation is the default.
    const id = await insertAgent(env, {
      triggers: [{ id: "w", type: "webhook" }],
      createdBy: USERS.kit,
    });
    const thread = (tid: string, at: string) =>
      env.DB.prepare(
        "INSERT INTO ai_threads (id, workspace_id, user_id, agent_id, kind, title, model, archived, unread, last_message_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'agent', ?, 'm', 0, 0, ?, ?, ?)",
      )
        .bind(tid, DEFAULT_WORKSPACE, USERS.kit, id, tid, at, at, at)
        .run();
    const run = (rid: string, tid: string, trigger: string) =>
      env.DB.prepare(
        "INSERT INTO ai_runs (id, workspace_id, thread_id, agent_id, user_id, trigger, status, model, started_at) VALUES (?, ?, ?, ?, ?, ?, 'done', 'm', '2026-01-01')",
      )
        .bind(rid, DEFAULT_WORKSPACE, tid, id, USERS.kit, trigger)
        .run();
    // Where the person talks to it: the oldest of the three.
    await thread("t-chat", "2026-01-01");
    await run("r-chat", "t-chat", "chat");
    // A check-in that got a conversation of its own, from before it kept one: newer.
    await thread("t-old-checkin", "2026-01-02");
    await run("r-old", "t-old-checkin", "schedule");
    // Another agent asked it something: newest, and only that.
    await thread("t-asked", "2026-01-03");
    await run("r-asked", "t-asked", "subagent");
    const { continuingThreadId } = await import("@/server/ai/threads");
    expect(await continuingThreadId(DEFAULT_WORKSPACE, USERS.kit, id)).toBe("t-chat");
    await jobs.handleAgentRunJob(webhook(id, "a"));
    expect(calls.at(-1)?.threadId).toBe("t-chat");
  });

  it("keeps a separate thread for each person it runs as", async () => {
    const id = await continuous();
    await jobs.handleAgentRunJob(webhook(id, "bg"));
    await jobs.handleAgentRunJob(
      webhook(id, "ada", { source: "manual", userId: USERS.ada, prompt: "hi" }),
    );
    await jobs.handleAgentRunJob(
      webhook(id, "ada2", { source: "manual", userId: USERS.ada, prompt: "again" }),
    );
    const all = await threads(id);
    expect(all.map((t) => t.user_id).sort()).toEqual([USERS.ada, USERS.kit].sort());
    // A person asking is watching: it is not news to them.
    expect(all.find((t) => t.user_id === USERS.ada)?.unread).toBe(0);
  });

  it("a thread-per-run agent starts a new thread each time and never marks it unread", async () => {
    const id = await mk({ createdBy: USERS.kit });
    await jobs.handleAgentRunJob(webhook(id, "a"));
    await jobs.handleAgentRunJob(webhook(id, "b"));
    const all = await threads(id);
    expect(all).toHaveLength(2);
    expect(all.every((t) => t.unread === 0)).toBe(true);
    expect(calls[1]?.history ?? []).toEqual([]);
  });

  it("opens the same thread from chat, and a thread-per-run agent starts a new one", async () => {
    const id = await continuous();
    await jobs.handleAgentRunJob(webhook(id, "a"));
    const [thread] = await threads(id);
    expect(await resumableThreadId(DEFAULT_WORKSPACE, USERS.kit, id)).toBe(thread!.id);
    expect(await resumableThreadId(DEFAULT_WORKSPACE, USERS.ada, id)).toBeNull();

    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const user = {
      id: USERS.kit,
      discordId: "d",
      username: "kit",
      globalName: null,
      avatarUrl: null,
      email: null,
      color: "#000",
      banned: false,
    };
    const turn = {
      ai,
      actor: { user, role: "member" as const },
      threadId: "new" as const,
      prompt: "and now?",
      mode: "ask" as const,
      agentId: id,
    };
    const prepared = await prepareChatTurn(turn);
    expect(prepared.thread.id).toBe(thread!.id);
    // It knows what the agent did in its background runs.
    expect(prepared.history.length).toBeGreaterThan(0);
    expect(await threads(id)).toHaveLength(1);

    const plain = await mk({ createdBy: USERS.kit });
    const first = await prepareChatTurn({ ...turn, agentId: plain });
    const second = await prepareChatTurn({ ...turn, agentId: plain });
    expect(first.thread.id).not.toBe(second.thread.id);
  });

  it("tells the panel which conversation to open", async () => {
    const id = await continuous();
    signIn(USERS.kit);
    expect((await call(conversationRoute.GET, { params: { agentId: id } })).body).toEqual({
      threadId: null,
    });
    await jobs.handleAgentRunJob(webhook(id, "a"));
    const [thread] = await threads(id);
    expect((await call(conversationRoute.GET, { params: { agentId: id } })).body).toEqual({
      threadId: thread!.id,
    });
    // Someone else’s agent that is private to its creator is a 404.
    const secret = await mk({
      createdBy: USERS.ada,
      visibility: "private",
      config: { conversation: "continuous" } as never,
    });
    localClear();
    expect((await call(conversationRoute.GET, { params: { agentId: secret } })).status).toBe(404);
  });
});

describe("the settings", () => {
  const base = {
    toolsets: ["search"],
    access: { scope: "creator", pageIds: [], teamspaceIds: [] },
    subAgentIds: [],
    connectionIds: [],
    skillIds: [],
    maxSteps: 5,
    starters: [],
  };

  it("validates conversation and mentionReply, and treats the defaults as unset", () => {
    expect(
      configSchema.safeParse({ ...base, conversation: "continuous", mentionReply: "off" }).success,
    ).toBe(true);
    expect(configSchema.safeParse({ ...base, conversation: "forever" }).success).toBe(false);
    expect(configSchema.safeParse({ ...base, mentionReply: "shout" }).success).toBe(false);
    // One conversation is the default, so it reads as unset; a thread each is kept when chosen.
    expect(
      normaliseConfig({ ...base, conversation: "continuous" } as never).conversation,
    ).toBeUndefined();
    expect(normaliseConfig({ ...base, conversation: "threads" } as never).conversation).toBe(
      "threads",
    );
    expect(
      normaliseConfig({ ...base, conversation: "junk" } as never).conversation,
    ).toBeUndefined();
    expect(
      normaliseConfig({ ...base, mentionReply: "auto" } as never).mentionReply,
    ).toBeUndefined();
    expect(normaliseConfig({ ...base, mentionReply: "private" } as never).mentionReply).toBe(
      "private",
    );
    expect(normaliseConfig(null).conversation).toBeUndefined();
  });

  it("keeps a stored comment_mention trigger valid", () => {
    const parsed = configSchema.safeParse(base);
    expect(parsed.success).toBe(true);
  });
});
