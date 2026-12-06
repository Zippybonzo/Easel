import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const wikiRoute = await import("@app/api/pages/[pageId]/wiki/route");
const verificationRoute = await import("@app/api/pages/[pageId]/verification/route");
const { convertToWiki } = await import("@/server/wiki/wiki");
const { queryRows } = await import("@/server/db/queries/rows");
const { createRow } = await import("@/server/db/queries/row-writes");
const { loadProperties, loadViews } = await import("@/server/db/queries/database");
const { resolvePagePermission } = await import("@/server/permissions/resolve");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
let env: TestEnv;

const asUser = (userId: string, workspaceId: string = A) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const convert = (pageId: string) => call(wikiRoute.POST, { params: { pageId } });

const child = (id: string, parent: string, extra: Record<string, unknown> = {}) =>
  seedPage(env, id, {
    parentType: "page",
    parentId: parent,
    teamspaceId: "open",
    createdBy: "ann",
    ...extra,
  });

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedUser(env, "mia", "member");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "vic", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "handbook", { teamspaceId: "open", title: "Handbook", createdBy: "ann" });
  await seedShare(env, "handbook", "user", "mia", "full");
  await seedShare(env, "handbook", "user", "abe", "edit");
  await seedShare(env, "handbook", "user", "gus", "full");
  await child("policy", "handbook", { title: "Policy" });
  await child("onboarding", "handbook", { title: "Onboarding" });
  await child("nested", "policy", { title: "Nested" });
  await child("old", "handbook", { title: "Old", archived: true });
  await seedPage(env, "b-handbook", {
    teamspaceId: "b-open",
    workspaceId: B,
    title: "B handbook",
    createdBy: "bea",
  });
  await seedPage(env, "b-policy", {
    parentType: "page",
    parentId: "b-handbook",
    teamspaceId: "b-open",
    workspaceId: B,
    createdBy: "bea",
  });
});

describe("turn into wiki", () => {
  it("turns a page into a database whose sub-pages are its rows", async () => {
    asUser("mia");
    const done = await convert("handbook");
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ databaseId: "handbook", converted: 3, alreadyWiki: false });

    const [page] = await rows<{ kind: string; settings: string }>(
      env,
      "SELECT kind, page_settings_json AS settings FROM pages WHERE id = 'handbook'",
    );
    expect(page!.kind).toBe("database");
    expect(JSON.parse(page!.settings).wiki).toBe(true);

    const children = await rows(
      env,
      "SELECT id, parent_type, parent_id, database_id, teamspace_id FROM pages WHERE parent_id = 'handbook' ORDER BY id",
    );
    expect(children).toEqual(
      ["old", "onboarding", "policy"].map((id) => ({
        id,
        parent_type: "database",
        parent_id: "handbook",
        database_id: "handbook",
        teamspace_id: "open",
      })),
    );
    expect(
      await rows(env, "SELECT parent_type, parent_id, database_id FROM pages WHERE id = 'nested'"),
    ).toEqual([{ parent_type: "page", parent_id: "policy", database_id: null }]);

    const result = await queryRows({ databaseId: "handbook" });
    expect(result.rows.map((r) => r.title).sort()).toEqual(["Onboarding", "Policy"]);
  });

  it("creates the wiki properties and views", async () => {
    asUser("mia");
    await convert("handbook");
    const props = await loadProperties("handbook");
    expect(props.map((p) => [p.name, p.type])).toEqual([
      ["Name", "title"],
      ["Owner", "person"],
      ["Verification", "verification"],
      ["Tags", "multi_select"],
      ["Last edited time", "last_edited_time"],
    ]);
    expect(props[1]!.config.limit).toBe("single");
    const [dbRow] = await rows<{ title_property_id: string }>(
      env,
      "SELECT title_property_id FROM databases WHERE page_id = 'handbook'",
    );
    expect(dbRow!.title_property_id).toBe(props[0]!.id);

    const views = await loadViews("handbook");
    expect(views.map((v) => [v.name, v.layout, v.isDefault])).toEqual([
      ["All pages", "table", true],
      ["Home", "list", false],
    ]);
    expect(views[0]!.visibleProperties).toEqual(props.map((p) => p.id));
    expect(views[1]!.sorts[0]!.property).toBe(props[4]!.id);
  });

  it("gives pages created inside the wiki its properties", async () => {
    asUser("mia");
    await convert("handbook");
    const fresh = await createRow({ databaseId: "handbook", actorId: "mia", title: "Fresh" });
    const result = await queryRows({ databaseId: "handbook" });
    const row = result.rows.find((r) => r.id === fresh.id)!;
    const props = await loadProperties("handbook");
    expect(Object.keys(row.values).sort()).toEqual(props.map((p) => p.id).sort());
  });

  it("keeps who can see and edit every page the same", async () => {
    const users = ["ann", "abe", "mia", "gus", "vic"];
    const pages = ["handbook", "policy", "onboarding", "nested", "old"];
    const levels = async () => {
      const out: Record<string, string> = {};
      for (const u of users)
        for (const p of pages)
          out[`${u}:${p}`] = await resolvePagePermission({ id: u } as never, p, {
            skipCache: true,
          });
      return out;
    };
    const shares = () =>
      rows(env, "SELECT * FROM page_shares ORDER BY page_id, subject_type, subject_id");
    const before = await levels();
    const sharesBefore = await shares();
    asUser("ann");
    expect((await convert("handbook")).status).toBe(200);
    expect(await levels()).toEqual(before);
    expect(await shares()).toEqual(sharesBefore);
  });

  it("leaves other workspaces untouched", async () => {
    const snapshot = () => rows(env, "SELECT * FROM pages WHERE workspace_id = ? ORDER BY id", [B]);
    const before = await snapshot();
    asUser("ann");
    await convert("handbook");
    expect(await snapshot()).toEqual(before);
    expect(await rows(env, "SELECT id FROM properties WHERE database_id = 'b-handbook'")).toEqual(
      [],
    );

    asUser("bea", B);
    expect((await convert("handbook")).status).toBe(404);
    await expect(
      convertToWiki({ pageId: "handbook", workspaceId: B, actorId: "bea" }),
    ).rejects.toThrow();
    expect(
      (
        await rows<{ n: number }>(
          env,
          "SELECT COUNT(*) AS n FROM properties WHERE database_id = 'handbook'",
        )
      )[0]!.n,
    ).toBe(5);
    expect(await snapshot()).toEqual(before);
  });

  it("is idempotent and picks up sub-pages added afterwards", async () => {
    asUser("ann");
    await convert("handbook");
    const stamp = async () => ({
      props: await rows(
        env,
        "SELECT id FROM properties WHERE database_id = 'handbook' ORDER BY id",
      ),
      views: await rows(env, "SELECT id FROM views WHERE database_id = 'handbook' ORDER BY id"),
    });
    const first = await stamp();
    const again = await convert("handbook");
    expect(again.body).toEqual({ databaseId: "handbook", converted: 0, alreadyWiki: true });
    expect(await stamp()).toEqual(first);

    await child("late", "handbook", { title: "Late" });
    const late = await convert("handbook");
    expect(late.body.converted).toBe(1);
    expect(await rows(env, "SELECT parent_type, database_id FROM pages WHERE id = 'late'")).toEqual(
      [{ parent_type: "database", database_id: "handbook" }],
    );
    expect(await stamp()).toEqual(first);
  });

  it("moves rows in batches that stay under the parameter limit", async () => {
    for (let i = 0; i < 200; i++) await child(`bulk-${i}`, "handbook", { title: `Bulk ${i}` });
    const params: number[] = [];
    const original = env.DB.batch.bind(env.DB);
    env.DB.batch = (async (statements: any[]) => {
      for (const s of statements)
        if (String(s.sql).startsWith("UPDATE pages SET parent_type")) params.push(s.params.length);
      return original(statements);
    }) as never;
    asUser("ann");
    const done = await convert("handbook");
    expect(done.body.converted).toBe(203);
    expect(params).toHaveLength(3);
    expect(Math.max(...params)).toBeLessThanOrEqual(90);
    expect(
      (
        await rows<{ n: number }>(
          env,
          "SELECT COUNT(*) AS n FROM pages WHERE parent_id = 'handbook' AND parent_type = 'database' AND database_id = 'handbook'",
        )
      )[0]!.n,
    ).toBe(203);
  });

  it("leaves sub-databases alone", async () => {
    await child("tracker", "handbook", { kind: "database", title: "Tracker" });
    asUser("ann");
    const done = await convert("handbook");
    expect(done.body.converted).toBe(3);
    expect(
      await rows(env, "SELECT parent_type, database_id FROM pages WHERE id = 'tracker'"),
    ).toEqual([{ parent_type: "page", database_id: null }]);
  });

  it("only lets members with full access do it, and only to plain pages", async () => {
    asUser("abe");
    expect((await convert("handbook")).status).toBe(403);
    asUser("vic");
    expect((await convert("handbook")).status).toBe(403);
    asUser("gus");
    expect((await convert("handbook")).status).toBe(403);
    expect((await call(wikiRoute.GET, { params: { pageId: "handbook" } })).body.canConvert).toBe(
      false,
    );

    asUser("ann");
    expect((await call(wikiRoute.GET, { params: { pageId: "handbook" } })).body).toEqual({
      wiki: false,
      canConvert: true,
    });
    await seedPage(env, "row", {
      parentType: "database",
      parentId: "handbook",
      databaseId: "handbook",
      teamspaceId: "open",
    });
    expect((await convert("row")).status).toBe(400);
    await convert("policy");
    expect((await convert("policy")).status).toBe(200);
    await seedPage(env, "tracker", { teamspaceId: "open", kind: "database" });
    expect((await convert("tracker")).status).toBe(400);
    expect(
      (await rows<{ kind: string }>(env, "SELECT kind FROM pages WHERE id = 'row'"))[0]!.kind,
    ).toBe("page");
  });

  it("marks the wiki so the page can show its chip", async () => {
    asUser("ann");
    await convert("handbook");
    const read = await call(verificationRoute.GET, { params: { pageId: "handbook" } });
    expect(read.body.wiki).toBe(true);
    expect((await call(wikiRoute.GET, { params: { pageId: "handbook" } })).body.wiki).toBe(true);
  });

  it("lets a wiki row be verified and shows it in the Verification column", async () => {
    asUser("ann");
    await convert("handbook");
    const verify = await call(verificationRoute.POST, {
      params: { pageId: "policy" },
      body: { expiry: "year" },
    });
    expect(verify.status).toBe(200);
    const props = await loadProperties("handbook");
    const verification = props.find((p) => p.type === "verification")!;
    const result = await queryRows({
      databaseId: "handbook",
      filter: {
        op: "and",
        conditions: [{ property: verification.id, operator: "is", value: "verified" }],
      },
    });
    expect(result.rows.map((r) => r.id)).toEqual(["policy"]);
  });
});
