import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { createView, updateView } = await import("@/server/db/queries/views");
const { GET: open } = await import("@app/api/databases/[databaseId]/open/route");
const { GET: schema } = await import("@app/api/databases/[databaseId]/route");
const { POST: query } = await import("@app/api/databases/[databaseId]/query/route");
const { POST: sources } = await import("@app/api/databases/[databaseId]/sources/route");

let env: TestEnv;
let tasks: string;
let due: string;
let owner: string;
let notes: string;

const openDb = (databaseId: string, search = "") =>
  call(open, { path: `/?${search}`, params: { databaseId } });

const database = async (title: string, parentId: string | null = "ts-open") =>
  (
    await createDatabase({
      parentType: parentId ? "teamspace" : "workspace_private",
      workspaceId: "ws-default",
      parentId,
      title,
      actorId: "alice",
    })
  ).databaseId;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedWorkspace(env, "ws-other");
  await seedUser(env, "mallory", "member", { workspaceId: "ws-other" });
  await seedTeamspace(env, "ts-open");
  tasks = await database("Tasks");
  notes = await database("Alice notes", null);
  const property = async (name: string, type: any, config = {}) =>
    (await createProperty({ databaseId: tasks, name, type, config, actorId: "alice" } as any)).id;
  due = await property("Due", "date");
  owner = await property("Owner", "person");
  const related = await property("Notes", "relation", { databaseId: notes });
  const secret = (await createRow({ databaseId: notes, actorId: "alice", title: "Secret" })).id;
  await createRow({
    databaseId: tasks,
    actorId: "alice",
    title: "Ship it",
    values: { [due]: { start: "2026-03-04" }, [owner]: ["bob"], [related]: [secret] },
  } as any);
  await createRow({
    databaseId: tasks,
    actorId: "alice",
    title: "Later",
    values: { [due]: { start: "2026-09-04" } },
  } as any);
  signIn("alice");
});

describe("GET /api/databases/:id/open", () => {
  it("returns the same schema and rows as the separate requests, with what the rows name", async () => {
    const { status, body } = await openDb(tasks);
    expect(status).toBe(200);
    expect(body.database).toEqual((await call(schema, { params: { databaseId: tasks } })).body);
    const separate = await call(query, {
      params: { databaseId: tasks },
      body: { viewId: body.viewId },
    });
    expect(body.result).toEqual(separate.body);
    expect(body.result.rows.map((r: any) => r.title)).toEqual(["Ship it", "Later"]);
    expect(body.users.map((u: any) => u.id)).toEqual(["bob"]);
    expect(body.pages.map((p: any) => p.title)).toEqual(["Secret"]);
  });

  it("leaves out linked pages the viewer cannot open", async () => {
    signIn("bob");
    const { body } = await openDb(tasks);
    expect(body.result.rows).toHaveLength(2);
    expect(JSON.stringify(body.pages)).not.toContain("Secret");
  });

  it("hides a database from people without access", async () => {
    signIn("bob");
    expect((await openDb(notes)).status).toBe(404);
    signIn("mallory");
    expect((await openDb(tasks)).status).toBe(404);
    signIn(null);
    expect((await openDb(tasks)).status).toBe(404);
  });

  it("opens the view asked for, and the default for one that is gone", async () => {
    const list = await createView({ databaseId: tasks, layout: "list", actorId: "alice" });
    expect((await openDb(tasks, `view=${list.id}`)).body.viewId).toBe(list.id);
    const other = (await openDb(notes)).body.viewId;
    expect((await openDb(tasks, `view=${other}`)).body.viewId).not.toBe(other);
  });

  it("reads a calendar's rows for the dates shown", async () => {
    const view = await createView({ databaseId: tasks, layout: "calendar", actorId: "alice" });
    const from = "2026-02-27T00:00:00.000Z";
    const to = "2026-04-06T00:00:00.000Z";
    const { body } = await openDb(tasks, `view=${view.id}&from=${from}&to=${to}`);
    expect(body.dateWindow).toEqual({ propertyId: due, endPropertyId: null, from, to });
    expect(body.result.rows.map((r: any) => r.title)).toEqual(["Ship it"]);
  });

  it("returns a chart's figures in place of rows", async () => {
    const view = await createView({ databaseId: tasks, layout: "chart", actorId: "alice" });
    await updateView(
      view.id,
      {
        options: {
          chartType: "bar",
          xAxis: { propertyId: owner },
          yAxis: { aggregation: "count_all" },
        },
      } as any,
      "alice",
    );
    const { body } = await openDb(tasks, `view=${view.id}`);
    expect(body.result).toBeNull();
    expect(body.chart.total).toBe(2);
  });

  it("does not read a linked source the viewer cannot open", async () => {
    const linked = await call(sources, {
      params: { databaseId: tasks },
      body: { mode: "link", sourceId: notes },
    });
    expect(linked.status).toBe(201);
    const viewId = linked.body.view.id;
    expect((await openDb(tasks, `view=${viewId}`)).body.result.rows).toHaveLength(1);
    signIn("bob");
    const { body } = await openDb(tasks, `view=${viewId}`);
    expect(body.viewId).toBe(viewId);
    expect(body.result).toBeNull();
    expect(JSON.stringify(body)).not.toContain("Secret");
  });
});
