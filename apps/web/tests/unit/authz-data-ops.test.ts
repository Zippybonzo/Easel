import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { setPropertyValues } = await import("@/server/db/queries/values");
const operations = await import("@app/api/databases/[databaseId]/operations/route");
const operation = await import("@app/api/databases/[databaseId]/operations/[operationId]/route");
const { POST: preview } = await import("@app/api/databases/[databaseId]/operations/preview/route");
const runs = await import("@app/api/databases/[databaseId]/operations/runs/route");
const { POST: runAction } = await import(
  "@app/api/databases/[databaseId]/operations/runs/[runId]/route"
);
const { POST: createAutomation } = await import(
  "@app/api/databases/[databaseId]/automations/route"
);

let env: TestEnv;
let tasks: string;
let projects: string;
let secret: string;
let readonlyDb: string;
let ids: Record<string, string>;

const text = (s: string) => [{ type: "text", text: s, styles: {} }];

const propId = async (databaseId: string, name: string) =>
  (
    await rows<{ id: string }>(
      env,
      "SELECT id FROM properties WHERE database_id = ? AND name = ?",
      [databaseId, name],
    )
  )[0]!.id;

const cellOf = async (pageId: string, propertyId: string) => {
  const found = await rows<{ value_json: string | null }>(
    env,
    "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
    [pageId, propertyId],
  );
  return found[0]?.value_json ? JSON.parse(found[0].value_json) : null;
};

const linkSpec = (overrides: Record<string, unknown> = {}) => ({
  databaseId: tasks,
  filter: null,
  source: {
    databaseId: projects,
    filter: null,
    multiple: "first",
    join: {
      kind: "match",
      conditions: [
        {
          target: { kind: "property", propertyId: ids.projectName },
          source: { kind: "property", propertyId: ids.projectTitle },
          mode: "ignore_case",
        },
      ],
    },
    ...overrides,
  },
  assignments: [{ propertyId: ids.project, value: { kind: "link" }, write: "overwrite" }],
});

const backfillSpec = (sourceDb = projects) => ({
  databaseId: tasks,
  filter: null,
  source: {
    databaseId: sourceDb,
    filter: null,
    multiple: "first",
    join: {
      kind: "match",
      conditions: [
        {
          target: { kind: "property", propertyId: ids.projectName },
          source: {
            kind: "property",
            propertyId: sourceDb === projects ? ids.projectTitle : ids.secretTitle,
          },
          mode: "ignore_case",
        },
      ],
    },
  },
  assignments: [
    {
      propertyId: ids.lead,
      value: {
        kind: "source",
        propertyId: sourceDb === projects ? ids.projectLead : ids.secretLead,
      },
      write: "overwrite",
    },
  ],
});

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice", "owner");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  await seedTeamspace(env, "ts-view", { defaultRole: "viewer" });
  const make = async (
    parentType: "teamspace" | "workspace_private",
    parentId: string | null,
    title: string,
  ) =>
    (
      await createDatabase({
        parentType,
        parentId,
        workspaceId: "ws-default",
        title,
        actorId: "alice",
      })
    ).databaseId;
  tasks = await make("teamspace", "ts-open", "Tasks");
  projects = await make("teamspace", "ts-open", "Projects");
  secret = await make("workspace_private", null, "Secret");
  readonlyDb = await make("teamspace", "ts-view", "Read only");

  const projectName = await createProperty({
    databaseId: tasks,
    name: "Project name",
    type: "text",
    actorId: "alice",
  });
  const lead = await createProperty({
    databaseId: tasks,
    name: "Lead",
    type: "text",
    actorId: "alice",
  });
  const project = await createProperty({
    databaseId: tasks,
    name: "Project",
    type: "relation",
    config: { targetDatabaseId: projects, twoWay: true, limit: "multiple" },
    actorId: "alice",
  });
  const projectLead = await createProperty({
    databaseId: projects,
    name: "Lead",
    type: "text",
    actorId: "alice",
  });
  const secretLead = await createProperty({
    databaseId: secret,
    name: "Lead",
    type: "text",
    actorId: "alice",
  });
  ids = {
    projectName: projectName.id,
    lead: lead.id,
    project: project.id,
    projectLead: projectLead.id,
    secretLead: secretLead.id,
    projectTitle: await propId(projects, "Name"),
    secretTitle: await propId(secret, "Name"),
    synced: await propId(projects, "Tasks"),
  };

  const website = await createRow({ databaseId: projects, actorId: "alice", title: "Website" });
  await setPropertyValues(website.id, projects, { [ids.projectLead]: text("Ada") }, "alice");
  const hidden = await createRow({ databaseId: secret, actorId: "alice", title: "Website" });
  await setPropertyValues(hidden.id, secret, { [ids.secretLead]: text("Top secret") }, "alice");
  for (const [title, name] of [
    ["Design", "website"],
    ["Ship", " Website "],
    ["Bill", "Billing"],
  ] as const) {
    const task = await createRow({ databaseId: tasks, actorId: "alice", title });
    await setPropertyValues(task.id, tasks, { [ids.projectName]: text(name) }, "alice");
    ids[title] = task.id;
  }
  ids.website = website.id;
  signIn("bob");
});

describe("running operations", () => {
  it("previews without writing anything", async () => {
    const { status, body } = await call(preview, {
      params: { databaseId: tasks },
      body: { spec: backfillSpec() },
    });
    expect(status).toBe(200);
    expect(body.preview.totals).toMatchObject({ rows: 3, matched: 2, unmatched: 1, changed: 2 });
    expect(body.preview.sample[0].cells[0]).toMatchObject({ before: "", after: "Ada" });
    expect(await cellOf(ids.Design!, ids.lead!)).toBeNull();
  });

  it("backfills, records history, and can be undone", async () => {
    const started = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { spec: backfillSpec() },
    });
    expect(started.status).toBe(201);
    expect(started.body.run).toMatchObject({ status: "done", rowsChanged: 2, cellsChanged: 2 });
    expect(await cellOf(ids.Design!, ids.lead!)).toEqual(text("Ada"));
    const history = await rows(
      env,
      "SELECT 1 FROM property_history WHERE page_id = ? AND property_id = ?",
      [ids.Design, ids.lead],
    );
    expect(history.length).toBe(1);

    const reverted = await call(runAction, {
      params: { databaseId: tasks, runId: started.body.run.id },
      body: { action: "revert" },
    });
    expect(reverted.status).toBe(200);
    let done = reverted.body.done;
    while (!done)
      done = (
        await call(runAction, {
          params: { databaseId: tasks, runId: started.body.run.id },
          body: { action: "revert" },
        })
      ).body.done;
    expect(await cellOf(ids.Design!, ids.lead!)).toEqual([]);
  });

  it("does not undo a cell someone edited since", async () => {
    const started = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { spec: backfillSpec() },
    });
    await setPropertyValues(ids.Ship!, tasks, { [ids.lead!]: text("Mine") }, "alice");
    const runId = started.body.run.id;
    let result = await call(runAction, {
      params: { databaseId: tasks, runId },
      body: { action: "revert" },
    });
    while (!result.body.done)
      result = await call(runAction, {
        params: { databaseId: tasks, runId },
        body: { action: "revert" },
      });
    expect(await cellOf(ids.Ship!, ids.lead!)).toEqual(text("Mine"));
    expect(await cellOf(ids.Design!, ids.lead!)).toEqual([]);
  });

  it("auto-links, keeps the synced relation in step, and creates missing rows", async () => {
    const started = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { spec: linkSpec({ createMissing: true }) },
    });
    expect(started.status).toBe(201);
    let run = started.body.run;
    while (run.status === "running")
      run = (
        await call(runAction, {
          params: { databaseId: tasks, runId: run.id },
          body: { action: "step" },
        })
      ).body.run;
    expect(run).toMatchObject({ status: "done", rowsChanged: 3, created: 1 });
    expect(await cellOf(ids.Design!, ids.project!)).toEqual([ids.website]);
    const billing = await rows<{ id: string }>(
      env,
      "SELECT id FROM pages WHERE database_id = ? AND title = 'Billing' AND archived = 0",
      [projects],
    );
    expect(billing).toHaveLength(1);
    expect(await cellOf(ids.Bill!, ids.project!)).toEqual([billing[0]!.id]);
    const back = await rows(
      env,
      "SELECT from_page_id FROM relations WHERE from_property_id = ? AND to_page_id = ?",
      [ids.synced, ids.Design],
    );
    expect(back).toEqual([{ from_page_id: ids.website }]);

    let undo = await call(runAction, {
      params: { databaseId: tasks, runId: run.id },
      body: { action: "revert" },
    });
    while (!undo.body.done)
      undo = await call(runAction, {
        params: { databaseId: tasks, runId: run.id },
        body: { action: "revert" },
      });
    expect(undo.body.run.status).toBe("reverted");
    expect(
      await rows(
        env,
        "SELECT 1 FROM pages WHERE database_id = ? AND title = 'Billing' AND archived = 0",
        [projects],
      ),
    ).toHaveLength(0);
  });

  it("saves an operation, runs it by id and from an automation", async () => {
    const saved = await call(operations.POST, {
      params: { databaseId: tasks },
      body: { name: "Link projects", spec: linkSpec() },
    });
    expect(saved.status).toBe(201);
    const listed = await call(operations.GET, { params: { databaseId: tasks } });
    expect(listed.body.operations).toHaveLength(1);
    const ran = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { operationId: saved.body.operation.id },
    });
    expect(ran.body.run.rowsChanged).toBe(2);

    signIn("alice");
    const automation = await call(createAutomation, {
      params: { databaseId: tasks },
      body: {
        name: "Auto-link",
        triggers: [{ type: "page_added" }],
        actions: [{ type: "run_operation", operationId: saved.body.operation.id }],
      },
    });
    expect(automation.status).toBe(201);
    const { runForRows } = await import("@/server/data-ops/execute");
    const late = await createRow({ databaseId: tasks, actorId: "alice", title: "Late" });
    await setPropertyValues(late.id, tasks, { [ids.projectName!]: text("WEBSITE") }, "alice");
    const { sessionUserById } = await import("@/server/files");
    const result = await runForRows((await sessionUserById("alice"))!, linkSpec() as never, [
      late.id,
    ]);
    expect(result.rows).toBe(1);
    expect(await cellOf(late.id, ids.project!)).toEqual([ids.website]);
  });
});

describe("permissions", () => {
  it("will not read from a database the user cannot open", async () => {
    const { status } = await call(preview, {
      params: { databaseId: tasks },
      body: { spec: backfillSpec(secret) },
    });
    expect(status).toBe(404);
    const ran = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { spec: backfillSpec(secret) },
    });
    expect(ran.status).toBe(404);
    expect(await cellOf(ids.Design!, ids.lead!)).toBeNull();
  });

  it("will not write to a database the user can only view", async () => {
    const spec = { ...backfillSpec(), databaseId: readonlyDb };
    const ran = await call(runs.POST, { params: { databaseId: readonlyDb }, body: { spec } });
    expect(ran.status).toBe(403);
    const saved = await call(operations.POST, {
      params: { databaseId: readonlyDb },
      body: { name: "x", spec },
    });
    expect(saved.status).toBe(403);
  });

  it("will not run a spec for another database through this one's route", async () => {
    const spec = { ...backfillSpec(), databaseId: secret };
    const ran = await call(runs.POST, { params: { databaseId: tasks }, body: { spec } });
    expect(ran.status).toBe(400);
  });

  it("hides another database's operations and runs", async () => {
    signIn("alice");
    const saved = await call(operations.POST, {
      params: { databaseId: secret },
      body: {
        name: "Private",
        spec: {
          databaseId: secret,
          filter: null,
          source: null,
          assignments: [
            { propertyId: ids.secretLead, value: { kind: "clear" }, write: "overwrite" },
          ],
        },
      },
    });
    expect(saved.status).toBe(201);
    const ran = await call(runs.POST, {
      params: { databaseId: secret },
      body: { operationId: saved.body.operation.id },
    });
    expect(ran.status).toBe(201);
    signIn("bob");
    expect((await call(operations.GET, { params: { databaseId: secret } })).status).toBe(404);
    const viaTasks = await call(runs.POST, {
      params: { databaseId: tasks },
      body: { operationId: saved.body.operation.id },
    });
    expect(viaTasks.status).toBe(404);
    const undo = await call(runAction, {
      params: { databaseId: tasks, runId: ran.body.run.id },
      body: { action: "revert" },
    });
    expect(undo.status).toBe(404);
    const removed = await call(operation.DELETE, {
      method: "DELETE",
      params: { databaseId: tasks, operationId: saved.body.operation.id },
    });
    expect(removed.status).toBe(404);
  });

  it("rejects raw or unknown operation shapes", async () => {
    const { status } = await call(preview, {
      params: { databaseId: tasks },
      body: { spec: { databaseId: tasks, sql: "UPDATE pages SET title = 'x'" } },
    });
    expect(status).toBe(400);
  });

  it("will not let an automation run an operation saved on another database", async () => {
    signIn("alice");
    const saved = await call(operations.POST, {
      params: { databaseId: projects },
      body: {
        name: "Elsewhere",
        spec: {
          databaseId: projects,
          filter: null,
          source: null,
          assignments: [
            { propertyId: ids.projectLead, value: { kind: "clear" }, write: "overwrite" },
          ],
        },
      },
    });
    const { status } = await call(createAutomation, {
      params: { databaseId: tasks },
      body: {
        name: "Cross",
        triggers: [{ type: "page_added" }],
        actions: [{ type: "run_operation", operationId: saved.body.operation.id }],
      },
    });
    expect(status).toBe(400);
  });
});
