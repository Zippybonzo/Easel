import { sha256Hex } from "@/lib/hash";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeOpenRouter, grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { localClear } = await import("@/server/cache/local");
const mcp = await import("@app/api/mcp/route");
const { POST: responses } = await import("@app/api/ai/v1/responses/route");
const { GET: status } = await import("@app/api/ai/status/route");
const { POST: formula } = await import("@app/api/ai/formula/route");

let env: TestEnv;
const PAGE = "01J9PAGE00000000000000000A";
const SECRET = "01J9PAGE00000000000000000B";

async function token(value: string, userId: string, scopes: string[]) {
  await env.DB.prepare(
    "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, created_at, updated_at, workspace_id) VALUES (?, ?, 't', ?, ?, '2026', '2026', ?)",
  )
    .bind(value, userId, await sha256Hex(value), JSON.stringify(scopes), DEFAULT_WORKSPACE)
    .run();
  setRequestHeaders({ authorization: `Bearer ${value}` });
  localClear();
}

const rpc = (method: string, params?: unknown, id: number | null = 1) =>
  call(mcp.POST as never, {
    body: { jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params },
  });

async function settings(next: Record<string, unknown>) {
  await grantAi(env, DEFAULT_WORKSPACE, next);
  localClear();
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "owner", "owner");
  await seedUser(env, "member", "member");
  await seedTeamspace(env, "ts-open", { access: "open", defaultRole: "editor" });
  await seedPage(env, PAGE, { createdBy: "owner", title: "Launch plan", teamspaceId: "ts-open" });
  await seedPage(env, SECRET, { createdBy: "owner", title: "Secret salaries" });
  await settings({ features: { api: true } });
});

describe("MCP server", () => {
  it("needs a signed-in caller and says so in a way MCP clients understand", async () => {
    signIn(null);
    const res = await rpc("initialize", { protocolVersion: "2025-06-18" });
    expect(res.status).toBe(401);
    expect(res.response.headers.get("www-authenticate")).toMatch(/^Bearer/);
  });

  it("is off until the workspace turns on the agent API", async () => {
    await settings({ features: { api: false } });
    await token("easel_rw", "member", ["read", "write"]);
    const res = await rpc("tools/list");
    expect(res.status).toBe(403);
  });

  it("answers initialize, ping and notifications per the protocol", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    const init = await rpc("initialize", { protocolVersion: "2025-03-26" });
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe("2025-03-26");
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect(init.body.result.serverInfo.name).toBe("easel");

    // An unknown version is answered with one the server does speak.
    const other = await rpc("initialize", { protocolVersion: "1999-01-01" });
    expect(other.body.result.protocolVersion).toBe("2025-06-18");

    expect((await rpc("ping")).body.result).toEqual({});
    const note = await rpc("notifications/initialized", undefined, null);
    expect(note.status).toBe(202);

    const unknown = await rpc("resources/list");
    expect(unknown.body.error.code).toBe(-32601);
    expect(mcp.GET().status).toBe(405);
  });

  it("offers write tools only to a token with the write scope", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    const full = (await rpc("tools/list")).body.result.tools as any[];
    const names = full.map((t) => t.name);
    expect(names).toContain("search");
    expect(names).toContain("create_page");
    // Proposals need Easel's own review interface, so they are not offered outside it.
    expect(names).not.toContain("suggest_edits");
    expect(full.find((t) => t.name === "search").annotations.readOnlyHint).toBe(true);
    expect(full.every((t) => t.inputSchema && t.description)).toBe(true);

    await token("easel_ro", "member", ["read"]);
    const readOnly = (await rpc("tools/list")).body.result.tools as any[];
    expect(readOnly.length).toBeGreaterThan(0);
    expect(readOnly.every((t) => t.annotations.readOnlyHint)).toBe(true);
    const refused = await rpc("tools/call", { name: "create_page", arguments: { title: "x" } });
    expect(refused.body.result.isError).toBe(true);
  });

  it("follows the workspace's AI permissions", async () => {
    await settings({
      features: { api: true },
      permissions: { createPages: false, editPages: false, editDatabases: false },
    });
    await token("easel_rw", "member", ["read", "write"]);
    const names = ((await rpc("tools/list")).body.result.tools as any[]).map((t) => t.name);
    expect(names).not.toContain("create_page");
    expect(names).not.toContain("edit_page");
    expect(names).toContain("read_page");
  });

  it("reads only what the token's owner can open", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    const open = await rpc("tools/call", { name: "read_page", arguments: { page_id: PAGE } });
    expect(open.body.result.content[0].text).toContain("Launch plan");
    expect(open.body.result.isError).toBe(false);
    expect(open.body.result.content[0].text).toContain("Launch plan");

    const hidden = await rpc("tools/call", { name: "read_page", arguments: { page_id: SECRET } });
    expect(hidden.body.result.isError).toBe(true);
    expect(hidden.body.result.content[0].text).not.toContain("Secret salaries");
  });

  it("logs changes made from outside as AI activity, and spends no tokens", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await token("easel_rw", "member", ["read", "write"]);
    const made = await rpc("tools/call", {
      name: "create_page",
      arguments: { title: "From outside", markdown: "Hello." },
    });
    expect(made.body.result.isError).toBe(false);
    const actions = await rows<{ tool: string; kind: string; user_id: string }>(
      env,
      "SELECT tool, kind, user_id FROM ai_actions",
    );
    expect(actions).toEqual([{ tool: "mcp:create_page", kind: "write", user_id: "member" }]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await rows(env, "SELECT 1 FROM ai_usage_daily")).toHaveLength(0);
  });

  it("answers a batch in order and rejects an oversized one", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    const batch = await call(mcp.POST as never, {
      body: [
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ],
    });
    expect(batch.body.map((r: any) => r.id)).toEqual([1, 2]);
    const tooMany = await call(mcp.POST as never, {
      body: Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" })),
    });
    expect(tooMany.status).toBe(400);
  });
});

describe("the agent API switch", () => {
  it("applies to every AI route reached with a personal token, and to none reached by a session", async () => {
    await settings({ features: { api: false } });
    await token("easel_rw", "owner", ["read", "write"]);
    const viaToken = await call(formula, { body: { databaseId: PAGE, request: "count things" } });
    expect(viaToken.status).toBe(403);
    expect(viaToken.body.error.message).toMatch(/agent API is turned off/);

    // The same person in the app is not affected by the API switch.
    signIn("owner");
    expect((await call(status)).body.features.agent).toBe(true);
  });
});

describe("POST /api/ai/v1/responses", () => {
  it("runs the agent as the token's owner and returns one JSON reply", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    fakeOpenRouter([
      // A new conversation's title is written alongside the reply, and asks first.
      { text: "Launch plan" },
      { calls: [{ name: "search", args: { query: "launch" } }] },
      { text: "The launch plan covers it [1]." },
    ]);
    const res = await call(responses, { body: { input: "What is the launch plan?" } });
    expect(res.status).toBe(200);
    expect(res.body.output).toContain("launch plan");
    expect(res.body.thread).toBeTruthy();
    expect(res.body.steps.map((s: any) => s.tool)).toContain("search");
    expect(res.body.usage.promptTokens).toBeGreaterThan(0);
    // The conversation belongs to the token's owner, so they can pick it up in the app.
    const threads = await rows<{ user_id: string }>(env, "SELECT user_id FROM ai_threads");
    expect(threads).toEqual([{ user_id: "member" }]);
  });

  it("streams when asked to", async () => {
    await token("easel_rw", "member", ["read", "write"]);
    fakeOpenRouter([{ text: "Greeting" }, { text: "Hello there." }]);
    const res = await call(responses, { body: { input: "Say hello", stream: true } });
    expect(res.response.headers.get("content-type")).toMatch(/text\/event-stream/);
    expect(String(res.body)).toContain('"t":"text"');
  });

  it("refuses a read-only token and a workspace with the API off", async () => {
    await token("easel_ro", "member", ["read"]);
    expect((await call(responses, { body: { input: "hi" } })).status).toBe(403);
    await settings({ features: { api: false } });
    await token("easel_rw2", "member", ["read", "write"]);
    expect((await call(responses, { body: { input: "hi" } })).status).toBe(403);
  });
});
