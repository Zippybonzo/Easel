import { beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, freshEnv, setupAi, signIn } from "./ai-agents-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  rows,
  seedMembership,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const list = await import("@app/api/ai/agents/route");
const one = await import("@app/api/ai/agents/[agentId]/route");
const dup = await import("@app/api/ai/agents/[agentId]/duplicate/route");
const hook = await import("@app/api/ai/agents/[agentId]/webhook/route");

let env: TestEnv;
const input = (over: Record<string, unknown> = {}) => ({
  name: "Weekly digest",
  description: "Summarises the week",
  instructions: "Summarise.",
  config: {
    toolsets: ["search", "read"],
    access: { scope: "creator", pageIds: [], teamspaceIds: [] },
    subAgentIds: [],
    connectionIds: [],
    skillIds: [],
    maxSteps: 10,
    starters: [],
  },
  triggers: [],
  ...over,
});
const create = async (body: Record<string, unknown> = {}) => {
  const res = await call(list.POST, { body: input(body) });
  expect(res.status).toBe(201);
  return res.body.agent as { id: string };
};

beforeEach(async () => {
  env = freshEnv();
  await setupAi(env);
});

describe("agent CRUD authorisation", () => {
  it("lets a member build by default and records them as the creator", async () => {
    signIn(USERS.kit);
    const a = await create();
    const got = await call(one.GET, { params: { agentId: a.id } });
    expect(got.body.agent.createdBy).toBe(USERS.kit);
    expect(got.body.agent.canEdit).toBe(true);
  });

  it("refuses a member when only admins may build", async () => {
    await setupAi(env, { settings: { access: { build: "admins" } } });
    signIn(USERS.kit);
    expect((await call(list.POST, { body: input() })).status).toBe(403);
    signIn(USERS.admin);
    expect((await call(list.POST, { body: input() })).status).toBe(201);
  });

  it("a member edits only their own agents; an admin edits any shared one", async () => {
    signIn(USERS.kit);
    const a = await create();
    signIn(USERS.ada);
    const denied = await call(one.PATCH, { params: { agentId: a.id }, body: { name: "Mine now" } });
    expect(denied.status).toBe(403);
    const viewed = await call(one.GET, { params: { agentId: a.id } });
    expect(viewed.body.agent.canEdit).toBe(false);
    signIn(USERS.admin);
    const ok = await call(one.PATCH, { params: { agentId: a.id }, body: { name: "Renamed" } });
    expect(ok.status).toBe(200);
    expect(ok.body.agent.name).toBe("Renamed");
  });

  it("keeps a private agent private, even from admins", async () => {
    signIn(USERS.kit);
    const a = await create({ visibility: "private" });
    signIn(USERS.admin);
    expect((await call(one.GET, { params: { agentId: a.id } })).status).toBe(404);
    expect((await call(one.PATCH, { params: { agentId: a.id }, body: { name: "x" } })).status).toBe(
      404,
    );
    expect((await call(list.GET)).body.agents).toHaveLength(0);
    signIn(USERS.kit);
    expect((await call(list.GET)).body.agents).toHaveLength(1);
  });

  it("answers 404 for an agent in another workspace", async () => {
    signIn(USERS.kit);
    const a = await create();
    await seedWorkspace(env, "ws-other");
    await seedUser(env, "01TESTELSE0000000000000000", "member", { workspaceId: "ws-other" });
    await env.DB.prepare("UPDATE ai_agents SET workspace_id = 'ws-other' WHERE id = ?")
      .bind(a.id)
      .run();
    expect((await call(one.GET, { params: { agentId: a.id } })).status).toBe(404);
    expect((await call(one.DELETE, { params: { agentId: a.id } })).status).toBe(404);
  });

  it("rejects references to things outside the workspace", async () => {
    signIn(USERS.kit);
    const bad = await call(list.POST, {
      body: input({
        config: {
          ...input().config,
          access: { scope: "selected", pageIds: [], teamspaceIds: ["nope"] },
        },
      }),
    });
    expect(bad.status).toBe(400);
    const conn = await call(list.POST, {
      body: input({ config: { ...input().config, connectionIds: ["missing"] } }),
    });
    expect(conn.status).toBe(400);
    await seedTeamspace(env, "ts-1");
    const fine = await call(list.POST, {
      body: input({
        config: {
          ...input().config,
          access: { scope: "selected", pageIds: [], teamspaceIds: ["ts-1"] },
        },
      }),
    });
    expect(fine.status).toBe(201);
  });

  it("refuses a model the workspace does not offer to custom agents", async () => {
    signIn(USERS.kit);
    expect((await call(list.POST, { body: input({ model: "other/unknown" }) })).status).toBe(400);
    expect((await call(list.POST, { body: input({ model: "test/other" }) })).status).toBe(201);
  });

  it("refuses sub-agent loops and self-calls", async () => {
    signIn(USERS.kit);
    const a = await create({ name: "A" });
    const b = await create({ name: "B", config: { ...input().config, subAgentIds: [a.id] } });
    const loop = await call(one.PATCH, {
      params: { agentId: a.id },
      body: { config: { subAgentIds: [b.id] } },
    });
    expect(loop.status).toBe(400);
    const self = await call(one.PATCH, {
      params: { agentId: a.id },
      body: { config: { subAgentIds: [a.id] } },
    });
    expect(self.status).toBe(400);
  });

  it("is refused for guests and when custom agents are off", async () => {
    signIn(USERS.guest);
    expect((await call(list.GET)).status).toBeGreaterThanOrEqual(403);
    await setupAi(env, { settings: { features: { customAgents: false } } });
    signIn(USERS.kit);
    expect((await call(list.GET)).status).toBe(403);
  });
});

describe("icons", () => {
  it("accepts an avatar or a short emoji and nothing else", async () => {
    signIn(USERS.kit);
    for (const icon of ["art:robot:teal", "🧹", null])
      expect((await call(list.POST, { body: input({ icon }) })).status).toBe(201);
    for (const icon of [
      "<img src=x onerror=1>",
      "javascript:alert(1)",
      "art:robot:teal:extra",
      "abc",
      "🧹🧹🧹🧹🧹🧹🧹🧹🧹🧹",
    ])
      expect((await call(list.POST, { body: input({ icon }) })).status, icon).toBe(400);
  });
});

describe("enable, archive, duplicate", () => {
  it("computes next_run_at on save and clears it when switched off or archived", async () => {
    signIn(USERS.kit);
    const a = await create({
      triggers: [{ type: "schedule", every: "day", hour: 9, timezone: "UTC" }],
    });
    const [row] = await rows<{ next_run_at: string | null }>(
      env,
      "SELECT next_run_at FROM ai_agents WHERE id = ?",
      [a.id],
    );
    expect(row?.next_run_at).toMatch(/T09:00:00/);
    await call(one.PATCH, { params: { agentId: a.id }, body: { enabled: false } });
    expect(
      (
        await rows<{ n: string | null }>(
          env,
          "SELECT next_run_at AS n FROM ai_agents WHERE id = ?",
          [a.id],
        )
      )[0]?.n,
    ).toBeNull();
    await call(one.PATCH, { params: { agentId: a.id }, body: { enabled: true } });
    await call(one.DELETE, { params: { agentId: a.id } });
    const after = (
      await rows<{ n: string | null; archived: number; enabled: number }>(
        env,
        "SELECT next_run_at AS n, archived, enabled FROM ai_agents WHERE id = ?",
        [a.id],
      )
    )[0];
    expect(after).toMatchObject({ n: null, archived: 1, enabled: 0 });
    expect((await call(list.GET)).body.agents).toHaveLength(0);
  });

  it("duplicates as a private, switched-off copy without the webhook", async () => {
    signIn(USERS.kit);
    const a = await create({ triggers: [{ type: "webhook" }] });
    await call(hook.POST, { params: { agentId: a.id } });
    signIn(USERS.ada);
    const copy = await call(dup.POST, { params: { agentId: a.id } });
    expect(copy.status).toBe(201);
    expect(copy.body.agent).toMatchObject({
      visibility: "private",
      enabled: false,
      hasWebhook: false,
      createdBy: USERS.ada,
    });
  });
});

describe("webhook tokens", () => {
  it("shows the token once and stores only a hash", async () => {
    signIn(USERS.kit);
    const a = await create({ triggers: [{ type: "webhook" }] });
    const made = await call(hook.POST, { params: { agentId: a.id } });
    expect(made.body.token).toMatch(/^eah_[0-9a-f]{48}$/);
    expect(made.body.url).toContain(made.body.token);
    const [row] = await rows<{ webhook_token_hash: string }>(
      env,
      "SELECT webhook_token_hash FROM ai_agents WHERE id = ?",
      [a.id],
    );
    expect(row?.webhook_token_hash).toBeTruthy();
    expect(row?.webhook_token_hash).not.toContain(made.body.token);
    const read = await call(one.GET, { params: { agentId: a.id } });
    expect(JSON.stringify(read.body)).not.toContain(made.body.token);
    expect(read.body.agent.hasWebhook).toBe(true);
    const rotated = await call(hook.POST, { params: { agentId: a.id } });
    expect(rotated.body.token).not.toBe(made.body.token);
  });
});

describe("editing someone else's agent", () => {
  it("lets an admin switch it off even when it points at the creator's private page", async () => {
    signIn(USERS.kit);
    await seedPage(env, "kit-private", { createdBy: USERS.kit });
    const a = await create({
      config: {
        ...input().config,
        access: { scope: "selected", pageIds: ["kit-private"], teamspaceIds: [] },
      },
    });
    signIn(USERS.admin);
    const off = await call(one.PATCH, { params: { agentId: a.id }, body: { enabled: false } });
    expect(off.status).toBe(200);
    expect(off.body.agent.enabled).toBe(false);
    // Adding a page the admin cannot see is still refused.
    await seedPage(env, "kit-other", { createdBy: USERS.kit });
    const widen = await call(one.PATCH, {
      params: { agentId: a.id },
      body: {
        config: {
          access: { scope: "selected", pageIds: ["kit-private", "kit-other"], teamspaceIds: [] },
        },
      },
    });
    expect(widen.status).toBe(400);
  });
});

describe("saving keeps the schedule steady", () => {
  const nextRun = async (id: string) =>
    (
      await rows<{ n: string | null }>(env, "SELECT next_run_at AS n FROM ai_agents WHERE id = ?", [
        id,
      ])
    )[0]?.n;

  it("does not move a due run when only the name changes, and does when the schedule does", async () => {
    signIn(USERS.kit);
    const a = await create({
      triggers: [{ type: "schedule", every: "day", hour: 9, timezone: "UTC" }],
    });
    await env.DB.prepare(
      "UPDATE ai_agents SET next_run_at = '2020-01-01T09:00:00.000Z' WHERE id = ?",
    )
      .bind(a.id)
      .run();
    await call(one.PATCH, { params: { agentId: a.id }, body: { name: "Renamed" } });
    expect(await nextRun(a.id)).toBe("2020-01-01T09:00:00.000Z");
    await call(one.PATCH, {
      params: { agentId: a.id },
      body: { triggers: [{ type: "schedule", every: "day", hour: 10, timezone: "UTC" }] },
    });
    expect((await nextRun(a.id)) ?? "").toMatch(/T10:00:00/);
  });

  it("gives repeated trigger ids new ones", async () => {
    signIn(USERS.kit);
    const a = await create({
      triggers: [
        { id: "same", type: "webhook" },
        { id: "same", type: "comment_mention" },
      ],
    });
    const got = await call(one.GET, { params: { agentId: a.id } });
    const ids = (got.body.agent.triggers as { id: string }[]).map((t) => t.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("webhook trigger removal", () => {
  it("revokes the address when the webhook trigger is taken away", async () => {
    signIn(USERS.kit);
    const a = await create({ triggers: [{ type: "webhook" }] });
    await call(hook.POST, { params: { agentId: a.id } });
    await call(one.PATCH, { params: { agentId: a.id }, body: { name: "Same agent" } });
    expect((await call(one.GET, { params: { agentId: a.id } })).body.agent.hasWebhook).toBe(true);
    await call(one.PATCH, { params: { agentId: a.id }, body: { triggers: [] } });
    expect((await call(one.GET, { params: { agentId: a.id } })).body.agent.hasWebhook).toBe(false);
  });
});

void DEFAULT_WORKSPACE;
void seedMembership;
