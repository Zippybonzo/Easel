import type { AiStreamEvent } from "@/ai/types";
import { ZERO_USAGE } from "@/ai/types";
import type { AgentTool, RunAgentInput, RunResult, ToolContext } from "@/server/ai/agent/types";
import { MAX_AGENT_DEPTH } from "@/server/ai/agent/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, fakeUser, freshEnv, insertAgent, setupAi } from "./ai-agents-support";
import { DEFAULT_WORKSPACE, type TestEnv, rows } from "./support/harness";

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

const { runCustomAgent, subAgentTools } = await import("@/server/ai/agents/run");
const { narrowScope } = await import("@/server/ai/agents/acting");
const { resolveAi } = await import("@/server/ai/config");

let env: TestEnv;
const actorOf = (id: string, role: "owner" | "admin" | "member" = "member") => ({
  user: fakeUser(id),
  role,
});

async function drain(gen: AsyncGenerator<AiStreamEvent, RunResult>): Promise<RunResult> {
  let n = await gen.next();
  while (!n.done) n = await gen.next();
  return n.value;
}

const run = async (agentId: string, who = USERS.ada, extra: Record<string, unknown> = {}) => {
  const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
  return drain(
    runCustomAgent({ ai, agentId, actor: actorOf(who), prompt: "hi", trigger: "chat", ...extra }),
  );
};

const toolCtx = (over: Partial<ToolContext> = {}): ToolContext & { added: unknown[] } => {
  const added: unknown[] = [];
  return {
    ai: over.ai as never,
    actor: actorOf(USERS.ada),
    workspaceId: DEFAULT_WORKSPACE,
    runId: "parent-run",
    agentId: null,
    pageId: null,
    scope: null,
    depth: 0,
    signal: new AbortController().signal,
    emit: () => {},
    addUsage: (u: unknown) => added.push(u),
    ...over,
    added,
  } as never;
};

beforeEach(async () => {
  env = freshEnv();
  calls.length = 0;
  script = null;
  await setupAi(env);
});

describe("acting as", () => {
  it("runs as the person asking, not the creator", async () => {
    const id = await insertAgent(env, { createdBy: USERS.kit });
    await run(id, USERS.ada);
    expect(calls[0]?.actor.user.id).toBe(USERS.ada);
    expect(calls[0]).toMatchObject({
      kind: "custom_agent",
      agentId: id,
      trigger: "chat",
      model: "test/model",
    });
  });

  it("refuses to run a private agent for anyone but its creator", async () => {
    const id = await insertAgent(env, { createdBy: USERS.kit, visibility: "private" });
    await expect(run(id, USERS.ada)).rejects.toMatchObject({ code: "forbidden" });
    await run(id, USERS.kit);
    expect(calls).toHaveLength(1);
  });

  it("hands the time zone it was given to the loop", async () => {
    const id = await insertAgent(env);
    await run(id, USERS.ada, { timeZone: "Pacific/Auckland" });
    expect(calls[0]?.timeZone).toBe("Pacific/Auckland");
  });

  it("refuses a switched-off agent and an agent from another workspace", async () => {
    const off = await insertAgent(env, { enabled: false });
    await expect(run(off)).rejects.toMatchObject({ code: "forbidden" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    await expect(
      drain(
        runCustomAgent({
          ai: { ...ai, workspaceId: "ws-else" },
          agentId: off,
          actor: actorOf(USERS.ada),
          prompt: "x",
          trigger: "chat",
        }),
      ),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("follows the workspace default model when the agent names none", async () => {
    await env.DB.prepare("UPDATE workspace_ai SET settings_json = ?")
      .bind(JSON.stringify({ models: { defaultCustomAgent: "test/other" } }))
      .run();
    const { localClear } = await import("@/server/cache/local");
    localClear();
    const id = await insertAgent(env);
    await run(id);
    expect(calls[0]?.model).toBe("test/other");
  });

  it("limits background runs by cost", async () => {
    const id = await insertAgent(env);
    await run(id, USERS.kit, { trigger: "schedule" });
    expect(calls[0]?.maxCostMicros).toBeGreaterThan(0);
    await run(id, USERS.kit, { trigger: "chat" });
    expect(calls[1]?.maxCostMicros).toBeUndefined();
  });
});

describe("scope", () => {
  it("passes a selected scope to the loop and none for 'creator'", async () => {
    const wide = await insertAgent(env);
    const narrow = await insertAgent(env, {
      config: { access: { scope: "selected", pageIds: ["p1"], teamspaceIds: ["t1"] } },
    });
    await run(wide);
    await run(narrow);
    expect(calls[0]?.scope).toBeNull();
    expect(calls[1]?.scope).toEqual({ pageIds: ["p1"], teamspaceIds: ["t1"] });
  });

  it("never lets a sub-agent see more than its caller", () => {
    const parent = { pageIds: ["a", "b"], teamspaceIds: ["t"] };
    expect(narrowScope(parent, null)).toEqual(parent);
    expect(narrowScope(null, { pageIds: ["x"], teamspaceIds: [] })).toEqual({
      pageIds: ["x"],
      teamspaceIds: [],
    });
    expect(narrowScope(parent, { pageIds: ["b", "z"], teamspaceIds: ["u"] })).toEqual({
      pageIds: ["b"],
      teamspaceIds: [],
    });
    expect(narrowScope(parent, { pageIds: ["z"], teamspaceIds: [] })).toBe("none");
  });
});

describe("sub-agents", () => {
  it("offers one call_agent tool listing only agents the person can see", async () => {
    const shared = await insertAgent(env, { name: "Research helper", createdBy: USERS.kit });
    await insertAgent(env, { name: "Secret", createdBy: USERS.kit, visibility: "private" });
    await insertAgent(env, { name: "Off", enabled: false });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const tools = await subAgentTools({ ai, actor: actorOf(USERS.ada), agentId: null, depth: 0 });
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe("call_agent");
    expect(JSON.stringify(tools[0]?.parameters)).toContain("research_helper");
    expect(JSON.stringify(tools[0])).not.toContain("secret");
    void shared;
    expect(
      await subAgentTools({ ai, actor: actorOf(USERS.ada), agentId: null, depth: MAX_AGENT_DEPTH }),
    ).toEqual([]);
  });

  async function parentWithChild() {
    const child = await insertAgent(env, { name: "Child" });
    const parent = await insertAgent(env, { name: "Parent", config: { subAgentIds: [child] } });
    return { child, parent };
  }

  it("runs the sub-agent one level down, returns its text and rolls its cost up", async () => {
    const { child, parent } = await parentWithChild();
    let toolResult: Awaited<ReturnType<AgentTool["run"]>> | null = null;
    let ctx: ReturnType<typeof toolCtx> | null = null;
    script = async (input) => {
      if (input.agentId === parent) {
        const tool = input.extraTools?.find((t) => t.name === "call_agent");
        ctx = toolCtx({ ai: input.ai, agentId: parent, depth: input.depth ?? 0 });
        toolResult = await tool!.run({ agent: "child", request: "dig in" }, ctx);
        return undefined;
      }
      return {
        text: "child says hi",
        usage: { promptTokens: 10, completionTokens: 5, cachedTokens: 0, costMicros: 777 },
      };
    };
    await run(parent);
    const childCall = calls.find((c) => c.agentId === child);
    expect(childCall).toMatchObject({
      trigger: "subagent",
      parentRunId: "parent-run",
      depth: 1,
      prompt: "dig in",
    });
    expect(childCall?.actor.user.id).toBe(USERS.ada);
    expect(toolResult).toMatchObject({ content: "child says hi" });
    expect(ctx!.added).toEqual([
      { promptTokens: 10, completionTokens: 5, cachedTokens: 0, costMicros: 777 },
    ]);
  });

  it("refuses an agent already in the call chain", async () => {
    const a = await insertAgent(env, { name: "A" });
    const b = await insertAgent(env, { name: "B", config: { subAgentIds: [a] } });
    await env.DB.prepare("UPDATE ai_agents SET config_json = ? WHERE id = ?")
      .bind(
        JSON.stringify({ ...(await import("./ai-agents-support")).baseConfig(), subAgentIds: [b] }),
        a,
      )
      .run();
    let inner: string | null = null;
    script = async (input) => {
      const tool = input.extraTools?.find((t) => t.name === "call_agent");
      if (input.agentId === a) {
        // A calls B ...
        const ctx = toolCtx({ ai: input.ai, agentId: a, depth: 0 });
        await tool!.run({ agent: "b", request: "go" }, ctx);
      } else if (input.agentId === b) {
        // ... and B tries to call A again: A is already above it.
        const back = input.extraTools?.find((t) => t.name === "call_agent");
        inner = back ? JSON.stringify(back.parameters) : "no tool";
      }
      return undefined;
    };
    await run(a);
    expect(inner).toBe("no tool");
  });

  it("refuses to nest beyond the depth limit", async () => {
    const { parent } = await parentWithChild();
    let result: Awaited<ReturnType<AgentTool["run"]>> | null = null;
    script = async (input) => {
      const tool = input.extraTools?.find((t) => t.name === "call_agent");
      if (tool && input.agentId === parent) {
        result = await tool.run(
          { agent: "child", request: "x" },
          toolCtx({ ai: input.ai, depth: MAX_AGENT_DEPTH }),
        );
      }
      return undefined;
    };
    await run(parent);
    expect(result).toMatchObject({ isError: true });
    expect(calls.filter((c) => c.trigger === "subagent")).toHaveLength(0);
  });

  it("gives a sub-agent no more scope than its caller", async () => {
    const child = await insertAgent(env, {
      name: "Child",
      config: { access: { scope: "selected", pageIds: ["other"], teamspaceIds: [] } },
    });
    const parent = await insertAgent(env, {
      name: "Parent",
      config: {
        subAgentIds: [child],
        access: { scope: "selected", pageIds: ["mine"], teamspaceIds: [] },
      },
    });
    let result: Awaited<ReturnType<AgentTool["run"]>> | null = null;
    script = async (input) => {
      const tool = input.extraTools?.find((t) => t.name === "call_agent");
      if (tool)
        result = await tool.run(
          { agent: "child", request: "x" },
          toolCtx({ ai: input.ai, scope: input.scope ?? null }),
        );
      return undefined;
    };
    await run(parent);
    expect(result).toMatchObject({ isError: true });
    expect(calls.some((c) => c.agentId === child)).toBe(false);
  });
});

describe("last run", () => {
  it("records when the agent last ran", async () => {
    const id = await insertAgent(env);
    await run(id);
    const [row] = await rows<{ last_run_at: string | null }>(
      env,
      "SELECT last_run_at FROM ai_agents WHERE id = ?",
      [id],
    );
    expect(row?.last_run_at).toBeTruthy();
  });
});
