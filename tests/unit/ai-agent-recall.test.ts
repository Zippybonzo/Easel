import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL, drain, fakeOpenRouter, grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { runAgent } = await import("@/server/ai/agent/run");
const { searchMessagesTool, messageText, snippetAround } = await import(
  "@/server/ai/agent/tools/messages"
);
const { appendEvent } = await import("@/server/ai/run-log");
const { createThread, saveUserMessage, saveAssistantMessage } = await import("@/server/ai/threads");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;

const user = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: null,
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

const userTurn = (text: string) => ({
  text,
  page: null,
  selection: null,
  skill: null,
  mentions: [],
  mode: "ask" as const,
});

async function say(threadId: string, who: "user" | "assistant", text: string, userId = "u1") {
  if (who === "user")
    await saveUserMessage({
      threadId,
      workspaceId: DEFAULT_WORKSPACE,
      turn: userTurn(text),
      context: { role: "user", content: text },
    });
  else
    await saveAssistantMessage({
      threadId,
      workspaceId: DEFAULT_WORKSPACE,
      turn: { parts: [{ type: "text", text }], cites: [] } as never,
      context: [{ role: "assistant", content: text }],
      model: MODEL.id,
      runId: null,
    });
  void userId;
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "u1", "member");
  await seedUser(env, "u2", "member");
  signIn("u1");
  await grantAi(env, DEFAULT_WORKSPACE, {});
  localClear();
});

afterEach(() => vi.unstubAllGlobals());

async function toolCtx(threadId: string | null, agentId: string | null = null, userId = "u1") {
  return {
    ai: await resolveAi(DEFAULT_WORKSPACE, "member"),
    actor: { user: user(userId), role: "member" as const },
    workspaceId: DEFAULT_WORKSPACE,
    runId: "r1",
    agentId,
    threadId,
    pageId: null,
    scope: null,
    depth: 0,
    signal: new AbortController().signal,
    emit: () => {},
    addUsage: () => {},
  };
}

describe("search_messages", () => {
  it("finds earlier messages in this conversation, from either side", async () => {
    const thread = await createThread({
      workspaceId: DEFAULT_WORKSPACE,
      userId: "u1",
      kind: "chat",
      model: MODEL.id,
    });
    await say(thread.id, "user", "Please remember the launch date is 14 March.");
    await say(thread.id, "assistant", "Noted: launch on 14 March.");
    await say(thread.id, "user", "Unrelated chatter about lunch.");
    const result = await searchMessagesTool.run({ query: "launch date" }, await toolCtx(thread.id));
    const hits = JSON.parse(result.content) as { from: string; text: string }[];
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ from: "the person" });
    expect(hits[0]!.text).toContain("14 March");
    const both = JSON.parse(
      (await searchMessagesTool.run({ query: "launch" }, await toolCtx(thread.id))).content,
    ) as { from: string }[];
    expect(both.map((h) => h.from).sort()).toEqual(["the person", "you"]);
  });

  it("says so when nothing matches, and never reads another person's conversations", async () => {
    const mine = await createThread({
      workspaceId: DEFAULT_WORKSPACE,
      userId: "u1",
      kind: "chat",
      model: MODEL.id,
    });
    const theirs = await createThread({
      workspaceId: DEFAULT_WORKSPACE,
      userId: "u2",
      kind: "chat",
      model: MODEL.id,
    });
    await say(mine.id, "user", "Nothing secret here.");
    await say(theirs.id, "user", "The password is swordfish.");
    const none = await searchMessagesTool.run({ query: "swordfish" }, await toolCtx(mine.id));
    expect(none.content).toMatch(/No earlier messages/);
    const everywhere = await searchMessagesTool.run(
      { query: "swordfish", scope: "all" },
      await toolCtx(mine.id),
    );
    expect(everywhere.content).toMatch(/No earlier messages/);
    // Pointing the thread id at someone else's conversation reads nothing either.
    const stolen = await searchMessagesTool.run({ query: "swordfish" }, await toolCtx(theirs.id));
    expect(stolen.content).toMatch(/No earlier messages/);
  });

  it("scope all stays with this agent's conversations", async () => {
    const a = await createThread({
      workspaceId: DEFAULT_WORKSPACE,
      userId: "u1",
      kind: "chat",
      model: MODEL.id,
    });
    const b = await createThread({
      workspaceId: DEFAULT_WORKSPACE,
      userId: "u1",
      kind: "chat",
      model: MODEL.id,
    });
    await say(a.id, "user", "Budget is forty thousand.");
    const found = await searchMessagesTool.run(
      { query: "budget", scope: "all" },
      await toolCtx(b.id),
    );
    expect(JSON.parse(found.content)).toHaveLength(1);
  });

  it("extracts text and centres a snippet on the match", () => {
    expect(
      messageText({ role: "user", parts_json: JSON.stringify([{ text: "hello there" }]) }),
    ).toBe("hello there");
    expect(
      messageText({
        role: "assistant",
        parts_json: JSON.stringify([
          {
            parts: [
              { type: "tools", steps: [] },
              { type: "text", text: "the answer" },
            ],
          },
        ]),
      }),
    ).toBe("the answer");
    const long = `${"filler ".repeat(100)}NEEDLE ${"filler ".repeat(100)}`;
    expect(snippetAround(long, ["needle"])).toContain("NEEDLE");
    expect(snippetAround(long, ["needle"]).length).toBeLessThan(400);
  });
});

describe("messages sent while the agent works", () => {
  it("are shown to the model before its next step", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "roadmap" } }] },
      { text: "Understood, switching." },
    ]);
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    let calls = 0;
    const { events } = await drain(
      runAgent({
        ai,
        actor: { user: user("u1"), role: "member" },
        kind: "agent",
        trigger: "chat",
        model: MODEL.id,
        prompt: "Summarise the roadmap",
        toolsets: ["search"],
        // Nothing yet at the first step; a message has arrived by the second.
        interjections: () => (++calls === 2 ? ["Actually, focus on Q3 only."] : []),
      }),
    );
    expect(events.at(-1)).toMatchObject({ t: "done", finish: "stop" });
    expect(fake.requests).toHaveLength(2);
    const first = JSON.stringify(fake.requests[0]!.body.messages);
    const second = fake.requests[1]!.body.messages as { role: string; content: string }[];
    expect(first).not.toContain("focus on Q3");
    const last = second.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content).toContain("Actually, focus on Q3 only.");
    // The earlier part of the run is untouched: the interjection is added, not inserted.
    expect(second.slice(0, -1).some((m) => m.content?.includes?.("focus on Q3"))).toBe(false);
  });
});

describe("the live run log", () => {
  it("joins neighbouring text and thinking deltas but keeps other events apart", () => {
    const log: Parameters<typeof appendEvent>[0] = [];
    for (const v of ["a", "b", "c"]) appendEvent(log, { t: "reasoning", v });
    for (const v of ["x", "y"]) appendEvent(log, { t: "text", v });
    appendEvent(log, { t: "reasoning", v: "again" });
    appendEvent(log, { t: "cite", n: 1, title: "A page" });
    expect(log).toEqual([
      { t: "reasoning", v: "abc" },
      { t: "text", v: "xy" },
      { t: "reasoning", v: "again" },
      { t: "cite", n: 1, title: "A page" },
    ]);
  });
});
