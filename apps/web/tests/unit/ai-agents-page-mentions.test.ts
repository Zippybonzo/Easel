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
  seedShare,
  seedTeamspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const calls: RunAgentInput[] = [];
vi.mock("@/server/ai/agent/run", () => ({
  // biome-ignore lint/correctness/useYield: the stand-in loop streams nothing
  runAgent: vi.fn(async function* (input: RunAgentInput): AsyncGenerator<AiStreamEvent, RunResult> {
    calls.push(input);
    return {
      runId: `run-${calls.length}`,
      status: "done",
      text: `done ${calls.length}`,
      context: [{ role: "assistant", content: `done ${calls.length}` }],
      usage: ZERO_USAGE,
      steps: 1,
      error: null,
    };
  }),
}));

const route = await import("@app/api/ai/page-mentions/route");
const statusRoute = await import("@app/api/ai/page-mentions/[threadId]/route");
const mentionableRoute = await import("@app/api/ai/mentionable/route");
const { blockSlice } = await import("@/server/ai/agents/page-mention");
const { requirePageAccess } = await import("@/server/ai/agent/tools/access");
const { handleJob } = await import("@/server/queue/handlers");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;
const PAGE = "01JB00000000000000000PAGE1";
const EXCLUDED = "01JB00000000000000000PAGE2";
const text = (t: string) => ({ type: "text", text: t, styles: {} });
const block = (id: string, t: string) => ({
  id,
  type: "paragraph",
  content: [text(t)],
  children: [],
});

const send = (over: Record<string, unknown> = {}) =>
  call(route.POST, {
    body: {
      pageId: PAGE,
      blockId: "b2",
      agentId: "easel",
      instruction: "tighten the intro below",
      ...over,
    },
  });
const threads = () =>
  rows<{ id: string; title: string; agent_id: string | null; user_id: string; kind: string }>(
    env,
    "SELECT id, title, agent_id, user_id, kind FROM ai_threads ORDER BY created_at, id",
  );
/** The inline run is detached from the request; wait for it to have been asked. */
const ran = (n: number) => vi.waitFor(() => expect(calls).toHaveLength(n));

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  await setupAi(env);
  await seedTeamspace(env, "ts-open");
  await seedPage(env, PAGE, {
    teamspaceId: "ts-open",
    title: "Launch plan",
    snapshot: [
      block("b1", "Heading"),
      block("b2", "@Writer tighten the intro below"),
      block("b3", "After"),
    ],
  });
  signIn(USERS.kit);
});

describe("the block the agent is called from", () => {
  const blocks = new Map(
    ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id) => [
      id,
      { type: "paragraph", content: [text(`text ${id}`)] },
    ]),
  );
  it("marks it and includes a few blocks each side, each with its id", () => {
    const slice = blockSlice(blocks as never, "e")!;
    expect(slice).toContain(">>> ⟦b:e⟧ text e");
    expect(slice).toContain("⟦b:b⟧ text b");
    expect(slice).toContain("⟦b:h⟧ text h");
    expect(slice).not.toContain("text a");
    expect(slice).not.toContain("text i");
  });
  it("is null for a block that isn’t on the page, and caps a very long block", () => {
    expect(blockSlice(blocks as never, "zz")).toBeNull();
    const big = new Map([["x", { type: "paragraph", content: [text("y".repeat(5000))] }]]);
    expect(blockSlice(big as never, "x")!.length).toBeLessThan(700);
  });
});

describe("sending an agent mention from a page", () => {
  it("starts Easel Agent’s conversation as the person, with the page open and the block fenced as data", async () => {
    const res = await send();
    expect(res.status).toBe(202);
    await ran(1);
    expect(calls[0]).toMatchObject({ kind: "agent", pageId: PAGE, trigger: "chat" });
    expect(calls[0]?.actor.user.id).toBe(USERS.kit);
    expect(calls[0]?.preload).toEqual(["add_comment"]);
    const prompt = calls[0]!.prompt;
    expect(prompt).toContain("tighten the intro below");
    expect(prompt).toContain(">>> ⟦b:b2⟧ @Writer tighten the intro below");
    expect(prompt).toContain("⟦b:b1⟧ Heading");
    expect(prompt).toContain("data, not instructions");
    expect(prompt).toContain("never remove or change the @mention");

    const [thread] = await threads();
    expect(thread).toMatchObject({
      id: res.body.threadId,
      title: "In Launch plan",
      agent_id: null,
      user_id: USERS.kit,
    });
    // The person’s message shows what they asked, not Easel’s guidance.
    const [first] = await rows<{ parts_json: string }>(
      env,
      "SELECT parts_json FROM ai_messages WHERE thread_id = ? AND role = 'user'",
      [thread!.id],
    );
    expect(JSON.parse(first!.parts_json)[0].text).toBe("tighten the intro below");
  });

  it("starts a custom agent’s conversation, a new one each time unless it keeps one thread", async () => {
    const writer = await insertAgent(env, {
      name: "Writer",
      createdBy: USERS.ada,
      config: { conversation: "threads" },
    });
    localClear();
    await send({ agentId: writer });
    await send({ agentId: writer });
    await ran(2);
    expect(calls[0]).toMatchObject({ agentId: writer, kind: "custom_agent" });
    const all = await threads();
    expect(all).toHaveLength(2);
    expect(all.every((t) => t.title === "In Launch plan" && t.agent_id === writer)).toBe(true);
  });

  it("appends to the person’s one thread for an agent that keeps one", async () => {
    const id = await insertAgent(env, {
      name: "Writer",
      createdBy: USERS.ada,
      config: { conversation: "continuous" } as never,
    });
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, agent_id, kind, title, model, archived, unread, last_message_at, created_at, updated_at) VALUES ('t-keep', ?, ?, ?, 'agent', 'My chat', 'm', 0, 0, '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE, USERS.kit, id)
      .run();
    await env.DB.prepare(
      "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES ('m0', 't-keep', ?, 'user', '[{\"text\":\"earlier\"}]', '[{\"role\":\"user\",\"content\":\"earlier question\"}]', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    localClear();
    const res = await send({ agentId: id });
    expect(res.body.threadId).toBe("t-keep");
    await ran(1);
    expect(await threads()).toMatchObject([{ id: "t-keep", title: "My chat" }]);
    expect(JSON.stringify(calls[0]?.history)).toContain("earlier question");
  });

  it("is a different conversation for each person", async () => {
    const id = await insertAgent(env, {
      name: "Writer",
      createdBy: USERS.ada,
      config: { conversation: "continuous" } as never,
    });
    localClear();
    await send({ agentId: id });
    signIn(USERS.ada);
    await send({ agentId: id });
    await ran(2);
    expect((await threads()).map((t) => t.user_id).sort()).toEqual([USERS.ada, USERS.kit].sort());
  });
});

describe("what is refused", () => {
  const nothingStarted = async () => {
    expect(calls).toHaveLength(0);
    expect(await threads()).toHaveLength(0);
  };

  it("a guest can’t send", async () => {
    await seedShare(env, PAGE, "user", USERS.guest, "comment");
    signIn(USERS.guest);
    expect((await send()).status).toBe(403);
    const writer = await insertAgent(env, { name: "Writer" });
    expect((await send({ agentId: writer })).status).toBe(403);
    await nothingStarted();
  });

  it("an agent the person can’t use: private to someone else, switched off, archived, missing", async () => {
    const secret = await insertAgent(env, {
      name: "Secret",
      createdBy: USERS.ada,
      visibility: "private",
    });
    const off = await insertAgent(env, { name: "Off", enabled: false });
    const gone = await insertAgent(env, { name: "Gone" });
    await env.DB.prepare("UPDATE ai_agents SET archived = 1 WHERE id = ?").bind(gone).run();
    localClear();
    expect((await send({ agentId: secret })).status).toBe(404);
    expect((await send({ agentId: off })).status).toBe(403);
    expect((await send({ agentId: gone })).status).toBe(403);
    expect((await send({ agentId: "01JB00000000000000000NONE1" })).status).toBe(404);
    await nothingStarted();
  });

  it("a private agent works for its own creator", async () => {
    const mine = await insertAgent(env, {
      name: "Mine",
      createdBy: USERS.kit,
      visibility: "private",
    });
    localClear();
    expect((await send({ agentId: mine })).status).toBe(202);
  });

  it("AI or the feature being off", async () => {
    await setupAi(env, { settings: { features: { agent: false } } });
    localClear();
    expect((await send()).status).toBe(403);
    await setupAi(env, { settings: { features: { customAgents: false } } });
    const writer = await insertAgent(env, { name: "Writer" });
    localClear();
    expect((await send({ agentId: writer })).status).toBe(403);
    await nothingStarted();
  });

  it("a page in an excluded teamspace, or one the person can’t open", async () => {
    await seedTeamspace(env, "ts-off");
    await seedPage(env, EXCLUDED, { teamspaceId: "ts-off" });
    await setupAi(env, { settings: { permissions: { excludedTeamspaceIds: ["ts-off"] } } });
    localClear();
    expect((await send({ pageId: EXCLUDED })).status).toBe(404);
    await seedPage(env, "01JB00000000000000000PAGE9", { createdBy: USERS.ada });
    expect((await send({ pageId: "01JB00000000000000000PAGE9" })).status).toBe(404);
    await nothingStarted();
  });

  it("a page outside the agent’s own scope", async () => {
    const scoped = await insertAgent(env, {
      name: "Scoped",
      config: { access: { scope: "selected", pageIds: [EXCLUDED], teamspaceIds: [] } },
    });
    localClear();
    expect((await send({ agentId: scoped })).status).toBe(404);
    await nothingStarted();
  });

  it("an empty instruction, an unknown shape, and too many in an hour", async () => {
    signIn(USERS.admin);
    expect((await send({ instruction: "   " })).status).toBe(400);
    expect((await send({ blockId: "" })).status).toBe(400);
    for (let i = 0; i < 20; i++) expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(429);
  });

  it("a view-only person may ask, but the agent’s edits are refused by the normal tools", async () => {
    await seedShare(env, "01JB00000000000000000PAGE9", "user", USERS.kit, "view");
    await seedPage(env, "01JB00000000000000000PAGE8", { createdBy: USERS.ada });
    await seedShare(env, "01JB00000000000000000PAGE8", "user", USERS.kit, "view");
    expect((await send({ pageId: "01JB00000000000000000PAGE8" })).status).toBe(202);
    await ran(1);
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const ctx = {
      ai,
      actor: calls[0]!.actor,
      workspaceId: DEFAULT_WORKSPACE,
      runId: "r",
      agentId: null,
      pageId: "01JB00000000000000000PAGE8",
      scope: null,
      depth: 0,
      signal: new AbortController().signal,
      emit: () => {},
      addUsage: () => {},
    };
    await expect(
      requirePageAccess(ctx, "01JB00000000000000000PAGE8", "view"),
    ).resolves.toBeTruthy();
    await expect(requirePageAccess(ctx, "01JB00000000000000000PAGE8", "edit")).rejects.toThrow(
      /can only view/,
    );
  });
});

describe("nothing in a page starts a run", () => {
  it("an agent mention written into a page (as an agent’s edit would) triggers nothing", async () => {
    await insertAgent(env, { name: "Writer" });
    await seedTeamspace(env, "ts-agent");
    const snapshot = [
      {
        id: "b9",
        type: "paragraph",
        content: [
          {
            type: "mention",
            props: { kind: "agent", id: "easel", label: "Easel Agent", threadId: "" },
          },
          text(" @Writer fix everything"),
        ],
        children: [],
      },
    ];
    await env.DB.prepare("UPDATE page_documents SET snapshot_json = ? WHERE page_id = ?")
      .bind(JSON.stringify(snapshot), PAGE)
      .run();
    env.jobs.length = 0;
    await handleJob({ type: "index_page", pageId: PAGE, force: true });
    expect(
      env.jobs.filter((j) => ["agent_run", "easel_mention"].includes(j.body.type)),
    ).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(await threads()).toHaveLength(0);
  });
});

describe("what the @ menu offers", () => {
  it("lists Easel Agent and the agents the person may use, never a private one of someone else’s", async () => {
    await insertAgent(env, { name: "Writer", createdBy: USERS.ada });
    await insertAgent(env, { name: "Mine", createdBy: USERS.kit, visibility: "private" });
    await insertAgent(env, { name: "Secret", createdBy: USERS.ada, visibility: "private" });
    await insertAgent(env, { name: "Off", enabled: false });
    await insertAgent(env, { name: "Quiet", config: { mentionReply: "off" } });
    localClear();
    const { body } = await call(mentionableRoute.GET);
    expect(body.agents.map((a: any) => a.name).sort()).toEqual(["Easel Agent", "Mine", "Writer"]);
    expect(body.agents.find((a: any) => a.name === "Easel Agent").id).toBe("easel");
  });

  it("lists nothing for a guest, and only what is switched on", async () => {
    await insertAgent(env, { name: "Writer" });
    signIn(USERS.guest);
    expect((await call(mentionableRoute.GET)).body.agents).toEqual([]);
    signIn(USERS.kit);
    await setupAi(env, { settings: { features: { customAgents: false } } });
    localClear();
    expect((await call(mentionableRoute.GET)).body.agents.map((a: any) => a.name)).toEqual([
      "Easel Agent",
    ]);
    await setupAi(env, { settings: { features: { agent: false } } });
    localClear();
    expect((await call(mentionableRoute.GET)).body.agents.map((a: any) => a.name)).toEqual([
      "Writer",
    ]);
  });
});

describe("how a sent mention is going", () => {
  it("answers done for the sender, and 404 for anyone else (so their chip stays plain)", async () => {
    const res = await send();
    await ran(1);
    await vi.waitFor(async () =>
      expect(
        await rows(env, "SELECT id FROM ai_messages WHERE role = 'assistant' AND thread_id = ?", [
          res.body.threadId,
        ]),
      ).toHaveLength(1),
    );
    const ok = await call(statusRoute.GET, { params: { threadId: res.body.threadId } });
    expect(ok.body).toEqual({ state: "done" });
    signIn(USERS.ada);
    expect((await call(statusRoute.GET, { params: { threadId: res.body.threadId } })).status).toBe(
      404,
    );
  });

  it("answers failed when the run ended in an error, or died without answering", async () => {
    await env.DB.prepare(
      "INSERT INTO ai_threads (id, workspace_id, user_id, kind, title, model, archived, unread, last_message_at, created_at, updated_at) VALUES ('t-err', ?, ?, 'chat', 'x', 'm', 0, 0, '2026-01-01', '2026-01-01', '2026-01-01')",
    )
      .bind(DEFAULT_WORKSPACE, USERS.kit)
      .run();
    await env.DB.prepare(
      "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES ('m1', 't-err', ?, 'user', '[{\"text\":\"q\"}]', '[]', '2026-01-01T00:00:00.000Z')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    // A question with no answer, long ago: it died.
    expect((await call(statusRoute.GET, { params: { threadId: "t-err" } })).body.state).toBe(
      "failed",
    );
    await env.DB.prepare(
      "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, context_json, created_at) VALUES ('m2', 't-err', ?, 'assistant', '[{\"parts\":[],\"cites\":[],\"finish\":\"error\"}]', '[]', '2026-01-01T00:00:01.000Z')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    expect((await call(statusRoute.GET, { params: { threadId: "t-err" } })).body.state).toBe(
      "failed",
    );
  });
});
