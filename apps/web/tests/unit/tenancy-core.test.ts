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
  signIn,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolvePagePermission, visibleTeamspaceIds } = await import("@/server/permissions");
const { resolveTeamspacePermission, requireParentPermission } = await import(
  "@/server/permissions/targets"
);
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const { deriveRole, applyDiscordMemberships } = await import("@/server/tenancy/membership");
const { getWorkspaceById } = await import("@/server/tenancy/workspaces");
const { createNotification } = await import("@/server/db/queries/notifications");
const { sidebarTree } = await import("@/server/db/queries/sidebar");
const { POST: createPage } = await import("@app/api/pages/route");
const { GET: getPage } = await import("@app/api/pages/[pageId]/route");
const { GET: listMembersRoute } = await import("@app/api/members/route");

let env: TestEnv;
const user = (id: string) => ({ id }) as any;
const B = "ws-b";

const asUserIn = (userId: string, workspaceId: string) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "amy", "admin");
  await seedUser(env, "abe", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedUser(env, "bob", "member", { workspaceId: B });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "b-team", { teamspaceId: "b-open", workspaceId: B, createdBy: "bea" });
  await seedPage(env, "b-private", { createdBy: "bea", workspaceId: B });
  await seedPage(env, "b-everyone", { createdBy: "bea", workspaceId: B, teamspaceId: "b-open" });
  await seedShare(env, "b-everyone", "everyone", "", "edit");
  await seedPage(env, "a-private", { createdBy: "abe" });
});

describe("cross-workspace page access", () => {
  it("gives the owner and admins of one workspace nothing in another", async () => {
    for (const id of ["b-team", "b-private", "b-everyone"]) {
      expect(await resolvePagePermission(user("ann"), id)).toBe("none");
      expect(await resolvePagePermission(user("amy"), id)).toBe("none");
      expect(await resolvePagePermission(user("abe"), id)).toBe("none");
    }
    expect(await resolvePagePermission(user("bob"), "b-team")).toBe("edit");
    expect(await resolvePagePermission(user("bob"), "b-everyone")).toBe("edit");
    expect(await resolvePagePermission(user("bea"), "b-private")).toBe("full");
  });

  it("keeps working for a person who belongs to both workspaces, per workspace", async () => {
    await seedMembership(env, B, "abe", "member");
    expect(await resolvePagePermission(user("abe"), "b-team")).toBe("edit");
    expect(await resolvePagePermission(user("abe"), "b-private")).toBe("none");
    expect(await resolvePagePermission(user("abe"), "a-private")).toBe("full");
  });

  it("revokes everything when a membership is removed or suspended", async () => {
    await seedMembership(env, B, "bob", "member", "removed");
    expect(await resolvePagePermission(user("bob"), "b-team")).toBe("none");
    await seedMembership(env, B, "bob", "member", "suspended");
    expect(await resolvePagePermission(user("bob"), "b-team")).toBe("none");
  });

  it("closes a suspended workspace to members and to public visitors", async () => {
    await env.DB.prepare(
      "INSERT INTO published_pages (page_id, slug, published_at, workspace_id) VALUES ('b-team', 'bt', '2026', ?)",
    )
      .bind(B)
      .run();
    expect(await resolvePagePermission(null, "b-team")).toBe("view");
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(B).run();
    signIn(null);
    expect(await resolvePagePermission(null, "b-team")).toBe("none");
    expect(await resolvePagePermission(user("bea"), "b-team")).toBe("none");
  });

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "treats a page with no workspace as inaccessible",
    async () => {
      await env.DB.prepare(
        "INSERT INTO pages (id, kind, parent_type, title, sort_index, created_by, created_at, updated_at) VALUES ('orphan-ws', 'page', 'workspace_private', 'x', 1, 'ann', '2026', '2026')",
      ).run();
      await env.DB.prepare("UPDATE pages SET workspace_id = NULL WHERE id = 'orphan-ws'").run();
      expect(await resolvePagePermission(user("ann"), "orphan-ws")).toBe("none");
    },
  );

  it("hides another workspace's teamspaces", async () => {
    expect(await resolveTeamspacePermission(user("ann"), "b-open")).toBe("none");
    asUserIn("ann", DEFAULT_WORKSPACE);
    expect(await visibleTeamspaceIds(await requireWorkspaceContext())).not.toContain("b-open");
    asUserIn("bob", B);
    expect(await visibleTeamspaceIds(await requireWorkspaceContext())).toContain("b-open");
  });
});

describe("guests", () => {
  it("see only pages shared with them, capped at edit, and no everyone shares", async () => {
    await seedUser(env, "gil", "guest", { workspaceId: B });
    expect(await resolvePagePermission(user("gil"), "b-everyone")).toBe("none");
    expect(await resolvePagePermission(user("gil"), "b-team")).toBe("none");
    await seedShare(env, "b-team", "user", "gil", "full");
    signIn(null);
    expect(await resolvePagePermission(user("gil"), "b-team")).toBe("edit");
    asUserIn("gil", B);
    expect(await visibleTeamspaceIds(await requireWorkspaceContext())).toEqual([]);
  });

  it("cannot create private pages", async () => {
    await seedUser(env, "gil", "guest", { workspaceId: B });
    await expect(
      requireParentPermission({ id: "gil" } as any, "workspace_private", null, "edit", B),
    ).rejects.toThrow();
  });
});

describe("workspace context", () => {
  it("follows the requested workspace and refuses non-members", async () => {
    asUserIn("bob", B);
    expect((await requireWorkspaceContext()).workspace.id).toBe(B);
    asUserIn("ann", B);
    await expect(requireWorkspaceContext()).rejects.toMatchObject({ status: 404 });
  });

  it("falls back to a workspace the person belongs to", async () => {
    signIn("bob");
    expect((await requireWorkspaceContext()).workspace.id).toBe(B);
  });

  it("scopes the members list to the workspace", async () => {
    asUserIn("bob", B);
    const res = await call(listMembersRoute);
    expect(res.body.users.map((u: any) => u.id).sort()).toEqual(["bea", "bob"]);
  });

  it("reports a paused membership as forbidden rather than missing", async () => {
    await seedMembership(env, B, "bob", "member", "suspended");
    asUserIn("bob", B);
    await expect(requireWorkspaceContext()).rejects.toMatchObject({ status: 403 });
  });
});

describe("creating content", () => {
  it("puts private pages in the current workspace", async () => {
    asUserIn("bob", B);
    const created = await call(createPage, {
      body: { parentType: "workspace_private", parentId: null, title: "Mine" },
    });
    expect(created.status).toBe(201);
    expect(
      await rows(env, "SELECT workspace_id FROM pages WHERE id = ?", [created.body.id]),
    ).toEqual([{ workspace_id: B }]);
  });

  it("puts sub-pages in their parent's workspace", async () => {
    asUserIn("bob", DEFAULT_WORKSPACE);
    const created = await call(createPage, {
      body: { parentType: "teamspace", parentId: "b-open", title: "Team" },
    });
    expect(created.status).toBe(201);
    expect(
      await rows(env, "SELECT workspace_id FROM pages WHERE id = ?", [created.body.id]),
    ).toEqual([{ workspace_id: B }]);
  });

  it("refuses to create inside another workspace's teamspace or page", async () => {
    asUserIn("ann", DEFAULT_WORKSPACE);
    expect(
      (
        await call(createPage, {
          body: { parentType: "teamspace", parentId: "b-open", title: "x" },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(createPage, { body: { parentType: "page", parentId: "b-team", title: "x" } }))
        .status,
    ).toBe(404);
    expect((await call(getPage, { params: { pageId: "b-team" } })).status).toBe(404);
  });
});

describe("notifications", () => {
  it("are only delivered to active members of the page's workspace", async () => {
    expect(
      await createNotification({ userId: "ann", kind: "mention", payload: {}, pageId: "b-team" }),
    ).toBeNull();
    expect(
      await createNotification({ userId: "bob", kind: "mention", payload: {}, pageId: "b-team" }),
    ).not.toBeNull();
    expect(await rows(env, "SELECT user_id, workspace_id FROM notifications")).toEqual([
      { user_id: "bob", workspace_id: B },
    ]);
  });
});

describe("sidebar", () => {
  it("only lists the current workspace's private pages", async () => {
    await seedMembership(env, B, "abe", "member");
    await seedPage(env, "abe-in-b", { createdBy: "abe", workspaceId: B });
    asUserIn("abe", DEFAULT_WORKSPACE);
    const inA = await sidebarTree(await requireWorkspaceContext());
    expect(inA.private.map((p) => p.id)).toEqual(["a-private"]);
    asUserIn("abe", B);
    const inB = await sidebarTree(await requireWorkspaceContext());
    expect(inB.private.map((p) => p.id)).toEqual(["abe-in-b"]);
  });
});

describe("roles from Discord", () => {
  const mappings = [
    { discordRoleId: "r-mod", workspaceRole: "admin" as const },
    { discordRoleId: "r-crew", workspaceRole: "member" as const },
    { discordRoleId: "r-visitor", workspaceRole: "guest" as const },
  ];

  it("makes the server owner the owner and Manage Server holders admins", () => {
    expect(deriveRole({ isOwner: true, canManage: false, memberRoles: [], mappings })).toEqual({
      role: "owner",
      source: "guild_owner",
    });
    expect(deriveRole({ isOwner: false, canManage: true, memberRoles: [], mappings: [] })).toEqual({
      role: "admin",
      source: "guild_permission",
    });
    expect(
      deriveRole({ isOwner: false, canManage: true, memberRoles: ["r-visitor"], mappings }).role,
    ).toBe("admin");
  });

  it("uses the highest mapped role, and requires one once mappings exist", () => {
    expect(
      deriveRole({ isOwner: false, canManage: false, memberRoles: ["r-crew", "r-mod"], mappings })
        .role,
    ).toBe("admin");
    expect(
      deriveRole({ isOwner: false, canManage: false, memberRoles: ["r-visitor"], mappings }).role,
    ).toBe("guest");
    expect(
      deriveRole({ isOwner: false, canManage: false, memberRoles: ["r-other"], mappings }).denied,
    ).toBe("no_mapped_role");
    expect(
      deriveRole({ isOwner: false, canManage: false, memberRoles: [], mappings: [] }).role,
    ).toBe("member");
  });

  it("keeps admin removals and manual roles through a sync", async () => {
    const ws = (await getWorkspaceById(B))!;
    await seedUser(env, "cat", "member", { workspaceId: null });
    await seedUser(env, "dan", "member", { workspaceId: null });
    await applyDiscordMemberships(ws, [
      {
        userId: "cat",
        derived: { role: "member", source: "default" },
        discordRoles: [],
        nick: null,
      },
      {
        userId: "dan",
        derived: { role: "member", source: "default" },
        discordRoles: [],
        nick: null,
      },
    ]);
    await env.DB.prepare(
      "UPDATE workspace_members SET status = 'removed', status_reason = 'removed_by_admin' WHERE user_id = 'cat'",
    ).run();
    await env.DB.prepare(
      "UPDATE workspace_members SET role = 'admin', role_source = 'manual' WHERE user_id = 'dan'",
    ).run();
    const result = await applyDiscordMemberships(ws, [
      {
        userId: "cat",
        derived: { role: "member", source: "default" },
        discordRoles: [],
        nick: null,
      },
      {
        userId: "dan",
        derived: { role: "member", source: "default" },
        discordRoles: [],
        nick: null,
      },
    ]);
    expect(result.get("cat")).toBe("removed");
    expect(
      await rows(
        env,
        "SELECT user_id, role, status FROM workspace_members WHERE workspace_id = ? AND user_id IN ('cat','dan') ORDER BY user_id",
        [B],
      ),
    ).toEqual([
      { user_id: "cat", role: "member", status: "removed" },
      { user_id: "dan", role: "admin", status: "active" },
    ]);
  });

  it("holds new members at the seat limit", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET max_members = 2 WHERE workspace_id = ?")
      .bind(B)
      .run();
    const ws = (await getWorkspaceById(B))!;
    await seedUser(env, "eve", "member", { workspaceId: null });
    const result = await applyDiscordMemberships(ws, [
      {
        userId: "eve",
        derived: { role: "member", source: "default" },
        discordRoles: [],
        nick: null,
      },
    ]);
    expect(result.get("eve")).toBe("suspended");
    expect(
      await rows(
        env,
        "SELECT status_reason FROM workspace_members WHERE workspace_id = ? AND user_id = 'eve'",
        [B],
      ),
    ).toEqual([{ status_reason: "member_quota" }]);
  });

  it("mirrors the default workspace's roles onto the legacy user columns", async () => {
    const ws = (await getWorkspaceById(DEFAULT_WORKSPACE))!;
    await applyDiscordMemberships(ws, [
      {
        userId: "abe",
        derived: { role: "admin", source: "guild_permission" },
        discordRoles: ["x"],
        nick: null,
      },
    ]);
    expect(await rows(env, "SELECT role, disabled FROM users WHERE id = 'abe'")).toEqual([
      { role: "admin", disabled: 0 },
    ]);
  });
});
