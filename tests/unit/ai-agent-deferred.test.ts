import type { AiStreamEvent } from "@/ai/types";
import type { ChatMessage } from "@/server/ai/openrouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drain, fakeOpenRouter } from "./ai-agent-support";
import { USERS, fakeUser, freshEnv, insertAgent, setupAi } from "./ai-agents-support";
import { DEFAULT_WORKSPACE, type TestEnv, seedPage } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { runAgent } = await import("@/server/ai/agent/run");
const { runCustomAgent } = await import("@/server/ai/agents/run");
const { EASEL_AGENT_TOOLSETS, RESEARCH_PRELOAD, prepareChatTurn, streamChatTurn } = await import(
  "@/server/ai/agent/chat"
);
const { builtinTools, ALL_TOOLSETS } = await import("@/server/ai/agent/tools");
const { ToolLoader, deferredMenu, LOAD_TOOLS } = await import("@/server/ai/agent/tools/defer");
const { resolveAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");

/**
 * Deferred tools: a run sends its core definitions and lists the rest in the system prompt, and
 * a tool's definition joins the list once it is loaded, preloaded or called.
 */

let env: TestEnv;
const owner = { user: fakeUser(USERS.owner), role: "owner" as const };

const VISION = {
  id: "test/model",
  name: "Test model",
  provider: "test",
  providerName: "Test",
  contextLength: 100_000,
  maxOutput: null,
  promptPrice: 0,
  completionPrice: 0,
  imagePrice: null,
  free: true,
  tools: true,
  vision: true,
  reasoning: false,
  structured: true,
  imageOut: true,
};

/** The workspace's AI with a model that sees images and the web search the grant allows. */
async function grant(settings: Record<string, unknown> = {}) {
  await setupAi(env, { settings });
  await env.DB.prepare("UPDATE workspace_ai SET models_json = ?, caps_json = ?")
    .bind(JSON.stringify([VISION]), JSON.stringify({ webSearch: true }))
    .run();
  localClear();
  return resolveAi(DEFAULT_WORKSPACE, "owner");
}

async function start(
  over: Partial<Parameters<typeof runAgent>[0]> = {},
  settings: Record<string, unknown> = {},
) {
  return runAgent({
    ai: await grant(settings),
    actor: owner,
    kind: "agent",
    trigger: "chat",
    model: VISION.id,
    prompt: "Help me out",
    toolsets: EASEL_AGENT_TOOLSETS,
    ...over,
  });
}

const names = (body: any): string[] =>
  (body.tools ?? []).map((t: any) => t.function?.name ?? t.type);
const system = (body: any): string => body.messages[0].content;
const menuOf = (body: any): string => {
  const text = system(body);
  const at = text.indexOf("More tools, not loaded yet:");
  return at < 0 ? "" : text.slice(at, text.indexOf("\n\nSafety:", at));
};
const toolMessage = (body: any, id: string): string =>
  body.messages.find((m: any) => m.role === "tool" && m.tool_call_id === id)?.content;

const CORE = [
  "search",
  "read_page",
  "list_pages",
  "query_database",
  "create_page",
  "edit_page",
  "suggest_edits",
  "add_rows",
  "update_rows",
  "calculate",
  "load_tools",
];

const call = (id: string, name: string, args: unknown = {}) => ({ id, name, args: args as any });

beforeEach(() => {
  env = freshEnv();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what step one sends", () => {
  it("is the core definitions and load_tools, with the rest on a menu in the prompt", async () => {
    const fake = fakeOpenRouter([{ text: "Hello." }]);
    await drain(await start());
    const body = fake.requests[0]!.body;
    // Core, then load_tools, then the web search the provider runs itself.
    expect(names(body)).toEqual([...CORE, "openrouter:web_search"]);

    const menu = menuOf(body);
    for (const heading of [
      "Building:",
      "Reading more:",
      "Pages:",
      "People and messages:",
      "Memory:",
      "Watching:",
    ])
      expect(menu).toContain(heading);
    for (const tool of [
      "build_structure",
      "create_database",
      "add_properties",
      "add_view",
      "generate_image",
      "read_history",
      "read_comments",
      "read_url",
      "view_image",
      "recent_activity",
      "rename_page",
      "move_page",
      "add_comment",
      "find_people",
      "notify",
      "search_messages",
      "remember",
      "forget",
      "watch",
      "list_watches",
      "stop_watching",
    ]) {
      expect(menu).toMatch(new RegExp(`^- ${tool} — .+`, "m"));
      expect(names(body)).not.toContain(tool);
    }
    // Trash is off in this workspace, so it is not offered, not even by name.
    expect(menu).not.toContain("trash_page");
    expect(
      menu
        .trim()
        .endsWith(
          "To use one of these, call load_tools with its name first; you can load several at once.",
        ),
    ).toBe(true);
    // The menu sits in the system prompt, once.
    expect(system(body).split("More tools, not loaded yet:")).toHaveLength(2);
  });

  it("offers the mail tools only to Easel Agent in a chat with someone who has Mail", async () => {
    const ai = await grant({});
    const names = (options: { personal?: boolean; mail?: boolean; toolsets?: string[] }) =>
      builtinTools({
        ai,
        actor: owner,
        toolsets: (options.toolsets ?? ALL_TOOLSETS) as never,
        personal: options.personal,
        mail: options.mail,
      }).tools.map((t) => t.name);
    const mailTools = ["search_mail", "read_email", "draft_email"];
    expect(names({ personal: true, mail: true })).toEqual(expect.arrayContaining(mailTools));
    for (const name of mailTools) {
      expect(names({ personal: true, mail: false })).not.toContain(name);
      expect(names({ personal: false, mail: true })).not.toContain(name);
    }
    // Reading only: no drafting without the right to make pages.
    const readOnly = names({ personal: true, mail: true, toolsets: ["search", "read"] });
    expect(readOnly).toEqual(expect.arrayContaining(["search_mail", "read_email"]));
    expect(readOnly).not.toContain("draft_email");
  });

  it("gives every deferred built-in tool a short summary and a known heading", async () => {
    const ai = await grant({ permissions: { trash: true } });
    const { tools } = builtinTools({
      ai,
      actor: owner,
      toolsets: ALL_TOOLSETS,
      vision: true,
      personal: true,
      memory: true,
    });
    const deferred = tools.filter((t) => t.defer);
    expect(deferred.map((t) => t.name).sort()).toEqual(
      [
        "build_structure",
        "create_database",
        "add_properties",
        "add_view",
        "read_history",
        "read_comments",
        "rename_page",
        "move_page",
        "trash_page",
        "add_comment",
        "generate_image",
        "view_image",
        "read_file",
        "read_url",
        "recent_activity",
        "find_people",
        "remember",
        "follow_up",
        "forget",
        "notify",
        "search_messages",
        "watch",
        "list_watches",
        "stop_watching",
        "read_base",
        "query_base",
        "summarise_base",
        "get_base_record",
      ].sort(),
    );
    const headings = [
      "Building",
      "Reading more",
      "Bases",
      "Pages",
      "People and messages",
      "Memory",
      "Watching",
    ];
    for (const tool of deferred) {
      expect(tool.summary, tool.name).toBeTruthy();
      expect(tool.summary!.length, tool.name).toBeLessThanOrEqual(80);
      expect(tool.summary, tool.name).not.toMatch(/\n/);
      expect(headings, tool.name).toContain(tool.group);
    }
    // The core tools are never deferred.
    expect(tools.filter((t) => !t.defer).map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "search",
        "read_page",
        "list_pages",
        "query_database",
        "create_page",
        "edit_page",
        "suggest_edits",
        "add_rows",
        "update_rows",
        "calculate",
      ]),
    );
  });

  it("sends no load_tools and no menu when nothing is deferred", async () => {
    const fake = fakeOpenRouter([{ text: "Hi." }]);
    // A sub-agent can't remember, and has no toolsets: only the calculator is left.
    await drain(await start({ toolsets: [], trigger: "subagent", depth: 1 }));
    expect(names(fake.requests[0]!.body)).toEqual(["calculate"]);
    expect(system(fake.requests[0]!.body)).not.toContain("load_tools");
    expect(menuOf(fake.requests[0]!.body)).toBe("");
  });
});

describe("load_tools", () => {
  it("adds the loaded definitions from the next step, after everything already sent", async () => {
    const fake = fakeOpenRouter([
      { calls: [call("l1", "load_tools", { names: ["build_structure", "add_comment"] })] },
      { calls: [call("l2", "load_tools", { names: ["read_url"] })] },
      { text: "Loaded." },
    ]);
    const { events, result } = await drain(await start());
    const [one, two, three] = fake.requests.map((r) => r.body);
    expect(names(one)).toEqual([...CORE, "openrouter:web_search"]);
    // Appended after the web search entry too, so the earlier part of the list never moves.
    expect(names(two)).toEqual([...names(one), "build_structure", "add_comment"]);
    expect(names(three)).toEqual([...names(two), "read_url"]);
    expect(JSON.stringify(two.tools.slice(0, names(one).length))).toBe(JSON.stringify(one.tools));
    expect(JSON.stringify(three.tools.slice(0, names(two).length))).toBe(JSON.stringify(two.tools));
    // The definition is the tool's own.
    const loaded = two.tools.find((t: any) => t.function?.name === "build_structure");
    expect(loaded.function.parameters.properties).toBeTruthy();

    expect(toolMessage(two, "l1")).toBe(
      "Loaded build_structure, add_comment: you can use them now.",
    );
    const done = events.filter((e) => e.t === "tool" && e.state === "done");
    expect(done[0]).toMatchObject({ name: "load_tools", detail: "2 tools" });
    expect(result.status).toBe("done");
    // Loading is not an action to log, and doesn't clutter the run's summary.
    const rows = await env.DB.prepare("SELECT summary FROM ai_runs WHERE id = ?")
      .bind(result.runId)
      .all<{ summary: string | null }>();
    expect(rows.results[0]!.summary ?? "").not.toMatch(/tools?/);
  });

  it("keeps the system prompt, caching and session identical on every step", async () => {
    const fake = fakeOpenRouter([
      { calls: [call("l1", "load_tools", { names: ["add_view"] })] },
      { calls: [call("c1", "read_page", { page_id: "nope" })] },
      { text: "Done." },
    ]);
    await drain(await start({ threadId: "thread-1" }));
    const bodies = fake.requests.map((r) => r.body);
    expect(bodies).toHaveLength(3);
    for (const body of bodies.slice(1)) {
      expect(body.messages[0]).toEqual(bodies[0].messages[0]);
      expect(body.cache_control).toEqual({ type: "ephemeral" });
      expect(body.session_id).toBe("thread-1");
    }
    expect(bodies[0].cache_control).toEqual({ type: "ephemeral" });
    // The list only changes on the step after the load, and not again after it.
    expect(JSON.stringify(bodies[2].tools)).toBe(JSON.stringify(bodies[1].tools));
    expect(JSON.stringify(bodies[1].tools)).not.toBe(JSON.stringify(bodies[0].tools));
  });

  it("refuses unknown and not-allowed names, listing them, and still loads the valid ones", async () => {
    const fake = fakeOpenRouter([
      {
        calls: [call("l1", "load_tools", { names: ["nope", "trash_page", "move_page", "search"] })],
      },
      { text: "Ok." },
    ]);
    const { events } = await drain(await start());
    const [one, two] = fake.requests.map((r) => r.body);
    const answer = toolMessage(two, "l1");
    // Trash is off in this workspace: it is refused the same way a made-up name is.
    expect(answer).toContain("Loaded move_page");
    expect(answer).toContain("Already available: search.");
    expect(answer).toContain("Not loaded: nope, trash_page.");
    expect(answer).toContain("Loadable: ");
    expect(names(two)).toEqual([...names(one), "move_page"]);
    expect(events.find((e) => e.t === "tool" && e.state === "error")).toMatchObject({
      name: "load_tools",
    });

    const empty = fakeOpenRouter([
      { calls: [call("l2", "load_tools", { names: [] })] },
      { text: "Ok." },
    ]);
    await drain(await start());
    expect(toolMessage(empty.requests[1]!.body, "l2")).toMatch(/^Name the tools to load/);
  });

  it("is a read, and the repeated-call guard applies to it", async () => {
    const loader = new ToolLoader(
      builtinTools({ ai: await grant(), actor: owner, toolsets: ALL_TOOLSETS }).tools,
    );
    expect(loader.all.get(LOAD_TOOLS)?.kind).toBe("read");

    const same = { names: ["add_view"] };
    const fake = fakeOpenRouter([
      { calls: [call("a", "load_tools", same)] },
      { calls: [call("b", "load_tools", same)] },
      { calls: [call("c", "load_tools", same)] },
      { text: "Ok." },
    ]);
    await drain(await start());
    const last = fake.requests.at(-1)!.body;
    expect(toolMessage(last, "b")).toMatch(/^Loaded|^Already available/);
    expect(toolMessage(last, "c")).toMatch(
      /already called load_tools with exactly these arguments/,
    );
  });
});

describe("calling a deferred tool without loading it", () => {
  it("runs the call and loads the tool from the next step", async () => {
    await seedPage(env, "01JA0000000000000000000001", { title: "Old", createdBy: USERS.owner });
    const fake = fakeOpenRouter([
      {
        calls: [call("r1", "rename_page", { page_id: "01JA0000000000000000000001", title: "New" })],
      },
      { text: "Renamed." },
    ]);
    const { events } = await drain(await start());
    const [one, two] = fake.requests.map((r) => r.body);
    expect(names(one)).not.toContain("rename_page");
    expect(toolMessage(two, "r1")).toContain("is now “New”");
    expect(events.find((e) => e.t === "tool" && e.state === "done")).toMatchObject({
      name: "rename_page",
    });
    expect(names(two)).toEqual([...names(one), "rename_page"]);
    const [page] = (
      await env.DB.prepare("SELECT title FROM pages WHERE id = ?")
        .bind("01JA0000000000000000000001")
        .all<{ title: string }>()
    ).results;
    expect(page!.title).toBe("New");
  });

  it("validates the arguments in the tool, and a malformed call gets the tool's own error", async () => {
    const fake = fakeOpenRouter([
      {
        calls: [
          call("v1", "add_view", {}),
          { id: "v2", name: "find_people", args: "{not json" },
          call("v3", "no_such_tool"),
        ],
      },
      { text: "Sorry." },
    ]);
    await drain(await start());
    const [one, two] = fake.requests.map((r) => r.body);
    expect(toolMessage(two, "v1")).toMatch(/^Error: /);
    expect(toolMessage(two, "v1")).not.toMatch(/no tool called/);
    expect(toolMessage(two, "v2")).toMatch(/not valid JSON/);
    expect(toolMessage(two, "v3")).toMatch(/There is no tool called “no_such_tool”/);
    // Both real tools are loaded, in call order, so the model can see their schemas to retry.
    expect(names(two)).toEqual([...names(one), "add_view", "find_people"]);
  });

  it("treats a tool the workspace forbids as missing, not as loadable", async () => {
    const fake = fakeOpenRouter([
      {
        calls: [
          call("m1", "move_page", { page_id: "x", parent_id: "y" }),
          call("m2", "load_tools", { names: ["add_comment"] }),
        ],
      },
      { text: "No." },
    ]);
    await drain(await start({}, { permissions: { editPages: false } }));
    const [one, two] = fake.requests.map((r) => r.body);
    const menu = menuOf(one);
    for (const tool of ["move_page", "rename_page", "add_comment"])
      expect(menu).not.toContain(tool);
    // Reading and creating are still allowed, so those entries remain.
    expect(menu).toContain("- build_structure — ");
    expect(system(one)).not.toMatch(/move_page|add_comment/);
    expect(toolMessage(two, "m1")).toMatch(/There is no tool called “move_page”/);
    expect(toolMessage(two, "m2")).toContain("Not loaded: add_comment");
    expect(names(two)).toEqual(names(one));
  });
});

describe("preloading", () => {
  it("sends the tools the caller names from step one, ignoring ones the run may not use", async () => {
    const fake = fakeOpenRouter([{ text: "Hi." }]);
    await drain(
      await start({ preload: ["add_comment", "trash_page", "search", "nope", "view_image"] }),
    );
    const body = fake.requests[0]!.body;
    // Trash is off, search is core and nope doesn't exist: only the other two are added.
    expect(names(body)).toEqual([...CORE, "openrouter:web_search", "add_comment", "view_image"]);
    // They are still on the menu, which is the same for every run of this kind.
    expect(menuOf(body)).toContain("- add_comment — ");
  });

  it("loads whatever the conversation so far called, in the order it was loaded", async () => {
    const history: ChatMessage[] = [
      { role: "user", content: "Rename it and add a view" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "h1",
            type: "function",
            function: {
              name: "load_tools",
              arguments: JSON.stringify({ names: ["add_view", "bogus", "trash_page"] }),
            },
          },
        ],
      },
      { role: "tool", tool_call_id: "h1", content: "Loaded add_view" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "h2", type: "function", function: { name: "rename_page", arguments: "{}" } },
          { id: "h3", type: "function", function: { name: "search", arguments: "{}" } },
          { id: "h4", type: "function", function: { name: "load_tools", arguments: "{oops" } },
        ],
      },
      { role: "assistant", content: "Done." },
    ];
    const fake = fakeOpenRouter([{ text: "Next." }]);
    await drain(await start({ history, preload: ["read_url"] }));
    // The caller's preload first, then history in the order it was loaded: the same list a
    // turn that did the loading itself ended with.
    expect(names(fake.requests[0]!.body)).toEqual([
      ...CORE,
      "openrouter:web_search",
      "read_url",
      "add_view",
      "rename_page",
    ]);
  });

  it("preloads research mode's reading tools and nothing for ask", async () => {
    const run = async (mode: "ask" | "research") => {
      const ai = await grant();
      const fake = fakeOpenRouter([{ text: "Here." }], { oneShot: "A title" });
      const turn = {
        ai,
        actor: owner,
        threadId: "new" as const,
        prompt: "What do we know?",
        mode,
      };
      const prepared = await prepareChatTurn(turn);
      const events: AiStreamEvent[] = [];
      for await (const event of streamChatTurn(turn, prepared, new AbortController().signal))
        events.push(event);
      return fake.requests.find((r) => r.body.stream)!.body;
    };
    expect(RESEARCH_PRELOAD).toEqual(["read_url", "view_image"]);
    const research = await run("research");
    expect(names(research)).toEqual([...CORE, "openrouter:web_search", "read_url", "view_image"]);
    const ask = await run("ask");
    expect(names(ask)).toEqual([...CORE, "openrouter:web_search"]);
  });

  it("preloads add_comment for a page mention, when the caller says so", async () => {
    const ai = await grant();
    const fake = fakeOpenRouter([{ text: "Done." }], { oneShot: "A title" });
    const turn = {
      ai,
      actor: owner,
      threadId: "new" as const,
      prompt: "tighten the intro",
      mode: "ask" as const,
      preload: ["add_comment"],
    };
    const prepared = await prepareChatTurn(turn);
    for await (const _ of streamChatTurn(turn, prepared, new AbortController().signal));
    const body = fake.requests.find((r) => r.body.stream)!.body;
    expect(names(body)).toEqual([...CORE, "openrouter:web_search", "add_comment"]);
  });
});

describe("the prompt's guidance", () => {
  it("still mentions a deferred tool that is not loaded, and omits tools the run lacks", async () => {
    const fake = fakeOpenRouter([{ text: "Hi." }]);
    await drain(await start({ toolsets: ["search", "write_pages"] }));
    const prompt = system(fake.requests[0]!.body);
    expect(names(fake.requests[0]!.body)).not.toContain("add_comment");
    expect(prompt).toMatch(/comment with add_comment/);
    // Not offered at all in this run: no guidance, no menu entry.
    for (const absent of ["build_structure", "read_url", "view_image", "trash_page", "add_view"])
      expect(prompt).not.toContain(absent);
  });
});

describe("the menu", () => {
  const tool = (name: string, over: Record<string, unknown> = {}) =>
    ({
      name,
      description: `${name} does a thing. It does it well.`,
      parameters: {},
      kind: "read",
      label: () => name,
      run: async () => ({ content: "" }),
      ...over,
    }) as never;

  it("groups tools under their headings in a fixed order, then one rule", () => {
    const menu = deferredMenu([
      tool("c1", { group: "Connected tools: GitHub", summary: "Open an issue" }),
      tool("p1", { group: "Pages", summary: "Do a page thing" }),
      tool("b1", { group: "Building", summary: "Build it" }),
      tool("c2", { group: "Connected tools: Linear" }),
      tool("x1"),
      tool("b2", { group: "Building", summary: "Build more" }),
    ]);
    expect(menu).toEqual([
      "More tools, not loaded yet:",
      "Building:",
      "- b1 — Build it",
      "- b2 — Build more",
      "Pages:",
      "- p1 — Do a page thing",
      "Connected tools: GitHub:",
      "- c1 — Open an issue",
      "Connected tools: Linear:",
      "- c2 — c2 does a thing.",
      "More:",
      "- x1 — x1 does a thing.",
      "To use one of these, call load_tools with its name first; you can load several at once.",
    ]);
    expect(deferredMenu([])).toEqual([]);
  });

  it("loads in order, once, and reports what it did", () => {
    const loader = new ToolLoader([
      tool("core"),
      tool("a", { defer: true }),
      tool("b", { defer: true }),
    ]);
    expect(loader.coreDefinitions().map((d) => d.function.name)).toEqual(["core", "load_tools"]);
    expect(loader.load(["b", "a", "b", "core", "zzz", " "])).toEqual({
      added: ["b", "a"],
      already: ["b", "core"],
      unknown: ["zzz"],
    });
    expect(loader.loadedDefinitions().map((d) => d.function.name)).toEqual(["b", "a"]);
    expect(loader.isLoaded("a")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Connected tools and sub-agents

describe("connected tools and agents", () => {
  async function connection(id: string, name: string, tools: string[]) {
    await env.DB.prepare(
      "INSERT INTO ai_connections (id, workspace_id, owner_id, kind, preset, name, url, secret_enc, config_json, tools_json, status, enabled, created_by, created_at, updated_at) VALUES (?, ?, NULL, 'mcp', NULL, ?, 'http://x.test/mcp', NULL, '{}', ?, 'ok', 1, ?, '2026-01-01', '2026-01-01')",
    )
      .bind(
        id,
        DEFAULT_WORKSPACE,
        name,
        JSON.stringify(
          tools.map((t) => ({
            name: t,
            description: `${t.replace(/_/g, " ")}. A longer explanation that nobody needs until the tool is used.`,
            inputSchema: { type: "object", properties: { q: { type: "string" } } },
            readOnly: t.startsWith("list"),
          })),
        ),
        USERS.owner,
      )
      .run();
  }

  const custom = async (config: Record<string, unknown>) => {
    const id = await insertAgent(env, {
      name: "Scout",
      createdBy: USERS.owner,
      config: { toolsets: ["search"], ...config },
    });
    return runCustomAgent({
      ai: await grant(),
      agentId: id,
      actor: owner,
      prompt: "Go",
      trigger: "chat",
    });
  };

  it("keeps up to four connected tools in the list", async () => {
    await connection("c1", "GitHub", ["list_issues", "create_issue"]);
    await connection("c2", "Linear", ["list_tickets", "create_ticket"]);
    const fake = fakeOpenRouter([{ text: "Ok." }]);
    await drain(await custom({ connectionIds: ["c1", "c2"] }));
    const body = fake.requests[0]!.body;
    expect(names(body)).toEqual(
      expect.arrayContaining([
        "github__list_issues",
        "github__create_issue",
        "linear__list_tickets",
        "linear__create_ticket",
      ]),
    );
    expect(menuOf(body)).not.toContain("Connected tools");
  });

  it("defers all of them above four, grouped by connection, and loads them on request", async () => {
    await connection("c1", "GitHub", ["list_issues", "create_issue", "get_pr"]);
    await connection("c2", "Linear", ["list_tickets", "create_ticket"]);
    const fake = fakeOpenRouter([
      { calls: [call("l1", "load_tools", { names: ["linear__create_ticket"] })] },
      { text: "Ok." },
    ]);
    await drain(await custom({ connectionIds: ["c1", "c2"] }));
    const [one, two] = fake.requests.map((r) => r.body);
    expect(names(one).some((n) => n.includes("__"))).toBe(false);
    const menu = menuOf(one);
    expect(menu).toContain("Connected tools: GitHub:");
    expect(menu).toContain("Connected tools: Linear:");
    expect(menu).toMatch(/^- github__list_issues — list issues\.$/m);
    expect(menu).toMatch(/^- linear__create_ticket — create ticket\.$/m);
    expect(names(two)).toEqual([...names(one), "linear__create_ticket"]);
  });

  it("defers call_agent when it may call more than three agents", async () => {
    const run = async (count: number) => {
      const ids: string[] = [];
      for (let i = 0; i < count; i++)
        ids.push(await insertAgent(env, { name: `Helper ${i}`, createdBy: USERS.owner }));
      const fake = fakeOpenRouter([{ text: "Ok." }]);
      await drain(await custom({ subAgentIds: ids }));
      return fake.requests[0]!.body;
    };
    const few = await run(3);
    expect(names(few)).toContain("call_agent");
    expect(menuOf(few)).not.toContain("call_agent");
    env = freshEnv();
    const many = await run(4);
    expect(names(many)).not.toContain("call_agent");
    expect(menuOf(many)).toMatch(/Other agents:\n- call_agent — /);
  });

  it("defers messaging, and a watch run preloads what it reports with", async () => {
    await insertAgent(env, { name: "Helper", createdBy: USERS.owner });
    const run = async (preload?: string[]) => {
      const id = await insertAgent(env, {
        name: "Watcher",
        createdBy: USERS.owner,
        config: { toolsets: ["read", "notify", "messages", "write_pages"] },
      });
      const fake = fakeOpenRouter([{ text: "Ok." }]);
      await drain(
        runCustomAgent({
          ai: await grant(),
          agentId: id,
          actor: owner,
          prompt: "Go",
          trigger: "event",
          preload,
        }),
      );
      return fake.requests[0]!.body;
    };
    const plain = await run();
    for (const tool of ["message_agent", "message_person", "notify", "add_comment"]) {
      expect(names(plain)).not.toContain(tool);
      expect(menuOf(plain)).toMatch(new RegExp(`^- ${tool} — `, "m"));
    }
    const watch = await run(["message_person", "notify", "add_comment"]);
    expect(names(watch).slice(-3)).toEqual(["message_person", "notify", "add_comment"]);
  });
});

// ---------------------------------------------------------------------------------------------
// What it costs

/** About 3.6 characters a token. */
const tokens = (text: string) => Math.round(text.length / 3.6);

/** The definitions step one sends, and the menu that stands in for the rest. */
function stepOne(body: any) {
  const definitions = tokens(JSON.stringify(body.tools ?? []));
  const menu = tokens(menuOf(body));
  return { tools: (body.tools ?? []).length, definitions, menu, total: definitions + menu };
}

/**
 * Measured before this change (every tool definition on every step, no menu), with the same set-up
 * as below: a model that sees images, web search granted, every toolset, memory.
 */
const BEFORE = { chat: 9221, research: 8776, custom: 10353 };

describe("what step one costs", () => {
  async function connectionsAndAgent() {
    const connection = async (id: string, name: string, tools: string[]) =>
      env.DB.prepare(
        "INSERT INTO ai_connections (id, workspace_id, owner_id, kind, preset, name, url, secret_enc, config_json, tools_json, status, enabled, created_by, created_at, updated_at) VALUES (?, ?, NULL, 'mcp', NULL, ?, 'http://x.test/mcp', NULL, '{}', ?, 'ok', 1, ?, '2026-01-01', '2026-01-01')",
      )
        .bind(
          id,
          DEFAULT_WORKSPACE,
          name,
          JSON.stringify(
            tools.map((t) => ({
              name: t,
              description: `${t.replace(/_/g, " ")}: a fairly typical description of what this tool does, with the sort of detail a real MCP server ships, including what it returns.`,
              inputSchema: {
                type: "object",
                properties: {
                  repo: { type: "string", description: "The repo to use" },
                  title: { type: "string", description: "The title to use" },
                  body: { type: "string", description: "The body to use" },
                },
                required: ["repo"],
              },
              readOnly: t.startsWith("list") || t.startsWith("get"),
            })),
          ),
          USERS.owner,
        )
        .run();
    await connection("c1", "GitHub", [
      "list_issues",
      "create_issue",
      "get_pull_request",
      "search_code",
      "add_comment",
    ]);
    await connection("c2", "Linear", ["list_tickets", "update_ticket", "create_ticket"]);
    const helper = await insertAgent(env, { name: "Helper", createdBy: USERS.owner });
    return insertAgent(env, {
      name: "Big",
      createdBy: USERS.owner,
      config: {
        toolsets: [...ALL_TOOLSETS, "messages"],
        connectionIds: ["c1", "c2"],
        subAgentIds: [helper],
      },
    });
  }

  it("is about a third of what it was or less, for chat, research and a custom agent", async () => {
    const measured: Record<string, ReturnType<typeof stepOne>> = {};

    let fake = fakeOpenRouter([{ text: "Ok." }]);
    await drain(await start({ maxSteps: 30 }));
    measured.chat = stepOne(fake.requests[0]!.body);

    // Research as chat starts it: its reading tools are preloaded.
    fake = fakeOpenRouter([{ text: "Ok." }]);
    await drain(
      await start({ kind: "research", preload: RESEARCH_PRELOAD, instructions: "Research mode." }),
    );
    measured.research = stepOne(fake.requests[0]!.body);

    const id = await connectionsAndAgent();
    fake = fakeOpenRouter([{ text: "Ok." }]);
    await drain(
      runCustomAgent({
        ai: await grant(),
        agentId: id,
        actor: owner,
        prompt: "Go",
        trigger: "chat",
      }),
    );
    measured.custom = stepOne(fake.requests[0]!.body);
    // 8 connected tools, all deferred, and the agent's messaging tools.
    const menu = menuOf(fake.requests[0]!.body);
    expect(menu.match(/^- \w+__/gm)).toHaveLength(8);
    expect(menu).toContain("message_person");

    for (const [name, now] of Object.entries(measured)) {
      const before = BEFORE[name as keyof typeof BEFORE];
      console.info(
        `step one, ${name}: ${before} -> ${now.total} tokens (${now.definitions} in ${now.tools} definitions + ${now.menu} menu), ${Math.round((100 * now.total) / before)}%`,
      );
      // Don't let it creep back: a third of what it was, with a little room for wording.
      expect(now.total, name).toBeLessThanOrEqual(Math.round(before / 3) + 150);
    }
    // The default chat is the one the target is about.
    expect(measured.chat!.total).toBeLessThan(BEFORE.chat / 3);
    expect(measured.chat!.definitions).toBeLessThanOrEqual(2200);
    // 550 until read_file joined the menu (one line, about 16 tokens).
    expect(measured.chat!.menu).toBeLessThanOrEqual(570);
  });
});
