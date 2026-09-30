import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { GET: exportCsv } = await import("@app/api/databases/[databaseId]/export.csv/route");
const { POST: aggregate } = await import("@app/api/databases/[databaseId]/aggregate/route");
const { GET: exportPage } = await import("@app/api/pages/[pageId]/export/route");
const { exportDatabaseMarkdown, exportPageZip } = await import("@/server/export");

let env: TestEnv;
let shared: string;
let row: string;
let link: string;

const SECRET = "Acquire FooCorp";

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open", { members: { alice: "owner", bob: "editor" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  shared = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Deals",
      actorId: "alice",
    })
  ).databaseId;
  const hidden = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-private",
      title: "Board",
      actorId: "alice",
    })
  ).databaseId;
  link = (
    await createProperty({
      databaseId: shared,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: hidden },
      actorId: "alice",
    })
  ).id;
  const secret = await createRow({ databaseId: hidden, actorId: "alice", title: SECRET });
  row = (await createRow({ databaseId: shared, actorId: "alice", title: "Row" })).id;
  await setPropertyValues(row, shared, { [link]: [secret.id] }, "alice");
});

const chart = () =>
  call(aggregate, {
    params: { databaseId: shared },
    body: {
      options: {
        chartType: "bar",
        xAxis: { propertyId: link },
        yAxis: { aggregation: "count_all" },
      },
    },
  });

describe("related page titles in exports and charts", () => {
  it("shows the related title to someone who can see it", async () => {
    signIn("alice");
    const { body } = await call(exportCsv, { params: { databaseId: shared } });
    expect(body).toContain(SECRET);
    expect((await chart()).body.categories).toEqual([SECRET]);
  });

  it("hides it from a CSV export by someone who cannot", async () => {
    signIn("bob");
    const { status, body } = await call(exportCsv, { params: { databaseId: shared } });
    expect(status).toBe(200);
    expect(body).not.toContain(SECRET);
    expect(body).toContain("No access");
  });

  it("hides it from Markdown, row and zip exports", async () => {
    const bob = { id: "bob", role: "member" } as any;
    expect((await exportDatabaseMarkdown(shared, bob)).content).not.toContain(SECRET);
    signIn("bob");
    const page = await call(exportPage, { params: { pageId: row }, path: "/x?format=markdown" });
    expect(page.status).toBe(200);
    expect(page.body).not.toContain(SECRET);
    const zip = new TextDecoder().decode(await exportPageZip(shared, { viewer: bob }));
    expect(zip).not.toContain(SECRET);
  });

  it("hides it from a chart, including for signed-out visitors of a shared database", async () => {
    signIn("bob");
    const { status, body } = await chart();
    expect(status).toBe(200);
    expect(body.categories).toEqual(["No access"]);
    expect(JSON.stringify(body)).not.toContain(SECRET);

    await seedShare(env, shared, "public", "", "view");
    signIn(null);
    const anonymous = await chart();
    expect(anonymous.status).toBe(200);
    expect(JSON.stringify(anonymous.body)).not.toContain(SECRET);
  });
});
