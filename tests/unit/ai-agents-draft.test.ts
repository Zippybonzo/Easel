import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, freshEnv, setupAi, signIn } from "./ai-agents-support";
import { type TestEnv, call, seedPage, seedTeamspace } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const draft = await import("@app/api/ai/agents/draft/route");

let env: TestEnv;
let reply: unknown;
let prompts: string[] = [];

beforeEach(async () => {
  env = freshEnv();
  await setupAi(env);
  prompts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      prompts.push(JSON.stringify(body.messages));
      return Response.json({
        id: "x",
        model: "test/model",
        choices: [
          { finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply) } },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0 },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const model = (over: Record<string, unknown> = {}) => ({
  name: "Weekly notes digest",
  art: "pencil",
  color: "blue",
  description: "Lists action items.",
  instructions: "Read last week's notes.",
  toolsets: ["write_pages", "bogus"],
  trigger: {
    type: "schedule",
    every: "week",
    hour: 9,
    weekday: 1,
    day: null,
    teamspace: null,
    database: null,
  },
  starters: [],
  ...over,
});

describe("avatars", () => {
  it("keeps the model's choices valid and falls back to no icon", async () => {
    reply = model({ art: "dragon", color: "blue" });
    expect(
      (await call(draft.POST, { body: { description: "Something useful" } })).body.draft.icon,
    ).toBeNull();
  });

  it("offers exactly the doodles and colours the avatar component draws", async () => {
    const { AVATAR_ARTS, AVATAR_COLORS } = await import("@/server/ai/agents/draft");
    const { AGENT_ART_IDS, AGENT_COLOR_IDS } = await import("@/ui/ai/agent-avatar");
    expect(Object.keys(AVATAR_ARTS).sort()).toEqual([...AGENT_ART_IDS].sort());
    expect([...AVATAR_COLORS].sort()).toEqual([...AGENT_COLOR_IDS].sort());
  });
});

describe("building an agent from a description", () => {
  it("returns a reviewable draft with real toolsets and a schedule, and saves nothing", async () => {
    reply = model();
    const res = await call(draft.POST, {
      body: { description: "Every Monday summarise the notes", timezone: "Europe/London" },
    });
    expect(res.status).toBe(200);
    const d = res.body.draft;
    expect(d).toMatchObject({ name: "Weekly notes digest", icon: "art:pencil:blue" });
    expect(d.config.toolsets).toEqual(["search", "read", "write_pages"]);
    expect(d.triggers[0]).toMatchObject({
      type: "schedule",
      every: "week",
      weekday: 1,
      hour: 9,
      timezone: "Europe/London",
    });
    const { rows } = { rows: await env.DB.prepare("SELECT id FROM ai_agents").all() };
    expect(rows.results).toHaveLength(0);
  });

  it("gives the model the real teamspaces and databases, and maps names back to ids", async () => {
    await seedTeamspace(env, "ts-eng");
    await seedPage(env, "db-bugs", { kind: "database", teamspaceId: "ts-eng", title: "Bugs" });
    reply = model({
      trigger: {
        type: "row_created",
        every: null,
        hour: null,
        weekday: null,
        day: null,
        teamspace: null,
        database: "bugs",
      },
    });
    const res = await call(draft.POST, { body: { description: "Triage new bugs" } });
    expect(prompts[0]).toContain("Bugs");
    expect(res.body.draft.triggers[0]).toMatchObject({
      type: "row_created",
      databaseId: "db-bugs",
    });
  });

  it("drops a row trigger for a database that does not exist, and respects what AI may write", async () => {
    await setupAi(env, { settings: { permissions: { editPages: false, createPages: false } } });
    reply = model({
      trigger: {
        type: "row_created",
        every: null,
        hour: null,
        weekday: null,
        day: null,
        teamspace: null,
        database: "Nothing",
      },
    });
    const res = await call(draft.POST, { body: { description: "x y z" } });
    expect(res.body.draft.triggers).toEqual([]);
    expect(res.body.draft.config.toolsets).not.toContain("write_pages");
  });

  it("is for builders only and needs a description", async () => {
    await setupAi(env, { settings: { access: { build: "admins" } } });
    signIn(USERS.kit);
    expect((await call(draft.POST, { body: { description: "Do something useful" } })).status).toBe(
      403,
    );
    signIn(USERS.owner);
    expect((await call(draft.POST, { body: { description: "" } })).status).toBe(400);
  });
});

describe("a model that gets the shape wrong", () => {
  it("keeps weekday schedules", async () => {
    reply = model({
      trigger: {
        type: "schedule",
        every: "weekday",
        hour: 8,
        weekday: null,
        day: null,
        teamspace: null,
        database: null,
      },
    });
    const res = await call(draft.POST, { body: { description: "Every weekday morning" } });
    expect(res.body.draft.triggers[0]).toMatchObject({
      type: "schedule",
      every: "weekday",
      hour: 8,
    });
  });

  it("ignores values of the wrong type instead of failing", async () => {
    reply = model({
      name: 42,
      description: ["x"],
      instructions: null,
      toolsets: "search",
      starters: "ask me",
      trigger: "daily",
    });
    const res = await call(draft.POST, { body: { description: "Something useful" } });
    expect(res.status).toBe(200);
    expect(res.body.draft).toMatchObject({ name: "New agent", description: "", instructions: "" });
    expect(res.body.draft.config.toolsets).toEqual(["search", "read"]);
    expect(res.body.draft.config.starters).toEqual([]);
    expect(res.body.draft.triggers).toEqual([]);
  });

  it("keeps starters within what the editor accepts", async () => {
    reply = model({ starters: ["x".repeat(500), "  ", "Summarise today"] });
    const res = await call(draft.POST, { body: { description: "Something useful" } });
    expect(res.body.draft.config.starters).toHaveLength(2);
    expect(res.body.draft.config.starters[0]).toHaveLength(200);
  });
});
