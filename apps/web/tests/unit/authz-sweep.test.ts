import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const teamspaceRoute = await import("@app/api/teamspaces/[teamspaceId]/route");
const teamspacesRoute = await import("@app/api/teamspaces/route");
const memberRoute = await import("@app/api/teamspaces/[teamspaceId]/members/[userId]/route");
const discordRoles = await import("@app/api/teamspaces/[teamspaceId]/discord-roles/route");
const commentRoute = await import("@app/api/comments/[commentId]/route");
const reactions = await import("@app/api/comments/[commentId]/reactions/route");
const pageComments = await import("@app/api/pages/[pageId]/comments/route");
const versionRoute = await import("@app/api/pages/[pageId]/versions/[versionId]/route");
const versionRestore = await import("@app/api/pages/[pageId]/versions/[versionId]/restore/route");
const optionRoute = await import("@app/api/properties/[propertyId]/options/[optionId]/route");
const optionUsage = await import("@app/api/properties/[propertyId]/options/[optionId]/usage/route");
const propertyRoute = await import("@app/api/properties/[propertyId]/route");
const dbProperties = await import("@app/api/databases/[databaseId]/properties/route");
const viewRoute = await import("@app/api/views/[viewId]/route");
const dbViews = await import("@app/api/databases/[databaseId]/views/route");
const exportCsv = await import("@app/api/databases/[databaseId]/export.csv/route");
const rowValues = await import("@app/api/rows/[pageId]/values/route");
const workspaceMember = await import("@app/api/members/[userId]/route");
const members = await import("@app/api/members/route");
const notificationsRead = await import("@app/api/notifications/read/route");
const notificationsUnread = await import("@app/api/notifications/unread/route");
const pageRoute = await import("@app/api/pages/[pageId]/route");
const pagesRoute = await import("@app/api/pages/route");
const workspaceRoute = await import("@app/api/workspace/route");
const { sha256Hex } = await import("@/lib/hash");

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { createView } = await import("@/server/db/queries/views");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "adam", "admin");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open", { members: { alice: "owner", bob: "editor" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  await seedPage(env, "team-page", { teamspaceId: "ts-open" });
  await seedPage(env, "alice-private", { createdBy: "alice", title: "Alice diary" });
  signIn("bob");
});

describe("teamspaces", () => {
  const patch = (teamspaceId: string, body: unknown) =>
    call(teamspaceRoute.PATCH, { method: "PATCH", params: { teamspaceId }, body });
  const access = async (id: string) =>
    (await rows<{ access: string }>(env, "SELECT access FROM teamspaces WHERE id = ?", [id]))[0]!
      .access;

  it("only lets teamspace owners and admins change settings", async () => {
    expect((await patch("ts-private", { access: "open" })).status).toBe(404);
    expect((await patch("ts-open", { access: "private" })).status).toBe(403);
    expect(await access("ts-private")).toBe("private");
    expect(await access("ts-open")).toBe("open");
    signIn("alice");
    expect((await patch("ts-open", { name: "Renamed" })).status).toBe(200);
    signIn("adam");
    expect((await patch("ts-private", { name: "Admin rename" })).status).toBe(200);
  });

  it("hides a private teamspace's members from outsiders", async () => {
    const res = await call(teamspaceRoute.GET, { params: { teamspaceId: "ts-private" } });
    expect(res.status).toBe(404);
    const discord = await call(discordRoles.GET, { params: { teamspaceId: "ts-private" } });
    expect(discord.status).toBe(404);
    signIn("alice");
    const own = await call(teamspaceRoute.GET, { params: { teamspaceId: "ts-private" } });
    expect(own.status).toBe(200);
    expect(own.body.members.map((m: any) => m.user_id)).toEqual(["alice"]);
  });

  it("stops people adding themselves to teamspaces", async () => {
    const join = (teamspaceId: string) =>
      call(memberRoute.PUT, {
        method: "PUT",
        params: { teamspaceId, userId: "bob" },
        body: { role: "owner" },
      });
    expect((await join("ts-private")).status).toBe(404);
    expect((await join("ts-open")).status).toBe(403);
    const memberships = await rows(
      env,
      "SELECT teamspace_id, role FROM teamspace_members WHERE user_id = 'bob'",
    );
    expect(memberships).toEqual([{ teamspace_id: "ts-open", role: "editor" }]);
    signIn("alice");
    expect((await join("ts-private")).status).toBe(200);
  });

  it("lets members leave but not remove others", async () => {
    const remove = (userId: string) =>
      call(memberRoute.DELETE, { method: "DELETE", params: { teamspaceId: "ts-open", userId } });
    expect((await remove("alice")).status).toBe(403);
    expect((await remove("bob")).status).toBe(200);
    expect(
      await rows(env, "SELECT user_id FROM teamspace_members WHERE teamspace_id = 'ts-open'"),
    ).toEqual([{ user_id: "alice" }]);
  });

  it("does not let guests create teamspaces", async () => {
    signIn("gus");
    const res = await call(teamspacesRoute.POST, { body: { name: "Guest space" } });
    expect(res.status).toBe(403);
  });
});

describe("comments", () => {
  async function comment(id: string, pageId: string, authorId: string, threadId = id) {
    await env.DB.prepare(
      "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, resolved, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', 0, '2026', '2026')",
    )
      .bind(id, pageId, threadId, authorId)
      .run();
  }

  it("only lets the author or a page owner delete a comment", async () => {
    await comment("c-alice", "team-page", "alice");
    const res = await call(commentRoute.DELETE, {
      method: "DELETE",
      params: { commentId: "c-alice" },
    });
    expect(res.status).toBe(403);
    expect(await rows(env, "SELECT deleted_at FROM comments WHERE id = 'c-alice'")).toEqual([
      { deleted_at: null },
    ]);
    signIn("olivia");
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: "c-alice" } }))
        .status,
    ).toBe(200);
  });

  it("refuses to edit or react to comments on pages the caller cannot see", async () => {
    await comment("c-private", "alice-private", "bob");
    const edit = await call(commentRoute.PATCH, {
      method: "PATCH",
      params: { commentId: "c-private" },
      body: { body: [] },
    });
    expect(edit.status).toBe(404);
    const react = await call(reactions.POST, {
      params: { commentId: "c-private" },
      body: { emoji: "👍" },
    });
    expect(react.status).toBe(404);
    expect(await rows(env, "SELECT * FROM comment_reactions")).toEqual([]);
  });

  it("will not attach a reply to a thread on another page", async () => {
    await comment("c-private", "alice-private", "alice");
    const res = await call(pageComments.POST, {
      params: { pageId: "team-page" },
      body: { threadId: "c-private", body: [{ type: "text", text: "hi" }] },
    });
    expect(res.status).toBe(400);
    const parent = await call(pageComments.POST, {
      params: { pageId: "team-page" },
      body: { parentCommentId: "c-private", body: [{ type: "text", text: "hi" }] },
    });
    expect(parent.status).toBe(400);
    expect(env.jobs.filter((j) => j.body.type === "notify")).toEqual([]);
  });
});

describe("versions", () => {
  beforeEach(async () => {
    await env.DB.prepare(
      'INSERT INTO page_versions (id, page_id, snapshot_json, title, created_at, reason) VALUES (\'v-private\', \'alice-private\', \'[{"id":"b","type":"paragraph","content":[{"type":"text","text":"secret"}]}]\', \'Alice diary\', \'2026\', \'manual\')',
    ).run();
  });

  it("only returns versions of the page in the url", async () => {
    const res = await call(versionRoute.GET, {
      params: { pageId: "team-page", versionId: "v-private" },
    });
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("secret");
  });

  it("only restores versions of the page in the url", async () => {
    const res = await call(versionRestore.POST, {
      params: { pageId: "team-page", versionId: "v-private" },
    });
    expect(res.status).toBe(404);
    expect(
      await rows(env, "SELECT COUNT(*) AS n FROM page_versions WHERE page_id = 'alice-private'"),
    ).toEqual([{ n: 1 }]);
  });
});

describe("database schema", () => {
  let teamDb: string;
  let privateDb: string;

  beforeEach(async () => {
    teamDb = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-open",
        title: "T",
        actorId: "alice",
      })
    ).databaseId;
    privateDb = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: "ws-default",
        parentId: null,
        title: "P",
        actorId: "alice",
      })
    ).databaseId;
  });

  const statusOf = async (databaseId: string) =>
    (
      await rows<{ id: string }>(
        env,
        "SELECT id FROM properties WHERE database_id = ? AND type = 'status'",
        [databaseId],
      )
    )[0]!.id;
  const optionOf = async (propertyId: string) =>
    (
      await rows<{ id: string }>(env, "SELECT id FROM select_options WHERE property_id = ?", [
        propertyId,
      ])
    )[0]!.id;

  it("will not edit or delete an option through another property", async () => {
    const mine = await statusOf(teamDb);
    const theirs = await optionOf(await statusOf(privateDb));
    const del = await call(optionRoute.DELETE, {
      method: "DELETE",
      params: { propertyId: mine, optionId: theirs },
    });
    expect(del.status).toBe(404);
    const edit = await call(optionRoute.PATCH, {
      method: "PATCH",
      params: { propertyId: mine, optionId: theirs },
      body: { name: "pwned" },
    });
    expect(edit.status).toBe(404);
    expect(await rows(env, "SELECT name FROM select_options WHERE id = ?", [theirs])).toEqual([
      { name: "Not started" },
    ]);
  });

  it("checks access before counting option usage", async () => {
    const theirs = await statusOf(privateDb);
    const res = await call(optionUsage.GET, {
      params: { propertyId: theirs, optionId: await optionOf(theirs) },
    });
    expect(res.status).toBe(404);
  });

  it("will not relate to a database the caller cannot see", async () => {
    const created = await call(dbProperties.POST, {
      params: { databaseId: teamDb },
      body: { name: "Link", type: "relation", config: { targetDatabaseId: privateDb } },
    });
    expect(created.status).toBe(404);
    const relation = await createProperty({
      databaseId: teamDb,
      name: "Link",
      type: "relation",
      actorId: "alice",
    });
    const updated = await call(propertyRoute.PATCH, {
      method: "PATCH",
      params: { propertyId: relation.id },
      body: { config: { targetDatabaseId: privateDb } },
    });
    expect(updated.status).toBe(404);
  });

  it("will not link a row to pages the caller cannot see", async () => {
    const other = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-open",
        title: "O",
        actorId: "alice",
      })
    ).databaseId;
    const relation = await createProperty({
      databaseId: teamDb,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: other },
      actorId: "alice",
    });
    const row = await createRow({ databaseId: teamDb, actorId: "alice" });
    const target = await createRow({ databaseId: other, actorId: "alice" });
    const secret = await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret" });
    const bad = await call(rowValues.PATCH, {
      method: "PATCH",
      params: { pageId: row.id },
      body: { values: { [relation.id]: [secret.id] } },
    });
    expect(bad.status).toBe(404);
    const good = await call(rowValues.PATCH, {
      method: "PATCH",
      params: { pageId: row.id },
      body: { values: { [relation.id]: [target.id] } },
    });
    expect(good.status).toBe(200);
    expect(good.body.row.values[relation.id]).toEqual([target.id]);
  });

  it("will not point a repeating template at another database's page", async () => {
    const view = await createView({ databaseId: teamDb, layout: "table", actorId: "alice" });
    const res = await call(viewRoute.PATCH, {
      method: "PATCH",
      params: { viewId: view.id },
      body: { options: { repeat: { enabled: true, templateId: "alice-private" } } },
    });
    expect(res.status).toBe(404);
  });

  it("will not create a view owned by a page the caller cannot edit", async () => {
    const res = await call(dbViews.POST, {
      params: { databaseId: teamDb },
      body: { layout: "table", ownerPageId: "alice-private" },
    });
    expect(res.status).toBe(404);
  });

  it("only exports with a view of the same database", async () => {
    signIn("alice");
    const view = await createView({ databaseId: privateDb, layout: "table", actorId: "alice" });
    signIn("bob");
    const res = await call(exportCsv.GET, {
      params: { databaseId: teamDb },
      path: `/api/databases/${teamDb}/export.csv?viewId=${view.id}`,
    });
    expect(res.status).toBe(404);
  });
});

describe("workspace members", () => {
  const patch = (userId: string, body: unknown) =>
    call(workspaceMember.PATCH, { method: "PATCH", params: { userId }, body });
  const roleOf = async (id: string) =>
    (
      await rows<{ role: string; disabled: number }>(
        env,
        "SELECT role, disabled FROM users WHERE id = ?",
        [id],
      )
    )[0];

  it("does not let admins demote or disable owners", async () => {
    signIn("adam");
    expect((await patch("olivia", { role: "guest" })).status).toBe(403);
    expect((await patch("olivia", { disabled: true })).status).toBe(403);
    expect(
      (await call(workspaceMember.DELETE, { method: "DELETE", params: { userId: "olivia" } }))
        .status,
    ).toBe(403);
    expect(await roleOf("olivia")).toEqual({ role: "owner", disabled: 0 });
    expect((await patch("bob", { role: "admin" })).status).toBe(200);
  });

  it("keeps at least one owner", async () => {
    signIn("olivia");
    expect((await patch("olivia", { role: "member" })).status).toBe(400);
    expect(await roleOf("olivia")).toEqual({ role: "owner", disabled: 0 });
  });

  it("never shows member emails, to guests or members", async () => {
    await env.DB.prepare("UPDATE users SET email = 'alice@example.com' WHERE id = 'alice'").run();
    signIn("gus");
    const guest = await call(members.GET);
    expect(JSON.stringify(guest.body)).not.toContain("alice@example.com");
    signIn("bob");
    const member = await call(members.GET);
    expect(JSON.stringify(member.body)).not.toContain("alice@example.com");
  });
});

describe("notifications", () => {
  it("marks more notifications read than D1 can bind at once", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `n-${i}`);
    for (const id of ids)
      await env.DB.prepare(
        "INSERT INTO notifications (id, user_id, kind, payload_json, created_at, workspace_id) VALUES (?, 'bob', 'mention', '{}', '2026', 'ws-default')",
      )
        .bind(id)
        .run();
    const res = await call(notificationsRead.POST, { body: { ids } });
    expect(res.status).toBe(200);
    expect(
      await rows(env, "SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL"),
    ).toEqual([{ n: 0 }]);
  });
});

describe("notifications marked unread", () => {
  it("only reopens the caller's own notifications", async () => {
    for (const [id, owner] of [
      ["mine", "bob"],
      ["theirs", "alice"],
    ] as const)
      await env.DB.prepare(
        "INSERT INTO notifications (id, user_id, kind, payload_json, created_at, workspace_id, read_at) VALUES (?, ?, 'mention', '{}', '2026', 'ws-default', '2026')",
      )
        .bind(id, owner)
        .run();
    const res = await call(notificationsUnread.POST, { body: { ids: ["mine", "theirs"] } });
    expect(res.status).toBe(200);
    expect(
      await rows(env, "SELECT id FROM notifications WHERE read_at IS NULL ORDER BY id"),
    ).toEqual([{ id: "mine" }]);
  });
});

describe("page settings", () => {
  it("only lets people with full access lock a page through PATCH", async () => {
    const res = await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "team-page" },
      body: { locked: true },
    });
    expect(res.status).toBe(403);
    expect(await rows(env, "SELECT locked FROM pages WHERE id = 'team-page'")).toEqual([
      { locked: 0 },
    ]);
    const rename = await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "team-page" },
      body: { title: "Renamed" },
    });
    expect(rename.status).toBe(200);
  });

  it("only gives storage statistics to admins", async () => {
    const member = await call(workspaceRoute.GET, { path: "/api/workspace?storage=1" });
    expect(member.body.storage).toBeUndefined();
    signIn("adam");
    const admin = await call(workspaceRoute.GET, { path: "/api/workspace?storage=1" });
    expect(admin.body.storage).toMatchObject({ fileCount: 0 });
  });
});

describe("api tokens", () => {
  async function token(value: string, scopes: string[]) {
    await env.DB.prepare(
      "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, created_at, updated_at, workspace_id) VALUES (?, 'bob', 't', ?, ?, '2026', '2026', 'ws-default')",
    )
      .bind(value, await sha256Hex(value), JSON.stringify(scopes))
      .run();
    setRequestHeaders({ authorization: `Bearer ${value}` });
  }

  it("refuses writes from read-only tokens", async () => {
    await token("easel_read", ["read"]);
    const write = await call(pagesRoute.POST, {
      body: { parentType: "teamspace", parentId: "ts-open" },
    });
    expect(write.status).toBe(403);
    const read = await call(pageRoute.GET, { params: { pageId: "team-page" } });
    expect(read.status).toBe(200);
  });

  it("allows writes from tokens with the write scope", async () => {
    await token("easel_write", ["read", "write"]);
    const write = await call(pagesRoute.POST, {
      body: { parentType: "teamspace", parentId: "ts-open" },
    });
    expect(write.status).toBe(201);
  });
});

describe("sidebar", () => {
  it("drops favourites and teamspace pages the viewer cannot open", async () => {
    const { sidebarTree } = await import("@/server/db/queries/sidebar");
    const { toggleFavorite } = await import("@/server/db/queries/pages");
    await toggleFavorite("bob", "alice-private");
    await toggleFavorite("bob", "team-page");
    const { requireWorkspaceContext } = await import("@/server/tenancy/context");
    signIn("bob");
    const tree = await sidebarTree(await requireWorkspaceContext());
    expect(tree.favorites.map((f) => f.id)).toEqual(["team-page"]);
    await env.DB.prepare(
      "INSERT INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at) VALUES ('ts-open', 'gus', 'viewer', '2026', '2026')",
    ).run();
    signIn("gus");
    const guestTree = await sidebarTree(await requireWorkspaceContext());
    expect(guestTree.teamspaces).toEqual([]);
  });
});
