import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  seedMembership,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const linksRoute = await import("@app/api/workspace/join-links/route");
const linkRoute = await import("@app/api/workspace/join-links/[linkId]/route");
const joinRoute = await import("@app/api/join/[token]/route");
const discordRoute = await import("@app/api/workspace/discord/route");
const membersRoute = await import("@app/api/members/route");
const { POST: signUp } = await import("@app/auth/join/route");
const { POST: signInWithPassword } = await import("@app/auth/password/route");
const { setPassword } = await import("@/server/auth/password");
const { hasDiscordAccount } = await import("@/server/auth/discord");
const { applyDiscordMemberships } = await import("@/server/tenancy/membership");
const { getWorkspaceById } = await import("@/server/tenancy/workspaces");
const headers = await import("./support/next-headers");

let env: TestEnv;
const PASSWORD = "correct horse battery";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

async function createLink(body: Record<string, unknown> = {}) {
  signIn("owner");
  const res = await call(linksRoute.POST as any, { method: "POST", body });
  expect(res.status).toBe(201);
  return { id: res.body.link.id as string, token: res.body.link.path.split("/").pop() as string };
}

const membership = (userId: string, workspaceId = DEFAULT_WORKSPACE) =>
  env.DB.prepare("SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?")
    .bind(workspaceId, userId)
    .first<any>();

const linkRow = (id: string) =>
  env.DB.prepare("SELECT * FROM workspace_join_links WHERE id = ?").bind(id).first<any>();

const userByLogin = (login: string) =>
  env.DB.prepare(
    "SELECT u.* FROM users u JOIN user_credentials c ON c.user_id = u.id WHERE c.login = ?",
  )
    .bind(login)
    .first<any>();

let visitor = 0;

async function signUpWith(token: string, fields: Partial<Record<string, string>> = {}) {
  signIn(null);
  headers.setRequestHeaders({ "cf-connecting-ip": `203.0.113.${++visitor % 250}` });
  return call(signUp as any, {
    form: form({ token, name: "Grace Hopper", login: "grace", password: PASSWORD, ...fields }),
  });
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "owner", "owner");
  await seedUser(env, "admin", "admin");
  await seedUser(env, "ada", "member");
  await seedUser(env, "outsider", "member", { workspaceId: null });
});

describe("managing invite links", () => {
  it("lets admins create, list and turn off links", async () => {
    const { id } = await createLink({ expiresInDays: 7, maxUses: 5 });
    signIn("admin");
    const list = await call(linksRoute.GET as any);
    expect(list.body.links).toHaveLength(1);
    expect(list.body.links[0]).toMatchObject({ id, maxUses: 5, uses: 0 });
    expect(list.body.links[0].path).toMatch(/^\/join\/[A-Za-z0-9_-]{20,80}$/);
    expect(list.body.discordLinked).toBe(false);

    const off = await call(linkRoute.DELETE as any, { method: "DELETE", params: { linkId: id } });
    expect(off.status).toBe(204);
    expect((await call(linksRoute.GET as any)).body.links).toHaveLength(0);
  });

  it("keeps members out", async () => {
    signIn("ada");
    expect((await call(linksRoute.POST as any, { method: "POST", body: {} })).status).toBe(403);
    expect((await call(linksRoute.GET as any)).status).toBe(403);
  });
});

describe("signing up with a link", () => {
  it("creates a password account, joins the workspace and starts a session", async () => {
    const { id, token } = await createLink();
    const res = await signUpWith(token);
    expect(res.status).toBe(303);
    expect(res.response.headers.get("location")).toBe("/w/easel");

    const user = await userByLogin("grace");
    expect(user.global_name).toBe("Grace Hopper");
    expect(user.discord_id).toBe(`local:${user.id}`);
    expect(await membership(user.id)).toMatchObject({
      role: "member",
      role_source: "manual",
      source: "link",
      status: "active",
      invited_by: "owner",
    });
    expect((await linkRow(id)).uses).toBe(1);
    const store = await headers.cookies();
    expect(store.get("easel_session")?.value).toBeTruthy();
    expect(store.get("easel_ws")?.value).toBe(DEFAULT_WORKSPACE);
  });

  it("lets the new account sign in with its password afterwards", async () => {
    const { token } = await createLink();
    await signUpWith(token);
    signIn(null);
    const res = await call(signInWithPassword as any, {
      form: form({ login: "grace", password: PASSWORD, redirect: "/w/easel" }),
    });
    expect(res.response.headers.get("location")).toBe("/w/easel");
  });

  it("sends problems back to the join page and leaves no account behind", async () => {
    const { token } = await createLink();
    await setPassword({ userId: "ada", login: "taken", password: PASSWORD });

    const taken = await signUpWith(token, { login: "taken" });
    expect(taken.response.headers.get("location")).toContain(`/join/${token}?error=taken`);
    const short = await signUpWith(token, { password: "short" });
    expect(short.response.headers.get("location")).toContain("error=password");
    const badLogin = await signUpWith(token, { login: "no spaces" });
    expect(badLogin.response.headers.get("location")).toContain("error=login");
    expect(badLogin.response.headers.get("location")).not.toContain(PASSWORD);
    const noName = await signUpWith(token, { name: "   " });
    expect(noName.response.headers.get("location")).toContain("error=name");

    const users = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<any>();
    expect(users.n).toBe(4);
  });

  it("stops at the use limit and cleans up the extra account", async () => {
    const { token } = await createLink({ maxUses: 1 });
    expect((await signUpWith(token)).response.headers.get("location")).toBe("/w/easel");
    const second = await signUpWith(token, { login: "second" });
    expect(second.response.headers.get("location")).toContain("error=used");
    expect(await userByLogin("second")).toBeNull();
  });

  it("refuses when the workspace has no member seats left", async () => {
    const { token } = await createLink();
    await env.DB.prepare(
      `INSERT INTO workspace_quotas (workspace_id, storage_bytes, per_file_bytes, max_pages, max_members, max_guests, guest_invites_per_day, exports_per_day, api_tokens_per_user, created_at, updated_at)
       VALUES (?, 1000000, 1000, 100, 3, 10, 10, 10, 10, '2026-01-01', '2026-01-01')
       ON CONFLICT (workspace_id) DO UPDATE SET max_members = 3`,
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const res = await signUpWith(token);
    expect(res.response.headers.get("location")).toContain("error=workspace_full");
    expect(await userByLogin("grace")).toBeNull();
  });

  it("rejects turned-off, expired and malformed links", async () => {
    const { id, token } = await createLink();
    signIn("owner");
    await call(linkRoute.DELETE as any, { method: "DELETE", params: { linkId: id } });
    expect((await signUpWith(token)).response.headers.get("location")).toContain("error=revoked");

    const expiring = await createLink({ expiresInDays: 1 });
    await env.DB.prepare("UPDATE workspace_join_links SET expires_at = '2000-01-01' WHERE id = ?")
      .bind(expiring.id)
      .run();
    expect((await signUpWith(expiring.token)).response.headers.get("location")).toContain(
      "error=expired",
    );

    expect((await signUpWith("not a token")).response.headers.get("location")).toBe("/login");
  });

  it("refuses a cross-site form post", async () => {
    const { token } = await createLink();
    const request = new Request("http://localhost/auth/join", {
      method: "POST",
      body: form({ token, name: "Mallory", login: "mallory", password: PASSWORD }),
      headers: { origin: "https://evil.test" },
    });
    expect((await signUp(request)).status).toBe(403);
  });
});

describe("joining while signed in", () => {
  it("adds an existing account once, without spending more uses", async () => {
    const { id, token } = await createLink();
    signIn("outsider");
    const res = await call(joinRoute.POST as any, { method: "POST", params: { token } });
    expect(res.status).toBe(200);
    expect(res.body.slug).toBe("easel");
    expect(await membership("outsider")).toMatchObject({ role: "member", source: "link" });

    signIn("outsider");
    await call(joinRoute.POST as any, { method: "POST", params: { token } });
    expect((await linkRow(id)).uses).toBe(1);
  });

  it("promotes a guest to member", async () => {
    await seedUser(env, "guesty", "guest");
    const { token } = await createLink();
    signIn("guesty");
    expect((await call(joinRoute.POST as any, { method: "POST", params: { token } })).status).toBe(
      200,
    );
    expect(await membership("guesty")).toMatchObject({ role: "member", source: "link" });
  });

  it("does not undo an admin removal", async () => {
    await seedMembership(env, DEFAULT_WORKSPACE, "outsider", "member", "removed");
    await env.DB.prepare(
      "UPDATE workspace_members SET status_reason = 'removed_by_admin' WHERE user_id = 'outsider'",
    ).run();
    const { token } = await createLink();
    signIn("outsider");
    const res = await call(joinRoute.POST as any, { method: "POST", params: { token } });
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe("membership_inactive");
  });

  it("lets a password user with no workspace sign in on the way to a link", async () => {
    const { token } = await createLink();
    await setPassword({ userId: "outsider", login: "outsider", password: PASSWORD });
    signIn(null);
    const res = await call(signInWithPassword as any, {
      form: form({ login: "outsider", password: PASSWORD, redirect: `/join/${token}` }),
    });
    expect(res.response.headers.get("location")).toBe(`/join/${token}`);
  });
});

describe("sign-up rate limit", () => {
  it("caps sign-ups from one network", async () => {
    const { token } = await createLink();
    signIn(null);
    headers.setRequestHeaders({ "cf-connecting-ip": "198.51.100.7" });
    let last: Awaited<ReturnType<typeof call>> | null = null;
    for (let i = 0; i < 11; i++)
      last = await call(signUp as any, {
        form: form({ token, name: "Spam", login: `spam${i}`, password: "short" }),
      });
    expect(last?.response.headers.get("location")).toContain("error=rate");
  });
});

describe("Discord stays optional", () => {
  it("leaves link members alone when Discord roles sync", async () => {
    const { token } = await createLink();
    signIn("outsider");
    await call(joinRoute.POST as any, { method: "POST", params: { token } });
    const ws = await getWorkspaceById(DEFAULT_WORKSPACE);
    await applyDiscordMemberships(ws!, [
      {
        userId: "outsider",
        derived: { role: "member", source: "mapping", denied: true } as any,
        discordRoles: ["123"],
        nick: null,
      },
    ]);
    expect(await membership("outsider")).toMatchObject({
      status: "active",
      role: "member",
      source: "link",
    });
  });

  it("lets owners disconnect the server while everyone keeps access", async () => {
    await seedWorkspace(env, "ws-guild", { slug: "guild", guildId: "999" });
    await seedMembership(env, "ws-guild", "owner", "owner");
    await seedMembership(env, "ws-guild", "admin", "admin");
    await seedMembership(env, "ws-guild", "ada", "member");

    signIn("admin");
    headers.setRequestHeaders({ "x-easel-test-user": "admin", "x-easel-workspace": "ws-guild" });
    expect((await call(discordRoute.DELETE as any, { method: "DELETE" })).status).toBe(403);

    headers.setRequestHeaders({ "x-easel-test-user": "owner", "x-easel-workspace": "ws-guild" });
    expect((await call(discordRoute.DELETE as any, { method: "DELETE" })).status).toBe(204);
    const ws = await env.DB.prepare("SELECT discord_guild_id FROM workspace WHERE id = 'ws-guild'")
      .bind()
      .first<any>();
    expect(ws.discord_guild_id).toBeNull();
    expect(await membership("ada", "ws-guild")).toMatchObject({
      status: "active",
      role: "member",
      source: "link",
    });
    expect(await membership("owner", "ws-guild")).toMatchObject({ role: "owner", source: "link" });
  });

  it("never tries to DM accounts made without Discord", () => {
    expect(hasDiscordAccount("local:01JABCDEF")).toBe(false);
    expect(hasDiscordAccount("123456789012345678")).toBe(true);
    expect(hasDiscordAccount(null)).toBe(false);
  });

  it("lists members who joined without Discord as members, not guests", async () => {
    await seedMembership(env, DEFAULT_WORKSPACE, "outsider", "member");
    await env.DB.prepare(
      "UPDATE workspace_members SET source = 'invite' WHERE user_id = 'outsider'",
    ).run();
    signIn("admin");
    const res = await call(membersRoute.GET as any);
    const outsider = res.body.users.find((u: any) => u.id === "outsider");
    expect(outsider.guest).toBe(false);
  });
});
