import {
  type BuilderQuery,
  newOp,
  parsePromQL,
  renderPromQL,
  renderSelector,
} from "@/lib/grafana/promql";
import { describe, expect, it } from "vitest";

const q = (metric: string, labels: BuilderQuery["labels"] = [], ops: BuilderQuery["ops"] = []) => ({
  metric,
  labels,
  ops,
});

describe("renderPromQL", () => {
  it("renders selectors and escapes label values", () => {
    expect(renderSelector("up", [])).toBe("up");
    expect(renderSelector("", [])).toBe("");
    expect(
      renderSelector("up", [
        { label: "job", op: "=", value: 'a"b' },
        { label: "instance", op: "=~", value: "web-\\d+" },
      ]),
    ).toBe('up{job="a\\"b", instance=~"web-\\\\d+"}');
    // A filter with no label name yet is skipped rather than producing broken PromQL.
    expect(renderSelector("up", [{ label: "", op: "=", value: "x" }])).toBe("up");
  });

  it("wraps operations in order, the way Grafana's builder does", () => {
    expect(
      renderPromQL(
        q(
          "http_requests_total",
          [{ label: "code", op: "=~", value: "5.." }],
          [
            { id: "rate", range: "5m" },
            { id: "sum", by: ["job"] },
            { id: "mul", param: 100 },
          ],
        ),
      ),
    ).toBe('sum by (job) (rate(http_requests_total{code=~"5.."}[5m])) * 100');
  });

  it("uses Grafana's rate interval by default and subqueries after an aggregation", () => {
    expect(renderPromQL(q("x", [], [newOp("rate")]))).toBe("rate(x[$__rate_interval])");
    expect(renderPromQL(q("x", [], [{ id: "sum" }, { id: "max_over_time", range: "1h" }]))).toBe(
      "max_over_time((sum (x))[1h:])",
    );
  });

  it("renders parameterised operations", () => {
    expect(
      renderPromQL(
        q(
          "req_bucket",
          [],
          [
            { id: "rate", range: "5m" },
            { id: "sum", by: ["le"] },
            { id: "histogram_quantile", param: 0.99 },
          ],
        ),
      ),
    ).toBe("histogram_quantile(0.99, sum by (le) (rate(req_bucket[5m])))");
    expect(renderPromQL(q("x", [], [{ id: "topk", param: 3, by: ["pod"] }]))).toBe(
      "topk by (pod) (3, x)",
    );
    expect(renderPromQL(q("x", [], [{ id: "clamp_min", param: 0 }]))).toBe("clamp_min(x, 0)");
    expect(renderPromQL(q("x", [], [{ id: "sum", by: ["a"], without: true }]))).toBe(
      "sum without (a) (x)",
    );
    expect(renderPromQL(q("x", [], [{ id: "quantile_over_time", param: 0.5, range: "10m" }]))).toBe(
      "quantile_over_time(0.5, x[10m])",
    );
  });

  it("brackets chained binary operations so they keep their order", () => {
    expect(
      renderPromQL(
        q(
          "x",
          [],
          [
            { id: "add", param: 1 },
            { id: "mul", param: 2 },
          ],
        ),
      ),
    ).toBe("(x + 1) * 2");
  });

  it("rejects malformed ranges instead of sending them", () => {
    expect(renderPromQL(q("x", [], [{ id: "rate", range: "5m]) or vector(1" }]))).toBe(
      "rate(x[$__rate_interval])",
    );
  });
});

describe("parsePromQL", () => {
  const roundTrips = [
    "up",
    'up{job="api"}',
    'sum by (job) (rate(http_requests_total{code=~"5.."}[5m])) * 100',
    "histogram_quantile(0.95, sum by (le) (rate(req_bucket[$__rate_interval])))",
    "topk by (pod) (5, x)",
    "max_over_time((sum (x))[1h:])",
    "(x + 1) * 2",
    "clamp_max(x, 100)",
    "quantile_over_time(0.5, x[10m])",
  ];

  for (const expr of roundTrips)
    it(`reads back ${expr}`, () => {
      const parsed = parsePromQL(expr);
      expect(parsed).not.toBeNull();
      expect(renderPromQL(parsed!)).toBe(expr);
    });

  it("accepts the other ways people write the same query", () => {
    const parsed = parsePromQL("sum(rate(x{a='b'}[5m])) by (job)");
    expect(renderPromQL(parsed!)).toBe('sum by (job) (rate(x{a="b"}[5m]))');
    expect(parsePromQL('{__name__="up", job="x"}')).toEqual({
      metric: "up",
      labels: [{ label: "job", op: "=", value: "x" }],
      ops: [],
    });
  });

  it("respects operator precedence", () => {
    // x + (1 * 2): the right side isn't a plain number, so it can't be a builder step.
    expect(parsePromQL("x + 1 * 2")).toBeNull();
    expect(renderPromQL(parsePromQL("x * 2 + 1")!)).toBe("(x * 2) + 1");
  });

  it("returns null for what the builder can't show", () => {
    expect(parsePromQL("a / b")).toBeNull();
    expect(parsePromQL("rate(x[5m] offset 1h)")).toBeNull();
    expect(parsePromQL("label_replace(x, 'a', '$1', 'b', '(.*)')")).toBeNull();
    expect(parsePromQL("x[5m]")).toBeNull();
    expect(parsePromQL("sum(")).toBeNull();
  });

  it("treats an empty query as an empty builder", () => {
    expect(parsePromQL("  ")).toEqual({ metric: "", labels: [], ops: [] });
  });
});
