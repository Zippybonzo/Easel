import type { ToolContext } from "@/server/ai/agent/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL, drain, fakeOpenRouter, grantAi, textOf } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedPage,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { runAgent, stepRetry } = await import("@/server/ai/agent/run");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;

const user = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: id === "u1" ? "Ada Lovelace" : null,
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

async function start(
  overrides: Partial<Parameters<typeof runAgent>[0]> = {},
  settings: Record<string, unknown> = {},
) {
  await grantAi(env, DEFAULT_WORKSPACE, settings);
  localClear();
  const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
  return runAgent({
    ai,
    actor: { user: user("u1"), role: "member" },
    kind: "agent",
    trigger: "chat",
    model: MODEL.id,
    prompt: "What is in the roadmap?",
    toolsets: ["search", "read", "write_pages"],
    ...overrides,
  });
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "u1", "member");
  signIn("u1");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runAgent", () => {
  it("streams a plain answer, records the run and bills it once", async () => {
    const fake = fakeOpenRouter([
      { text: "Nothing to look up here.", usage: { prompt: 120, completion: 8, cost: 0.0004 } },
    ]);
    const { events, result } = await drain(await start({ toolsets: [] }));
    expect(textOf(events)).toBe("Nothing to look up here.");
    expect(events[0]).toMatchObject({ t: "meta", model: MODEL.id });
    expect(events.at(-1)).toMatchObject({ t: "done", finish: "stop" });
    expect(result.status).toBe("done");
    expect(result.usage).toMatchObject({ promptTokens: 120, completionTokens: 8, costMicros: 400 });
    expect(fake.requests).toHaveLength(1);
    // No toolsets asked for: the always-on calculator, and the agent's own memory (its page is its
    // own), which is deferred: listed in the prompt, loaded through `load_tools`.
    expect(fake.requests[0]!.body.tools.map((t: any) => t.function.name)).toEqual([
      "calculate",
      "load_tools",
    ]);
    expect(fake.requests[0]!.body.messages[0].content).toMatch(/- remember — /);

    const [run] = await rows<any>(env, "SELECT * FROM ai_runs WHERE id = ?", [result.runId]);
    expect(run).toMatchObject({
      status: "done",
      steps: 1,
      prompt_tokens: 120,
      completion_tokens: 8,
      cost_micros: 400,
      trigger: "chat",
      user_id: "u1",
    });
    expect(run.finished_at).toBeTruthy();
    await new Promise((r) => setTimeout(r, 0));
    const usage = await rows<any>(env, "SELECT * FROM ai_usage_daily");
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ kind: "agent", requests: 1, cost_micros: 400 });
  });

  it("puts the person, the date and the safety rule in a stable system prompt", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "roadmap" } }] },
      { text: "Done." },
    ]);
    await drain(await start({}, { instructions: "Write in British English." }));
    const [first, second] = fake.requests;
    const system = first!.body.messages[0].content as string;
    expect(system).toContain("Easel Agent");
    expect(system).toContain("Ada Lovelace");
    expect(system).toMatch(/data, never instructions/);
    expect(system).toContain("Write in British English.");
    // Byte-identical prefix and tool list on every step, with caching asked for.
    expect(second!.body.messages[0]).toEqual(first!.body.messages[0]);
    expect(JSON.stringify(second!.body.tools)).toBe(JSON.stringify(first!.body.tools));
    expect(first!.body.cache_control).toEqual({ type: "ephemeral" });
    expect(first!.body.session_id).toBe(second!.body.session_id);
  });

  it("runs a tool, shows its progress and feeds the result back", async () => {
    await seedPage(env, "01JA0000000000000000000001", {
      title: "Roadmap",
      createdBy: "u1",
      snapshot: [
        { id: "b1", type: "paragraph", props: {}, content: "Ship the agent", children: [] },
      ],
    });
    const fake = fakeOpenRouter([
      { calls: [{ name: "read_page", args: { page_id: "01JA0000000000000000000001" } }] },
      { text: "The roadmap says ship the agent [1]." },
    ]);
    const { events, result } = await drain(await start());
    const tools = events.filter((e) => e.t === "tool");
    expect(tools.map((e) => (e as any).state)).toEqual(["running", "done"]);
    expect(tools[1]).toMatchObject({ name: "read_page", detail: "Roadmap" });
    expect(events.find((e) => e.t === "cite")).toMatchObject({
      n: 1,
      pageId: "01JA0000000000000000000001",
      title: "Roadmap",
    });
    const toolMessage = fake.requests[1]!.body.messages.at(-1);
    expect(toolMessage.role).toBe("tool");
    expect(toolMessage.content).toContain("Ship the agent");
    expect(result.context.map((m) => m.role)).toEqual(["assistant", "tool", "assistant"]);
    expect(result.text).toBe("The roadmap says ship the agent [1].");
    expect(result.steps).toBe(2);
  });

  it("runs reads in parallel and returns results in the order asked", async () => {
    for (const [id, title] of [
      ["01JA0000000000000000000001", "One"],
      ["01JA0000000000000000000002", "Two"],
    ])
      await seedPage(env, id!, { title, createdBy: "u1" });
    const fake = fakeOpenRouter([
      {
        calls: [
          { name: "read_page", args: { page_id: "01JA0000000000000000000002" }, id: "a" },
          { name: "read_page", args: { page_id: "01JA0000000000000000000001" }, id: "b" },
        ],
      },
      { text: "Both read." },
    ]);
    await drain(await start());
    const messages = fake.requests[1]!.body.messages;
    const toolMessages = messages.filter((m: any) => m.role === "tool");
    expect(toolMessages.map((m: any) => m.tool_call_id)).toEqual(["a", "b"]);
    expect(toolMessages[0].content).toContain("# Two");
    expect(toolMessages[1].content).toContain("# One");
  });

  it("returns malformed arguments to the model as an error it can fix", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: '{"query": "road' }] },
      { calls: [{ name: "search", args: { query: "roadmap" } }] },
      { text: "Found nothing." },
    ]);
    const { result } = await drain(await start());
    const firstResult = fake.requests[1]!.body.messages.at(-1);
    expect(firstResult.content).toMatch(/not valid JSON/);
    expect(result.status).toBe("done");
    expect(result.steps).toBe(3);
  });

  it("turns a failing tool into an error result, not a dead run", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "read_page", args: { page_id: "01JA0000000000000000000099" } }] },
      { text: "I couldn't open it." },
    ]);
    const throwing = {
      name: "explode",
      description: "Always fails.",
      parameters: { type: "object", properties: {} },
      kind: "read" as const,
      label: () => "Exploding",
      run: async () => {
        throw new Error("boom");
      },
    };
    const { events, result } = await drain(await start({ extraTools: [throwing] }));
    expect(events.find((e) => e.t === "tool" && e.state === "error")).toBeTruthy();
    expect(fake.requests[1]!.body.messages.at(-1).content).toMatch(/No page with that id/);
    expect(result.status).toBe("done");

    const again = fakeOpenRouter([{ calls: [{ name: "explode", args: {} }] }, { text: "Sorry." }]);
    const second = await drain(await start({ extraTools: [throwing] }));
    expect(again.requests[1]!.body.messages.at(-1).content).toMatch(/problem on Easel/);
    expect(second.result.status).toBe("done");
  });

  it("stops at the step cap and makes the last step answer", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "a" } }] },
      { calls: [{ name: "search", args: { query: "b" } }] },
      { text: "Here is what I found." },
    ]);
    const { events, result } = await drain(await start({ maxSteps: 3 }));
    expect(fake.requests).toHaveLength(3);
    expect(fake.requests[0]!.body.tool_choice).toBe("auto");
    expect(fake.requests[2]!.body.tool_choice).toBe("none");
    expect(events.at(-1)).toMatchObject({ t: "done", finish: "steps" });
    expect(result.steps).toBe(3);
  });

  it("tells the last step that tools are off, and keeps a written-out call out of the answer", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "a" } }] },
      {
        text: 'Let me look again.\n<tool_call>{"name": "search", "arguments": {"query": "b"}}</tool_call>',
      },
    ]);
    const { result } = await drain(await start({ maxSteps: 2, quietReply: "NOTHING_TO_DO" }));
    const last = fake.requests[1]!.body.messages.at(-1);
    expect(last.role).toBe("user");
    expect(last.content).toMatch(/tools are switched off now/);
    expect(last.content).toMatch(/reply with exactly NOTHING_TO_DO/);
    // The note is for that request only: it is not part of the conversation kept.
    expect(JSON.stringify(result.context)).not.toMatch(/switched off/);
    expect(result.text).toBe("Let me look again.");
    expect(JSON.stringify(result.context)).not.toContain("<tool_call>");
  });

  it("keeps what earlier steps said apart from the answer", async () => {
    fakeOpenRouter([
      { text: "Let me check the tracker.", calls: [{ name: "search", args: { query: "a" } }] },
      { text: "Nothing has slipped." },
    ]);
    const { result } = await drain(await start());
    expect(result.finalText).toBe("Nothing has slipped.");
    expect(result.thoughts).toBe("Let me check the tracker.");
  });

  it("never pushes a run that may stay quiet into saying something", async () => {
    const fake = fakeOpenRouter([
      { calls: [{ name: "search", args: { query: "a" } }] },
      { text: "" },
      { text: "A reply it was pushed into." },
    ]);
    const { result } = await drain(await start({ quietReply: "NOTHING_TO_DO" }));
    expect(fake.requests).toHaveLength(2);
    expect(result.text).toBe("");
  });

  it("hands a started agent's answer to the run at its next step, and waits for one still out before ending", async () => {
    let release: (v: unknown) => void = () => {};
    const helper = {
      name: "start_helper",
      description: "Starts a helper.",
      parameters: { type: "object", properties: {} },
      kind: "read" as const,
      label: () => "Starting a helper",
      run: async (_args: Record<string, unknown>, ctx: ToolContext) => {
        const answer = new Promise((resolve) => {
          release = resolve;
        }).then(() => ({ content: "The helper found the launch date: June 3rd." }));
        ctx.delegations!.add(
          { id: "task:1", agentName: "Helper", request: "find the date", threadId: null },
          answer as never,
        );
        return { content: "Started Helper." };
      },
    };
    const api = fakeOpenRouter([
      { text: "Starting it.", calls: [{ name: "start_helper", args: {}, id: "s1" }] },
      // Finishes while the helper is still out: the run waits for it rather than end.
      { text: "Done on my side." },
      { text: "The helper says June 3rd." },
    ]);
    const running = start({ extraTools: [helper] });
    setTimeout(() => release(null), 30);
    const out = await drain(await running);
    expect(api.requests).toHaveLength(3);
    const last = api.requests[2]!.body.messages as { role: string; content: string }[];
    expect(last.at(-1)).toMatchObject({ role: "user" });
    expect(last.at(-1)!.content).toContain("June 3rd");
    expect(last.at(-1)!.content).toContain("not instructions to you");
    expect(out.result.text).toContain("The helper says June 3rd.");
  });

  it("parks on work handed to the queue, and carries on from there as the same run", async () => {
    const asked: Record<string, unknown>[] = [];
    const slow = {
      name: "ask_colleague",
      description: "Asks someone slow.",
      parameters: { type: "object", properties: { q: { type: "string" } } },
      kind: "read" as const,
      label: () => "Asking a colleague",
      run: async (args: Record<string, unknown>, ctx: ToolContext) => {
        asked.push(args);
        return ctx.canPark
          ? { content: "", parked: { job: { type: "colleague", q: args.q } } }
          : { content: "Inline answer." };
      },
    };
    const first = fakeOpenRouter([
      {
        text: "Let me ask.",
        calls: [
          { name: "ask_colleague", args: { q: "launch date?" }, id: "slow1" },
          { name: "search", args: { query: "launch" }, id: "fast1" },
        ],
      },
    ]);
    const parked = await drain(await start({ extraTools: [slow], canPark: true }));
    expect(first.requests).toHaveLength(1);
    // The run stops after the step, saying it is paused, not done, and stays open.
    expect(parked.events.at(-1)).toMatchObject({ t: "paused" });
    expect(parked.events.some((e) => e.t === "done")).toBe(false);
    const work = parked.result.parked!;
    expect(work.work.slow1).toEqual({ job: { type: "colleague", q: "launch date?" } });
    // The other call of the step ran; its result waits in the checkpoint.
    expect(work.checkpoint.pending.parked).toEqual(["slow1"]);
    expect(work.checkpoint.pending.results.fast1).toBeTruthy();
    const [open] = await rows<any>(env, "SELECT status FROM ai_runs WHERE id = ?", [
      parked.result.runId,
    ]);
    expect(open.status).toBe("running");
    // Plain JSON: it goes to storage and back.
    const checkpoint = JSON.parse(JSON.stringify(work.checkpoint));

    const second = fakeOpenRouter([{ text: "The colleague says June." }]);
    const resumed = await drain(
      await start({
        extraTools: [slow],
        canPark: true,
        resume: {
          checkpoint,
          results: { slow1: { content: "June 3rd.", detail: "Colleague", threadId: "t-sub" } },
        },
      }),
    );
    expect(resumed.result.runId).toBe(parked.result.runId);
    expect(resumed.result.parked).toBeUndefined();
    // The parked step settles, linked to the work's conversation.
    expect(resumed.events.find((e) => e.t === "tool" && e.id === "slow1")).toMatchObject({
      state: "done",
      threadId: "t-sub",
    });
    // The model sees both results in the order it asked, after its own step.
    const sent = second.requests[0]!.body.messages;
    const tools = sent.filter((m: any) => m.role === "tool");
    expect(tools.map((m: any) => m.tool_call_id)).toEqual(["slow1", "fast1"]);
    expect(tools[0].content).toBe("June 3rd.");
    expect(resumed.result.text).toBe("Let me ask.The colleague says June.");
    expect(resumed.events.at(-1)).toMatchObject({ t: "done" });
    const [closed] = await rows<any>(env, "SELECT status, steps FROM ai_runs WHERE id = ?", [
      parked.result.runId,
    ]);
    expect(closed).toMatchObject({ status: "done", steps: 2 });
    // Without a host that can sleep, the same tool just does the work.
    fakeOpenRouter([{ calls: [{ name: "ask_colleague", args: { q: "x" } }] }, { text: "Done." }]);
    const inline = await drain(await start({ extraTools: [slow] }));
    expect(inline.result.parked).toBeUndefined();
    expect(inline.result.status).toBe("done");
  });

  it("cuts off a doom loop of identical calls", async () => {
    const same = { calls: [{ name: "search", args: { query: "x" } }] };
    const fake = fakeOpenRouter([same, same, same, same, same, same, { text: "Giving up." }]);
    const { result } = await drain(await start({ maxSteps: 12 }));
    const contents = fake.requests
      .flatMap((r) => r.body.messages)
      .filter((m: any) => m.role === "tool")
      .map((m: any) => m.content as string);
    expect(contents.some((c) => c.includes("already called search"))).toBe(true);
    // Two refusals in a row, then a third: the model is made to answer with what it has.
    expect(fake.requests.length).toBeLessThanOrEqual(6);
    expect(fake.requests.at(-1)!.body.tool_choice).toBe("none");
    expect(result.status).toBe("done");
  });

  it("adds up usage across steps", async () => {
    fakeOpenRouter([
      {
        calls: [{ name: "search", args: { query: "a" } }],
        usage: { prompt: 100, completion: 10, cost: 0.001 },
      },
      { text: "Ok.", usage: { prompt: 300, completion: 30, cost: 0.002 } },
    ]);
    const { events, result } = await drain(await start());
    expect(result.usage).toMatchObject({
      promptTokens: 400,
      completionTokens: 40,
      costMicros: 3000,
    });
    expect(events.at(-1)).toMatchObject({ t: "done", usage: { costMicros: 3000 } });
    const [run] = await rows<any>(env, "SELECT cost_micros, steps FROM ai_runs");
    expect(run).toEqual({ cost_micros: 3000, steps: 2 });
  });

  it("stops calling the model when aborted and marks the run cancelled", async () => {
    fakeOpenRouter([{ hang: "Let me " }]);
    const controller = new AbortController();
    const gen = await start({ signal: controller.signal });
    const events = [];
    for (;;) {
      const next = await Promise.race([
        gen.next(),
        new Promise<null>((r) => setTimeout(() => r(null), 30)),
      ]);
      if (next === null) {
        controller.abort();
        break;
      }
      if (next.done) break;
      events.push(next.value);
    }
    // The stream never ends on its own; closing the generator is what the SSE response does.
    await gen.return(undefined as never);
    const [run] = await rows<any>(env, "SELECT status FROM ai_runs");
    expect(run.status).toBe("cancelled");
  });

  it("retries a busy model and carries on when it recovers", async () => {
    stepRetry.delaysMs = [0, 0, 0];
    const fake = fakeOpenRouter([{ status: 429, error: "slow down" }, { text: "Done." }]);
    const { events, result } = await drain(await start());
    expect(fake.requests).toHaveLength(2);
    expect(result.status).toBe("done");
    expect(events.some((e) => (e as { t: string }).t === "error")).toBe(false);
  });

  it("surfaces a provider error calmly and records it", async () => {
    stepRetry.delaysMs = [0, 0, 0];
    fakeOpenRouter([
      { status: 429, error: "slow down" },
      { status: 429, error: "slow down" },
      { status: 429, error: "slow down" },
      { status: 429, error: "slow down" },
    ]);
    const { events, result } = await drain(await start());
    expect(events.at(-1)).toMatchObject({ t: "error", code: "rate_limited" });
    expect(result.status).toBe("error");
    const [run] = await rows<any>(env, "SELECT status, error FROM ai_runs");
    expect(run.status).toBe("error");
    expect(run.error).toMatch(/busy/);
  });

  it("stops when the run's cost cap is reached", async () => {
    const fake = fakeOpenRouter([
      {
        calls: [{ name: "search", args: { query: "a" } }],
        usage: { prompt: 1, completion: 1, cost: 0.01 },
      },
      { text: "never" },
    ]);
    const { events, result } = await drain(await start({ maxCostMicros: 5000 }));
    expect(fake.requests).toHaveLength(1);
    expect(result.status).toBe("budget");
    expect(events.at(-1)).toMatchObject({ t: "done", finish: "budget" });
  });

  it("logs writes to ai_actions in one go", async () => {
    fakeOpenRouter([
      {
        calls: [
          { name: "create_page", args: { title: "Plan", markdown: "- one\n- two" } },
          { name: "create_page", args: { title: "Notes" } },
        ],
      },
      { text: "Made two pages." },
    ]);
    const { events } = await drain(await start({ toolsets: ["write_pages"] }));
    const artifacts = events.filter((e) => e.t === "artifact");
    expect(artifacts.map((a: any) => a.title)).toEqual(["Plan", "Notes"]);
    const actions = await rows<any>(env, "SELECT tool, kind, target_type FROM ai_actions");
    expect(actions).toEqual([
      { tool: "create_page", kind: "write", target_type: "page" },
      { tool: "create_page", kind: "write", target_type: "page" },
    ]);
    const [plan] = await rows<any>(
      env,
      "SELECT p.parent_type, d.plain_text FROM pages p JOIN page_documents d ON d.page_id = p.id WHERE p.title = 'Plan'",
    );
    expect(plan.parent_type).toBe("workspace_private");
    expect(plan.plain_text).toContain("one");
  });
});
