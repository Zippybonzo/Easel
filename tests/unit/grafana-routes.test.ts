import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, rows, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const settingsRoute = await import("@app/api/workspace/grafana/route");
const testRoute = await import("@app/api/workspace/grafana/test/route");
const statusRoute = await import("@app/api/grafana/route");
const datasourcesRoute = await import("@app/api/grafana/datasources/route");
const queryRoute = await import("@app/api/grafana/query/route");
const promRoute = await import("@app/api/grafana/prom/[uid]/[...path]/route");
const grafana = await import("@/server/integrations/grafana");

const GRAFANA = "https://grafana.example.com";
const TOKEN = "glsa_secret_token_abcd";

type Seen = { url: string; init?: RequestInit };

/** A pretend Grafana: two data sources, one of them Loki, and a query endpoint. */
function mockGrafana(overrides: Record<string, () => Response> = {}) {
  const seen: Seen[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    seen.push({ url, init });
    const path = new URL(url).pathname;
    if (overrides[path]) return overrides[path]!();
    if (path === "/api/health") return Response.json({ version: "11.3.0" });
    if (path === "/api/datasources")
      return Response.json([
        { uid: "prom", name: "Prometheus", type: "prometheus", isDefault: true },
        { uid: "loki", name: "Loki", type: "loki" },
      ]);
    if (path === "/api/ds/query")
      return Response.json({
        results: {
          A: {
            status: 200,
            frames: [
              {
                schema: {
                  fields: [
                    { name: "Time", type: "time" },
                    { name: "Value", type: "number", labels: { job: "api" } },
                  ],
                },
                data: {
                  values: [
                    [1000, 2000],
                    [1, null],
                  ],
                },
              },
            ],
          },
          B: { status: 400, error: "parse error: unexpected }" },
        },
      });
    if (path.endsWith("/resources/api/v1/labels"))
      return Response.json({ status: "success", data: ["__name__", "job"] });
    return new Response("not found", { status: 404 });
  });
  return { seen, spy };
}

let env: TestEnv;
let mocked: ReturnType<typeof mockGrafana> | null = null;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "alice");
  await seedUser(env, "gus", "guest");
});

afterEach(() => {
  mocked?.spy.mockRestore();
  mocked = null;
});

const connect = async () => {
  mocked ??= mockGrafana();
  signIn("olivia");
  const res = await call(settingsRoute.PUT, {
    method: "PUT",
    body: { url: `${GRAFANA}/d/abc/my-dashboard?orgId=1`, token: TOKEN },
  });
  expect(res.status).toBe(200);
  return res;
};

describe("Grafana settings", () => {
  it("saves a working connection and never sends the token back", async () => {
    const res = await connect();
    expect(res.body.url).toBe(GRAFANA);
    expect(res.body.tokenHint).toBe("…abcd");
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    // Only PromQL data sources are offered.
    expect(res.body.datasources.map((d: { uid: string }) => d.uid)).toEqual(["prom"]);
    const sent = new Headers(mocked!.seen[0]!.init?.headers);
    expect(sent.get("authorization")).toBe(`Bearer ${TOKEN}`);
    // Without one, Cloudflare's Browser Integrity Check blocks the request in front of Grafana.
    expect(sent.get("user-agent")).toBe("Easel-Grafana/1.0");

    const read = await call(settingsRoute.GET);
    expect(read.body).toMatchObject({ configured: true, url: GRAFANA, tokenHint: "…abcd" });
    expect(JSON.stringify(read.body)).not.toContain(TOKEN);
    const stored = await rows<{ token: string }>(env, "SELECT token FROM workspace_grafana");
    expect(stored[0]!.token).toBe(TOKEN);
  });

  it("is for admins only", async () => {
    mocked = mockGrafana();
    signIn("alice");
    expect((await call(settingsRoute.GET)).status).toBe(403);
    expect(
      (await call(settingsRoute.PUT, { method: "PUT", body: { url: GRAFANA, token: TOKEN } }))
        .status,
    ).toBe(403);
    expect((await call(testRoute.POST, { body: { url: GRAFANA, token: TOKEN } })).status).toBe(403);
  });

  it("refuses private addresses and a token Grafana rejects", async () => {
    mocked = mockGrafana({ "/api/datasources": () => new Response("{}", { status: 401 }) });
    signIn("olivia");
    const local = await call(settingsRoute.PUT, {
      method: "PUT",
      body: { url: "http://10.0.0.5:3000", token: TOKEN },
    });
    expect(local.status).toBe(400);
    const rejected = await call(settingsRoute.PUT, {
      method: "PUT",
      body: { url: GRAFANA, token: TOKEN },
    });
    expect(rejected.status).toBe(502);
    expect(rejected.body.error.message).toMatch(/rejected/);
    expect(await rows(env, "SELECT * FROM workspace_grafana")).toHaveLength(0);
  });

  it("allows Grafana's own port", () => {
    expect(
      grafana.normaliseGrafanaUrl("https://metrics.example.com:3000/grafana/explore?x=1"),
    ).toBe("https://metrics.example.com:3000/grafana");
  });

  it("never follows a redirect, which would carry the token elsewhere", async () => {
    mocked = mockGrafana({
      "/api/datasources": () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } }),
    });
    signIn("olivia");
    const res = await call(testRoute.POST, { body: { url: GRAFANA, token: TOKEN } });
    expect(res.status).toBe(502);
    expect(mocked.seen.some((s) => s.url.includes("evil"))).toBe(false);
    expect(mocked.seen.every((s) => s.init?.redirect === "manual")).toBe(true);
  });

  it("falls back to the boot settings for Viewer tokens", async () => {
    mocked = mockGrafana({
      "/api/datasources": () => new Response("{}", { status: 403 }),
      "/api/frontend/settings": () =>
        Response.json({
          datasources: { Prom: { uid: "p2", name: "Prom", type: "prometheus", isDefault: true } },
        }),
    });
    signIn("olivia");
    const res = await call(testRoute.POST, { body: { url: GRAFANA, token: TOKEN } });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe("11.3.0");
    expect(res.body.datasources).toEqual([
      { uid: "p2", name: "Prom", type: "prometheus", isDefault: true },
    ]);
  });
});

describe("Grafana queries", () => {
  it("tells members whether Grafana is connected", async () => {
    signIn("alice");
    expect((await call(statusRoute.GET)).body).toEqual({
      configured: false,
      url: null,
      defaultDatasourceUid: null,
    });
    await connect();
    signIn("alice");
    expect((await call(statusRoute.GET)).body.configured).toBe(true);
    expect((await call(datasourcesRoute.GET)).body.datasources).toHaveLength(1);
  });

  it("runs queries for members and returns plain series with per-query errors", async () => {
    await connect();
    signIn("alice");
    const res = await call(queryRoute.POST, {
      body: {
        queries: [
          { refId: "A", expr: "up", legend: "{{job}}" },
          { refId: "B", expr: "up{", legend: "" },
        ],
        from: Date.now() - 3_600_000,
        to: Date.now(),
        maxDataPoints: 300,
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.series).toEqual([
      {
        refId: "A",
        name: "api",
        labels: { job: "api" },
        points: [
          [1000, 1],
          [2000, null],
        ],
      },
    ]);
    expect(res.body.errors).toEqual([{ refId: "B", message: "parse error: unexpected }" }]);
    const sent = mocked!.seen.find((s) => s.url.endsWith("/api/ds/query"))!;
    const body = JSON.parse(String(sent.init?.body));
    expect(body.queries[0]).toMatchObject({
      refId: "A",
      expr: "up",
      datasource: { uid: "prom", type: "prometheus" },
      maxDataPoints: 300,
    });
  });

  it("forwards instant queries and min step, and shares answers for a few seconds", async () => {
    await connect();
    signIn("alice");
    const now = Date.now();
    const body = {
      queries: [{ refId: "A", expr: "up", legend: "", instant: true, minStep: "5m" }],
      from: now - 3_600_000,
      to: now,
      maxDataPoints: 400,
    };
    const first = await call(queryRoute.POST, { body });
    expect(first.status).toBe(200);
    const queriesSent = () => mocked!.seen.filter((s) => s.url.endsWith("/api/ds/query"));
    const sent = JSON.parse(String(queriesSent()[0]!.init?.body));
    expect(sent.queries[0]).toMatchObject({ instant: true, range: false, interval: "5m" });
    // Both ends snap to the step, so the window lines up between refreshes.
    expect(Number(sent.to) % 10_000).toBe(0);
    expect(first.body.window).toEqual({ from: Number(sent.from), to: Number(sent.to) });

    // The same chart a moment later is answered from the cache.
    const second = await call(queryRoute.POST, {
      body: { ...body, to: now + 1, from: now - 3_600_000 + 1 },
    });
    expect(second.body.series).toEqual(first.body.series);
    expect(queriesSent()).toHaveLength(1);

    const badStep = await call(queryRoute.POST, {
      body: { ...body, queries: [{ refId: "A", expr: "up", minStep: "five minutes" }] },
    });
    expect(badStep.status).toBe(400);
  });

  it("names series Auto, Verbose or from a template", async () => {
    await connect();
    const frame = (job: string) => ({
      schema: {
        fields: [
          { name: "Time", type: "time" },
          { name: "Value", type: "number", labels: { __name__: "up", job, instance: "x:1" } },
        ],
      },
      data: { values: [[1000], [1]] },
    });
    const names = (legend: string) =>
      grafana.framesToSeries("A", [frame("api"), frame("web")], legend).map((s) => s.name);
    expect(names("")).toEqual(["api", "web"]);
    expect(names("__verbose")).toEqual([
      'up{job="api", instance="x:1"}',
      'up{job="web", instance="x:1"}',
    ]);
    expect(names("{{job}} on {{instance}}")).toEqual(["api on x:1", "web on x:1"]);
  });

  it("keeps guests and signed-out visitors away from Grafana", async () => {
    await connect();
    const body = { queries: [{ refId: "A", expr: "up" }], from: 0, to: Date.now() };
    signIn("gus");
    expect((await call(queryRoute.POST, { body })).status).toBe(403);
    expect((await call(statusRoute.GET)).status).toBe(403);
    signIn(null);
    expect((await call(queryRoute.POST, { body })).status).toBe(401);
  });

  it("only passes allow-listed Prometheus metadata endpoints through", async () => {
    await connect();
    signIn("alice");
    const ok = await call(promRoute.GET, {
      path: "/api/grafana/prom/prom/api/v1/labels?match[]=up&evil=1",
      params: { uid: "prom", path: ["api", "v1", "labels"] } as never,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual(["__name__", "job"]);
    const forwarded = mocked!.seen.at(-1)!.url;
    expect(forwarded).toContain("/api/datasources/uid/prom/resources/api/v1/labels?match%5B%5D=up");
    expect(forwarded).not.toContain("evil");

    const blocked = await call(promRoute.GET, {
      path: "/api/grafana/prom/prom/api/v1/admin/tsdb/delete_series",
      params: { uid: "prom", path: ["api", "v1", "admin", "tsdb", "delete_series"] } as never,
    });
    expect(blocked.status).toBe(400);
  });

  it("refuses data sources the token can't use instead of quietly swapping in another", async () => {
    await connect();
    signIn("alice");
    const res = await call(queryRoute.POST, {
      body: {
        datasourceUid: "loki",
        queries: [{ refId: "A", expr: "up" }],
        from: 0,
        to: Date.now(),
      },
    });
    expect(res.status).toBe(404);
    expect(mocked!.seen.some((s) => s.url.endsWith("/api/ds/query"))).toBe(false);
  });
});
