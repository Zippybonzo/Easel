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

const { localClear } = await import("@/server/cache/local");
const { createDatabase } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const shares = await import("@app/api/pages/[pageId]/shares/route");
const rowsRoute = await import("@app/api/databases/[databaseId]/rows/route");
const bulk = await import("@app/api/databases/[databaseId]/rows/bulk/route");
const values = await import("@app/api/rows/[pageId]/values/route");
const suggestionsRoute = await import("@app/api/pages/[pageId]/suggestions/route");
const blocksRoute = await import("@app/api/pages/[pageId]/suggestions/blocks/route");
const settingsRoute = await import("@app/api/pages/[pageId]/suggestions/settings/route");
const resolveRoute = await import("@app/api/suggestions/[suggestionId]/route");
const recordAccess = await import(
  "@app/api/bases/[baseId]/tables/[tableId]/records/[recordId]/access/route"
);
const { createPage } = await import("@/server/db/queries/pages");
const { createBaseRecord, openBase, getBaseById } = await import("@/server/bases/registry");
const { createTable, createField } = await import("@/server/bases/structure");
const { createRecords, queryRecords, getRecords } = await import("@/server/bases/records");

let env: TestEnv;
let db: string;
let open: string;
let secret: string;
let titleProp: string;

const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const titleOf = async (pageId: string) =>
  (await rows<{ title: string }>(env, "SELECT title FROM pages WHERE id = ?", [pageId]))[0]?.title;
const visibleRows = async () =>
  ((await call(rowsRoute.GET, { params: { databaseId: db } })).body.rows as { id: string }[]).map(
    (r) => r.id,
  );
const restrict = (pageId: string, mode: "off" | "hidden" | "comment") =>
  call(shares.PUT, {
    method: "PUT",
    params: { pageId },
    body: { subjectType: "restricted", mode },
  });

beforeEach(async () => {
  env = installTestEnv();
  localClear();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "carl");
  await seedTeamspace(env, "ts", {
    access: "open",
    defaultRole: "editor",
    members: { alice: "owner", bob: "editor", carl: "commenter" },
  });
  db = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts",
      title: "Tasks",
      actorId: "alice",
    })
  ).databaseId;
  titleProp = (
    await rows<{ id: string }>(
      env,
      "SELECT id FROM properties WHERE database_id = ? AND type = 'title'",
      [db],
    )
  )[0]!.id;
  open = (await createRow({ databaseId: db, actorId: "alice", title: "Open row" })).id;
  secret = (await createRow({ databaseId: db, actorId: "alice", title: "Secret row" })).id;
});

describe("restricted rows", () => {
  it("hides a restricted row from everyone not added, the workspace owner included", async () => {
    signIn("alice");
    expect((await restrict(secret, "hidden")).status).toBe(200);
    localClear();
    expect(await visibleRows()).toEqual(expect.arrayContaining([open, secret]));
    signIn("bob");
    expect(await visibleRows()).toEqual([open]);
    signIn("olivia");
    expect(await visibleRows()).toEqual([open]);
    // Opening it directly is "not found" too.
    signIn("bob");
    const write = await call(values.PATCH, {
      method: "PATCH",
      params: { pageId: secret },
      body: { values: { [titleProp]: text("pwned") } },
    });
    expect(write.status).toBe(404);
    expect(await titleOf(secret)).toBe("Secret row");
  });

  it("opens for someone added by name", async () => {
    signIn("alice");
    await restrict(secret, "hidden");
    await call(shares.PUT, {
      method: "PUT",
      params: { pageId: secret },
      body: { subjectType: "user", subjectId: "bob", role: "edit" },
    });
    localClear();
    signIn("bob");
    expect(await visibleRows()).toEqual(expect.arrayContaining([open, secret]));
    signIn("carl");
    expect(await visibleRows()).toEqual([open]);
  });

  it("protects a row's values but keeps it visible in comment mode", async () => {
    signIn("alice");
    await restrict(secret, "comment");
    localClear();
    signIn("bob");
    const listed = (await call(rowsRoute.GET, { params: { databaseId: db } })).body.rows as any[];
    expect(listed.find((r) => r.id === secret)?.restricted).toEqual({
      mode: "comment",
      member: false,
      people: 1,
    });
    const single = await call(values.PATCH, {
      method: "PATCH",
      params: { pageId: secret },
      body: { values: { [titleProp]: text("nope") } },
    });
    expect(single.status).toBe(403);
    const many = await call(bulk.POST, {
      params: { databaseId: db },
      body: { cells: [{ pageId: secret, propertyId: titleProp, value: text("nope") }] },
    });
    expect(many.status).toBe(403);
    expect(await titleOf(secret)).toBe("Secret row");
  });

  it("never lets a restricted page lose its last person with full access", async () => {
    signIn("alice");
    await restrict(secret, "hidden");
    const res = await call(shares.DELETE, {
      method: "DELETE",
      params: { pageId: secret },
      path: "/?subjectType=user&subjectId=alice",
    });
    expect(res.status).toBe(409);
  });
});

describe("suggestions on rows", () => {
  it("lets someone suggest on a protected row and an editor accept it", async () => {
    signIn("alice");
    await restrict(secret, "comment");
    localClear();
    signIn("bob");
    const made = await call(suggestionsRoute.POST, {
      params: { pageId: db },
      body: {
        op: "update",
        targetId: secret,
        fieldId: titleProp,
        before: text("Secret row"),
        after: text("Better title"),
      },
    });
    expect(made.status).toBe(200);
    // Typing on replaces rather than piles up.
    await call(suggestionsRoute.POST, {
      params: { pageId: db },
      body: { op: "update", targetId: secret, fieldId: titleProp, after: text("Best title") },
    });
    const listed = (await call(suggestionsRoute.GET, { params: { pageId: db } })).body;
    expect(listed.suggestions).toHaveLength(1);
    expect(listed.suggestions[0].after).toEqual(text("Best title"));
    expect(listed.rights).toEqual({ suggest: true, resolve: true });
    // Bob can edit the database, but not this row: he can't accept it.
    const denied = await call(resolveRoute.POST, {
      params: { suggestionId: made.body.id },
      body: { action: "accept" },
    });
    expect(denied.status).toBe(403);
    signIn("alice");
    const accepted = await call(resolveRoute.POST, {
      params: { suggestionId: made.body.id },
      body: { action: "accept" },
    });
    expect(accepted.status).toBe(200);
    expect(await titleOf(secret)).toBe("Best title");
    const again = await call(resolveRoute.POST, {
      params: { suggestionId: made.body.id },
      body: { action: "reject" },
    });
    expect(again.status).toBe(409);
  });

  it("lets commenters suggest until full access turns it off", async () => {
    signIn("carl");
    const ok = await call(suggestionsRoute.POST, {
      params: { pageId: db },
      body: { op: "update", targetId: open, fieldId: titleProp, after: text("From Carl") },
    });
    expect(ok.status).toBe(200);
    signIn("alice");
    await call(settingsRoute.PATCH, {
      method: "PATCH",
      params: { pageId: db },
      body: { commenterSuggestions: false },
    });
    signIn("carl");
    const off = await call(suggestionsRoute.POST, {
      params: { pageId: db },
      body: { op: "update", targetId: open, fieldId: titleProp, after: text("Again") },
    });
    expect(off.status).toBe(403);
    // Carl can still withdraw the one he made.
    const withdrawn = await call(resolveRoute.POST, {
      params: { suggestionId: ok.body.id },
      body: { action: "reject" },
    });
    expect(withdrawn.body.status).toBe("withdrawn");
  });

  it("creates a suggested row only when accepted", async () => {
    signIn("carl");
    const made = await call(suggestionsRoute.POST, {
      params: { pageId: db },
      body: { op: "create", key: "k1", after: { [titleProp]: text("New idea") } },
    });
    signIn("alice");
    await call(resolveRoute.POST, {
      params: { suggestionId: made.body.id },
      body: { action: "accept" },
    });
    const titles = await rows<{ title: string }>(
      env,
      "SELECT title FROM pages WHERE database_id = ? AND archived = 0",
      [db],
    );
    expect(titles.map((t) => t.title)).toContain("New idea");
  });
});

describe("suggestions on pages", () => {
  it("keeps one author's block drafts as a set they replace", async () => {
    signIn("alice");
    const { id: pageId } = await createPage({
      parentType: "teamspace",
      parentId: "ts",
      title: "Plan",
      actorId: "alice",
    });
    signIn("carl");
    const draft = (key: string) => ({
      key,
      op: "replace",
      targetId: key,
      anchorId: null,
      placement: null,
      before: { id: key, type: "paragraph", content: [] },
      after: [{ id: key, type: "paragraph", content: [{ type: "text", text: "hi", styles: {} }] }],
    });
    expect(
      (
        await call(blocksRoute.PUT, {
          method: "PUT",
          params: { pageId },
          body: { drafts: [draft("b1"), draft("b2")] },
        })
      ).status,
    ).toBe(200);
    await call(blocksRoute.PUT, {
      method: "PUT",
      params: { pageId },
      body: { drafts: [draft("b2")] },
    });
    const listed = (await call(suggestionsRoute.GET, { params: { pageId } })).body;
    expect(listed.suggestions.map((s: any) => s.targetId)).toEqual(["b2"]);
    expect(listed.rights).toEqual({ suggest: true, resolve: false });
  });
});

describe("restricted base records", () => {
  it("hides, protects and takes suggestions on a record", async () => {
    const base = await createBaseRecord({
      workspaceId: "ws-default",
      name: "Hiring",
      createdBy: "alice",
      parentType: "teamspace",
      parentId: "ts",
    });
    const setup = await openBase(base, "manage", "alice");
    const { tableId } = await createTable(setup, { name: "Candidates" });
    const fresh = await openBase((await getBaseById(base.id))!, "manage", "alice");
    const salary = await createField(fresh, tableId, { name: "Salary", type: "number" });
    const ready = await openBase((await getBaseById(base.id))!, "manage", "alice");
    const [one, two] = await createRecords(
      ready,
      tableId,
      [{ [salary.id]: 10 }, { [salary.id]: 20 }],
      {
        actorId: "alice",
      },
    );
    signIn("alice");
    const access = await call(recordAccess.PUT, {
      method: "PUT",
      params: { baseId: base.id, tableId, recordId: String(one) },
      body: { mode: "hidden", members: [] },
    });
    expect(access.body.members).toEqual(["alice"]);
    const as = async (user: string) => openBase((await getBaseById(base.id))!, "edit", user);
    const ids = async (user: string) =>
      (await queryRecords(await as(user), { tableId })).records.map((r) => r.id);
    expect(await ids("alice")).toEqual([one, two]);
    expect(await ids("bob")).toEqual([two]);
    expect(await ids("olivia")).toEqual([two]);

    await call(recordAccess.PUT, {
      method: "PUT",
      params: { baseId: base.id, tableId, recordId: String(one) },
      body: { mode: "comment", members: [] },
    });
    expect(await ids("bob")).toEqual([one, two]);
    const { updateRecords } = await import("@/server/bases/records");
    await expect(
      updateRecords(await as("bob"), tableId, [{ id: one!, cells: { [salary.id]: 99 } }], {
        actorId: "bob",
      }),
    ).rejects.toThrow(/restricted/);

    signIn("bob");
    const made = await call(suggestionsRoute.POST, {
      params: { pageId: base.id },
      body: {
        op: "update",
        tableId,
        targetId: String(one),
        fieldId: salary.id,
        before: 10,
        after: 12,
      },
    });
    expect(made.status).toBe(200);
    signIn("alice");
    expect(
      (
        await call(resolveRoute.POST, {
          params: { suggestionId: made.body.id },
          body: { action: "accept" },
        })
      ).status,
    ).toBe(200);
    const [after] = await getRecords(await as("alice"), tableId, [one!]);
    expect(after?.cells[salary.id]).toBe(12);
  });
});

describe("restricting many rows at once", () => {
  const bulkRows = () => import("@app/api/databases/[databaseId]/rows/access/route");

  it("restricts a selection to the people named, and lifts it", async () => {
    const route = await bulkRows();
    signIn("alice");
    const res = await call(route.POST, {
      params: { databaseId: db },
      body: { pageIds: [open, secret], mode: "hidden", members: ["bob"] },
    });
    expect(res.status).toBe(200);
    expect(res.body.rows.map((r: any) => [r.mode, r.people.map((p: any) => p.id).sort()])).toEqual([
      ["hidden", ["alice", "bob"]],
      ["hidden", ["alice", "bob"]],
    ]);
    localClear();
    signIn("carl");
    expect(await visibleRows()).toEqual([]);
    signIn("bob");
    expect(await visibleRows()).toEqual(expect.arrayContaining([open, secret]));

    // Named again without Bob: he's taken off both.
    signIn("alice");
    await call(route.POST, {
      params: { databaseId: db },
      body: { pageIds: [open, secret], mode: "comment", members: [] },
    });
    localClear();
    signIn("bob");
    const seen = (await call(rowsRoute.GET, { params: { databaseId: db } })).body.rows as any[];
    expect(seen.map((r) => r.restricted?.member)).toEqual([false, false]);

    signIn("alice");
    await call(route.POST, {
      params: { databaseId: db },
      body: { pageIds: [open, secret], mode: "off", members: [] },
    });
    localClear();
    signIn("carl");
    expect(await visibleRows()).toEqual(expect.arrayContaining([open, secret]));
  });

  it("takes full access to every row", async () => {
    const route = await bulkRows();
    signIn("bob");
    const res = await call(route.POST, {
      params: { databaseId: db },
      body: { pageIds: [open], mode: "hidden", members: [] },
    });
    expect(res.status).toBe(403);
  });
});

describe("restricting many records at once", () => {
  it("sets them all, and refuses records restricted to someone else", async () => {
    const bulk = await import("@app/api/bases/[baseId]/tables/[tableId]/records/access/route");
    const base = await createBaseRecord({
      workspaceId: "ws-default",
      name: "Payroll",
      createdBy: "alice",
      parentType: "teamspace",
      parentId: "ts",
    });
    const { tableId } = await createTable(await openBase(base, "manage", "alice"), {
      name: "People",
    });
    const ready = await openBase((await getBaseById(base.id))!, "manage", "alice");
    const ids = await createRecords(ready, tableId, [{}, {}, {}], { actorId: "alice" });
    signIn("alice");
    const res = await call(bulk.PUT, {
      method: "PUT",
      params: { baseId: base.id, tableId },
      body: { ids: ids.slice(0, 2), mode: "hidden", members: ["bob"] },
    });
    expect(res.status).toBe(200);
    const as = async (user: string) => openBase((await getBaseById(base.id))!, "edit", user);
    expect((await queryRecords(await as("carl"), { tableId })).records.map((r) => r.id)).toEqual([
      ids[2],
    ]);
    expect((await queryRecords(await as("bob"), { tableId })).records).toHaveLength(3);
    const read = await call(bulk.GET, {
      params: { baseId: base.id, tableId },
      path: `/?ids=${ids.join(",")}`,
    });
    expect(read.body.records.map((r: any) => r.mode)).toEqual(["hidden", "hidden", "off"]);

    // Carl isn't on the first two, so he can't change any of them.
    signIn("carl");
    const denied = await call(bulk.PUT, {
      method: "PUT",
      params: { baseId: base.id, tableId },
      body: { ids, mode: "off", members: [] },
    });
    expect(denied.status).toBe(403);
    expect((await queryRecords(await as("carl"), { tableId })).records).toHaveLength(1);
  });
});
