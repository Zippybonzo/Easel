import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/ui/app/shell", () => ({ PageChrome: () => null }));
vi.mock("@/ui/app/trash-list", () => ({ TrashList: () => null }));
vi.mock("@/ui/avatar", () => ({ Avatar: () => null }));
vi.mock("@/ui/page-icon", () => ({ PageIcon: () => null }));

(globalThis as { React?: unknown }).React = React;

const { localClear } = await import("@/server/cache/local");
const { createDatabase, createProperty, deleteSelectOption } = await import(
  "@/server/db/queries/properties"
);
const { createRow } = await import("@/server/db/queries/row-writes");
const { loadRow } = await import("@/server/db/queries/rows");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { fetchFiles, fetchUsers, lookupContext } = await import("@/server/db/queries/lookup");
const { loadProperties, propertyMap } = await import("@/server/db/queries/database");
const { createView } = await import("@/server/db/queries/views");
const { submitForm, loadForm } = await import("@/server/db/queries/forms");
const { duplicatePage, backlinks, trashedPages, upcomingPages, workspaceTemplates } = await import(
  "@/server/db/queries/pages"
);
const { recordActivity, workspaceActivity } = await import("@/server/db/queries/activity");
const { listShares, pendingAccessRequests, publishPage, requestAccess, resolveAccessRequest } =
  await import("@/server/db/queries/shares");
const { setTeamspaceMember, teamspaceMemberList } = await import("@/server/db/queries/teamspaces");
const { compactAllVersions, compactVersions } = await import("@/server/db/queries/versions");
const { recomputeRows, timeDependentDatabases } = await import("@/server/db/queries/recompute");
const { GET: lookupPages } = await import("@app/api/pages/lookup/route");
const { POST: createPageRoute } = await import("@app/api/pages/route");
const { POST: createDatabaseRoute } = await import("@app/api/databases/route");
const { POST: duplicateRoute } = await import("@app/api/pages/[pageId]/duplicate/route");
const { POST: moveRoute } = await import("@app/api/pages/[pageId]/move/route");
const { POST: archiveRoute } = await import("@app/api/pages/[pageId]/archive/route");
const { POST: restoreRoute } = await import("@app/api/pages/[pageId]/restore/route");
const { DELETE: trashRoute } = await import("@app/api/trash/[pageId]/route");
const shareRoute = await import("@app/api/pages/[pageId]/shares/route");
const pageComments = await import("@app/api/pages/[pageId]/comments/route");
const commentRoute = await import("@app/api/comments/[commentId]/route");
const { POST: resolveRoute } = await import("@app/api/comments/[commentId]/resolve/route");
const { PATCH: patchValues } = await import("@app/api/rows/[pageId]/values/route");
const { POST: pressButton } = await import("@app/api/rows/[pageId]/button/route");
const { POST: createRowRoute } = await import("@app/api/databases/[databaseId]/rows/route");
const { POST: createProperties } = await import("@app/api/databases/[databaseId]/properties/route");
const { POST: createViews } = await import("@app/api/databases/[databaseId]/views/route");
const propertyRoute = await import("@app/api/properties/[propertyId]/route");
const tokensRoute = await import("@app/api/tokens/route");
const { DELETE: deleteToken } = await import("@app/api/tokens/[tokenId]/route");
const { GET: places } = await import("@app/api/places/route");
const { GET: bookmark } = await import("@app/api/bookmark/route");
const { GET: listMembersRoute } = await import("@app/api/members/route");
const { PUT: putTeamspaceMember } = await import(
  "@app/api/teamspaces/[teamspaceId]/members/[userId]/route"
);
const { activityTemplate } = await import("@/lib/activity-labels");
const { default: UpdatesPage } = await import("@app/(workspace)/w/[slug]/updates/page");
const { default: TrashPage } = await import("@app/(workspace)/w/[slug]/trash/page");
const { default: TemplatesPage } = await import("@app/(workspace)/w/[slug]/templates/page");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";

let env: TestEnv;
let aDb: string;
let bDb: string;
let aRow: string;
let bRow: string;

const asUser = (userId: string, workspaceId: string = A) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const user = (id: string) => ({ id }) as any;

const walk = (node: any, visit: (n: any) => void): void => {
  if (node == null || typeof node === "boolean") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  visit(node);
  if (typeof node === "object") walk(node.props?.children, visit);
};
const hrefsOf = (tree: any): string[] => {
  const out: string[] = [];
  walk(tree, (n) => {
    if (typeof n?.props?.href === "string") out.push(n.props.href);
    else if (typeof n?.props?.intent?.id === "string") out.push(`/${n.props.intent.id}`);
  });
  return out;
};
const textsOf = (tree: any): string[] => {
  const out: string[] = [];
  walk(tree, (n) => typeof n === "string" && out.push(n));
  return out;
};
const propOf = (tree: any, name: string): any => {
  let found: any;
  walk(tree, (n) => {
    if (n?.props && name in n.props && found === undefined) found = n.props[name];
  });
  return found;
};

const pageCount = async (workspaceId: string) =>
  (
    await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM pages WHERE workspace_id = ? AND archived = 0",
      [workspaceId],
    )
  )[0]!.n;

const limitPagesTo = async (workspaceId: string, headroom: number) => {
  await env.DB.prepare("UPDATE workspace_quotas SET max_pages = ? WHERE workspace_id = ?")
    .bind((await pageCount(workspaceId)) + headroom, workspaceId)
    .run();
  localClear();
};

const seedFile = (id: string, uploadedBy: string, workspaceId: string) =>
  env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, created_at, updated_at) VALUES (?, ?, 'f.png', 'image/png', 3, ?, ?, 'ready', ?, '2026', '2026')",
  )
    .bind(id, `uploads/${id}/f.png`, `sha-${id}`, uploadedBy, workspaceId)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "amy", "admin");
  await seedUser(env, "abe", "member");
  await seedUser(env, "agu", "guest");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedUser(env, "bob", "member", { workspaceId: B });
  await seedUser(env, "bri", "admin", { workspaceId: B });
  await seedUser(env, "dee", "member");
  await seedMembership(env, B, "dee", "member");
  await seedUser(env, "oli", "owner");
  await seedMembership(env, B, "oli", "owner");
  await seedTeamspace(env, "a-open", { access: "open" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "a-page", { teamspaceId: "a-open", createdBy: "abe", title: "A page" });
  await seedPage(env, "b-page", {
    teamspaceId: "b-open",
    workspaceId: B,
    createdBy: "bob",
    title: "B page",
  });
  aDb = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "a-open",
      title: "A tasks",
      actorId: "abe",
    })
  ).databaseId;
  bDb = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "b-open",
      title: "B tasks",
      actorId: "bob",
    })
  ).databaseId;
  aRow = (await createRow({ databaseId: aDb, actorId: "abe", title: "A row" })).id;
  bRow = (await createRow({ databaseId: bDb, actorId: "bob", title: "B row" })).id;
});

describe("lookups", () => {
  it("only resolves people who belong to the workspace being read", async () => {
    expect([...(await fetchUsers(["abe", "bea", "dee"], A)).keys()].sort()).toEqual(["abe", "dee"]);
    expect([...(await fetchUsers(["abe", "bea", "dee"], B)).keys()].sort()).toEqual(["bea", "dee"]);
    expect((await fetchUsers(["abe"], null)).size).toBe(0);
  });

  it("keeps a foreign person's name out of person properties", async () => {
    await env.DB.prepare("UPDATE users SET global_name = 'Bea Secret' WHERE id = 'bea'").run();
    const person = await createProperty({
      databaseId: aDb,
      name: "Owner",
      type: "person",
      actorId: "abe",
    });
    const ctx = await lookupContext(
      new Map([[aRow, { [person.id]: ["abe", "bea"] }]]),
      await propertyMap(aDb),
    );
    expect([...(ctx.users?.keys() ?? [])]).toEqual(["abe"]);
    await setPropertyValues(aRow, aDb, { [person.id]: ["bea"] }, "abe");
    const stored = await rows<{ value_text: string }>(
      env,
      "SELECT value_text FROM property_values WHERE page_id = ? AND property_id = ?",
      [aRow, person.id],
    );
    expect(stored[0]!.value_text).not.toContain("Bea Secret");
  });

  it("resolves page titles only inside the workspace being read", async () => {
    asUser("dee", A);
    const inA = (await call(lookupPages, { path: "/api/pages/lookup?ids=a-page,b-page" })).body;
    const byId = Object.fromEntries(inA.pages.map((p: any) => [p.id, p]));
    expect(byId["a-page"]).toMatchObject({ title: "A page" });
    expect(byId["b-page"]).toMatchObject({ title: "No access", noAccess: true });
    asUser("dee", B);
    const inB = (await call(lookupPages, { path: "/api/pages/lookup?ids=a-page,b-page" })).body;
    const byIdB = Object.fromEntries(inB.pages.map((p: any) => [p.id, p]));
    expect(byIdB["b-page"]).toMatchObject({ title: "B page" });
    expect(byIdB["a-page"].noAccess).toBe(true);
  });

  it("does not name files that live in another workspace", async () => {
    await seedFile("01JFILEBBBBBBBBBBBBBBBBBBB", "dee", B);
    const inA = await fetchFiles(["01JFILEBBBBBBBBBBBBBBBBBBB"], user("dee"), A);
    expect(inA.get("01JFILEBBBBBBBBBBBBBBBBBBB")).toMatchObject({ noAccess: true });
    const inB = await fetchFiles(["01JFILEBBBBBBBBBBBBBBBBBBB"], user("dee"), B);
    expect(inB.get("01JFILEBBBBBBBBBBBBBBBBBBB")).toEqual({
      id: "01JFILEBBBBBBBBBBBBBBBBBBB",
      name: "f.png",
      mime: "image/png",
    });
  });

  it("only searches people in the current workspace when mentioning", async () => {
    asUser("ann", A);
    const res = await call(listMembersRoute, { path: "/api/members?q=b" });
    expect(res.body.users.map((u: any) => u.id)).toEqual(["abe"]);
    asUser("bea", B);
    const inB = await call(listMembersRoute, { path: "/api/members?q=b" });
    expect(inB.body.users.map((u: any) => u.id).sort()).toEqual(["bea", "bob", "bri"]);
  });

  it("does not scan every workspace's select options to load one database", async () => {
    const spy = vi.spyOn(env.DB.sqlite, "prepare");
    await loadProperties(aDb);
    const statements = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(statements.filter((s) => /from "select_options"/i.test(s) && !/where/i.test(s))).toEqual(
      [],
    );
  });
});

describe("people in property values", () => {
  let person: string;
  const patch = (userId: string, ids: string[]) => {
    asUser(userId);
    return call(patchValues, {
      method: "PATCH",
      params: { pageId: aRow },
      body: { values: { [person]: ids } },
    });
  };

  beforeEach(async () => {
    person = (
      await createProperty({ databaseId: aDb, name: "Assignee", type: "person", actorId: "abe" })
    ).id;
    await seedUser(env, "sue", "member", { workspaceId: null });
  });

  it("accepts members of the workspace, guests included", async () => {
    expect((await patch("abe", ["amy", "agu"])).status).toBe(200);
  });

  it("refuses people from another workspace, even for someone who is in both", async () => {
    expect((await patch("abe", ["bea"])).status).toBe(404);
    expect((await patch("dee", ["bea"])).status).toBe(404);
    expect((await patch("ann", ["amy", "bob"])).status).toBe(404);
    expect(
      await rows(env, "SELECT * FROM property_values WHERE property_id = ?", [person]),
    ).toEqual([]);
  });

  it("refuses people whose membership is paused or removed", async () => {
    await seedMembership(env, A, "sue", "member", "suspended");
    expect((await patch("abe", ["sue"])).status).toBe(404);
    await seedMembership(env, A, "sue", "member", "removed");
    expect((await patch("abe", ["sue"])).status).toBe(404);
  });

  it("keeps someone who already sits in the value after they leave", async () => {
    await seedMembership(env, A, "sue", "member", "removed");
    await env.DB.prepare(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES (?, ?, ?, '2026')",
    )
      .bind(aRow, person, JSON.stringify(["sue"]))
      .run();
    expect((await patch("abe", ["sue", "amy"])).status).toBe(200);
  });
});

describe("relations", () => {
  let other: string;
  const createProp = (userId: string, config: Record<string, unknown>) => {
    asUser(userId);
    return call(createProperties, {
      params: { databaseId: aDb },
      body: { name: "Link", type: "relation", config },
    });
  };

  beforeEach(async () => {
    other = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "a-open",
        title: "Other",
        actorId: "abe",
      })
    ).databaseId;
  });

  it("only points at databases in the same workspace", async () => {
    expect((await createProp("dee", { targetDatabaseId: bDb })).status).toBe(400);
    expect((await createProp("dee", { targetDatabaseId: bDb, twoWay: true })).status).toBe(400);
    expect((await createProp("abe", { targetDatabaseId: bDb })).status).toBe(404);
    expect(await rows(env, "SELECT id FROM properties WHERE type = 'relation'")).toEqual([]);
    expect((await createProp("abe", { targetDatabaseId: other, twoWay: true })).status).toBe(201);
    expect(
      await rows(env, "SELECT database_id FROM properties WHERE type = 'relation' ORDER BY 1"),
    ).toEqual(
      [{ database_id: aDb }, { database_id: other }].sort((a, b) =>
        a.database_id < b.database_id ? -1 : 1,
      ),
    );
  });

  it("never writes a mirror property into another workspace", async () => {
    await expect(
      createProperty({
        databaseId: aDb,
        name: "Sneaky",
        type: "relation",
        config: { targetDatabaseId: bDb, twoWay: true },
        actorId: "dee",
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await rows(env, "SELECT id FROM properties WHERE database_id = ? AND type = 'relation'", [
        bDb,
      ]),
    ).toEqual([]);
  });

  it("cannot be retargeted at another workspace", async () => {
    const link = await createProperty({
      databaseId: aDb,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: other },
      actorId: "abe",
    });
    asUser("dee");
    const res = await call(propertyRoute.PATCH, {
      method: "PATCH",
      params: { propertyId: link.id },
      body: { config: { targetDatabaseId: bDb } },
    });
    expect(res.status).toBe(400);
    const stored = await rows<{ config_json: string }>(
      env,
      "SELECT config_json FROM properties WHERE id = ?",
      [link.id],
    );
    expect(JSON.parse(stored[0]!.config_json).targetDatabaseId).toBe(other);
  });

  it("refuses rows from another workspace even when the stored config points there", async () => {
    const link = await createProperty({
      databaseId: aDb,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: other },
      actorId: "abe",
    });
    await env.DB.prepare("UPDATE properties SET config_json = ? WHERE id = ?")
      .bind(JSON.stringify({ targetDatabaseId: bDb, twoWay: false, limit: "multiple" }), link.id)
      .run();
    asUser("dee");
    const res = await call(patchValues, {
      method: "PATCH",
      params: { pageId: aRow },
      body: { values: { [link.id]: [bRow] } },
    });
    expect(res.status).toBe(400);
    expect(await rows(env, "SELECT * FROM relations")).toEqual([]);
  });

  it("does not roll up rows from another workspace", async () => {
    const link = await createProperty({
      databaseId: aDb,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: other },
      actorId: "abe",
    });
    const points = await createProperty({
      databaseId: bDb,
      name: "Points",
      type: "number",
      actorId: "bob",
    });
    await setPropertyValues(bRow, bDb, { [points.id]: 5 }, "bob");
    const total = await createProperty({
      databaseId: aDb,
      name: "Total",
      type: "rollup",
      config: { relationPropertyId: link.id, targetPropertyId: points.id, function: "sum" },
      actorId: "abe",
    });
    await env.DB.prepare("UPDATE properties SET config_json = ? WHERE id = ?")
      .bind(JSON.stringify({ targetDatabaseId: bDb, twoWay: false, limit: "multiple" }), link.id)
      .run();
    await env.DB.prepare(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES (?, ?, ?, '2026')",
    )
      .bind(aRow, link.id, JSON.stringify([bRow]))
      .run();
    await recomputeRows(aDb, [aRow]);
    expect((await loadRow(aRow, aDb))!.values[total.id]).toBeNull();
  });
});

describe("sharing", () => {
  const share = (userId: string, body: Record<string, unknown>) => {
    asUser(userId);
    return call(shareRoute.PUT, { method: "PUT", params: { pageId: "a-page" }, body });
  };

  it("only shares with people who are members of the page's workspace", async () => {
    for (const actor of ["ann", "oli"]) {
      expect(
        (await share(actor, { subjectType: "user", subjectId: "bea", role: "view" })).status,
      ).toBe(404);
      expect(
        (await share(actor, { subjectType: "user", subjectId: "bob", role: "edit" })).status,
      ).toBe(404);
    }
    expect(await rows(env, "SELECT * FROM page_shares WHERE page_id = 'a-page'")).toEqual([]);
    expect(
      (await share("ann", { subjectType: "user", subjectId: "abe", role: "edit" })).status,
    ).toBe(200);
    expect(
      (await share("ann", { subjectType: "user", subjectId: "agu", role: "view" })).status,
    ).toBe(200);
  });

  it("does not share with people whose membership is paused", async () => {
    await seedUser(env, "sue", "member", { workspaceId: null });
    await seedMembership(env, A, "sue", "member", "suspended");
    expect(
      (await share("ann", { subjectType: "user", subjectId: "sue", role: "view" })).status,
    ).toBe(404);
  });

  it("only shares with teamspaces of the same workspace", async () => {
    expect(
      (await share("oli", { subjectType: "teamspace", subjectId: "b-open", role: "view" })).status,
    ).toBe(404);
    expect(
      (await share("ann", { subjectType: "teamspace", subjectId: "a-open", role: "view" })).status,
    ).toBe(200);
    expect(await rows(env, "SELECT subject_id FROM page_shares WHERE page_id = 'a-page'")).toEqual([
      { subject_id: "a-open" },
    ]);
  });

  it("offers only this workspace's people and teamspaces as candidates", async () => {
    asUser("ann");
    const res = await call(shareRoute.GET, { params: { pageId: "a-page" } });
    const ids = res.body.candidates.map((c: any) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["abe", "amy", "agu", "a-open"]));
    for (const foreign of ["bea", "bob", "bri", "b-open"]) expect(ids).not.toContain(foreign);
  });

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "does not name people from other workspaces in the share list",
    async () => {
      await seedShare(env, "a-page", "user", "bea", "view");
      await seedShare(env, "a-page", "user", "abe", "view");
      await seedShare(env, "a-page", "teamspace", "b-open", "view");
      const byId = Object.fromEntries((await listShares("a-page")).map((s) => [s.subjectId, s]));
      expect(byId.abe!.name).toBe("abe");
      expect(byId.bea!.name).toBeNull();
      expect(byId["b-open"]!.name).toBeNull();
    },
  );
});

describe("access requests", () => {
  // Requests are for pages the person can't open: abe isn't in this private teamspace.
  beforeEach(async () => {
    await seedTeamspace(env, "a-private", { access: "private" });
    await seedPage(env, "a-hidden", { teamspaceId: "a-private", title: "Hidden" });
  });

  it("only lets members of the page's workspace ask", async () => {
    await expect(requestAccess("a-page", "bea", "let me in")).rejects.toMatchObject({
      status: 404,
    });
    await expect(requestAccess("missing", "abe")).rejects.toMatchObject({ status: 404 });
    expect(await rows(env, "SELECT * FROM access_requests")).toEqual([]);
    expect(env.jobs.filter((j) => j.body.type === "notify")).toEqual([]);
  });

  it("tells only this workspace's owners and admins", async () => {
    await requestAccess("a-hidden", "abe", "please");
    const told = env.jobs
      .filter((j) => j.body.type === "notify" && j.body.kind === "access_request")
      .map((j) => j.body.userId)
      .sort();
    expect(told).toEqual(["amy", "ann", "oli"]);
  });

  it("lists and resolves requests through the page", async () => {
    await requestAccess("a-hidden", "abe", "please");
    await env.DB.prepare(
      "INSERT INTO access_requests (id, page_id, user_id, status, created_at, updated_at) VALUES ('foreign', 'a-hidden', 'bea', 'pending', '2026', '2026')",
    ).run();
    const pending = await pendingAccessRequests("a-hidden");
    expect(pending.map((r) => r.user_id)).toEqual(["abe"]);
    const id = pending[0]!.id;
    await seedShare(env, "a-hidden", "user", "dee", "view");
    await expect(resolveAccessRequest(id, "granted", "view", "dee")).rejects.toMatchObject({
      status: 403,
    });
    await expect(resolveAccessRequest("foreign", "granted", "view", "ann")).rejects.toMatchObject({
      status: 404,
    });
    await resolveAccessRequest(id, "granted", "comment", "ann");
    expect(
      await rows(
        env,
        "SELECT subject_id, role FROM page_shares WHERE page_id = 'a-hidden' AND subject_id = 'abe'",
      ),
    ).toEqual([{ subject_id: "abe", role: "comment" }]);
    expect((await rows(env, "SELECT status FROM access_requests WHERE id = 'foreign'"))[0]).toEqual(
      {
        status: "pending",
      },
    );
  });
});

describe("teamspaces", () => {
  it("only takes active, non-guest members of the teamspace's workspace", async () => {
    await seedUser(env, "sue", "member", { workspaceId: null });
    await seedMembership(env, A, "sue", "member", "suspended");
    await expect(setTeamspaceMember("a-open", "bea", "editor", "ann")).rejects.toMatchObject({
      status: 404,
    });
    await expect(setTeamspaceMember("a-open", "sue", "editor", "ann")).rejects.toMatchObject({
      status: 404,
    });
    await expect(setTeamspaceMember("a-open", "agu", "editor", "ann")).rejects.toMatchObject({
      status: 400,
    });
    await expect(setTeamspaceMember("b-open", "abe", "editor", "bea")).rejects.toMatchObject({
      status: 404,
    });
    expect(await rows(env, "SELECT * FROM teamspace_members")).toEqual([]);
    await setTeamspaceMember("a-open", "abe", "editor", "ann");
    await setTeamspaceMember("b-open", "dee", "viewer", "bea");
    expect(
      (await rows(env, "SELECT teamspace_id, user_id FROM teamspace_members ORDER BY 1")).length,
    ).toBe(2);
  });

  it("refuses foreign members through the route as well", async () => {
    asUser("ann");
    const res = await call(putTeamspaceMember, {
      method: "PUT",
      params: { teamspaceId: "a-open", userId: "bea" },
      body: { role: "editor" },
    });
    expect(res.status).toBe(404);
    expect(await rows(env, "SELECT * FROM teamspace_members")).toEqual([]);
  });

  it("lists members with their role in that workspace only", async () => {
    await seedMembership(env, B, "dee", "admin");
    const now = "2026";
    for (const [teamspace, userId] of [
      ["b-open", "dee"],
      ["a-open", "bea"],
      ["a-open", "abe"],
    ])
      await env.DB.prepare(
        "INSERT INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at) VALUES (?, ?, 'editor', ?, ?)",
      )
        .bind(teamspace, userId, now, now)
        .run();
    expect((await teamspaceMemberList("a-open")).map((m) => m.user_id)).toEqual(["abe"]);
    expect(await teamspaceMemberList("b-open")).toMatchObject([
      { user_id: "dee", workspace_role: "admin" },
    ]);
  });
});

describe("updates", () => {
  beforeEach(async () => {
    await recordActivity({ actorId: "abe", pageId: "a-page", kind: "page.renamed" });
    await recordActivity({ actorId: "bob", pageId: "b-page", kind: "page.renamed" });
    await recordActivity({ actorId: "abe", workspaceId: A, kind: "member.joined" });
  });

  it("lists only the workspace's own activity", async () => {
    const feed = await workspaceActivity(A, 100);
    expect(feed.length).toBeGreaterThan(0);
    expect(feed.every((a) => a.workspace_id === A)).toBe(true);
    expect(feed.map((a) => a.page_id)).toContain("a-page");
    expect(feed.map((a) => a.page_id)).not.toContain("b-page");
    const inB = await workspaceActivity(B, 100);
    expect(inB.every((a) => a.workspace_id === B)).toBe(true);
    expect(inB.map((a) => a.page_id)).toContain("b-page");
  });

  // The page hands its entries to the client list (`UpdatesList`), which links each one to its
  // page and words it with `activityTemplate`; read what it was given.
  const updatesShown = async () => {
    const entries: { page_id: string | null; kind: string }[] =
      propOf(await UpdatesPage(), "initial") ?? [];
    return {
      hrefs: entries.filter((e) => e.page_id).map((e) => `/${e.page_id}`),
      texts: entries.map((e) => activityTemplate(e.kind)),
    };
  };

  it("shows a person who is in both workspaces only the one they are looking at", async () => {
    asUser("dee", A);
    const { hrefs } = await updatesShown();
    expect(hrefs).toContain("/a-page");
    expect(hrefs).toContain(`/${aDb}`);
    expect(hrefs).not.toContain("/b-page");
    expect(hrefs).not.toContain(`/${bDb}`);
    asUser("dee", B);
    const inB = (await updatesShown()).hrefs;
    expect(inB).toContain("/b-page");
    expect(inB).not.toContain("/a-page");
  });

  it("keeps workspace-wide events away from guests", async () => {
    asUser("abe", A);
    expect((await updatesShown()).texts).toContain("joined the workspace");
    asUser("agu", A);
    expect((await updatesShown()).texts).not.toContain("joined the workspace");
  });
});

describe("trash", () => {
  beforeEach(async () => {
    await seedPage(env, "a-trashed", { teamspaceId: "a-open", archived: true, title: "A gone" });
    await seedPage(env, "b-trashed", {
      teamspaceId: "b-open",
      workspaceId: B,
      archived: true,
      title: "B gone",
    });
  });

  it("lists only the workspace's own trash", async () => {
    expect((await trashedPages(A)).map((p) => p.id)).toEqual(["a-trashed"]);
    expect((await trashedPages(B)).map((p) => p.id)).toEqual(["b-trashed"]);
    asUser("dee", A);
    expect(propOf(await TrashPage(), "pages").map((p: any) => p.id)).toEqual(["a-trashed"]);
    asUser("dee", B);
    expect(propOf(await TrashPage(), "pages").map((p: any) => p.id)).toEqual(["b-trashed"]);
  });

  it("does not let another workspace restore or delete for good", async () => {
    for (const actor of ["ann", "amy", "abe", "oli"]) {
      asUser(actor, A);
      if (actor !== "oli") {
        expect((await call(restoreRoute, { params: { pageId: "b-trashed" } })).status).toBe(404);
        expect(
          (await call(trashRoute, { method: "DELETE", params: { pageId: "b-trashed" } })).status,
        ).toBe(404);
      }
    }
    expect(await rows(env, "SELECT archived FROM pages WHERE id = 'b-trashed'")).toEqual([
      { archived: 1 },
    ]);
  });

  it("never deletes a page for good that is not in Trash", async () => {
    asUser("ann", A);
    const res = await call(trashRoute, { method: "DELETE", params: { pageId: "a-page" } });
    expect(res.status).toBe(400);
    expect(await rows(env, "SELECT id FROM pages WHERE id = 'a-page'")).toEqual([{ id: "a-page" }]);
  });

  it("still lets the workspace's own people restore and delete", async () => {
    asUser("bea", B);
    expect((await call(restoreRoute, { params: { pageId: "b-trashed" } })).status).toBe(200);
    expect(await rows(env, "SELECT archived FROM pages WHERE id = 'b-trashed'")).toEqual([
      { archived: 0 },
    ]);
    asUser("ann", A);
    expect(
      (await call(trashRoute, { method: "DELETE", params: { pageId: "a-trashed" } })).status,
    ).toBe(200);
    expect(await rows(env, "SELECT id FROM pages WHERE id = 'a-trashed'")).toEqual([]);
  });
});

describe("templates", () => {
  beforeEach(async () => {
    await createRow({ databaseId: aDb, actorId: "abe", isTemplate: true, title: "A template" });
    await createRow({ databaseId: bDb, actorId: "bob", isTemplate: true, title: "B template" });
  });

  it("lists only the workspace's own templates", async () => {
    expect((await workspaceTemplates(A)).map((t) => t.title)).toEqual(["A template"]);
    expect((await workspaceTemplates(B)).map((t) => t.title)).toEqual(["B template"]);
    asUser("dee", A);
    const hrefs = hrefsOf(await TemplatesPage());
    expect(hrefs).toHaveLength(1);
    const titles = textsOf(await TemplatesPage());
    expect(titles).toContain("A template");
    expect(titles).not.toContain("B template");
  });
});

describe("copying and moving", () => {
  it("duplicates inside the page's workspace", async () => {
    asUser("abe");
    const res = await call(duplicateRoute, { params: { pageId: "a-page" } });
    expect(res.status).toBe(201);
    expect(
      await rows(env, "SELECT workspace_id, teamspace_id FROM pages WHERE id = ?", [res.body.id]),
    ).toEqual([{ workspace_id: A, teamspace_id: "a-open" }]);
  });

  it("refuses to duplicate into another workspace", async () => {
    const before = await pageCount(B);
    await expect(
      duplicatePage("a-page", "oli", { parentType: "teamspace", parentId: "b-open" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await pageCount(B)).toBe(before);
  });

  it("refuses to move into another workspace", async () => {
    asUser("oli", A);
    expect(
      (
        await call(moveRoute, {
          params: { pageId: "a-page" },
          body: { parentType: "teamspace", parentId: "b-open" },
        })
      ).status,
    ).toBe(400);
    asUser("ann", A);
    expect(
      (
        await call(moveRoute, {
          params: { pageId: "a-page" },
          body: { parentType: "teamspace", parentId: "b-open" },
        })
      ).status,
    ).toBe(404);
    expect(
      await rows(env, "SELECT teamspace_id, workspace_id FROM pages WHERE id = 'a-page'"),
    ).toEqual([{ teamspace_id: "a-open", workspace_id: A }]);
  });

  it("only starts rows from templates of the same database", async () => {
    const other = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "a-open",
        title: "Other",
        actorId: "abe",
      })
    ).databaseId;
    const template = await createRow({
      databaseId: other,
      actorId: "abe",
      isTemplate: true,
      title: "Elsewhere",
    });
    const before = await pageCount(A);
    await expect(
      createRow({ databaseId: aDb, actorId: "abe", templateId: template.id }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      createRow({ databaseId: aDb, actorId: "dee", templateId: bRow }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await pageCount(A)).toBe(before);
  });

  it("puts new rows in their database's workspace", async () => {
    const row = await createRow({ databaseId: bDb, actorId: "dee", title: "Mine" });
    expect(await rows(env, "SELECT workspace_id FROM pages WHERE id = ?", [row.id])).toEqual([
      { workspace_id: B },
    ]);
  });
});

describe("views and buttons", () => {
  it("only hosts a linked view on a page of the same workspace", async () => {
    asUser("dee");
    const body = (ownerPageId: string) => ({ layout: "table", ownerPageId });
    expect(
      (await call(createViews, { params: { databaseId: aDb }, body: body("b-page") })).status,
    ).toBe(404);
    expect(
      (await call(createViews, { params: { databaseId: aDb }, body: body("a-page") })).status,
    ).toBe(201);
  });

  it("keeps button actions inside the workspace", async () => {
    const button = await createProperty({
      databaseId: aDb,
      name: "Go",
      type: "button",
      config: { actions: [{ type: "add_page", databaseId: bDb, values: {} }] },
      actorId: "abe",
    });
    const before = await pageCount(B);
    asUser("dee");
    const res = await call(pressButton, {
      params: { pageId: aRow },
      body: { propertyId: button.id },
    });
    expect(res.status).toBe(400);
    expect(await pageCount(B)).toBe(before);
  });

  it("only deletes an option of the property it was asked about", async () => {
    const one = await createProperty({
      databaseId: aDb,
      name: "One",
      type: "select",
      actorId: "abe",
      options: [{ name: "x" }],
    });
    const two = await createProperty({
      databaseId: aDb,
      name: "Two",
      type: "select",
      actorId: "abe",
      options: [{ name: "y" }],
    });
    const optionId = one.options![0]!.id;
    await deleteSelectOption(optionId, two.id);
    expect(await rows(env, "SELECT id FROM select_options WHERE id = ?", [optionId])).toHaveLength(
      1,
    );
    await deleteSelectOption(optionId, one.id);
    expect(await rows(env, "SELECT id FROM select_options WHERE id = ?", [optionId])).toEqual([]);
  });
});

describe("comments", () => {
  const mention = (id: string) => ({ type: "mention", props: { kind: "user", id, label: id } });
  const post = (userId: string, body: unknown[]) => {
    asUser(userId);
    return call(pageComments.POST, { params: { pageId: "a-page" }, body: { body } });
  };
  const notified = () =>
    env.jobs
      .filter((j) => j.body.type === "notify")
      .map((j) => `${j.body.kind}:${j.body.userId}`)
      .sort();

  it("only lets people mention members of the workspace", async () => {
    expect((await post("abe", [mention("bea")])).status).toBe(400);
    expect((await post("dee", [mention("bob")])).status).toBe(400);
    expect(await rows(env, "SELECT * FROM comments")).toEqual([]);
    expect(notified()).toEqual([]);
    expect((await post("abe", [mention("amy"), mention("agu")])).status).toBe(201);
    expect(notified()).toEqual(["mention:amy"]);
  });

  it("does not accept mentions of people who left", async () => {
    await seedUser(env, "sue", "member", { workspaceId: null });
    await seedMembership(env, A, "sue", "member", "removed");
    expect((await post("abe", [mention("sue")])).status).toBe(400);
  });

  it("lets an old mention of someone who left stay when the comment is edited", async () => {
    await seedUser(env, "sue", "member", { workspaceId: null });
    await seedMembership(env, A, "sue", "member");
    const created = await post("abe", [mention("sue")]);
    expect(created.status).toBe(201);
    await seedMembership(env, A, "sue", "member", "removed");
    asUser("abe");
    const edit = (body: unknown[]) =>
      call(commentRoute.PATCH, {
        method: "PATCH",
        params: { commentId: created.body.comment.id },
        body: { body },
      });
    expect(
      (await edit([mention("sue"), { type: "text", text: " thanks", styles: {} }])).status,
    ).toBe(200);
    expect((await edit([mention("sue"), mention("bea")])).status).toBe(400);
  });

  it("only links pages from the same workspace", async () => {
    const page = (id: string) => ({ type: "mention", props: { kind: "page", id, label: id } });
    expect((await post("dee", [page("b-page")])).status).toBe(400);
    expect((await post("dee", [page("a-page")])).status).toBe(201);
  });

  it("does not accept foreign mentions when editing", async () => {
    const created = await post("abe", [{ type: "text", text: "hi", styles: {} }]);
    asUser("abe");
    const res = await call(commentRoute.PATCH, {
      method: "PATCH",
      params: { commentId: created.body.comment.id },
      body: { body: [mention("bea")] },
    });
    expect(res.status).toBe(400);
  });

  it("only answers replies to members of the workspace", async () => {
    const first = await post("abe", [{ type: "text", text: "start", styles: {} }]);
    await env.DB.prepare(
      "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, created_at, updated_at) VALUES ('stray', 'a-page', ?, 'bea', '[]', '2026', '2026')",
    )
      .bind(first.body.comment.threadId)
      .run();
    env.jobs.length = 0;
    asUser("amy");
    await call(pageComments.POST, {
      params: { pageId: "a-page" },
      body: {
        threadId: first.body.comment.threadId,
        body: [{ type: "text", text: "re", styles: {} }],
      },
    });
    expect(notified()).toEqual(["comment_reply:abe"]);
  });

  it("resolves a thread through the comment's own page", async () => {
    const created = await post("abe", [{ type: "text", text: "start", styles: {} }]);
    const id = created.body.comment.id;
    asUser("dee");
    expect(
      (
        await call(resolveRoute, {
          params: { commentId: id },
          body: { pageId: "b-page", resolved: true },
        })
      ).status,
    ).toBe(404);
    expect(await rows(env, "SELECT resolved FROM comments WHERE id = ?", [id])).toEqual([
      { resolved: 0 },
    ]);
    expect(
      (await call(resolveRoute, { params: { commentId: id }, body: { resolved: true } })).status,
    ).toBe(200);
    expect(await rows(env, "SELECT resolved FROM comments WHERE id = ?", [id])).toEqual([
      { resolved: 1 },
    ]);
    asUser("bob", B);
    expect(
      (await call(resolveRoute, { params: { commentId: id }, body: { resolved: false } })).status,
    ).toBe(404);
  });
});

describe("api tokens", () => {
  const create = (userId: string, workspaceId: string, name = "cli") => {
    asUser(userId, workspaceId);
    return call(tokensRoute.POST, { body: { name, scopes: ["read"] } });
  };
  const list = async (userId: string, workspaceId: string) => {
    asUser(userId, workspaceId);
    return (await call(tokensRoute.GET)).body.tokens as { id: string; name: string }[];
  };

  it("binds a token to the workspace it was made in", async () => {
    expect((await create("dee", A, "in-a")).status).toBe(201);
    expect((await create("dee", B, "in-b")).status).toBe(201);
    expect(await rows(env, "SELECT name, workspace_id FROM api_tokens ORDER BY name")).toEqual([
      { name: "in-a", workspace_id: A },
      { name: "in-b", workspace_id: B },
    ]);
    expect((await list("dee", A)).map((t) => t.name)).toEqual(["in-a"]);
    expect((await list("dee", B)).map((t) => t.name)).toEqual(["in-b"]);
  });

  it("only revokes tokens of the workspace being managed", async () => {
    await create("dee", B, "in-b");
    const [token] = await list("dee", B);
    asUser("dee", A);
    expect(
      (await call(deleteToken, { method: "DELETE", params: { tokenId: token!.id } })).status,
    ).toBe(404);
    asUser("abe", B);
    expect(
      (await call(deleteToken, { method: "DELETE", params: { tokenId: token!.id } })).status,
    ).toBe(404);
    expect(await list("dee", B)).toHaveLength(1);
    asUser("dee", B);
    expect(
      (await call(deleteToken, { method: "DELETE", params: { tokenId: token!.id } })).status,
    ).toBe(200);
    expect(await list("dee", B)).toEqual([]);
  });

  it("refuses non-members and guests", async () => {
    expect((await create("bob", A)).status).toBe(404);
    expect((await create("agu", A)).status).toBe(403);
    expect(await rows(env, "SELECT * FROM api_tokens")).toEqual([]);
  });

  it("stops at the workspace's token quota, per person and per workspace", async () => {
    await env.DB.prepare(
      "UPDATE workspace_quotas SET api_tokens_per_user = 2 WHERE workspace_id = ?",
    )
      .bind(A)
      .run();
    localClear();
    expect((await create("dee", A, "one")).status).toBe(201);
    expect((await create("dee", A, "two")).status).toBe(201);
    const third = await create("dee", A, "three");
    expect(third.status).toBe(403);
    expect(third.body.error.message).toContain("2 API tokens");
    expect((await create("abe", A, "other person")).status).toBe(201);
    expect((await create("dee", B, "elsewhere")).status).toBe(201);
    expect(
      await rows(
        env,
        "SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = 'dee' AND workspace_id = ?",
        [A],
      ),
    ).toEqual([{ n: 2 }]);
  });
});

describe("workspace-only helpers", () => {
  it("keeps people outside every workspace away from the bookmark and place proxies", async () => {
    await seedUser(env, "zed", "member", { workspaceId: null });
    asUser("zed", A);
    expect((await call(places, { path: "/api/places?q=ab" })).status).toBe(404);
    expect((await call(bookmark, { path: "/api/bookmark?url=https://example.com" })).status).toBe(
      404,
    );
    asUser("abe", A);
    expect((await call(places, { path: "/api/places?q=ab" })).status).toBe(200);
  });
});

describe("content quota", () => {
  const createPageIn = (userId: string, parentId: string, workspaceId = A) => {
    asUser(userId, workspaceId);
    return call(createPageRoute, {
      body: { parentType: "teamspace", parentId, title: "New" },
    });
  };

  it("refuses new pages once the workspace is full, and only for that workspace", async () => {
    await limitPagesTo(A, 1);
    expect((await createPageIn("abe", "a-open")).status).toBe(201);
    const full = await createPageIn("abe", "a-open");
    expect(full.status).toBe(403);
    expect(full.body.error.code).toBe("forbidden");
    expect(full.body.error.message).toContain("limit");
    expect(full.body.error.details).toMatchObject({ quota: "pages" });
    expect((await createPageIn("bob", "b-open", B)).status).toBe(201);
  });

  it("counts only pages that are not in the trash", async () => {
    await limitPagesTo(A, 0);
    expect((await createPageIn("abe", "a-open")).status).toBe(403);
    asUser("ann");
    expect((await call(archiveRoute, { params: { pageId: "a-page" } })).status).toBe(200);
    expect((await createPageIn("abe", "a-open")).status).toBe(201);
  });

  it("applies to databases and rows too", async () => {
    await limitPagesTo(A, 0);
    asUser("abe");
    expect(
      (
        await call(createDatabaseRoute, {
          body: { parentType: "teamspace", parentId: "a-open", title: "More" },
        })
      ).status,
    ).toBe(403);
    expect((await call(createRowRoute, { params: { databaseId: aDb }, body: {} })).status).toBe(
      403,
    );
    await expect(createRow({ databaseId: aDb, actorId: "abe" })).rejects.toMatchObject({
      status: 403,
    });
  });

  it("refuses a duplicate that would not fit, without copying part of it", async () => {
    await limitPagesTo(A, 1);
    asUser("abe");
    const before = await pageCount(A);
    expect((await call(duplicateRoute, { params: { pageId: aDb } })).status).toBe(403);
    expect(await pageCount(A)).toBe(before);
    await limitPagesTo(A, 2);
    expect((await call(duplicateRoute, { params: { pageId: aDb } })).status).toBe(201);
    expect(await pageCount(A)).toBe(before + 2);
  });

  it("does not let a restore go past the limit", async () => {
    await seedPage(env, "a-trashed", { teamspaceId: "a-open", archived: true });
    await limitPagesTo(A, 0);
    asUser("ann");
    expect((await call(restoreRoute, { params: { pageId: "a-trashed" } })).status).toBe(403);
    await limitPagesTo(A, 1);
    expect((await call(restoreRoute, { params: { pageId: "a-trashed" } })).status).toBe(200);
  });

  it("turns away form responses politely", async () => {
    const viewId = (await createView({ databaseId: aDb, layout: "form", actorId: "abe" })).id;
    const token = (await loadForm(viewId)).publicToken;
    await limitPagesTo(A, 0);
    await expect(submitForm({ token, answers: {}, userId: "abe" })).rejects.toMatchObject({
      status: 400,
      message: "This form is not accepting responses right now",
    });
  });

  it("reads the limit from the workspace's own quota row", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET max_pages = 1 WHERE workspace_id = ?")
      .bind(B)
      .run();
    localClear();
    expect((await createPageIn("abe", "a-open")).status).toBe(201);
    expect((await createPageIn("bob", "b-open", B)).status).toBe(403);
  });
});

describe("forms", () => {
  let viewId: string;
  let token: string;

  beforeEach(async () => {
    viewId = (await createView({ databaseId: aDb, layout: "form", actorId: "abe" })).id;
    token = (await loadForm(viewId)).publicToken;
  });

  it("does not take responses for a suspended workspace", async () => {
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(A).run();
    localClear();
    await expect(submitForm({ token, answers: {}, userId: "abe" })).rejects.toMatchObject({
      status: 404,
    });
    expect(await rows(env, "SELECT * FROM form_submissions")).toEqual([]);
  });

  it("honours the workspace's ban on anonymous responses", async () => {
    await env.DB.prepare(
      "UPDATE workspace SET settings_json = json_set(settings_json, '$.allowAnonymousForms', json('false')) WHERE id = ?",
    )
      .bind(A)
      .run();
    localClear();
    await expect(submitForm({ token, answers: {}, ip: "1.2.3.4" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(submitForm({ token, answers: {}, userId: "abe" })).resolves.toBeTruthy();
  });

  it("opens sign-in-only forms to members, not to outsiders or guests", async () => {
    await env.DB.prepare(
      "UPDATE forms SET settings_json = json_set(settings_json, '$.requireLogin', json('true')) WHERE view_id = ?",
    )
      .bind(viewId)
      .run();
    await expect(submitForm({ token, answers: {}, userId: "bea" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(submitForm({ token, answers: {}, userId: "agu" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(submitForm({ token, answers: {}, userId: "dee" })).resolves.toBeTruthy();
  });

  it("only records members as the responder", async () => {
    const who = await createProperty({
      databaseId: aDb,
      name: "By",
      type: "person",
      actorId: "abe",
    });
    await env.DB.prepare(
      "UPDATE forms SET settings_json = json_set(settings_json, '$.submitterPropertyId', ?) WHERE view_id = ?",
    )
      .bind(who.id, viewId)
      .run();
    const outsider = await submitForm({ token, answers: {}, userId: "bea" });
    const member = await submitForm({ token, answers: {}, userId: "abe" });
    const stored = async (pageId: string) =>
      rows(env, "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?", [
        pageId,
        who.id,
      ]);
    expect(await stored(outsider.pageId)).toEqual([]);
    expect(await stored(member.pageId)).toEqual([{ value_json: JSON.stringify(["abe"]) }]);
  });
});

describe("housekeeping", () => {
  const oldVersion = (id: string, pageId: string) =>
    env.DB.prepare(
      "INSERT INTO page_versions (id, page_id, created_at, reason) VALUES (?, ?, '2020-01-01T00:00:00.000Z', 'interval')",
    )
      .bind(id, pageId)
      .run();
  const versions = async () =>
    (await rows<{ id: string }>(env, "SELECT id FROM page_versions ORDER BY id")).map((r) => r.id);
  const retention = { fullDays: 30, dailyDays: 90, weeklyDays: 365 };

  beforeEach(async () => {
    await oldVersion("va", "a-page");
    await oldVersion("vb", "b-page");
    await oldVersion("vgone", "deleted-page");
  });

  it("compacts one workspace at a time", async () => {
    expect(await compactVersions(retention, A)).toBe(1);
    expect(await versions()).toEqual(["vb", "vgone"]);
  });

  it("uses each workspace's own retention", async () => {
    await env.DB.prepare(
      "UPDATE workspace SET settings_json = json_set(settings_json, '$.versionRetention.weeklyDays', 100000) WHERE id = ?",
    )
      .bind(B)
      .run();
    localClear();
    await compactAllVersions();
    expect(await versions()).toEqual(["vb"]);
  });

  it("does not keep recomputing time-dependent databases of a suspended workspace", async () => {
    await env.DB.prepare("UPDATE databases SET time_dependent = 1 WHERE page_id IN (?, ?)")
      .bind(aDb, bDb)
      .run();
    expect((await timeDependentDatabases()).sort()).toEqual([aDb, bDb].sort());
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(B).run();
    expect(await timeDependentDatabases()).toEqual([aDb]);
  });

  it("only offers pages of the same workspace as backlinks", async () => {
    await seedPage(env, "a-linker", { teamspaceId: "a-open", title: "Links to a-page" });
    for (const from of ["a-linker", "b-page"])
      await env.DB.prepare(
        "INSERT INTO page_block_index (page_id, block_id, block_type, ref_page_id) VALUES (?, 'blk', 'mention', 'a-page')",
      )
        .bind(from)
        .run();
    expect((await backlinks("a-page")).map((p) => p.id)).toEqual(["a-linker"]);
  });

  it("only lists a workspace's own dated pages as upcoming", async () => {
    const date = async (databaseId: string, pageId: string) => {
      const prop = await createProperty({ databaseId, name: "Due", type: "date", actorId: "dee" });
      await env.DB.prepare(
        "INSERT INTO property_values (page_id, property_id, value_json, value_date, updated_at) VALUES (?, ?, ?, '2026-03-05T09:00:00.000Z', '2026')",
      )
        .bind(pageId, prop.id, JSON.stringify({ start: "2026-03-05T09:00:00.000Z" }))
        .run();
    };
    await date(aDb, aRow);
    await date(bDb, bRow);
    const window = ["2026-03-01T00:00:00.000Z", "2026-03-10T00:00:00.000Z"] as const;
    expect((await upcomingPages(user("dee"), ...window, 8, A)).map((r) => r.id)).toEqual([aRow]);
    expect((await upcomingPages(user("dee"), ...window, 8, B)).map((r) => r.id)).toEqual([bRow]);
  });

  it("records the workspace of what it publishes", async () => {
    await publishPage("b-page", "bea");
    expect(await rows(env, "SELECT workspace_id FROM published_pages")).toEqual([
      { workspace_id: B },
    ]);
  });
});
