import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, fakeUser, freshEnv, setupAi, signIn } from "./ai-agents-support";
import { DEFAULT_WORKSPACE, type TestEnv, call, rows } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const list = await import("@app/api/ai/connections/route");
const one = await import("@app/api/ai/connections/[id]/route");
const refresh = await import("@app/api/ai/connections/[id]/refresh/route");
const probe = await import("@app/api/ai/connections/test/route");
const { connectionTools, toolNameFor } = await import("@/server/ai/connections/tools");
const { openSecret } = await import("@/server/ai/secrets");
const { resolveAi } = await import("@/server/ai/config");
const { connectToolTool } = await import("@/server/ai/connections/setup-tool");
const { CONNECTION_PRESETS } = await import("@/server/ai/connections/presets");

let env: TestEnv;
let tools: { name: string; readOnly?: boolean }[] = [
  { name: "list_issues", readOnly: true },
  { name: "create_issue" },
  { name: "Search Code!" },
];
const seen: { url: string; auth: string | null; body: any }[] = [];

function mcp(status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      const headers = new Headers(init.headers);
      seen.push({ url, auth: headers.get("authorization") ?? headers.get("x-api-key"), body });
      if (status !== 200) return new Response("no", { status });
      const j = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
      if (!body.id) return new Response(null, { status: 202 });
      if (body.method === "initialize")
        return j({ protocolVersion: "2025-06-18", serverInfo: { name: "Fake" } });
      if (body.method === "tools/list")
        return j({
          tools: tools.map((t) => ({
            name: t.name,
            description: `${t.name} tool`,
            inputSchema: { type: "object", properties: {} },
            annotations: t.readOnly ? { readOnlyHint: true } : undefined,
          })),
        });
      return j({ content: [{ type: "text", text: "z".repeat(20000) }] });
    }),
  );
}

const make = (over: Record<string, unknown> = {}) =>
  call(list.POST, {
    body: {
      kind: "mcp",
      preset: "github",
      name: "GitHub",
      url: "http://localhost:9999/mcp",
      token: "ghp_secret_value_1a2b",
      scope: "workspace",
      ...over,
    },
  });

beforeEach(async () => {
  env = freshEnv();
  seen.length = 0;
  await setupAi(env);
  mcp();
});
afterEach(() => vi.unstubAllGlobals());

describe("connections: secrets", () => {
  it("seals the credential at rest and never returns it", async () => {
    const res = await make();
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toContain("ghp_secret_value_1a2b");
    expect(res.body.connection.secretHint).toBe("••••1a2b");
    const [row] = await rows<{ secret_enc: string; config_json: string }>(
      env,
      "SELECT secret_enc, config_json FROM ai_connections",
    );
    expect(row?.secret_enc).not.toContain("ghp_secret");
    expect(await openSecret(row?.secret_enc)).toBe("ghp_secret_value_1a2b");
    for (const read of [
      await call(list.GET),
      await call(one.GET, { params: { id: res.body.connection.id } }),
    ])
      expect(JSON.stringify(read.body)).not.toContain("ghp_secret");
    const patched = await call(one.PATCH, {
      params: { id: res.body.connection.id },
      body: { name: "GH" },
    });
    expect(JSON.stringify(patched.body)).not.toContain("ghp_secret");
  });

  it("sends the credential to the server as a bearer token, or in a custom header", async () => {
    await make();
    expect(seen.at(-1)?.auth).toBe("Bearer ghp_secret_value_1a2b");
    await make({ name: "Other", authHeader: "X-Api-Key", authScheme: "raw", token: "abc" });
    expect(seen.at(-1)?.auth).toBe("abc");
  });

  it("replaces and removes the credential on edit", async () => {
    const { body } = await make();
    const id = body.connection.id;
    const next = await call(one.PATCH, { params: { id }, body: { token: "newtoken9999" } });
    expect(next.body.connection.secretHint).toBe("••••9999");
    expect(next.body.connection.status).toBe("unchecked");
    const gone = await call(one.PATCH, { params: { id }, body: { token: "" } });
    expect(gone.body.connection.secretHint).toBeNull();
  });

  it("does not carry a saved credential to a different server", async () => {
    const { body } = await make();
    const id = body.connection.id;
    // Another path on the same server is fine; another server needs the credential typed again.
    const sameHost = await call(one.PATCH, {
      params: { id },
      body: { url: "http://localhost:9999/other" },
    });
    expect(sameHost.status).toBe(200);
    const moved = await call(one.PATCH, {
      params: { id },
      body: { url: "http://127.0.0.1:9999/mcp" },
    });
    expect(moved.status).toBe(400);
    const retyped = await call(one.PATCH, {
      params: { id },
      body: { url: "http://127.0.0.1:9999/mcp", token: "fresh-token-0001" },
    });
    expect(retyped.status).toBe(200);
    // The same rule holds when testing an edit with the saved credential.
    seen.length = 0;
    const test = await call(probe.POST, {
      body: {
        kind: "mcp",
        name: "x",
        url: "http://localhost:9999/mcp",
        connectionId: id,
      },
    });
    expect(test.status).toBe(400);
    expect(seen).toHaveLength(0);
  });
});

describe("connections: access", () => {
  it("lets admins make workspace connections, members only personal ones", async () => {
    await setupAi(env, { settings: { access: { build: "admins" } } });
    signIn(USERS.kit);
    expect((await make()).status).toBe(403);
    expect((await make({ scope: "personal" })).status).toBe(201);
    signIn(USERS.admin);
    expect((await make()).status).toBe(201);
  });

  it("keeps personal connections to their owner, and hides the address from non-editors", async () => {
    signIn(USERS.kit);
    const mine = await make({ scope: "personal", name: "Mine" });
    signIn(USERS.admin);
    const shared = await make({ name: "Shared" });
    signIn(USERS.ada);
    expect((await call(one.GET, { params: { id: mine.body.connection.id } })).status).toBe(404);
    const seenList = (await call(list.GET)).body.connections as {
      name: string;
      url: string | null;
      canEdit: boolean;
    }[];
    expect(seenList.map((c) => c.name)).toEqual(["Shared"]);
    expect(seenList[0]).toMatchObject({ url: null, canEdit: false });
    expect(
      (await call(one.PATCH, { params: { id: shared.body.connection.id }, body: { name: "x" } }))
        .status,
    ).toBe(403);
    expect((await call(one.DELETE, { params: { id: shared.body.connection.id } })).status).toBe(
      403,
    );
  });

  it("is refused when connected tools are off", async () => {
    await setupAi(env, { settings: { features: { connectors: false } } });
    expect((await call(list.GET)).status).toBe(403);
  });

  it("refuses private addresses outside test mode and bad headers", async () => {
    const { createConnection } = await import("@/server/ai/connections/store");
    const ctx = {
      workspace: { id: DEFAULT_WORKSPACE },
      user: fakeUser(USERS.owner),
      role: "owner",
    } as never;
    (env as unknown as Record<string, string>).E2E_TEST_MODE = "0";
    const input = { kind: "mcp" as const, name: "x", scope: "workspace" as const };
    for (const url of [
      "https://10.0.0.5/mcp",
      "http://example.com/mcp",
      "https://169.254.169.254/",
    ])
      await expect(createConnection(ctx, { ...input, url }), url).rejects.toMatchObject({
        code: "bad_request",
      });
    expect(seen).toHaveLength(0);
    (env as unknown as Record<string, string>).E2E_TEST_MODE = "1";
    expect((await make({ authHeader: "Host" })).status).toBe(400);
  });
});

describe("connections: tools", () => {
  it("lists tools on save and marks read-only ones from the server's annotations", async () => {
    const { body } = await make();
    expect(body.connection.tools).toMatchObject([
      { name: "list_issues", readOnly: true, enabled: true },
      { name: "create_issue", readOnly: false, enabled: true },
      { name: "Search Code!", readOnly: false, enabled: true },
    ]);
    expect(body.connection.status).toBe("ok");
  });

  it("does not save a connection that cannot connect, and says why", async () => {
    mcp(401);
    const res = await make();
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/credential/i);
    expect(await rows(env, "SELECT id FROM ai_connections")).toHaveLength(0);
  });

  it("tests unsaved settings without saving anything", async () => {
    const ok = await call(probe.POST, {
      body: { kind: "mcp", url: "http://localhost:9999/mcp", name: "x", token: "t" },
    });
    expect(ok.body).toMatchObject({
      ok: true,
      tools: [{ name: "list_issues", readOnly: true }, {}, {}],
    });
    mcp(403);
    const bad = await call(probe.POST, {
      body: { kind: "mcp", url: "http://localhost:9999/mcp", name: "x", token: "t" },
    });
    expect(bad.body.ok).toBe(false);
    expect(await rows(env, "SELECT id FROM ai_connections")).toHaveLength(0);
  });

  it("refreshes tools and records a broken connection", async () => {
    const { body } = await make();
    const id = body.connection.id;
    tools = [{ name: "list_issues", readOnly: true }, { name: "new_tool" }];
    const ok = await call(refresh.POST, { params: { id } });
    expect(ok.body.connection.tools.map((t: { name: string }) => t.name)).toEqual([
      "list_issues",
      "new_tool",
    ]);
    mcp(401);
    const broken = await call(refresh.POST, { params: { id } });
    expect(broken.body).toMatchObject({ ok: false, connection: { status: "error" } });
    expect(broken.body.connection.statusDetail).toMatch(/credential/i);
    tools = [
      { name: "list_issues", readOnly: true },
      { name: "create_issue" },
      { name: "Search Code!" },
    ];
  });

  it("namespaces tools, marks read-only ones as reads and honours per-tool switches", async () => {
    const { body } = await make();
    await call(one.PATCH, {
      params: { id: body.connection.id },
      body: { disabledTools: ["Search Code!"] },
    });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const got = await connectionTools({ ai, userId: USERS.kit });
    expect(got.map((t) => [t.name, t.kind])).toEqual([
      ["github__list_issues", "read"],
      ["github__create_issue", "external"],
    ]);
    expect(got.every((t) => /^[a-z0-9_]{1,64}$/.test(t.name))).toBe(true);
    expect(got[1]?.label({})).toBe("GitHub: create issue");
    const only = await connectionTools({ ai, userId: USERS.kit, connectionIds: [] });
    expect(only).toEqual([]);
  });

  it("keeps names unique and within limits", () => {
    const taken = new Set<string>();
    const a = toolNameFor("GitHub", "create_issue", taken, "ABCD1234");
    const b = toolNameFor("GitHub", "create_issue", taken, "ZZZZ5678");
    expect(a).not.toBe(b);
    expect(
      toolNameFor("A very long connection name indeed", "x".repeat(100), new Set(), "ID").length,
    ).toBeLessThanOrEqual(64);
  });

  it("calls the tool with the saved credential and caps what comes back", async () => {
    await make();
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const got = await connectionTools({ ai, userId: USERS.kit });
    const tool = got.find((t) => t.name === "github__list_issues")!;
    const ctx = { signal: new AbortController().signal } as never;
    const res = await tool.run({ q: 1 }, ctx);
    expect(res.content.length).toBeLessThan(8300);
    expect(res.content).toContain("Cut off");
    expect(seen.at(-1)).toMatchObject({
      auth: "Bearer ghp_secret_value_1a2b",
      body: { method: "tools/call", params: { name: "list_issues", arguments: { q: 1 } } },
    });
  });

  it("turns a failing server into an error the model can read, not an exception", async () => {
    await make();
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const tool = (await connectionTools({ ai, userId: USERS.kit }))[0]!;
    mcp(500);
    const res = await tool.run({}, { signal: new AbortController().signal } as never);
    expect(res).toMatchObject({ isError: true });
  });

  it("only gives a person the connections they may use", async () => {
    signIn(USERS.kit);
    await make({ scope: "personal", name: "Kits" });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    expect((await connectionTools({ ai, userId: USERS.kit })).length).toBe(3);
    expect(await connectionTools({ ai, userId: USERS.ada })).toEqual([]);
    expect(
      await connectionTools({
        ai: { ...ai, features: { ...ai.features, connectors: false } },
        userId: USERS.kit,
      }),
    ).toEqual([]);
  });
});

describe("HTTP tools", () => {
  const def = {
    name: "lookup_order",
    description: "Look up an order",
    method: "POST",
    inputSchema: { type: "object", properties: { id: { type: "string" } } },
  };

  it("exposes one endpoint as one tool, sending the arguments as JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        seen.push({
          url,
          auth: new Headers(init.headers).get("authorization"),
          body: init.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response('{"status":"shipped"}', { status: 200 });
      }),
    );
    const res = await call(list.POST, {
      body: {
        kind: "http",
        preset: "http_tool",
        name: "Orders",
        url: "http://localhost:8787/orders",
        token: "s3cret",
        tool: def,
        scope: "workspace",
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.connection.tools).toMatchObject([{ name: "lookup_order" }]);
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    const [tool] = await connectionTools({ ai, userId: USERS.kit });
    expect(tool?.name).toBe("orders__lookup_order");
    expect(tool?.kind).toBe("external");
    const out = await tool!.run({ id: "7" }, { signal: new AbortController().signal } as never);
    expect(out.content).toBe('{"status":"shipped"}');
    expect(seen.at(-1)).toMatchObject({ auth: "Bearer s3cret", body: { id: "7" } });
  });

  it("requires a tool definition with an object schema", async () => {
    expect(
      (
        await call(list.POST, {
          body: { kind: "http", name: "x", url: "http://localhost:8787/x", scope: "workspace" },
        })
      ).status,
    ).toBe(400);
    const bad = await call(list.POST, {
      body: {
        kind: "http",
        name: "x",
        url: "http://localhost:8787/x",
        scope: "workspace",
        tool: { ...def, inputSchema: { type: "string" } },
      },
    });
    expect(bad.status).toBe(400);
  });
});

describe("setting up a tool through the agent", () => {
  it("explains what a tool needs and never asks for a token in chat", async () => {
    const tool = connectToolTool();
    const ctx = { workspaceId: DEFAULT_WORKSPACE } as never;
    const gh = await tool.run({ tool: "github" }, ctx);
    expect(gh.content).toContain("/ai/connections/new?preset=github");
    expect(gh.content).toMatch(/never in this chat/);
    const all = await tool.run({}, ctx);
    for (const p of CONNECTION_PRESETS) expect(all.content).toContain(p.name);
    expect(tool.kind).toBe("read");
  });

  it("is honest about which presets take a pasted token", () => {
    const by = Object.fromEntries(CONNECTION_PRESETS.map((p) => [p.id, p.support]));
    expect(by).toMatchObject({
      github: "token",
      linear: "token",
      slack: "own_url",
      notion: "own_url",
      google_drive: "own_url",
      atlassian: "maybe",
    });
    for (const p of CONNECTION_PRESETS) {
      expect(p.steps.length).toBeGreaterThan(0);
      expect(p.docsUrl).toMatch(/^https:\/\//);
    }
  });
});

void fakeUser;
