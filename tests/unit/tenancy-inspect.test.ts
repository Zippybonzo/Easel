import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestCookies, setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createSession } = await import("@/server/auth/session");
const { getAuth } = await import("@/server/auth/current-user");
const { resolvePagePermission } = await import("@/server/permissions");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const { localClear } = await import("@/server/cache/local");
const { GET: getPage, PATCH: patchPage } = await import("@app/api/pages/[pageId]/route");

let env: TestEnv;
let adminSession: string;

async function startInspect(options: { expiresAt?: string; subject?: string; ws?: string } = {}) {
  await env.DB.prepare(
    "INSERT INTO admin_inspect_sessions (id, actor_user_id, actor_session_id, subject_user_id, workspace_id, reason, created_at, expires_at) VALUES ('insp', 'root', ?, ?, ?, 'support ticket 42', '2026', ?)",
  )
    .bind(
      adminSession,
      options.subject ?? "bob",
      options.ws ?? "ws-b",
      options.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
    )
    .run();
  setRequestHeaders({});
  setRequestCookies({ easel_session: adminSession, easel_inspect: "insp" });
  localClear();
}

beforeEach(async () => {
  env = installTestEnv();
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  await seedWorkspace(env, "ws-b");
  await seedUser(env, "root", "member", { workspaceId: null });
  await seedUser(env, "bob", "member", { workspaceId: "ws-b" });
  await seedUser(env, "bob2", "member");
  await env.DB.prepare(
    "INSERT INTO workspace_members (workspace_id, user_id, role, role_source, status, source, discord_roles_json, joined_at, created_at, updated_at) VALUES ('ws-default', 'bob', 'member', 'default', 'active', 'discord', '[]', '2026', '2026', '2026')",
  ).run();
  await seedTeamspace(env, "b-team", { workspaceId: "ws-b", access: "open" });
  await seedPage(env, "b-page", { teamspaceId: "b-team", workspaceId: "ws-b", createdBy: "bob" });
  await seedPage(env, "bob-private-a", { createdBy: "bob" });
  await seedShare(env, "b-page", "user", "bob", "full");
  adminSession = (await createSession("root", {})).id;
});

describe("inspect as a user", () => {
  it("shows the subject's view of the bound workspace, read-only", async () => {
    await startInspect();
    const auth = await getAuth();
    expect(auth?.user.id).toBe("bob");
    expect(auth?.user.inspect?.workspaceId).toBe("ws-b");
    expect(await resolvePagePermission(auth!.user, "b-page")).toBe("view");
    expect((await call(getPage, { params: { pageId: "b-page" } })).status).toBe(200);
  });

  it("refuses every write", async () => {
    await startInspect();
    const res = await call(patchPage, {
      method: "PATCH",
      params: { pageId: "b-page" },
      body: { title: "hijacked" },
    });
    expect(res.status).toBe(403);
  });

  it("stays inside the bound workspace even where the subject has access", async () => {
    await startInspect();
    const auth = await getAuth();
    expect(await resolvePagePermission(auth!.user, "bob-private-a")).toBe("none");
    setRequestHeaders({ "x-easel-workspace": "ws-default" });
    expect((await requireWorkspaceContext()).workspace.id).toBe("ws-b");
    await expect(requireWorkspaceContext({ workspaceId: "ws-default" })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("does not change what the subject sees in their own session", async () => {
    await startInspect();
    const auth = await getAuth();
    await resolvePagePermission(auth!.user, "b-page");
    expect(await resolvePagePermission({ id: "bob" } as any, "b-page")).toBe("full");
  });

  it("ends when it expires, when the admin loses the role, or from another session", async () => {
    await startInspect({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await getAuth())?.user.id).toBe("root");

    await env.DB.prepare("DELETE FROM admin_inspect_sessions").run();
    await startInspect();
    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "";
    localClear();
    expect((await getAuth())?.user.id).toBe("root");

    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
    const other = (await createSession("root", {})).id;
    setRequestCookies({ easel_session: other, easel_inspect: "insp" });
    localClear();
    expect((await getAuth())?.user.id).toBe("root");
  });
});

describe("API tokens", () => {
  it("only reach pages in the workspace they were created for", async () => {
    const { hashToken } = await import("@/server/auth/session");
    await env.DB.prepare(
      "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, workspace_id, created_at, updated_at) VALUES ('tok', 'bob', 't', ?, '[\"read\",\"write\"]', 'ws-default', '2026', '2026')",
    )
      .bind(await hashToken("secret-token"))
      .run();
    setRequestCookies({});
    setRequestHeaders({ authorization: "Bearer secret-token" });
    localClear();
    const auth = await getAuth();
    expect(auth?.user.tokenWorkspaceId).toBe("ws-default");
    expect(await resolvePagePermission(auth!.user, "bob-private-a")).toBe("full");
    expect(await resolvePagePermission(auth!.user, "b-page")).toBe("none");
    expect((await call(getPage, { params: { pageId: "b-page" } })).status).toBe(404);
    expect(await resolvePagePermission({ id: "bob" } as any, "b-page")).toBe("full");
  });

  it("don't reuse a level the same user's browser session cached for another workspace", async () => {
    const { hashToken } = await import("@/server/auth/session");
    await env.DB.prepare(
      "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, workspace_id, created_at, updated_at) VALUES ('tok', 'bob', 't', ?, '[\"read\"]', 'ws-default', '2026', '2026')",
    )
      .bind(await hashToken("secret-token"))
      .run();
    localClear();
    expect(await resolvePagePermission({ id: "bob" } as any, "b-page")).toBe("full");
    setRequestCookies({});
    setRequestHeaders({ authorization: "Bearer secret-token" });
    const auth = await getAuth();
    expect(await resolvePagePermission(auth!.user, "b-page")).toBe("none");
  });
});
