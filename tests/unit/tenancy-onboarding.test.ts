import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolvePagePermission } = await import("@/server/permissions");
const { hashToken } = await import("@/server/auth/session");
const { acceptInvite } = await import("@/server/tenancy/invites");
const { managedGuildsKey } = await import("@/server/tenancy/sync");
const { localClear } = await import("@/server/cache/local");
const { GET: listRequests, POST: createRequest } = await import(
  "@app/api/onboarding/requests/route"
);
const { POST: withdrawRequest } = await import("@app/api/onboarding/requests/[id]/withdraw/route");
const { GET: listInvites, POST: createInvite } = await import(
  "@app/api/pages/[pageId]/invites/route"
);
const { DELETE: revokeInvite } = await import("@app/api/pages/[pageId]/invites/[inviteId]/route");
const { DELETE: deleteMember } = await import("@app/api/members/[userId]/route");
const { POST: leaveWorkspace } = await import("@app/api/me/memberships/[workspaceId]/leave/route");
const {
  GET: getWebhook,
  PUT: putWebhook,
  DELETE: deleteWebhook,
} = await import("@app/api/workspace/webhook/route");
const { POST: testWebhook } = await import("@app/api/workspace/webhook/test/route");

let env: TestEnv;
let botGuilds: Set<string>;
let fetchCalls: { url: string; body: any }[];

const HOOK = `https://discord.com/api/webhooks/123456789/${"a".repeat(30)}wxyz`;
const guild = (id: string, relation: "owner" | "manager" = "owner") => ({
  id,
  name: `Guild ${id}`,
  icon: null,
  relation,
});

const setManaged = (userId: string, guilds: ReturnType<typeof guild>[]) =>
  env.SESSIONS.put(managedGuildsKey(userId), JSON.stringify(guilds));

const sessionUser = (id: string) => ({ id, discordId: `d-${id}` }) as any;
const sql = <T = any>(q: string, p: unknown[] = []) => rows<T>(env, q, p);

const newInvite = async (
  pageId: string,
  body: Record<string, unknown> = { role: "view" },
  as = "ann",
) => {
  signIn(as);
  const res = await call(createInvite, {
    path: `/api/pages/${pageId}/invites`,
    body,
    params: { pageId },
  });
  const token = typeof res.body?.link === "string" ? res.body.link.split("/invite/")[1] : "";
  return { ...res, token };
};

beforeEach(async () => {
  env = installTestEnv();
  (env as any).MULTI_TENANCY = "on";
  (env as any).DISCORD_BOT_TOKEN = "bot-token";
  botGuilds = new Set(["11111", "22222", "33333", "44444", "55555"]);
  fetchCalls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      fetchCalls.push({ url, body: init?.body ? safeJson(init.body) : null });
      const match = /\/guilds\/(\d+)$/.exec(url);
      if (match) {
        return botGuilds.has(match[1]!)
          ? Response.json({ id: match[1], name: "G", icon: null, owner_id: "1" })
          : new Response("{}", { status: 404 });
      }
      if (url.endsWith("/users/@me/channels")) return Response.json({ id: "chan-1" });
      return new Response(null, { status: 204 });
    }),
  );
  await seedUser(env, "ann", "owner");
  await seedUser(env, "amy", "admin");
  await seedUser(env, "abe", "member");
  await seedUser(env, "guy", "member", { workspaceId: null });
  await seedUser(env, "gus", "member", { workspaceId: null });
  await seedTeamspace(env, "ts", { access: "open" });
  await seedPage(env, "p1", { teamspaceId: "ts", createdBy: "ann" });
  await seedPage(env, "p2", { teamspaceId: "ts", createdBy: "ann" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function safeJson(value: unknown) {
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

const request = (body: Record<string, unknown>) =>
  call(createRequest, {
    path: "/api/onboarding/requests",
    body: { guildId: "11111", name: "Team", slug: "team-one", ...body },
  });

describe("workspace requests", () => {
  beforeEach(async () => {
    await setManaged("ann", [
      guild("11111"),
      guild("22222", "manager"),
      guild("33333"),
      guild("44444"),
    ]);
    signIn("ann");
  });

  it("is closed while the flag is off", async () => {
    (env as any).MULTI_TENANCY = "off";
    expect((await request({})).status).toBe(403);
    expect(await sql("SELECT * FROM workspace_requests")).toHaveLength(0);
  });

  it("only accepts servers the person owns or manages", async () => {
    expect((await request({ guildId: "99999" })).status).toBe(403);
    await env.SESSIONS.delete(managedGuildsKey("ann"));
    expect((await request({})).status).toBe(400);
  });

  it("needs the bot in the server", async () => {
    botGuilds.delete("11111");
    const res = await request({});
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/bot/i);
    botGuilds.add("11111");
    localClear();
    signIn("ann");
    expect((await request({})).status).toBe(201);
  });

  it("takes requests without a Discord server, even from accounts that never used Discord", async () => {
    signIn("gus");
    const created = await request({ guildId: null, name: "Book Club", slug: "book-club" });
    expect(created.status).toBe(201);
    expect(created.body.request).toMatchObject({
      discordGuildId: null,
      guildName: null,
      requesterRelation: null,
      requestedSlug: "book-club",
      status: "pending",
    });
    signIn("guy");
    expect((await request({ guildId: undefined, slug: "chess-club" })).status).toBe(201);
    expect((await request({ guildId: null, slug: "book-club" })).status).toBe(409);
    expect((await request({ guildId: null, slug: "join" })).status).toBe(400);
  });

  it("caps pending server-less requests per person", async () => {
    signIn("gus");
    for (const slug of ["one-club", "two-club", "three-club"])
      expect((await request({ guildId: null, slug })).status).toBe(201);
    expect((await request({ guildId: null, slug: "four-club" })).status).toBe(400);
  });

  it("creates, lists and withdraws a request", async () => {
    const created = await request({ message: "hello" });
    expect(created.status).toBe(201);
    expect(created.body.request).toMatchObject({
      discordGuildId: "11111",
      requesterRelation: "owner",
      status: "pending",
      requestedSlug: "team-one",
    });
    const listed = await call(listRequests, { path: "/api/onboarding/requests" });
    expect(listed.body.requests).toHaveLength(1);

    signIn("abe");
    expect(
      (
        await call(withdrawRequest, {
          method: "POST",
          params: { id: created.body.request.id },
        })
      ).status,
    ).toBe(404);
    signIn("ann");
    const done = await call(withdrawRequest, {
      method: "POST",
      params: { id: created.body.request.id },
    });
    expect(done.status).toBe(200);
    expect((await sql("SELECT status FROM workspace_requests"))[0]?.status).toBe("withdrawn");
    expect((await request({ slug: "team-two" })).status).toBe(201);
  });

  it("allows one pending request per server", async () => {
    expect((await request({})).status).toBe(201);
    await setManaged("amy", [guild("11111", "manager")]);
    signIn("amy");
    const dup = await request({ slug: "another" });
    expect(dup.status).toBe(409);
  });

  it("refuses servers that already have a workspace", async () => {
    await seedWorkspace(env, "ws-taken", { slug: "taken", guildId: "11111" });
    expect((await request({})).status).toBe(409);
  });

  it("refuses taken and reserved slugs", async () => {
    expect((await request({ slug: "easel" })).status).toBe(409);
    expect((await request({ slug: "admin" })).status).toBe(400);
    expect((await request({ slug: "ab" })).status).toBe(400);
    expect((await request({ slug: "Has Space" })).status).toBe(400);
    expect((await request({ slug: "sluggy" })).status).toBe(201);
    await setManaged("amy", [guild("22222")]);
    signIn("amy");
    expect((await request({ guildId: "22222", slug: "sluggy" })).status).toBe(409);
  });

  it("caps pending requests at three per person", async () => {
    expect((await request({ guildId: "11111", slug: "one-one" })).status).toBe(201);
    expect((await request({ guildId: "22222", slug: "two-two" })).status).toBe(201);
    expect((await request({ guildId: "33333", slug: "three-three" })).status).toBe(201);
    const fourth = await request({ guildId: "44444", slug: "four-four" });
    expect(fourth.status).toBe(400);
    expect(await sql("SELECT id FROM workspace_requests")).toHaveLength(3);
  });
});

describe("guest invites", () => {
  it("creates an invite for people with full access and stores only a hash", async () => {
    const res = await newInvite("p1", { role: "edit", maxUses: 3, expiresInDays: 2 });
    expect(res.status).toBe(201);
    expect(res.body.link).toMatch(/^http:\/\/localhost\/invite\/[A-Za-z0-9_-]{43}$/);
    const stored = await sql("SELECT * FROM workspace_invites");
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      workspace_id: DEFAULT_WORKSPACE,
      page_id: "p1",
      role: "edit",
      max_uses: 3,
      token_hash: await hashToken(res.token),
    });
    expect(JSON.stringify(stored)).not.toContain(res.token);

    const listed = await call(listInvites, { path: "/x", params: { pageId: "p1" } });
    expect(listed.body.invites).toHaveLength(1);
    expect(JSON.stringify(listed.body)).not.toContain(res.token);
  });

  it("is refused for members without full access, guests and outsiders", async () => {
    expect((await newInvite("p1", { role: "view" }, "abe")).status).toBe(403);
    expect((await newInvite("p1", { role: "view" }, "guy")).status).toBe(404);
    const { token } = await newInvite("p1");
    await acceptInvite(sessionUser("guy"), token);
    expect((await newInvite("p1", { role: "view" }, "guy")).status).toBe(403);
    expect((await newInvite("p1", { role: "bogus" })).status).toBe(400);
    expect((await newInvite("p1", { role: "view", maxUses: 51 })).status).toBe(400);
    expect((await newInvite("p1", { role: "view", expiresInDays: 31 })).status).toBe(400);
  });

  it("enforces the daily invite limit", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET guest_invites_per_day = 2").run();
    localClear();
    expect((await newInvite("p1")).status).toBe(201);
    expect((await newInvite("p1")).status).toBe(201);
    expect((await newInvite("p1")).status).toBe(429);
  });

  it("revokes an invite", async () => {
    const { token, body } = await newInvite("p1");
    const id = body.invite.id;
    signIn("ann");
    expect(
      (
        await call(revokeInvite, {
          method: "DELETE",
          params: { pageId: "p1", inviteId: id },
        })
      ).status,
    ).toBe(200);
    expect(await acceptInvite(sessionUser("guy"), token)).toEqual({ ok: false, reason: "revoked" });
    expect(
      (await call(listInvites, { path: "/x", params: { pageId: "p1" } })).body.invites,
    ).toHaveLength(0);
    expect(
      (
        await call(revokeInvite, {
          method: "DELETE",
          params: { pageId: "p1", inviteId: id },
        })
      ).status,
    ).toBe(404);
  });

  it("turns an accepted invite into a guest membership and a share on that page only", async () => {
    const { token } = await newInvite("p1", { role: "comment" });
    expect(await acceptInvite(sessionUser("guy"), token)).toEqual({ ok: true, pageId: "p1" });
    const member = (await sql("SELECT * FROM workspace_members WHERE user_id = 'guy'"))[0];
    expect(member).toMatchObject({
      workspace_id: DEFAULT_WORKSPACE,
      role: "guest",
      role_source: "invite",
      source: "invite",
      status: "active",
      invited_by: "ann",
    });
    expect(
      await sql("SELECT role FROM page_shares WHERE subject_id = 'guy' AND page_id = 'p1'"),
    ).toEqual([{ role: "comment" }]);
    const invite = (await sql("SELECT * FROM workspace_invites"))[0];
    expect(invite).toMatchObject({ uses: 1, last_used_by: "guy" });

    expect(await resolvePagePermission(sessionUser("guy"), "p1")).toBe("comment");
    expect(await resolvePagePermission(sessionUser("guy"), "p2")).toBe("none");
  });

  it("never gives a guest more than edit", async () => {
    const { token } = await newInvite("p1", { role: "edit" });
    await acceptInvite(sessionUser("guy"), token);
    await env.DB.prepare(
      "UPDATE page_shares SET role = 'full' WHERE subject_id = 'guy' AND page_id = 'p1'",
    ).run();
    localClear();
    expect(await resolvePagePermission(sessionUser("guy"), "p1")).toBe("edit");
  });

  it("raises an existing share but never lowers it", async () => {
    const view = await newInvite("p1", { role: "view", maxUses: 5 });
    const edit = await newInvite("p1", { role: "edit", maxUses: 5 });
    await acceptInvite(sessionUser("guy"), view.token);
    await acceptInvite(sessionUser("guy"), edit.token);
    await acceptInvite(sessionUser("guy"), view.token);
    expect(await sql("SELECT role FROM page_shares WHERE subject_id = 'guy'")).toEqual([
      { role: "edit" },
    ]);
  });

  it("keeps existing members as they are", async () => {
    const { token } = await newInvite("p1", { role: "view" });
    expect(await acceptInvite(sessionUser("abe"), token)).toEqual({ ok: true, pageId: "p1" });
    expect(
      (
        await sql("SELECT role, source, role_source FROM workspace_members WHERE user_id = 'abe'")
      )[0],
    ).toMatchObject({ role: "member", source: "discord" });
    expect(await sql("SELECT * FROM page_shares WHERE subject_id = 'abe'")).toHaveLength(0);
    expect(await resolvePagePermission(sessionUser("abe"), "p1")).toBe("edit");

    await seedPage(env, "p-private", { createdBy: "ann" });
    const closed = await newInvite("p-private", { role: "view" });
    expect(await acceptInvite(sessionUser("abe"), closed.token)).toEqual({
      ok: true,
      pageId: "p-private",
    });
    expect(await resolvePagePermission(sessionUser("abe"), "p-private")).toBe("view");
    expect((await sql("SELECT role FROM workspace_members WHERE user_id = 'abe'"))[0]?.role).toBe(
      "member",
    );
  });

  it("only works for the targeted Discord account", async () => {
    const { token } = await newInvite("p1", { role: "view", targetDiscordId: "77777" });
    expect(await acceptInvite(sessionUser("guy"), token)).toEqual({
      ok: false,
      reason: "wrong_account",
    });
    expect(await sql("SELECT * FROM workspace_members WHERE user_id = 'guy'")).toHaveLength(0);
    expect(await sql("SELECT uses FROM workspace_invites")).toEqual([{ uses: 0 }]);
    expect(await acceptInvite({ id: "guy", discordId: "77777" } as any, token)).toEqual({
      ok: true,
      pageId: "p1",
    });
  });

  it("sends the targeted person a message without the page title", async () => {
    await env.DB.prepare("UPDATE pages SET title = 'Secret plans' WHERE id = 'p1'").run();
    const res = await newInvite("p1", { role: "view", targetDiscordId: "77777" });
    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(fetchCalls.some((c) => c.url.endsWith("/messages"))).toBe(true));
    const dm = fetchCalls.find((c) => c.url.endsWith("/messages"));
    expect(dm?.body.content).toContain("ann");
    expect(dm?.body.content).not.toContain("Secret plans");
  });

  it("refuses expired, used-up and unknown invites", async () => {
    const expired = await newInvite("p1");
    await env.DB.prepare(
      "UPDATE workspace_invites SET expires_at = '2020-01-01T00:00:00.000Z'",
    ).run();
    expect(await acceptInvite(sessionUser("guy"), expired.token)).toEqual({
      ok: false,
      reason: "expired",
    });

    const single = await newInvite("p2", { role: "view", maxUses: 1 });
    expect(await acceptInvite(sessionUser("guy"), single.token)).toEqual({
      ok: true,
      pageId: "p2",
    });
    expect(await acceptInvite(sessionUser("gus"), single.token)).toEqual({
      ok: false,
      reason: "used",
    });
    expect(await sql("SELECT * FROM workspace_members WHERE user_id = 'gus'")).toHaveLength(0);
    expect(await acceptInvite(sessionUser("gus"), "x".repeat(43))).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("refuses invites into paused workspaces", async () => {
    const { token } = await newInvite("p1");
    await env.DB.prepare("UPDATE workspace SET status = 'suspended'").run();
    localClear();
    expect(await acceptInvite(sessionUser("guy"), token)).toEqual({ ok: false, reason: "paused" });
  });

  it("enforces the guest limit without burning the invite", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET max_guests = 1").run();
    localClear();
    const { token } = await newInvite("p1", { role: "view", maxUses: 5 });
    expect((await acceptInvite(sessionUser("guy"), token)).ok).toBe(true);
    expect(await acceptInvite(sessionUser("gus"), token)).toEqual({
      ok: false,
      reason: "workspace_full",
    });
    expect(await sql("SELECT * FROM workspace_members WHERE user_id = 'gus'")).toHaveLength(0);
    expect(await sql("SELECT * FROM page_shares WHERE subject_id = 'gus'")).toHaveLength(0);
    expect(await sql("SELECT uses FROM workspace_invites")).toEqual([{ uses: 1 }]);
  });

  it("does not bring back someone an admin removed", async () => {
    const { token } = await newInvite("p1", { role: "view", maxUses: 5 });
    await acceptInvite(sessionUser("guy"), token);
    signIn("ann");
    await call(deleteMember, { method: "DELETE", params: { userId: "guy" } });
    expect(await acceptInvite(sessionUser("guy"), token)).toEqual({
      ok: false,
      reason: "membership_inactive",
    });
  });
});

describe("removing guests and leaving", () => {
  it("drops the guest's shares in the same step", async () => {
    const first = await newInvite("p1", { role: "edit" });
    const second = await newInvite("p2", { role: "view" });
    await acceptInvite(sessionUser("guy"), first.token);
    await acceptInvite(sessionUser("guy"), second.token);
    expect(await resolvePagePermission(sessionUser("guy"), "p1")).toBe("edit");

    signIn("abe");
    expect((await call(deleteMember, { method: "DELETE", params: { userId: "guy" } })).status).toBe(
      403,
    );

    signIn("amy");
    const res = await call(deleteMember, {
      method: "DELETE",
      path: "/api/members/guy?guest=1",
      params: { userId: "guy" },
    });
    expect(res.status).toBe(200);
    expect(
      (await sql("SELECT status, status_reason FROM workspace_members WHERE user_id = 'guy'"))[0],
    ).toEqual({ status: "removed", status_reason: "removed_by_admin" });
    expect(await sql("SELECT * FROM page_shares WHERE subject_id = 'guy'")).toHaveLength(0);
    expect(await resolvePagePermission(sessionUser("guy"), "p1")).toBe("none");
  });

  it("refuses the guest flag for real members", async () => {
    signIn("ann");
    const res = await call(deleteMember, {
      method: "DELETE",
      path: "/api/members/abe?guest=1",
      params: { userId: "abe" },
    });
    expect(res.status).toBe(400);
    expect(
      (await sql("SELECT status FROM workspace_members WHERE user_id = 'abe'"))[0]?.status,
    ).toBe("active");
  });

  it("lets a member leave, but not an owner", async () => {
    signIn("abe");
    const left = await call(leaveWorkspace, {
      method: "POST",
      params: { workspaceId: DEFAULT_WORKSPACE },
    });
    expect(left.status).toBe(200);
    expect(
      (await sql("SELECT status, status_reason FROM workspace_members WHERE user_id = 'abe'"))[0],
    ).toEqual({ status: "removed", status_reason: "left_workspace" });
    expect(await resolvePagePermission(sessionUser("abe"), "p1")).toBe("none");
    expect(
      (await call(leaveWorkspace, { method: "POST", params: { workspaceId: DEFAULT_WORKSPACE } }))
        .status,
    ).toBe(404);

    signIn("ann");
    const owner = await call(leaveWorkspace, {
      method: "POST",
      params: { workspaceId: DEFAULT_WORKSPACE },
    });
    expect(owner.status).toBe(400);
    expect(
      (await sql("SELECT status FROM workspace_members WHERE user_id = 'ann'"))[0]?.status,
    ).toBe("active");
  });

  it("removes a leaving guest's shares", async () => {
    const { token } = await newInvite("p1", { role: "view", maxUses: 5 });
    await acceptInvite(sessionUser("guy"), token);
    signIn("guy");
    expect(
      (await call(leaveWorkspace, { method: "POST", params: { workspaceId: DEFAULT_WORKSPACE } }))
        .status,
    ).toBe(200);
    expect(await sql("SELECT * FROM page_shares WHERE subject_id = 'guy'")).toHaveLength(0);
    expect(await acceptInvite(sessionUser("guy"), token)).toMatchObject({ ok: true });
  });

  it("does not let someone leave a workspace they are not in", async () => {
    await seedWorkspace(env, "ws-b", { slug: "bravo" });
    await seedMembership(env, "ws-b", "amy", "member");
    signIn("abe");
    expect(
      (await call(leaveWorkspace, { method: "POST", params: { workspaceId: "ws-b" } })).status,
    ).toBe(404);
    expect(
      (
        await sql(
          "SELECT status FROM workspace_members WHERE user_id = 'amy' AND workspace_id = 'ws-b'",
        )
      )[0]?.status,
    ).toBe("active");
  });
});

describe("discord webhook", () => {
  const put = (url: string) => call(putWebhook, { method: "PUT", body: { url } });

  it("validates the address", async () => {
    signIn("ann");
    for (const bad of [
      "http://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz",
      "https://evil.example/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com.evil.example/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com/api/webhooks/abc/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz?x=1",
      "not a url",
    ])
      expect((await put(bad)).status).toBe(400);
    expect(
      (await sql("SELECT discord_webhook_url FROM workspace WHERE id = ?", [DEFAULT_WORKSPACE]))[0]
        ?.discord_webhook_url,
    ).toBeNull();
  });

  it("stores the address and never returns it", async () => {
    signIn("ann");
    const saved = await put(HOOK);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ configured: true, hint: "…/wxyz" });
    expect(JSON.stringify(saved.body)).not.toContain("webhooks");
    expect(
      (await sql("SELECT discord_webhook_url FROM workspace WHERE id = ?", [DEFAULT_WORKSPACE]))[0]
        ?.discord_webhook_url,
    ).toBe(HOOK);

    const read = await call(getWebhook, {});
    expect(read.body).toMatchObject({ configured: true, hint: "…/wxyz" });
    expect(JSON.stringify(read.body)).not.toContain(HOOK);

    const tested = await call(testWebhook, { method: "POST" });
    expect(tested.body.ok).toBe(true);
    expect(fetchCalls.at(-1)?.url).toBe(HOOK);

    const cleared = await call(deleteWebhook, { method: "DELETE" });
    expect(cleared.body).toEqual({ configured: false });
    expect(
      (await sql("SELECT discord_webhook_url FROM workspace WHERE id = ?", [DEFAULT_WORKSPACE]))[0]
        ?.discord_webhook_url,
    ).toBeNull();
    expect((await call(testWebhook, { method: "POST" })).status).toBe(400);
  });

  it("is admin only and scoped to the current workspace", async () => {
    signIn("abe");
    expect((await put(HOOK)).status).toBe(403);
    expect((await call(getWebhook, {})).status).toBe(403);
    expect((await call(deleteWebhook, { method: "DELETE" })).status).toBe(403);

    await seedWorkspace(env, "ws-b", { slug: "bravo" });
    await seedUser(env, "bea", "owner", { workspaceId: "ws-b" });
    signIn("ann");
    await put(HOOK);
    localClear();
    signIn("bea");
    const read = await call(getWebhook, {});
    expect(read.body.configured).toBe(false);
  });
});
