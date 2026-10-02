import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { propertyMap } = await import("@/server/db/queries/database");
const { createView } = await import("@/server/db/queries/views");
const widgetsRoute = await import("@app/api/databases/[databaseId]/widgets/route");
const viewRoute = await import("@app/api/views/[viewId]/route");
const sourcesRoute = await import("@app/api/databases/[databaseId]/sources/route");

let env: TestEnv;
let databaseId: string;
let effortId: string;
let statusId: string;
let done: string;
let doing: string;

async function addRow(title: string, values: Record<string, unknown>) {
  const row = await createRow({ databaseId, actorId: "ann", title });
  await setPropertyValues(row.id, databaseId, values, "ann", { skipRecompute: true });
}

const widgets = (queries: unknown[], target = databaseId) =>
  call(widgetsRoute.POST, { params: { databaseId: target }, body: { queries } });

const isDone = { op: "and", conditions: [{ property: "", operator: "is", value: "" }] };

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
  signIn("ann");
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "open",
      title: "Tasks",
      actorId: "ann",
    })
  ).databaseId;
  effortId = (await createProperty({ databaseId, name: "Effort", type: "number", actorId: "ann" }))
    .id;
  const status = [...(await propertyMap(databaseId)).values()].find((p) => p.type === "status")!;
  statusId = status.id;
  done = status.options!.find((o) => o.group === "complete")!.id;
  doing = status.options!.find((o) => o.group === "in_progress")!.id;
  isDone.conditions[0] = { property: statusId, operator: "is", value: done };
  await addRow("A", { [statusId]: done, [effortId]: 3 });
  await addRow("B", { [statusId]: done, [effortId]: 5 });
  await addRow("C", { [statusId]: doing, [effortId]: 4 });
  await addRow("D", { [statusId]: doing });
});

describe("dashboard widget data", () => {
  it("counts every matching row and compares it with the unfiltered total", async () => {
    const res = await widgets([
      {
        kind: "number",
        sourceId: databaseId,
        filter: isDone,
        number: { aggregation: "count_all", compare: "total" },
      },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toEqual({
      ok: true,
      data: { kind: "number", number: { value: 2, rows: 2, base: { value: 4, rows: 4 } } },
    });
  });

  it("aggregates a number property over the whole filtered set", async () => {
    const res = await widgets([
      {
        kind: "number",
        sourceId: databaseId,
        number: { aggregation: "sum", propertyId: effortId },
      },
      {
        kind: "number",
        sourceId: databaseId,
        filter: isDone,
        number: { aggregation: "average", propertyId: effortId, compare: "total" },
      },
      {
        kind: "number",
        sourceId: databaseId,
        number: { aggregation: "max", propertyId: effortId },
      },
    ]);
    const [sum, average, max] = res.body.results.map((r: any) => r.data.number);
    expect(sum).toMatchObject({ value: 12, rows: 4, base: null });
    expect(average).toMatchObject({ value: 4, rows: 2, base: { value: 4, rows: 4 } });
    expect(max.value).toBe(5);
  });

  it("returns chart series for every widget in one batch", async () => {
    const res = await widgets([
      {
        kind: "chart",
        sourceId: databaseId,
        chart: {
          xAxis: { propertyId: statusId, sortBy: "yAxis", direction: "desc" },
          yAxis: { aggregation: "sum", propertyId: effortId },
        },
      },
      {
        kind: "chart",
        sourceId: databaseId,
        filter: isDone,
        chart: { xAxis: { propertyId: statusId }, yAxis: { aggregation: "count_all" } },
      },
    ]);
    expect(res.status).toBe(200);
    const [bySum, filtered] = res.body.results.map((r: any) => r.data.chart);
    expect(bySum.series[0].points.map((p: any) => p.y)).toEqual([8, 4]);
    expect(bySum.total).toBe(12);
    expect(filtered.categories).toHaveLength(1);
    expect(filtered.total).toBe(2);
  });

  it("refuses sources that are not part of the database", async () => {
    const other = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "open",
        title: "Other",
        actorId: "ann",
      })
    ).databaseId;
    const res = await widgets([
      { kind: "number", sourceId: other, number: { aggregation: "count_all" } },
      { kind: "number", sourceId: databaseId, number: { aggregation: "count_all" } },
    ]);
    expect(res.body.results[0]).toMatchObject({ ok: false, status: 404 });
    expect(res.body.results[1]).toMatchObject({ ok: true });

    const linked = await call(sourcesRoute.POST, {
      params: { databaseId },
      body: { mode: "link", sourceId: other },
    });
    expect(linked.status).toBe(201);
    const after = await widgets([
      { kind: "number", sourceId: other, number: { aggregation: "count_all" } },
    ]);
    expect(after.body.results[0]).toMatchObject({ ok: true, data: { number: { value: 0 } } });
  });

  it("rejects a malformed batch and a viewer without access", async () => {
    expect((await widgets([])).status).toBe(400);
    signIn(null);
    expect(
      (
        await widgets([
          { kind: "number", sourceId: databaseId, number: { aggregation: "count_all" } },
        ])
      ).status,
    ).toBe(404);
  });
});

describe("saving a dashboard view", () => {
  const widget = (sourceId: string, extra: Record<string, unknown> = {}) => ({
    id: `w-${Math.random().toString(36).slice(2)}`,
    kind: "number",
    sourceId,
    number: { aggregation: "count_all" },
    ...extra,
  });

  it("validates and normalises the dashboard before storing it", async () => {
    const view = await createView({ databaseId, layout: "dashboard", actorId: "ann" });
    expect(view.options.dashboard).toEqual({ rows: [] });
    const res = await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: {
        options: {
          dashboard: {
            rows: [
              {
                id: "r1",
                widgets: [widget(databaseId, { width: 7 }), widget(databaseId, { width: 7 })],
              },
              { id: "r2", widgets: [] },
            ],
          },
        },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.view.layout).toBe("dashboard");
    expect(res.body.view.options.dashboard.rows).toHaveLength(1);
    expect(res.body.view.options.dashboard.rows[0].widgets.map((w: any) => w.width)).toEqual([
      6, 6,
    ]);
  });

  it("rejects an invalid dashboard and widgets pointing outside the database", async () => {
    const view = await createView({ databaseId, layout: "dashboard", actorId: "ann" });
    const bad = await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: {
        options: {
          dashboard: {
            rows: [{ id: "r", widgets: [{ id: "x", kind: "chart", sourceId: databaseId }] }],
          },
        },
      },
    });
    expect(bad.status).toBe(400);
    const elsewhere = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "open",
        title: "Elsewhere",
        actorId: "ann",
      })
    ).databaseId;
    const foreign = await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: { options: { dashboard: { rows: [{ id: "r", widgets: [widget(elsewhere)] }] } } },
    });
    expect(foreign.status).toBe(404);
  });

  it("keeps the dashboard when the view switches layout and back", async () => {
    const view = await createView({ databaseId, layout: "dashboard", actorId: "ann" });
    const rows = [{ id: "r", widgets: [widget(databaseId, { id: "keep" })] }];
    await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: { options: { dashboard: { rows } } },
    });
    await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: { layout: "table" },
    });
    const back = await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: { layout: "dashboard" },
    });
    expect(back.body.view.options.dashboard.rows[0].widgets[0].id).toBe("keep");
  });
});
