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

vi.mock("next/headers", () => import("./support/next-headers"));

const teamspaceRoute = await import("@app/api/teamspaces/[teamspaceId]/route");
const teamspacesRoute = await import("@app/api/teamspaces/route");
const memberRoute = await import("@app/api/teamspaces/[teamspaceId]/members/[userId]/route");
const joinRoute = await import("@app/api/teamspaces/[teamspaceId]/join/route");
const prefsRoute = await import("@app/api/me/prefs/route");
const { sidebarTree } = await import("@/server/db/queries/sidebar");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "adam", "admin");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "carol");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open", { members: { alice: "owner", bob: "editor" } });
  await seedTeamspace(env, "ts-closed", { access: "closed", members: { alice: "owner" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  await seedPage(env, "team-page", { teamspaceId: "ts-open" });
  await seedPage(env, "other-page", { teamspaceId: "ts-closed" });
  signIn("bob");
});

const join = (teamspaceId: string) =>
  call(joinRoute.POST, { method: "POST", params: { teamspaceId } });
const put = (teamspaceId: string, userId: string, role: string) =>
  call(memberRoute.PUT, { method: "PUT", params: { teamspaceId, userId }, body: { role } });
const patch = (teamspaceId: string, body: unknown) =>
  call(teamspaceRoute.PATCH, { method: "PATCH", params: { teamspaceId }, body });
const memberRole = async (teamspaceId: string, userId: string) =>
  (
    await rows<{ role: string }>(
      env,
      "SELECT role FROM teamspace_members WHERE teamspace_id = ? AND user_id = ?",
      [teamspaceId, userId],
    )
  )[0]?.role ?? null;

describe("joining", () => {
  it("joins open teamspaces with the default role and asks owners of closed ones", async () => {
    signIn("carol");
    expect((await join("ts-open")).body.status).toBe("joined");
    expect(await memberRole("ts-open", "carol")).toBe("editor");
    const asked = await join("ts-closed");
    expect(asked.body.status).toBe("requested");
    expect(await memberRole("ts-closed", "carol")).toBeNull();
    const notes = await rows<{ user_id: string; kind: string }>(
      env,
      "SELECT user_id, kind FROM notifications WHERE kind = 'access_request'",
    );
    expect(notes).toEqual([{ user_id: "alice", kind: "access_request" }]);
  });

  it("hides private teamspaces and refuses guests", async () => {
    signIn("carol");
    expect((await join("ts-private")).status).toBe(404);
    signIn("gus");
    expect((await join("ts-open")).status).toBeGreaterThanOrEqual(403);
    expect(await memberRole("ts-open", "gus")).toBeNull();
    signIn("adam");
    expect((await join("ts-private")).body.status).toBe("joined");
  });
});

describe("inviting", () => {
  it("lets editors add people only when the teamspace allows it, never as owners", async () => {
    expect((await put("ts-open", "carol", "editor")).status).toBe(403);
    signIn("alice");
    expect((await patch("ts-open", { settings: { invite: "members" } })).status).toBe(200);
    signIn("bob");
    expect((await put("ts-open", "carol", "owner")).status).toBe(403);
    expect((await put("ts-open", "carol", "viewer")).status).toBe(200);
    expect(await memberRole("ts-open", "carol")).toBe("viewer");
    expect((await put("ts-open", "carol", "editor")).status).toBe(403);
    const invite = await rows(
      env,
      "SELECT user_id FROM notifications WHERE kind = 'teamspace_invite'",
    );
    expect(invite).toEqual([{ user_id: "carol" }]);
  });

  it("keeps a teamspace from losing its last owner", async () => {
    signIn("alice");
    expect((await put("ts-open", "alice", "editor")).status).toBe(400);
    const leave = await call(memberRoute.DELETE, {
      method: "DELETE",
      params: { teamspaceId: "ts-open", userId: "alice" },
    });
    expect(leave.status).toBe(400);
    expect(await memberRole("ts-open", "alice")).toBe("owner");
    signIn("adam");
    expect((await put("ts-open", "alice", "editor")).status).toBe(200);
  });
});

describe("teamspace settings", () => {
  it("only owners and admins change settings, and pages must belong to the teamspace", async () => {
    expect((await patch("ts-open", { settings: { color: "blue" } })).status).toBe(403);
    signIn("alice");
    const res = await patch("ts-open", {
      settings: {
        color: "blue",
        sort: "alphabetical",
        landingPageId: "other-page",
        pinnedPageIds: ["team-page", "other-page"],
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.teamspace.settings).toMatchObject({
      color: "blue",
      sort: "alphabetical",
      landingPageId: null,
      pinnedPageIds: ["team-page"],
    });
    const again = await patch("ts-open", { settings: { showNested: false } });
    expect(again.body.teamspace.settings).toMatchObject({ color: "blue", showNested: false });
  });

  it("lists archived teamspaces for admins only", async () => {
    signIn("alice");
    await patch("ts-closed", { archived: true });
    const archived = (path: string) => call(teamspacesRoute.GET, { path });
    expect((await archived("/?archived=1")).status).toBe(403);
    signIn("adam");
    const res = await archived("/?archived=1");
    expect(res.body.teamspaces.map((t: { id: string }) => t.id)).toEqual(["ts-closed"]);
  });

  it("carries teamspace metadata in the sidebar tree", async () => {
    signIn("bob");
    const tree = await sidebarTree(await requireWorkspaceContext());
    const open = tree.teamspaces.find((t) => t.id === "ts-open")!;
    expect(open).toMatchObject({
      memberCount: 2,
      role: "editor",
      canManage: false,
      sort: "manual",
    });
    expect(tree.teamspaces.some((t) => t.id === "ts-private")).toBe(false);
    expect(tree.prefs?.presets[0]?.id).toBe("home");
  });
});

describe("sidebar prefs", () => {
  it("stores normalised prefs per user", async () => {
    const saved = await call(prefsRoute.PATCH, {
      method: "PATCH",
      body: { sidebar: { density: "compact", recentsLimit: 50, junk: true } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.sidebar.density).toBe("compact");
    expect(saved.body.sidebar.recentsLimit).toBe(10);
    expect(saved.body.sidebar.junk).toBeUndefined();
    expect((await call(prefsRoute.GET)).body.sidebar.density).toBe("compact");
    signIn("carol");
    expect((await call(prefsRoute.GET)).body.sidebar.density).toBe("comfortable");
    signIn(null);
    expect((await call(prefsRoute.GET)).status).toBe(401);
  });
});
