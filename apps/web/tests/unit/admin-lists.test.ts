import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser, seedWorkspace } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { escapeLike, likeContains } = await import("@/server/db/like");
const { countUsers, searchUsers } = await import("@/server/admin/users");
const { countAdminWorkspaces, listAdminWorkspaces } = await import("@/server/admin/workspaces");
const { listAudit, listAuditActors } = await import("@/server/admin/audit");
const { workspacesNearLimits } = await import("@/server/admin/overview");

let env: TestEnv;
beforeEach(() => {
  env = installTestEnv();
});

describe("LIKE helper", () => {
  it("takes wildcards and backslashes literally", () => {
    expect(escapeLike("a_b%c\\d")).toBe("a\\_b\\%c\\\\d");
    expect(likeContains("a_b")).toBe("%a\\_b%");
  });
});

describe("admin people list", () => {
  beforeEach(async () => {
    for (const id of ["foo_bar", "fooxbar", "carol", "dave", "erin"])
      await seedUser(env, id, "member", { workspaceId: null });
  });

  it("finds a username with an underscore without matching its look-alikes", async () => {
    const found = await searchUsers("foo_bar");
    expect(found.map((u) => u.username)).toEqual(["foo_bar"]);
  });

  it("treats % as a character, not a wildcard", async () => {
    expect(await searchUsers("%")).toEqual([]);
    expect(await countUsers("%")).toBe(0);
  });

  it("sorts by name both ways and pages through the result", async () => {
    const asc = await searchUsers("", "all", { sort: "name", dir: "asc", limit: 2 });
    expect(asc.map((u) => u.username)).toEqual(["carol", "dave"]);
    const next = await searchUsers("", "all", { sort: "name", dir: "asc", limit: 2, offset: 2 });
    expect(next.map((u) => u.username)).toEqual(["erin", "foo_bar"]);
    const desc = await searchUsers("", "all", { sort: "name", dir: "desc", limit: 1 });
    expect(desc[0]?.username).toBe("fooxbar");
    expect(await countUsers("")).toBe(5);
  });

  it("counts the people with no workspace", async () => {
    await seedUser(env, "member1");
    expect(await countUsers("", "no_workspace")).toBe(5);
  });
});

describe("admin workspace list", () => {
  beforeEach(async () => {
    await seedWorkspace(env, "ws-b", { slug: "bravo" });
    await seedWorkspace(env, "ws-a", { slug: "alpha" });
    await seedWorkspace(env, "ws-c", { slug: "charlie", status: "suspended" });
  });

  it("filters by status and counts what the filter finds", async () => {
    expect(await countAdminWorkspaces({ status: "suspended" })).toBe(1);
    expect(await countAdminWorkspaces({})).toBe(4); // with the default workspace
  });

  it("sorts by name and pages", async () => {
    const page = await listAdminWorkspaces({ sort: "name", dir: "asc", limit: 2, offset: 1 });
    expect(page.map((w) => w.id)).toEqual(["ws-b", "ws-c"]);
  });

  it("matches a name containing an underscore literally", async () => {
    await env.DB.prepare("UPDATE workspace SET name = 'a_b team' WHERE id = 'ws-a'").run();
    await env.DB.prepare("UPDATE workspace SET name = 'axb team' WHERE id = 'ws-b'").run();
    const found = await listAdminWorkspaces({ q: "a_b" });
    expect(found.map((w) => w.id)).toEqual(["ws-a"]);
  });
});

describe("audit log filters", () => {
  const entry = (id: string, at: string, action: string, reason: string, actor: string | null) =>
    env.DB.prepare(
      `INSERT INTO admin_audit_log (id, created_at, actor_user_id, actor_kind, action, target_type, target_id, workspace_id, reason, metadata_json, visible_to_workspace)
       VALUES (?, ?, ?, ?, ?, 'workspace', 'ws-a', 'ws-a', ?, '{}', 0)`,
    )
      .bind(id, at, actor, actor ? "admin" : "system", action, reason)
      .run();

  beforeEach(async () => {
    await seedWorkspace(env, "ws-a", { slug: "alpha" });
    await seedUser(env, "admin1", "member", { workspaceId: null });
    await entry("e1", "2026-12-01T10:00:00.000Z", "workspace.suspend", "spam_ring", "admin1");
    await entry("e2", "2026-12-02T10:00:00.000Z", "workspace.restore", "mistake", "admin1");
    await entry("e3", "2026-12-03T10:00:00.000Z", "job.retry", "", null);
  });

  it("searches the reason without treating _ as a wildcard", async () => {
    expect((await listAudit({ q: "spam_ring" })).rows.map((r) => r.id)).toEqual(["e1"]);
    expect((await listAudit({ q: "spam" })).rows.map((r) => r.id)).toEqual(["e1"]);
    expect((await listAudit({ q: "spamxring" })).rows).toEqual([]);
  });

  it("limits to a range of days, both ends included", async () => {
    const rows = (await listAudit({ from: "2026-12-02", to: "2026-12-02" })).rows;
    expect(rows.map((r) => r.id)).toEqual(["e2"]);
    expect((await listAudit({ from: "2026-12-02" })).rows.map((r) => r.id)).toEqual(["e3", "e2"]);
  });

  it("ignores a date that isn't one", async () => {
    expect((await listAudit({ from: "yesterday" })).rows).toHaveLength(3);
  });

  it("filters by what the entry is about, and lists the people who acted", async () => {
    expect((await listAudit({ targetId: "ws-a" })).rows).toHaveLength(3);
    expect((await listAudit({ targetId: "nope" })).rows).toHaveLength(0);
    expect(await listAuditActors()).toEqual([{ id: "admin1", name: "admin1" }]);
  });
});

describe("workspaces near a limit", () => {
  it("reports ones at 90% or more, and ignores unlimited ones", async () => {
    await seedWorkspace(env, "ws-full", { slug: "full" });
    await seedWorkspace(env, "ws-roomy", { slug: "roomy" });
    const usage = (id: string, storage: number) =>
      env.DB.prepare(
        `INSERT INTO workspace_usage_daily (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes, members, guests, active_1d, active_30d, edits, created_at)
         VALUES (?, '2026-12-07', 1, 0, 0, 0, ?, 0, 1, 0, 0, 0, 0, '2026-12-07T00:00:00.000Z')`,
      )
        .bind(id, storage)
        .run();
    await usage("ws-full", 9.5 * 1024 ** 3);
    await usage("ws-roomy", 1024 ** 3);
    const near = await workspacesNearLimits();
    expect(near).toEqual([{ id: "ws-full", name: "ws-full", what: "storage", percent: 95 }]);
  });
});
