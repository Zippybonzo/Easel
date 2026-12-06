import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { localClear } = await import("@/server/cache/local");
const { writeUsage } = await import("@/server/ai/usage");
const { getWorkspaceAi, invalidateWorkspaceAi, getPlatformAi } = await import("@/server/ai/config");
const { listAiActions, deleteOldAiRows } = await import("@/server/ai/admin");
const { purgeWorkspaceStep } = await import("@/server/admin/purge");
const { runDailyCron } = await import("@/server/cron/index");

const adminAi = await import("@app/api/admin/ai/route");
const adminCatalog = await import("@app/api/admin/ai/catalog/route");
const adminWsAi = await import("@app/api/admin/workspaces/[id]/ai/route");
const wsAi = await import("@app/api/workspace/ai/route");
const wsUsage = await import("@app/api/workspace/ai/usage/route");
const wsActivity = await import("@app/api/workspace/ai/activity/route");

let env: TestEnv;

const raw = (id: string, over: Record<string, any> = {}) => ({
  id,
  name: `Acme: ${id.split("/")[1]}`,
  created: 1_700_000_000,
  description: "",
  context_length: 100_000,
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  pricing: { prompt: "0.000001", completion: "0.000004" },
  top_provider: {},
  supported_parameters: ["tools"],
  ...over,
});

const CATALOG = [
  raw("acme/smart"),
  raw("acme/cheap", { pricing: { prompt: "0.0000001", completion: "0.0000004" } }),
  raw("acme/plain", { supported_parameters: ["temperature"] }),
  raw("acme/pic", {
    architecture: { input_modalities: ["text"], output_modalities: ["image"] },
    pricing: { prompt: "0", completion: "0", image_output: "0.00003" },
    supported_parameters: [],
  }),
  raw("acme/free:free", { pricing: { prompt: "0", completion: "0" } }),
];

function stubOpenRouter(
  models = CATALOG,
  key = { data: { label: "test", usage: 1.5, limit: 20 } },
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      new URL(String(url)).pathname.endsWith("/models")
        ? Response.json({ data: models })
        : new URL(String(url)).pathname.endsWith("/key")
          ? Response.json(key)
          : new Response("{}", { status: 404 }),
    ),
  );
}

beforeEach(async () => {
  env = installTestEnv();
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  (env as any).OPENROUTER_API_KEY = "sk-secret-key";
  stubOpenRouter();
  await seedUser(env, "root", "member", { workspaceId: null });
  await seedUser(env, "owner", "owner");
  await seedUser(env, "ada", "admin");
  await seedUser(env, "kit", "member");
  signIn("root");
});

const enable = (body: Record<string, unknown> = {}) =>
  call(adminWsAi.PUT, {
    method: "PUT",
    params: { id: DEFAULT_WORKSPACE },
    body: { enabled: true, modelIds: ["acme/smart", "acme/cheap", "acme/pic"], ...body },
  });

describe("grants", () => {
  it("are platform-admin only: everyone else is told the routes do not exist", async () => {
    for (const who of ["kit", "ada", "owner"]) {
      signIn(who);
      for (const [handler, options] of [
        [adminAi.GET, {}],
        [adminAi.PUT, { method: "PUT", body: { enabled: false } }],
        [adminCatalog.GET, {}],
        [adminCatalog.POST, { method: "POST" }],
        [adminWsAi.GET, { params: { id: DEFAULT_WORKSPACE } }],
        [
          adminWsAi.PUT,
          { method: "PUT", params: { id: DEFAULT_WORKSPACE }, body: { enabled: true } },
        ],
      ] as const) {
        expect((await call(handler as any, options as any)).status, who).toBe(404);
      }
    }
    expect(await rows(env, "SELECT * FROM workspace_ai")).toHaveLength(0);
  });

  it("are written and audited, visibly to the workspace", async () => {
    const res = await enable({ monthlyBudgetMicros: 5_000_000 });
    expect(res.status).toBe(200);
    expect(res.body.grant).toMatchObject({ enabled: true, monthlyBudgetMicros: 5_000_000 });
    expect(res.body.grant.models.map((m: any) => m.id)).toEqual([
      "acme/smart",
      "acme/cheap",
      "acme/pic",
    ]);
    const audit = await rows<any>(
      env,
      "SELECT * FROM admin_audit_log WHERE action LIKE 'workspace.ai.%'",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "workspace.ai.enable",
      actor_user_id: "root",
      workspace_id: DEFAULT_WORKSPACE,
      visible_to_workspace: 1,
    });
    await call(adminWsAi.PUT, {
      method: "PUT",
      params: { id: DEFAULT_WORKSPACE },
      body: { caps: { images: false } },
    });
    const next = await rows<any>(
      env,
      "SELECT action FROM admin_audit_log WHERE action LIKE 'workspace.ai.%' ORDER BY created_at, rowid",
    );
    expect(next.map((r) => r.action)).toEqual(["workspace.ai.enable", "workspace.ai.update"]);
    expect((await getWorkspaceAi(DEFAULT_WORKSPACE)).grant.caps.images).toBe(false);
  });

  it("keep the time AI was switched on through later changes, and restart it on re-enabling", async () => {
    await enable();
    const at = () =>
      rows<{ granted_at: string | null }>(env, "SELECT granted_at FROM workspace_ai").then(
        (r) => r[0]?.granted_at,
      );
    const first = await at();
    expect(first).toBeTruthy();
    await env.DB.prepare("UPDATE workspace_ai SET granted_at = '2026-01-01T00:00:00.000Z'").run();
    localClear();
    await call(adminWsAi.PUT, {
      method: "PUT",
      params: { id: DEFAULT_WORKSPACE },
      body: { monthlyBudgetMicros: 9_000_000 },
    });
    expect(await at()).toBe("2026-01-01T00:00:00.000Z");
    await call(adminWsAi.PUT, {
      method: "PUT",
      params: { id: DEFAULT_WORKSPACE },
      body: { enabled: false },
    });
    expect(await at()).toBe("2026-01-01T00:00:00.000Z");
    await enable();
    expect(await at()).not.toBe("2026-01-01T00:00:00.000Z");
  });

  it("refuse models that are not in the catalog, and unknown fields", async () => {
    const bad = await enable({ modelIds: ["acme/smart", "acme/ghost"] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain("acme/ghost");
    expect(
      (
        await call(adminWsAi.PUT, {
          method: "PUT",
          params: { id: DEFAULT_WORKSPACE },
          body: { settings: {} },
        })
      ).status,
    ).toBe(400);
    expect(await rows(env, "SELECT * FROM workspace_ai")).toHaveLength(0);
  });

  it("404 for a workspace that does not exist", async () => {
    expect((await call(adminWsAi.GET, { params: { id: "nope" } })).status).toBe(404);
  });

  it("snapshot the models, so a price change reaches a workspace only through the daily refresh", async () => {
    await enable();
    expect((await getWorkspaceAi(DEFAULT_WORKSPACE)).grant.models[0]!.promptPrice).toBe(1);
    stubOpenRouter([
      raw("acme/smart", { pricing: { prompt: "0.000002", completion: "0.000004" } }),
      ...CATALOG.slice(1),
    ]);
    localClear();
    await call(adminCatalog.POST, { method: "POST" });
    expect((await getWorkspaceAi(DEFAULT_WORKSPACE)).grant.models[0]!.promptPrice).toBe(1);
    await runDailyCron();
    invalidateWorkspaceAi(DEFAULT_WORKSPACE);
    expect((await getWorkspaceAi(DEFAULT_WORKSPACE)).grant.models[0]!.promptPrice).toBe(2);
  });
});

describe("the console", () => {
  it("reports the key's state without ever returning the key", async () => {
    await enable();
    const res = await call(adminAi.GET);
    expect(res.status).toBe(200);
    expect(res.body.key).toMatchObject({ configured: true, ok: true, usage: 1.5, limit: 20 });
    expect(JSON.stringify(res.body)).not.toContain("sk-secret-key");
    const row = res.body.workspaces.find((w: any) => w.id === DEFAULT_WORKSPACE);
    expect(row).toMatchObject({ enabled: true, modelCount: 3, spendMicros: 0 });
  });

  it("says not configured when there is no key", async () => {
    (env as any).OPENROUTER_API_KEY = undefined;
    const res = await call(adminAi.GET, { path: "/?only=key" });
    expect(res.body.key).toMatchObject({ configured: false, ok: false });
  });

  it("saves platform settings, audited, and rejects unknown default models", async () => {
    const ok = await call(adminAi.PUT, {
      method: "PUT",
      body: { enabled: false, defaultModelIds: ["acme/cheap"], defaultBudgetMicros: 3_000_000 },
    });
    expect(ok.status).toBe(200);
    localClear();
    expect(await getPlatformAi()).toEqual({
      enabled: false,
      defaultModelIds: ["acme/cheap"],
      defaultBudgetMicros: 3_000_000,
    });
    expect(
      (await rows(env, "SELECT * FROM admin_audit_log WHERE action = 'platform.ai'")).length,
    ).toBe(1);
    const bad = await call(adminAi.PUT, {
      method: "PUT",
      body: { defaultModelIds: ["acme/ghost"] },
    });
    expect(bad.status).toBe(400);
  });

  it("serves the catalog privately with a validator, and answers a repeat with 304", async () => {
    const first = await call(adminCatalog.GET);
    expect(first.status).toBe(200);
    expect(first.body.models.map((m: any) => m.id)).toContain("acme/smart");
    const cache = first.response.headers.get("cache-control") ?? "";
    expect(cache).toContain("private");
    expect(cache).toContain("max-age");
    const etag = first.response.headers.get("etag")!;
    expect(etag).toBeTruthy();
    const again = await adminCatalog.GET(
      new Request("http://localhost/", { headers: { "if-none-match": etag } }),
      { params: Promise.resolve({}) },
    );
    expect(again.status).toBe(304);
  });

  it("asks for image models too, so ones that only draw are offered", async () => {
    const fetchSpy = vi.mocked(fetch);
    const first = await call(adminCatalog.GET);
    // OpenRouter lists only text models unless asked: image-only ones (FLUX, Recraft…) need this.
    const asked = fetchSpy.mock.calls
      .map(([url]) => String(url))
      .find((u) => u.includes("/models"));
    expect(new URL(asked!).searchParams.get("output_modalities")).toBe("text,image");
    const pic = first.body.models.find((m: any) => m.id === "acme/pic");
    expect(pic).toMatchObject({ imageOut: true, tools: false, outputModalities: ["image"] });
  });
});

describe("a workspace's own settings", () => {
  beforeEach(async () => {
    await enable();
    signIn("ada");
  });

  const patch = (body: unknown) => call(wsAi.PATCH, { method: "PATCH", body });

  it("are readable and changeable by admins only", async () => {
    expect((await call(wsAi.GET)).status).toBe(200);
    signIn("kit");
    expect((await call(wsAi.GET)).status).toBe(403);
    expect((await patch({ features: { writing: false } })).status).toBe(403);
    expect((await call(wsUsage.GET)).status).toBe(403);
    expect((await call(wsActivity.GET)).status).toBe(403);
    signIn("owner");
    expect((await patch({ features: { writing: false } })).status).toBe(200);
  });

  it("change what the grant allows to be changed, and nothing about the grant", async () => {
    const res = await patch({
      features: { writing: false },
      access: { use: "admins" },
      permissions: { trash: true, reviewEdits: true },
      privacy: { zeroRetention: true },
      instructions: "Be brief.",
    });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      features: { writing: false },
      access: { use: "admins", build: "members" },
      permissions: { trash: true, reviewEdits: true },
      privacy: { zeroRetention: true },
      instructions: "Be brief.",
    });
    expect(res.body.grant.models).toHaveLength(3);
  });

  it("cannot pick models the platform did not grant", async () => {
    const res = await patch({
      models: {
        agent: ["acme/smart", "acme/plain", "acme/ghost"],
        defaultAgent: "acme/plain",
        fast: "acme/free",
        image: "acme/pic",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.settings.models).toMatchObject({
      agent: ["acme/smart"],
      defaultAgent: null,
      fast: null,
      image: "acme/pic",
    });
  });

  it("cannot widen the grant: caps and budget are not settings, and unknown keys are refused", async () => {
    expect((await patch({ caps: { api: true } })).status).toBe(400);
    expect((await patch({ monthlyBudgetMicros: 99 })).status).toBe(400);
    expect((await patch({ models: { agent: Array(70).fill("acme/smart") } })).status).toBe(400);
    expect((await patch({ instructions: "x".repeat(4001) })).status).toBe(400);
  });

  it("cannot turn on a feature the grant's caps forbid", async () => {
    signIn("root");
    await call(adminWsAi.PUT, {
      method: "PUT",
      params: { id: DEFAULT_WORKSPACE },
      body: { caps: { connectors: false } },
    });
    signIn("ada");
    const res = await patch({ features: { connectors: true } });
    expect(res.body.settings.features.connectors).toBe(true);
    expect(res.body.features.connectors).toBe(false);
  });

  it("keep only teamspaces that belong to the workspace", async () => {
    await seedTeamspace(env, "ts-mine");
    await seedWorkspace(env, "ws-other", { slug: "other" });
    await seedTeamspace(env, "ts-theirs", { workspaceId: "ws-other" });
    const res = await patch({ permissions: { excludedTeamspaceIds: ["ts-mine", "ts-theirs"] } });
    expect(res.body.settings.permissions.excludedTeamspaceIds).toEqual(["ts-mine"]);
  });

  it("report why AI is unavailable, honestly", async () => {
    signIn("root");
    await call(adminWsAi.PUT, {
      method: "PUT",
      params: { id: DEFAULT_WORKSPACE },
      body: { enabled: false },
    });
    signIn("ada");
    expect((await call(wsAi.GET)).body.reason).toBe("workspace_off");
  });
});

describe("usage and activity", () => {
  beforeEach(async () => {
    await enable();
    await writeUsage({
      workspaceId: DEFAULT_WORKSPACE,
      kind: "agent",
      model: "acme/smart",
      userId: "kit",
      usage: { promptTokens: 1000, completionTokens: 100, cachedTokens: 0, costMicros: 2500 },
    });
    signIn("ada");
  });

  it("totals the range and names people", async () => {
    const res = await call(wsUsage.GET, { path: "/?range=7" });
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ requests: 1, costMicros: 2500 });
    expect(res.body.byUser[0]).toMatchObject({ userId: "kit" });
    expect((await call(wsUsage.GET, { path: "/?range=week" })).status).toBe(400);
  });

  const action = (id: string, at: string, over: Record<string, unknown> = {}) =>
    env.DB.prepare(
      "INSERT INTO ai_actions (id, workspace_id, user_id, agent_id, tool, kind, target_type, target_id, summary, created_at) VALUES (?, ?, ?, ?, 'create_page', ?, ?, ?, ?, ?)",
    )
      .bind(
        id,
        over.workspace ?? DEFAULT_WORKSPACE,
        over.user ?? "kit",
        over.agent ?? null,
        over.kind ?? "write",
        over.targetType ?? "page",
        over.target ?? null,
        `Did ${id}`,
        at,
      )
      .run();

  it("lists newest first, a page at a time, and filters by person and kind", async () => {
    for (let i = 1; i <= 5; i++)
      await action(`a${i}`, `2026-03-0${i}T10:00:00.000Z`, { user: i % 2 ? "kit" : "ada" });
    await action("ext", "2026-03-06T10:00:00.000Z", { kind: "external", targetType: null });
    await action("other", "2026-03-07T10:00:00.000Z", { workspace: "ws-elsewhere" });
    const ctx = { workspaceId: DEFAULT_WORKSPACE, viewer: { id: "ada" } as any };
    const first = await listAiActions({ ...ctx, limit: 3 });
    expect(first.rows.map((r) => r.id)).toEqual(["ext", "a5", "a4"]);
    expect(first.nextCursor).toBeTruthy();
    const second = await listAiActions({ ...ctx, limit: 3, cursor: first.nextCursor! });
    expect(second.rows.map((r) => r.id)).toEqual(["a3", "a2", "a1"]);
    expect(second.nextCursor).toBeNull();
    expect((await listAiActions({ ...ctx, userId: "ada" })).rows.map((r) => r.id)).toEqual([
      "a4",
      "a2",
    ]);
    expect((await listAiActions({ ...ctx, kind: "external" })).rows.map((r) => r.id)).toEqual([
      "ext",
    ]);
    expect((await listAiActions({ ...ctx, agentId: "easel" })).rows).toHaveLength(6);
  });

  it("refuses a cursor that does not parse instead of answering with page one again", async () => {
    await action("c1", "2026-03-01T10:00:00.000Z");
    const ctx = { workspaceId: DEFAULT_WORKSPACE, viewer: { id: "ada" } as any };
    for (const cursor of ["nonsense", "|x", "2026-03-01T10:00:00.000Z|", "not-a-date|c1", "a|b|c"])
      await expect(listAiActions({ ...ctx, cursor })).rejects.toMatchObject({
        code: "bad_request",
      });
  });

  it("links a target only when the viewer can open it", async () => {
    await seedPage(env, "page-open", { parentType: "workspace_private", createdBy: "ada" } as any);
    await seedPage(env, "page-hidden", {
      parentType: "workspace_private",
      createdBy: "kit",
    } as any);
    await action("x1", "2026-03-01T10:00:00.000Z", { target: "page-open" });
    await action("x2", "2026-03-02T10:00:00.000Z", { target: "page-hidden" });
    const res = await call(wsActivity.GET, { path: "/?filters=1" });
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.rows.map((r: any) => [r.id, r]));
    expect(byId.x1.target).toMatchObject({ pageId: "page-open" });
    expect(byId.x2.target).toBeNull();
    expect(res.body.filters.people.map((p: any) => p.id).sort()).toEqual(["kit"]);
    expect(res.body.filters.hasEasel).toBe(true);
  });
});

describe("housekeeping", () => {
  it("purges every AI row of a deleted workspace and leaves others alone", async () => {
    await seedWorkspace(env, "ws-gone", { slug: "gone", status: "deleted" });
    await env.DB.prepare(
      "UPDATE workspace SET purge_after = '2020-01-01T00:00:00.000Z' WHERE id = 'ws-gone'",
    ).run();
    const at = "2026-01-01T00:00:00.000Z";
    for (const ws of ["ws-gone", DEFAULT_WORKSPACE]) {
      await env.DB.prepare(
        "INSERT INTO workspace_ai (workspace_id, enabled, models_json, caps_json, settings_json, created_at, updated_at) VALUES (?, 1, '[]', '{}', '{}', ?, ?)",
      )
        .bind(ws, at, at)
        .run();
      await env.DB.prepare(
        "INSERT INTO ai_usage_daily (workspace_id, day, kind, model, requests) VALUES (?, '2026-01-01', 'agent', 'm', 1)",
      )
        .bind(ws)
        .run();
      await env.DB.prepare(
        "INSERT INTO ai_actions (id, workspace_id, tool, kind, summary, created_at) VALUES (?, ?, 't', 'write', 's', ?)",
      )
        .bind(`act-${ws}`, ws, at)
        .run();
      await env.DB.prepare(
        "INSERT INTO ai_threads (id, workspace_id, user_id, last_message_at, created_at, updated_at) VALUES (?, ?, 'u', ?, ?, ?)",
      )
        .bind(`th-${ws}`, ws, at, at, at)
        .run();
      await env.DB.prepare(
        "INSERT INTO ai_messages (id, thread_id, workspace_id, role, parts_json, created_at) VALUES (?, ?, ?, 'user', '[]', ?)",
      )
        .bind(`msg-${ws}`, `th-${ws}`, ws, at)
        .run();
      await env.DB.prepare(
        "INSERT INTO ai_connections (id, workspace_id, kind, name, url, config_json, tools_json, created_by, created_at, updated_at) VALUES (?, ?, 'mcp', 'c', 'https://x.example', '{}', '[]', 'u', ?, ?)",
      )
        .bind(`con-${ws}`, ws, at, at)
        .run();
    }
    while (!(await purgeWorkspaceStep("ws-gone"))) {}
    for (const table of [
      "workspace_ai",
      "ai_usage_daily",
      "ai_actions",
      "ai_threads",
      "ai_messages",
      "ai_connections",
    ]) {
      const left = await rows<{ workspace_id: string }>(env, `SELECT workspace_id FROM ${table}`);
      expect(
        left.map((r) => r.workspace_id),
        table,
      ).toEqual([DEFAULT_WORKSPACE]);
    }
  });

  it("deletes usage older than 400 days and actions older than 180, in one pass", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000);
    const usage = (n: number) =>
      env.DB.prepare(
        "INSERT INTO ai_usage_daily (workspace_id, day, kind, model, requests) VALUES (?, ?, 'agent', 'm', 1)",
      )
        .bind(DEFAULT_WORKSPACE, day(n).toISOString().slice(0, 10))
        .run();
    const act = (id: string, n: number) =>
      env.DB.prepare(
        "INSERT INTO ai_actions (id, workspace_id, tool, kind, summary, created_at) VALUES (?, ?, 't', 'write', 's', ?)",
      )
        .bind(id, DEFAULT_WORKSPACE, day(n).toISOString())
        .run();
    await usage(1);
    await usage(399);
    await usage(401);
    await act("fresh", 179);
    await act("stale", 181);
    const removed = await deleteOldAiRows();
    expect(removed).toEqual({ usage: 1, actions: 1 });
    expect(await rows(env, "SELECT day FROM ai_usage_daily")).toHaveLength(2);
    expect((await rows<{ id: string }>(env, "SELECT id FROM ai_actions")).map((r) => r.id)).toEqual(
      ["fresh"],
    );
  });

  it("runs from the daily cron, and one failing part does not stop the rest", async () => {
    await enable();
    const failing = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    localClear();
    const result = await runDailyCron();
    expect(result).toHaveProperty("aiSnapshotsRefreshed", 0);
    expect(result).toHaveProperty("aiUsageRemoved");
    expect(result).toHaveProperty("basesPurged");
    failing.mockRestore();
  });
});
