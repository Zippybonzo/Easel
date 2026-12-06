import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WORKSPACE, type TestEnv, installTestEnv, rows } from "./support/harness";

const { resolveAi } = await import("@/server/ai/config");
const { invalidateWorkspaceAi } = await import("@/server/ai/config");
const { localClear } = await import("@/server/cache/local");
const { chatStream } = await import("@/server/ai/openrouter");
const { imageRouterInfo, slimCatalog, slimModel } = await import("@/server/ai/catalog");
const { monthSpendMicros, usageSummary, writeUsage } = await import("@/server/ai/usage");
const { imageModels, toModelRef } = await import("@/ai/models");

let env: TestEnv;

const raw = (over: Record<string, any> = {}) => ({
  id: "acme/model-a",
  name: "Acme: Model A",
  created: 1_700_000_000,
  description: "A model.",
  context_length: 128_000,
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  pricing: { prompt: "0.000003", completion: "0.000015" },
  top_provider: { context_length: 128_000, max_completion_tokens: 8_000, is_moderated: true },
  supported_parameters: ["tools", "temperature", "structured_outputs"],
  ...over,
});

describe("catalog slimmer", () => {
  it("turns per-token prices into dollars per million tokens", () => {
    const m = slimModel(raw())!;
    expect(m).toMatchObject({
      id: "acme/model-a",
      name: "Model A",
      providerName: "Acme",
      provider: "acme",
      promptPrice: 3,
      completionPrice: 15,
      free: false,
      tools: true,
      structured: true,
      vision: false,
      imageOut: false,
      moderated: true,
      maxOutput: 8_000,
    });
  });

  it("marks free models, by suffix and by price", () => {
    expect(
      slimModel(
        raw({
          id: "acme/x:free",
          name: "Acme: X (free)",
          pricing: { prompt: "0", completion: "0" },
        }),
      )!,
    ).toMatchObject({ free: true, name: "X" });
    expect(slimModel(raw({ id: "acme/y", pricing: { prompt: "0", completion: "0" } }))!.free).toBe(
      true,
    );
  });

  it("never calls a model free when its list entry states no usable price", () => {
    const free = (pricing: unknown) => slimModel(raw({ id: "acme/z", pricing }))!.free;
    expect(free(undefined)).toBe(false);
    expect(free({})).toBe(false);
    // OpenRouter's "-1" means the price varies per request.
    expect(free({ prompt: "-1", completion: "-1" })).toBe(false);
    expect(free({ prompt: "0", completion: "0" })).toBe(true);
  });

  it("recognises image models and image input", () => {
    const image = slimModel(
      raw({
        id: "acme/pic",
        architecture: { input_modalities: ["text", "image"], output_modalities: ["image", "text"] },
        pricing: { prompt: "0.0000005", completion: "0.000003", image_output: "0.00003" },
      }),
    )!;
    expect(image).toMatchObject({
      imageOut: true,
      vision: true,
      imageTokenPrice: 30,
      imagePrice: 0.0387,
      free: false,
    });
  });

  it("flags models that cannot use tools", () => {
    expect(slimModel(raw({ supported_parameters: ["temperature"] }))!.tools).toBe(false);
  });

  it("drops entries Easel cannot use: routers, :batch endpoints, no text or image output, bad ids", () => {
    const list = slimCatalog([
      raw(),
      raw({ id: "acme/model-a:batch" }),
      raw({ id: "openrouter/auto", name: "Auto Router" }),
      raw({
        id: "acme/embed",
        architecture: { input_modalities: ["text"], output_modalities: ["embeddings"] },
      }),
      raw({ id: "noslash" }),
      raw(),
    ]);
    expect(list.map((m) => m.id)).toEqual(["acme/model-a"]);
  });

  it("keeps only the image models the image endpoint serves, with the shapes each takes", () => {
    const image = (id: string, output = ["image"]) =>
      raw({ id, architecture: { input_modalities: ["text", "image"], output_modalities: output } });
    const router = imageRouterInfo([
      {
        id: "acme/painter",
        supported_parameters: {
          aspect_ratio: { type: "enum", values: ["1:1", "16:9", "auto"] },
          input_references: { type: "range", min: 0, max: 4 },
        },
      },
      {
        id: "acme/vector",
        supported_parameters: { output_format: { type: "enum", values: ["svg"] } },
      },
      { id: "acme/talker", supported_parameters: {} },
    ]);
    const list = slimCatalog(
      [
        image("acme/painter"),
        image("acme/vector"),
        image("acme/painter:free"),
        image("acme/talker", ["text", "image"]),
        image("acme/chatty", ["text", "image"]),
      ],
      router,
    );
    const byId = Object.fromEntries(list.map((m) => [m.id, m]));
    // Served and raster: kept, with its shapes ("auto" is no shape) and references.
    expect(byId["acme/painter"]).toMatchObject({
      imageOut: true,
      imageRatios: ["1:1", "16:9"],
      imageReferences: true,
    });
    // SVG only, or not served by the image endpoint: an image-only model goes.
    expect(byId["acme/vector"]).toBeUndefined();
    expect(byId["acme/painter:free"]).toBeUndefined();
    // Served, taking no shape: kept with none.
    expect(byId["acme/talker"]).toMatchObject({ imageOut: true, imageRatios: [] });
    // Writes text too but isn't served for pictures: kept as a text model.
    expect(byId["acme/chatty"]).toMatchObject({ imageOut: false });
    // With no router list to go by, image models stay as the main list has them.
    expect(slimCatalog([image("acme/vector")]).map((m) => m.imageOut)).toEqual([true]);
  });

  it("records which image models have a Zero Data Retention endpoint, when that is known", () => {
    const image = (id: string) =>
      raw({ id, architecture: { input_modalities: ["text"], output_modalities: ["image"] } });
    const router = imageRouterInfo([
      { id: "acme/private", supported_parameters: {} },
      { id: "acme/open", supported_parameters: {} },
    ]);
    const known = Object.fromEntries(
      slimCatalog(
        [image("acme/private"), image("acme/open"), raw()],
        router,
        new Set(["acme/private"]),
      ).map((m) => [m.id, m]),
    );
    expect(known["acme/private"]?.imageZdr).toBe(true);
    expect(known["acme/open"]?.imageZdr).toBe(false);
    // Text models aren't marked; and the snapshot a grant keeps carries the mark.
    expect(known["acme/model-a"]?.imageZdr).toBeUndefined();
    expect(toModelRef(known["acme/open"]!).imageZdr).toBe(false);
    // The list couldn't be read: unknown, not "none".
    const unknown = slimCatalog([image("acme/open")], router, null);
    expect(unknown[0]?.imageZdr).toBeUndefined();
  });

  it("offers only image models that can work with zero retention when it's on", () => {
    const ref = (id: string, imageZdr?: boolean) => ({
      ...toModelRef(slimModel(raw({ id }))!),
      imageOut: true,
      ...(imageZdr === undefined ? {} : { imageZdr }),
    });
    const grant = {
      caps: { images: true },
      models: [ref("acme/yes", true), ref("acme/no", false), ref("acme/maybe")],
    } as any;
    expect(imageModels(grant).map((m) => m.id)).toEqual(["acme/yes", "acme/no", "acme/maybe"]);
    // Known not to work goes; unknown is still offered (the daily refresh will settle it).
    expect(imageModels(grant, true).map((m) => m.id)).toEqual(["acme/yes", "acme/maybe"]);
  });
});

function sse(chunks: unknown[], split = 7): Response {
  const text = `${chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`).join("")}`;
  const bytes = new TextEncoder().encode(text);
  // Uneven pieces, like a network, so a line is often cut in two.
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += split) controller.enqueue(bytes.slice(i, i + split));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const collect = async (gen: AsyncGenerator<any>) => {
  const out: any[] = [];
  for await (const e of gen) out.push(e);
  return out;
};

describe("chatStream", () => {
  beforeEach(() => {
    env = installTestEnv();
    (env as any).OPENROUTER_API_KEY = "sk-test";
  });

  it("parses text, tool call deltas and usage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sse([
          { model: "acme/model-a", choices: [{ delta: { content: "Hel" } }] },
          { choices: [{ delta: { content: "lo" } }] },
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "call_1", function: { name: "search", arguments: '{"q":' } },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              { delta: { tool_calls: [{ index: 0, function: { arguments: '"cats"}' } }] } },
            ],
          },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 30,
              cost: 0.00042,
              prompt_tokens_details: { cached_tokens: 20 },
            },
          },
          "[DONE]",
        ]),
      ),
    );
    const events = await collect(
      chatStream({ model: "acme/model-a", messages: [{ role: "user", content: "hi" }] }),
    );
    expect(events.filter((e) => e.type === "text").map((e) => e.delta)).toEqual(["Hel", "lo"]);
    expect(events.find((e) => e.type === "tool_start")).toMatchObject({
      index: 0,
      id: "call_1",
      name: "search",
    });
    const done = events[events.length - 1];
    expect(done).toMatchObject({
      type: "done",
      content: "Hello",
      finish: "tool_calls",
      usage: { promptTokens: 120, completionTokens: 30, cachedTokens: 20, costMicros: 420 },
    });
    expect(done.toolCalls).toEqual([
      { id: "call_1", type: "function", function: { name: "search", arguments: '{"q":"cats"}' } },
    ]);
  });

  it("throws a plain error when the provider fails mid-stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sse([
          { choices: [{ delta: { content: "Partial" } }] },
          { error: { code: 429, message: "slow down" } },
        ]),
      ),
    );
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const e of chatStream({ model: "acme/model-a", messages: [] }))
          if (e.type === "text") seen.push(e.delta);
      })(),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(seen).toEqual(["Partial"]);
  });

  it("never puts the key in a request body", async () => {
    const fetchMock = vi.fn(async () => sse(["[DONE]"]));
    vi.stubGlobal("fetch", fetchMock);
    await collect(chatStream({ model: "acme/model-a", messages: [], zeroRetention: true }));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).not.toContain("sk-test");
    expect(JSON.parse(String(init.body)).provider).toEqual({ zdr: true });
  });
});

describe("metering", () => {
  beforeEach(() => {
    env = installTestEnv();
  });

  const entry = (over: Record<string, unknown> = {}) => ({
    workspaceId: DEFAULT_WORKSPACE,
    kind: "writing" as const,
    model: "acme/model-a",
    userId: "u1",
    usage: { promptTokens: 100, completionTokens: 20, cachedTokens: 10, costMicros: 500 },
    ...over,
  });

  it("aggregates calls from the same person, model and kind into one row", async () => {
    await writeUsage(entry());
    await writeUsage(entry());
    await writeUsage(entry({ userId: "u2" }));
    await writeUsage(entry({ kind: "agent", agentId: "ag1" }));
    const all = await rows<any>(env, "SELECT * FROM ai_usage_daily ORDER BY kind, user_id");
    expect(all).toHaveLength(3);
    const same = all.find((r) => r.kind === "writing" && r.user_id === "u1");
    expect(same).toMatchObject({
      requests: 2,
      prompt_tokens: 200,
      completion_tokens: 40,
      cached_tokens: 20,
      cost_micros: 1000,
    });
    expect(all.find((r) => r.kind === "agent")).toMatchObject({ agent_id: "ag1", user_id: "u1" });
  });

  it("sums the month and builds the dashboard's groupings", async () => {
    await writeUsage(entry());
    await writeUsage(
      entry({
        model: "acme/model-b",
        userId: "u2",
        usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, costMicros: 1500 },
      }),
    );
    localClear();
    expect(await monthSpendMicros(DEFAULT_WORKSPACE)).toBe(2000);
    const day = new Date().toISOString().slice(0, 10);
    const summary = await usageSummary(DEFAULT_WORKSPACE, day, day);
    expect(summary.totals).toMatchObject({ requests: 2, costMicros: 2000 });
    expect(summary.byModel.map((m) => m.model)).toEqual(["acme/model-b", "acme/model-a"]);
    expect(summary.byDay).toHaveLength(1);
    expect(summary.byKind[0]).toMatchObject({ kind: "writing" });
  });

  it("returns zeros, not nulls, for a quiet period", async () => {
    const summary = await usageSummary(DEFAULT_WORKSPACE, "2020-01-01", "2020-01-31");
    expect(summary.totals).toEqual({
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      costMicros: 0,
    });
    expect(summary.byUser).toEqual([]);
  });
});

describe("resolveAi", () => {
  const model = (id: string, over: Record<string, unknown> = {}) =>
    toModelRef(slimModel(raw({ id, name: `Acme: ${id}`, ...over }))!);
  const TOOLS = model("acme/tools");
  const IMAGE = model("acme/pic", {
    architecture: { input_modalities: ["text"], output_modalities: ["image", "text"] },
    supported_parameters: [],
    pricing: { prompt: "0.000001", completion: "0.000002", image_output: "0.00003" },
  });
  const PLAIN = model("acme/plain", { supported_parameters: ["temperature"] });

  async function grant(over: {
    enabled?: boolean;
    models?: unknown[];
    budget?: number | null;
    caps?: Record<string, boolean>;
    settings?: Record<string, unknown>;
  }) {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO workspace_ai (workspace_id, enabled, models_json, monthly_budget_micros, caps_json, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'x', 'x')",
    )
      .bind(
        DEFAULT_WORKSPACE,
        over.enabled === false ? 0 : 1,
        JSON.stringify(over.models ?? [TOOLS, IMAGE, PLAIN]),
        over.budget === undefined ? null : over.budget,
        JSON.stringify(over.caps ?? {}),
        JSON.stringify(over.settings ?? {}),
      )
      .run();
    invalidateWorkspaceAi(DEFAULT_WORKSPACE);
  }

  beforeEach(() => {
    env = installTestEnv();
    (env as any).OPENROUTER_API_KEY = "sk-test";
  });

  it("says not_configured with no provider key, whatever else is set", async () => {
    (env as any).OPENROUTER_API_KEY = undefined;
    await grant({});
    expect((await resolveAi(DEFAULT_WORKSPACE, "owner")).reason).toBe("not_configured");
  });

  it("says platform_off when the master switch is off", async () => {
    await grant({});
    await env.DB.prepare(
      "INSERT INTO platform_settings (key, value_json, updated_at) VALUES ('ai', ?, 'x')",
    )
      .bind(JSON.stringify({ enabled: false, defaultModelIds: [], defaultBudgetMicros: null }))
      .run();
    localClear();
    expect((await resolveAi(DEFAULT_WORKSPACE, "owner")).reason).toBe("platform_off");
  });

  it("says workspace_off with no grant, and when the grant is switched off", async () => {
    expect((await resolveAi(DEFAULT_WORKSPACE, "owner")).reason).toBe("workspace_off");
    await grant({ enabled: false });
    expect((await resolveAi(DEFAULT_WORKSPACE, "owner")).reason).toBe("workspace_off");
  });

  it("says no_models for an enabled grant with an empty model list", async () => {
    await grant({ models: [] });
    expect((await resolveAi(DEFAULT_WORKSPACE, "owner")).reason).toBe("no_models");
  });

  it("says role when settings keep AI to admins, and when guests are not let in", async () => {
    await grant({ settings: { access: { use: "admins" } } });
    expect((await resolveAi(DEFAULT_WORKSPACE, "member")).reason).toBe("role");
    expect((await resolveAi(DEFAULT_WORKSPACE, "admin")).reason).toBeNull();
    expect((await resolveAi(DEFAULT_WORKSPACE, "guest")).reason).toBe("role");
  });

  it("says over_budget once the month's spend reaches the budget, and still reports features", async () => {
    await grant({ budget: 1000 });
    expect((await resolveAi(DEFAULT_WORKSPACE, "member")).reason).toBeNull();
    await writeUsage({
      workspaceId: DEFAULT_WORKSPACE,
      kind: "agent",
      model: "acme/tools",
      usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, costMicros: 1000 },
    });
    localClear();
    invalidateWorkspaceAi(DEFAULT_WORKSPACE);
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    expect(ai.reason).toBe("over_budget");
  });

  it("is usable, with features, when nothing is wrong", async () => {
    await grant({});
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    expect(ai.reason).toBeNull();
    expect(ai.features).toMatchObject({ agent: true, writing: true, images: true, autofill: true });
    // `api` is off unless a workspace admin turns it on.
    expect(ai.features.api).toBe(false);
    expect(ai.models.agent.map((m) => m.id)).toEqual(["acme/tools"]);
    expect(ai.models.image.map((m) => m.id)).toEqual(["acme/pic"]);
    expect(ai.canBuild).toBe(true);
  });

  it("respects grant caps and the workspace's own switches", async () => {
    await grant({
      caps: { images: false, customAgents: false, connectors: false },
      settings: { features: { writing: false, api: true } },
    });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    expect(ai.features).toMatchObject({
      images: false,
      customAgents: false,
      connectors: false,
      writing: false,
      api: true,
      agent: true,
    });
  });

  it("turns image generation off when no granted model makes images, and agents off with no tool model", async () => {
    await grant({ models: [PLAIN] });
    const ai = await resolveAi(DEFAULT_WORKSPACE, "member");
    expect(ai.features).toMatchObject({ images: false, agent: false, qa: false, research: false });
    expect(ai.features.writing).toBe(true);
  });

  it("gives guests writing tools only, and only when allowed", async () => {
    await grant({ settings: { access: { guests: true } } });
    const guest = await resolveAi(DEFAULT_WORKSPACE, "guest");
    expect(guest.reason).toBeNull();
    expect(Object.entries(guest.features).filter(([, on]) => on)).toEqual([["writing", true]]);
    expect(guest.canBuild).toBe(false);
  });

  it("lets builders be admins only", async () => {
    await grant({ settings: { access: { build: "admins" } } });
    expect((await resolveAi(DEFAULT_WORKSPACE, "member")).canBuild).toBe(false);
    expect((await resolveAi(DEFAULT_WORKSPACE, "admin")).canBuild).toBe(true);
  });
});
