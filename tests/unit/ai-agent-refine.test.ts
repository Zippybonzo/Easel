import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL, drain, fakeOpenRouter, grantAi, textOf } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { runAgent, stepRetry } = await import("@/server/ai/agent/run");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");
const { timeZoneInput } = await import("@/server/ai/agent/chat");
const { compactHistory, withoutCitations } = await import("@/server/ai/agent/context");
const { buildSystemPrompt } = await import("@/server/ai/agent/prompt");

let env: TestEnv;

const user = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: "Ada Lovelace",
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

async function start(overrides: Partial<Parameters<typeof runAgent>[0]> = {}) {
  await grantAi(env, DEFAULT_WORKSPACE, {});
  localClear();
  const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
  return runAgent({
    ai,
    actor: { user: user("u1"), role: "member" },
    kind: "agent",
    trigger: "chat",
    model: MODEL.id,
    prompt: "What is in the roadmap?",
    toolsets: ["search", "read"],
    ...overrides,
  });
}

beforeEach(async () => {
  env = installTestEnv();
  stepRetry.delaysMs = [0, 0, 0];
  await seedUser(env, "u1", "member");
  signIn("u1");
});

afterEach(() => vi.unstubAllGlobals());

describe("the person's time zone", () => {
  it("reaches the system prompt when it is a real zone, and is ignored when it is not", async () => {
    const fake = fakeOpenRouter([{ text: "Hi." }, { text: "Hi." }]);
    await drain(await start({ toolsets: [], timeZone: "Pacific/Auckland" }));
    await drain(await start({ toolsets: [], timeZone: "Mars/Olympus" }));
    const [auckland, mars] = fake.requests.map((r) => r.body.messages[0].content as string);
    expect(auckland).toContain("time zone is Pacific/Auckland");
    expect(mars).not.toContain("time zone");
  });

  it("is validated in requests: short strings only, and anything unreal is dropped", () => {
    expect(timeZoneInput.parse("Europe/London")).toBe("Europe/London");
    expect(timeZoneInput.parse("Not/AZone")).toBeNull();
    expect(timeZoneInput.parse(undefined)).toBeNull();
    expect(timeZoneInput.parse(null)).toBeNull();
    expect(timeZoneInput.safeParse("x".repeat(65)).success).toBe(false);
    expect(timeZoneInput.safeParse(7).success).toBe(false);
  });
});

describe("the loop", () => {
  it("asks once for an answer when the model ends its tool calls with nothing", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "roadmap" } }] },
      { text: "" },
      { text: "The roadmap ships the agent." },
    ]);
    const { events, result } = await drain(await start());
    expect(textOf(events)).toBe("The roadmap ships the agent.");
    expect(fake.requests).toHaveLength(3);
    const last = fake.requests[2]!.body.messages.at(-1);
    expect(last).toMatchObject({ role: "user" });
    expect(last.content).toMatch(/haven’t written a reply/);
    // The nudge is not part of what the thread keeps.
    expect(result.context.some((m) => m.role === "user")).toBe(false);
    expect(result.context.at(-1)).toMatchObject({
      role: "assistant",
      content: "The roadmap ships the agent.",
    });
  });

  it("does not keep asking a model that stays silent", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "roadmap" } }] },
      { text: "" },
      { text: "" },
      { text: "never reached" },
    ]);
    const { result } = await drain(await start());
    expect(fake.requests).toHaveLength(3);
    expect(result.status).toBe("done");
    expect(result.text).toBe("");
  });

  it("leaves out tools it is told to omit", async () => {
    const fake = fakeOpenRouter([{ text: "Hi." }]);
    await drain(await start({ omitTools: ["search_messages"] }));
    const tools = fake.requests[0]!.body.tools.map((t: any) => t.function?.name);
    expect(tools).toContain("search");
    expect(tools).not.toContain("search_messages");
  });

  it("logs the writes that landed before a stop", async () => {
    fakeOpenRouter([
      {
        calls: [
          { name: "create_page", args: { title: "One" } },
          { name: "create_page", args: { title: "Two" } },
        ],
      },
      { text: "Done." },
    ]);
    const controller = new AbortController();
    const gen = await start({ toolsets: ["write_pages"], signal: controller.signal });
    const events = [];
    for (;;) {
      const next = await gen.next();
      if (next.done) break;
      events.push(next.value);
      // Stop as soon as the first page exists: the second write never starts.
      if (next.value.t === "artifact") controller.abort();
    }
    const logged = await rows<any>(env, "SELECT summary FROM ai_actions");
    expect(logged.map((r) => r.summary)).toEqual(["Created “One”"]);
  });
});

describe("history across replies", () => {
  it("takes citation numbers out of old tool results, because the next reply numbers from [1]", () => {
    expect(withoutCitations('[{"n":2,"id":"A","title":"Plan"}]')).toBe(
      '[{"id":"A","title":"Plan"}]',
    );
    expect(withoutCitations("id: A · cite as [3] · in Docs")).toBe("id: A · in Docs");
    expect(withoutCitations("Comments on “Plan” [4]:\n- x")).toBe("Comments on “Plan”:\n- x");

    const turn = (n: number) => [
      { role: "user" as const, content: `q${n}` },
      {
        role: "assistant" as const,
        content: null,
        tool_calls: [
          { id: `c${n}`, type: "function" as const, function: { name: "search", arguments: "{}" } },
        ],
      },
      { role: "tool" as const, tool_call_id: `c${n}`, content: `[{"n":1,"id":"P${n}"}]` },
      { role: "assistant" as const, content: `answer ${n} [1]` },
    ];
    const history = compactHistory([turn(1), turn(2), turn(3)]);
    const tools = history.filter((m) => m.role === "tool").map((m) => (m as any).content);
    // Oldest turn: stripped. The two most recent are replayed as they were stored.
    expect(tools[0]).toBe('[{"id":"P1"}]');
    expect(tools[1]).toBe('[{"n":1,"id":"P2"}]');
  });

  it("tells the model that numbers start again each reply, and what it can’t do", () => {
    const base = {
      agentName: "Easel Agent",
      personName: "Ada",
      workspaceName: null,
      today: "Sunday, 15 November 2026",
      page: null,
      webSearch: false,
      reviewEdits: false,
      skills: [],
      house: "",
    };
    const prompt = buildSystemPrompt({
      ...base,
      tools: new Set([
        "search",
        "add_comment",
        "add_rows",
        "move_page",
        "edit_page",
        "suggest_edits",
      ]),
    });
    expect(prompt).toMatch(/start again at \[1\] in every reply/);
    expect(prompt).toMatch(/needs something your tools can’t do/);
    expect(prompt).toMatch(/leave comments with add_comment/);
    expect(prompt).toMatch(/look at the database/);
    expect(prompt).toMatch(/Only move pages when explicitly asked/);
    // With comments to review by, suggestions are for changes, not feedback.
    expect(prompt).not.toMatch(/asked for suggestions, a review or feedback/);
    const without = buildSystemPrompt({
      ...base,
      tools: new Set(["search", "edit_page", "suggest_edits"]),
    });
    expect(without).toMatch(/asked for suggestions, a review or feedback/);
    expect(without).not.toMatch(/add_comment/);
  });
});
