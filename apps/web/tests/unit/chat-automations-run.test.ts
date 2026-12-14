import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => import("./support/next-headers"));

const state = {
  rules: [] as Record<string, unknown>[],
  entitled: true,
  claims: new Set<string>(),
  enqueued: [] as unknown[],
  posted: [] as Record<string, unknown>[],
  whispers: [] as unknown[][],
};

vi.mock("@/server/db/client", () => ({
  all: async (sql: string) => (sql.includes("chat_automations") ? state.rules : []),
  first: async (sql: string, args: unknown[]) =>
    sql.includes("chat_automations") ? (state.rules.find((r) => r.id === args[0]) ?? null) : null,
  run: async () => ({}),
  raw: () => ({
    prepare: () => ({ bind: (...a: unknown[]) => ({ args: a }) }),
    batch: async (stmts: { args: unknown[] }[]) => void state.whispers.push(stmts.at(-1)!.args),
  }),
}));
vi.mock("@/server/plans", () => ({
  hasFeature: async () => state.entitled,
  requireFeature: async () => {},
}));
vi.mock("@/server/ai/agents/claims", () => ({
  claim: async (key: string) => {
    if (state.claims.has(key)) return false;
    state.claims.add(key);
    return true;
  },
}));
vi.mock("@/server/queue/producer", () => ({
  enqueue: async (job: unknown) => void state.enqueued.push(job),
}));
vi.mock("@/server/ai/openrouter", () => ({
  openRouterConfigured: () => true,
  MODEL_UNAVAILABLE: "model_unavailable",
}));
vi.mock("@/server/ai/complete", () => ({ generateText: async () => ({ text: "" }) }));
vi.mock("@/server/ai/config", () => ({
  modelFor: () => "m",
  liveModels: () => ["m"],
  requireAiForWorkspace: async () => ({}),
}));
vi.mock("@/server/ai/agents/mention-run", () => ({ fence: (t: string) => t }));
vi.mock("@/server/ai/agents/acting", () => ({ lookupActor: async () => ({ ok: false }) }));
vi.mock("@/server/chat/agents", () => ({ roomContext: async () => "" }));
vi.mock("@/server/chat/access", () => ({
  loadRoom: async (_w: string, id: string) => ({ id, workspace_id: "w", last_seq: 5 }),
  requireRoom: async () => ({}),
  roomAccess: async () => ({}),
}));
vi.mock("@/server/chat/messages", () => ({
  insertMessage: async (input: Record<string, unknown>) => {
    state.posted.push(input);
    return { id: "bot-msg" };
  },
  hydrate: async () => ({ messages: [{ id: "bot-msg" }], people: {}, agents: {} }),
  fanOut: () => {},
}));
vi.mock("@/server/chat/realtime", () => ({ later: () => {}, publishToRoom: async () => {} }));
vi.mock("@/server/tenancy/membership", () => ({ roleAtLeast: () => true }));

const { respondToMessage } = await import("@/server/chat/automations");
const { localClear } = await import("@/server/cache/local");

const rule = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  workspace_id: "w",
  room_id: null,
  name: "Wifi",
  enabled: 1,
  include_dms: 0,
  keywords_json: JSON.stringify(["wifi"]),
  match_mode: "word",
  reply_mode: "text",
  visibility: "public",
  reply_text: "Hi {user}, the password is on the fridge",
  ai_prompt: "",
  cooldown_seconds: 60,
  run_count: 0,
  last_run_at: null,
  last_error: null,
  created_by: "u",
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  ...over,
});
const ctx = {
  user: { id: "U1", username: "ada", globalName: "Ada" },
  workspaceId: "w",
  role: "member",
} as never;
const channel = {
  id: "r1",
  workspace_id: "w",
  kind: "channel",
  name: "general",
  archived_at: null,
  last_seq: 5,
} as never;
const dm = {
  id: "r2",
  workspace_id: "w",
  kind: "dm",
  name: null,
  archived_at: null,
  last_seq: 5,
} as never;
const msg = (body: string, over: Record<string, unknown> = {}) => ({
  id: "m1",
  seq: 5,
  agent_id: null,
  kind: "text",
  body,
  ...over,
});

beforeEach(() => {
  localClear();
  state.rules = [rule()];
  state.entitled = true;
  state.claims.clear();
  state.enqueued = [];
  state.posted = [];
  state.whispers = [];
});

describe("answering a message", () => {
  it("posts a public text reply as the bot, replying to the message", async () => {
    await respondToMessage({ ctx, room: channel, message: msg("what's the wifi?") });
    expect(state.posted).toHaveLength(1);
    expect(state.posted[0]).toMatchObject({
      agentId: "bot",
      replyToId: "m1",
      body: "Hi Ada, the password is on the fridge",
    });
  });

  it("stays quiet without a match, for agents and system lines, and on an archived room", async () => {
    await respondToMessage({ ctx, room: channel, message: msg("hello") });
    await respondToMessage({ ctx, room: channel, message: msg("wifi", { agent_id: "bot" }) });
    await respondToMessage({ ctx, room: channel, message: msg("wifi", { kind: "system" }) });
    await respondToMessage({
      ctx,
      room: { ...(channel as object), archived_at: "x" } as never,
      message: msg("wifi"),
    });
    expect(state.posted).toHaveLength(0);
  });

  it("does nothing when the plan lacks automations", async () => {
    state.entitled = false;
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    expect(state.posted).toHaveLength(0);
  });

  it("waits out the cooldown", async () => {
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    await respondToMessage({ ctx, room: channel, message: msg("wifi again", { id: "m2" }) });
    expect(state.posted).toHaveLength(1);
  });

  it("keeps workspace-wide rules out of DMs, but not rules for that DM", async () => {
    await respondToMessage({ ctx, room: dm, message: msg("wifi") });
    expect(state.posted).toHaveLength(0);
    state.rules = [rule({ room_id: "r2" })];
    localClear();
    await respondToMessage({ ctx, room: dm, message: msg("wifi") });
    expect(state.posted).toHaveLength(1);
  });

  it("reaches DMs only with a workspace-wide text rule that opts in", async () => {
    state.rules = [rule({ include_dms: 1 })];
    await respondToMessage({ ctx, room: dm, message: msg("wifi") });
    expect(state.posted).toHaveLength(1);
    state.posted = [];
    state.claims.clear();
    localClear();
    state.rules = [rule({ include_dms: 1, reply_mode: "ai", ai_prompt: "Help" })];
    await respondToMessage({ ctx, room: dm, message: msg("wifi") });
    expect(state.enqueued).toHaveLength(0);
  });

  it("skips rules for other rooms", async () => {
    state.rules = [rule({ room_id: "other" })];
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    expect(state.posted).toHaveLength(0);
  });

  it("answers privately with a whisper, not a message", async () => {
    state.rules = [rule({ visibility: "private" })];
    const out = await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    expect(state.posted).toHaveLength(0);
    expect(out.whispers).toHaveLength(1);
    expect(out.whispers[0]).toMatchObject({ afterSeq: 5, replyToId: "m1" });
    expect(state.whispers).toHaveLength(1);
  });

  it("gives private rules a cooldown per person", async () => {
    state.rules = [rule({ visibility: "private" })];
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    const other = {
      ...(ctx as object),
      user: { id: "U2", username: "bo", globalName: "Bo" },
    } as never;
    const out = await respondToMessage({
      ctx: other,
      room: channel,
      message: msg("wifi", { id: "m2" }),
    });
    expect(out.whispers).toHaveLength(1);
  });

  it("queues AI rules and reports the bot as working", async () => {
    state.rules = [rule({ reply_mode: "ai", ai_prompt: "Help", reply_text: "" })];
    const out = await respondToMessage({ ctx, room: channel, message: msg("wifi?") });
    expect(state.posted).toHaveLength(0);
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      type: "chat_automation",
      automationId: "a1",
      userId: "U1",
      keyword: "wifi",
    });
    expect(out.woken).toEqual(["bot"]);
    expect(out.privateWoken).toBe(false);
  });

  it("flags a private AI answer so only the asker waits for it", async () => {
    state.rules = [rule({ reply_mode: "ai", ai_prompt: "Help", visibility: "private" })];
    const out = await respondToMessage({ ctx, room: channel, message: msg("wifi?") });
    expect(out.privateWoken).toBe(true);
  });

  it("answers at most three rules per message", async () => {
    state.rules = ["a", "b", "c", "d"].map((id) => rule({ id }));
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    expect(state.posted).toHaveLength(3);
  });

  it("honours a rule switched off since the cache filled", async () => {
    await respondToMessage({ ctx, room: channel, message: msg("hello") }); // fills the cache
    state.rules = [rule({ enabled: 0 })];
    await respondToMessage({ ctx, room: channel, message: msg("wifi") });
    expect(state.posted).toHaveLength(0);
  });
});
