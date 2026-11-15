import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL, grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { localClear } = await import("@/server/cache/local");
const { metricsIn, requestTerms, shortlistMetrics } = await import("@/server/ai/promql-help");
const settingsRoute = await import("@app/api/workspace/grafana/route");
const { POST: promql } = await import("@app/api/ai/promql/route");

const GRAFANA = "https://grafana.example.com";
const METRICS = [
  "up",
  "http_requests_total",
  "http_request_duration_seconds_bucket",
  "http_request_duration_seconds_sum",
  "http_request_duration_seconds_count",
  "process_resident_memory_bytes",
  "node_cpu_seconds_total",
];

describe("finding the metrics a request is about", () => {
  it("reads words as singular terms, drops filler and adds synonyms", () => {
    const terms = requestTerms("Show me the p95 latency of requests per route");
    expect(terms).toContain("request");
    expect(terms).toContain("duration");
    expect(terms).toContain("route");
    expect(terms).not.toContain("the");
    expect(terms).not.toContain("show");
  });

  it("sends a short list whole and ranks a long one by relevance", () => {
    expect(shortlistMetrics(METRICS, "anything")).toEqual(METRICS);
    const many = [...Array.from({ length: 400 }, (_, i) => `noise_metric_${i}_total`), ...METRICS];
    const picked = shortlistMetrics(many, "request latency", [], 10);
    // Only names that match are sent: padding with unrelated ones would only cost tokens.
    expect(picked.length).toBeLessThanOrEqual(10);
    expect(picked.slice(0, 4)).toEqual(
      expect.arrayContaining([
        "http_requests_total",
        "http_request_duration_seconds_sum",
        "http_request_duration_seconds_count",
        "http_request_duration_seconds_bucket",
      ]),
    );
    expect(picked.some((m) => m.startsWith("noise_"))).toBe(false);
  });

  it("always keeps a metric that is already in the query", () => {
    const many = [...Array.from({ length: 400 }, (_, i) => `noise_${i}`), "zzz_custom_gauge"];
    expect(shortlistMetrics(many, "requests", ["zzz_custom_gauge"], 5)[0]).toBe("zzz_custom_gauge");
  });
});

describe("metricsIn", () => {
  it("finds metric names and skips functions, labels, keywords, strings and durations", () => {
    expect(
      metricsIn(
        'histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{job="api", code=~"5.."}[$__rate_interval])))',
      ),
    ).toEqual(["http_request_duration_seconds_bucket"]);
    expect(
      metricsIn(
        "sum(rate(errors_total[5m])) / ignoring(code) group_left sum(rate(requests_total[5m])) offset 1h > 1e3",
      ),
    ).toEqual(["errors_total", "requests_total"]);
    expect(metricsIn('label_replace(up, "dst", "$1", "src", "(.*)") and bool on(job) up')).toEqual([
      "up",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------

let env: TestEnv;
let modelAnswers: Record<string, unknown>[] = [];
let modelCalls: any[] = [];
let queryErrors: Record<string, string> = {};
let querySeries = 1;
let ranQueries: string[] = [];

/** One fake for both services: OpenRouter answers from a queue; Grafana from a small catalog. */
function fakeServices() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "openrouter.test") {
        modelCalls.push(JSON.parse(String(init?.body)));
        const next = modelAnswers.shift() ?? {};
        return Response.json({
          model: MODEL.id,
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(next) } }],
          usage: { prompt_tokens: 300, completion_tokens: 40, cost: 0.0005 },
        });
      }
      const path = url.pathname;
      if (path === "/api/health") return Response.json({ version: "11.3.0" });
      if (path === "/api/datasources")
        return Response.json([{ uid: "prom", name: "Prometheus", type: "prometheus" }]);
      if (path.endsWith("/resources/api/v1/label/__name__/values"))
        return Response.json({ status: "success", data: METRICS });
      if (path.endsWith("/resources/api/v1/labels"))
        return Response.json({ status: "success", data: ["__name__", "job", "route", "code"] });
      if (path === "/api/ds/query") {
        const body = JSON.parse(String(init?.body));
        const expr = body.queries[0].expr as string;
        ranQueries.push(expr);
        if (queryErrors[expr])
          return Response.json(
            { results: { A: { status: 400, error: queryErrors[expr] } } },
            { status: 400 },
          );
        return Response.json({
          results: {
            A: {
              status: 200,
              frames: Array.from({ length: querySeries }, (_, i) => ({
                schema: {
                  fields: [
                    { name: "Time", type: "time" },
                    { name: "Value", type: "number", labels: { route: `/r${i}` } },
                  ],
                },
                data: { values: [[1000], [1]] },
              })),
            },
          },
        });
      }
      return new Response("not found", { status: 404 });
    }),
  );
}

beforeEach(async () => {
  env = installTestEnv();
  localClear();
  modelAnswers = [];
  modelCalls = [];
  queryErrors = {};
  querySeries = 1;
  ranQueries = [];
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "gus", "guest");
  await grantAi(env, DEFAULT_WORKSPACE);
  fakeServices();
  signIn("olivia");
  const res = await call(settingsRoute.PUT, {
    method: "PUT",
    body: { url: GRAFANA, token: "glsa_token_1234" },
  });
  expect(res.status).toBe(200);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/ai/promql", () => {
  it("returns a query only once it has run, and shows the model real metrics and labels", async () => {
    modelAnswers = [
      {
        expr: "histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[$__rate_interval])))",
        explanation: "The 95th percentile request latency for each route.",
      },
    ];
    querySeries = 3;
    const res = await call(promql, { body: { request: "p95 latency by route" } });
    expect(res.status).toBe(200);
    expect(res.body.expr).toContain("http_request_duration_seconds_bucket");
    expect(res.body.series).toBe(3);
    expect(ranQueries).toHaveLength(1);
    const prompt = modelCalls[0].messages[1].content as string;
    expect(prompt).toContain("http_request_duration_seconds_bucket");
    expect(prompt).toMatch(/Labels on the closest metrics:[\s\S]*route/);
    expect(prompt).not.toContain("__name__,");
    expect(modelCalls[0].response_format.json_schema.name).toBe("promql");
  });

  it("sends Grafana's error back once and returns the corrected query", async () => {
    const broken = "sum(rate(http_requests_total[5m]) by (code)";
    queryErrors[broken] = "parse error: unclosed left parenthesis";
    modelAnswers = [
      { expr: broken, explanation: "" },
      { expr: "sum by (code) (rate(http_requests_total[5m]))", explanation: "Requests by code." },
    ];
    const res = await call(promql, { body: { request: "requests by status code" } });
    expect(res.status).toBe(200);
    expect(res.body.expr).toBe("sum by (code) (rate(http_requests_total[5m]))");
    expect(modelCalls).toHaveLength(2);
    expect(modelCalls[1].messages[1].content).toContain("unclosed left parenthesis");
  });

  it("catches an invented metric before running it", async () => {
    modelAnswers = [
      { expr: "rate(made_up_requests_total[5m])", explanation: "" },
      { expr: "rate(http_requests_total[5m])", explanation: "Requests per second." },
    ];
    const res = await call(promql, { body: { request: "request rate" } });
    expect(res.status).toBe(200);
    expect(modelCalls[1].messages[1].content).toContain("no metric called made_up_requests_total");
    // Only the corrected query ever reached Grafana.
    expect(ranQueries).toEqual(["rate(http_requests_total[5m])"]);
  });

  it("gives a calm error when no attempt runs", async () => {
    modelAnswers = [
      { expr: "rate(nope_total[5m])", explanation: "" },
      { expr: "rate(still_nope_total[5m])", explanation: "" },
    ];
    const res = await call(promql, { body: { request: "something" } });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toMatch(/Couldn’t write a query that runs/);
  });

  it("says when a query runs but finds nothing", async () => {
    modelAnswers = [{ expr: "up", explanation: "Whether each target is up." }];
    querySeries = 0;
    const res = await call(promql, { body: { request: "are targets up" } });
    expect(res.status).toBe(200);
    expect(res.body.series).toBe(0);
  });

  it("is for members, and needs the writing tools switched on", async () => {
    signIn("gus");
    expect((await call(promql, { body: { request: "request rate" } })).status).toBe(403);
    signIn("olivia");
    await grantAi(env, DEFAULT_WORKSPACE, {
      features: { writing: false },
    });
    localClear();
    expect((await call(promql, { body: { request: "request rate" } })).status).toBe(403);
    expect(modelCalls).toHaveLength(0);
  });
});
