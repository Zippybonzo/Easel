import {
  DEFAULT_CONFIG,
  VERBOSE_LEGEND,
  autoNames,
  colorForValue,
  exploreUrl,
  formatLegend,
  formatValue,
  parseConfig,
  reduceSeries,
  runnableQueries,
  serializeConfig,
  thresholdHex,
} from "@/lib/grafana/config";
import { describe, expect, it } from "vitest";

describe("parseConfig", () => {
  it("fills a new block with defaults", () => {
    expect(parseConfig("")).toEqual(DEFAULT_CONFIG);
    expect(parseConfig("not json")).toEqual(DEFAULT_CONFIG);
  });

  it("round-trips through serializeConfig", () => {
    const config = {
      ...DEFAULT_CONFIG,
      title: "Errors",
      viz: "stat" as const,
      unit: "percent" as const,
      decimals: 1,
      refresh: 60,
    };
    expect(parseConfig(serializeConfig(config))).toEqual(config);
  });

  it("drops anything malformed rather than trusting stored JSON", () => {
    const parsed = parseConfig(
      JSON.stringify({
        viz: "pie",
        unit: "furlongs",
        range: "1y",
        refresh: 7,
        decimals: 42,
        thresholds: [{ value: "x" }, { value: 5, color: "magenta" }],
        queries: [
          { mode: "builder", metric: "up", ops: [{ id: "rm -rf" }, { id: "rate", range: "5m" }] },
          ...Array.from({ length: 10 }, () => ({ mode: "code", expr: "up" })),
        ],
      }),
    );
    expect(parsed.viz).toBe("timeseries");
    expect(parsed.unit).toBe("short");
    expect(parsed.range).toBe(DEFAULT_CONFIG.range);
    expect(parsed.refresh).toBe(0);
    expect(parsed.decimals).toBe(6);
    expect(parsed.thresholds).toEqual([{ value: 5, color: "red" }]);
    expect(parsed.queries).toHaveLength(6);
    // Builder queries re-render their PromQL, so a tampered expr can't ride along.
    expect(parsed.queries[0]!.ops).toEqual([{ id: "rate", range: "5m" }]);
    expect(parsed.queries[0]!.expr).toBe("rate(up[5m])");
  });

  it("only runs visible queries with PromQL in them", () => {
    const config = parseConfig(
      JSON.stringify({
        queries: [
          { refId: "A", mode: "code", expr: "up" },
          { refId: "B", mode: "code", expr: "down", hide: true },
          { refId: "C", mode: "builder" },
        ],
      }),
    );
    expect(runnableQueries(config).map((q) => q.refId)).toEqual(["A"]);
  });
});

describe("formatValue", () => {
  it("formats Grafana's common units", () => {
    expect(formatValue(1536, "bytes")).toBe("1.5 KiB");
    expect(formatValue(1500, "decbytes")).toBe("1.5 kB");
    expect(formatValue(0.256, "percentunit")).toBe("25.6%");
    expect(formatValue(99.5, "percent")).toBe("99.5%");
    expect(formatValue(0.25, "s")).toBe("250 ms");
    expect(formatValue(90, "s")).toBe("1.5 min");
    expect(formatValue(1500, "ms")).toBe("1.5 s");
    expect(formatValue(2500, "reqps")).toBe("2.5K req/s");
    expect(formatValue(12_345, "short")).toBe("12.3 K");
    expect(formatValue(1.23456, "short", 2)).toBe("1.23");
  });

  it("says when there is nothing to show", () => {
    expect(formatValue(null, "short")).toBe("No data");
    expect(formatValue(Number.NaN, "short")).toBe("No data");
    expect(formatValue(Number.POSITIVE_INFINITY, "short")).toBe("+Inf");
  });
});

describe("series helpers", () => {
  const points: [number, number | null][] = [
    [1, 4],
    [2, null],
    [3, 10],
    [4, 1],
  ];

  it("reduces series, skipping gaps", () => {
    expect(reduceSeries(points, "last")).toBe(1);
    expect(reduceSeries(points, "first")).toBe(4);
    expect(reduceSeries(points, "max")).toBe(10);
    expect(reduceSeries(points, "min")).toBe(1);
    expect(reduceSeries(points, "sum")).toBe(15);
    expect(reduceSeries(points, "mean")).toBe(5);
    expect(reduceSeries([[1, null]], "last")).toBeNull();
  });

  it("colours by the highest threshold reached", () => {
    const steps = [
      { value: 90, color: "red" as const },
      { value: 70, color: "yellow" as const },
    ];
    expect(colorForValue(10, "green", steps)).toBe(thresholdHex.green);
    expect(colorForValue(75, "green", steps)).toBe(thresholdHex.yellow);
    expect(colorForValue(95, "green", steps)).toBe(thresholdHex.red);
  });

  it("fills legend templates from labels", () => {
    expect(formatLegend("{{job}} / {{ instance }}", { job: "api", instance: "a:9090" }, "x")).toBe(
      "api / a:9090",
    );
    expect(formatLegend("", { job: "api" }, "fallback")).toBe("fallback");
  });

  it("links to Grafana's Explore with the block's queries", () => {
    const config = parseConfig(
      JSON.stringify({ range: "24h", queries: [{ refId: "A", mode: "code", expr: "up" }] }),
    );
    const url = new URL(exploreUrl("https://grafana.example.com", "prom", config));
    expect(url.pathname).toBe("/explore");
    const panes = JSON.parse(url.searchParams.get("panes")!);
    expect(panes.a.datasource).toBe("prom");
    expect(panes.a.queries[0].expr).toBe("up");
    // Older blocks stored "24h"; it reads as the same relative range.
    expect(panes.a.range).toEqual({ from: "now-24h", to: "now" });
  });

  it("names series by the labels that tell them apart, like Grafana's Auto legend", () => {
    expect(
      autoNames(
        [
          { __name__: "up", job: "api", instance: "a:9090" },
          { __name__: "up", job: "api", instance: "b:9090" },
        ],
        "A",
      ),
    ).toEqual(["a:9090", "b:9090"]);
    expect(
      autoNames(
        [
          { job: "api", code: "200" },
          { job: "web", code: "500" },
        ],
        "A",
      ),
    ).toEqual(["job=api, code=200", "job=web, code=500"]);
    expect(autoNames([{}], "A")).toEqual(["A"]);
    expect(autoNames([{ job: "api" }], "A")).toEqual(['{job="api"}']);
  });

  it("keeps each query's type, min step and legend mode", () => {
    const config = parseConfig(
      JSON.stringify({
        queries: [
          {
            refId: "A",
            mode: "code",
            expr: "up",
            type: "instant",
            minStep: "5m",
            legend: VERBOSE_LEGEND,
          },
          { refId: "B", mode: "code", expr: "up", type: "weird", minStep: "5 minutes" },
        ],
      }),
    );
    expect(config.queries[0]).toMatchObject({
      type: "instant",
      minStep: "5m",
      legend: VERBOSE_LEGEND,
    });
    expect(config.queries[1]).toMatchObject({ type: "range", minStep: "" });
  });
});
