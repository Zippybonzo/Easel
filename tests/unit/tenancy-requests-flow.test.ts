import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { POST: createRequest } = await import("@app/api/onboarding/requests/route");
const { POST: withdraw } = await import("@app/api/onboarding/requests/[id]/withdraw/route");
const { GET: status } = await import("@app/api/onboarding/status/route");
const { GET: slugCheck } = await import("@app/api/onboarding/slug/route");
const { POST: readPlatform } = await import("@app/api/onboarding/notifications/read/route");
const approve = await import("@app/api/admin/requests/[id]/approve/route");
const reject = await import("@app/api/admin/requests/[id]/reject/route");
const adminRequests = await import("@app/api/admin/requests/route");
const settings = await import("@app/api/admin/settings/route");
const inbox = await import("@app/api/notifications/route");
const inboxRead = await import("@app/api/notifications/read/route");
const inboxUnread = await import("@app/api/notifications/unread/route");
const { listNotifications, unreadCount } = await import("@/server/db/queries/notifications");
const { managedGuildsKey } = await import("@/server/tenancy/sync");

let env: TestEnv;
const sql = <T = any>(q: string, p: unknown[] = []) => rows<T>(env, q, p);

beforeEach(async () => {
  env = installTestEnv();
  (env as any).MULTI_TENANCY = "on";
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  vi.unstubAllGlobals();
  await seedUser(env, "root", "owner"); // env admin, also in the default workspace
  await seedUser(env, "ada", "member", { workspaceId: null }); // granted admin, no workspace
  await env.DB.prepare(
    "INSERT INTO platform_admins (user_id, granted_by, granted_at) VALUES ('ada', 'root', '2026-01-01')",
  ).run();
  await seedUser(env, "old", "member", { workspaceId: null });
  await env.DB.prepare(
    "INSERT INTO platform_admins (user_id, granted_by, granted_at, revoked_at) VALUES ('old', 'root', '2026-01-01', '2026-01-02')",
  ).run();
  await seedUser(env, "newbie", "member", { workspaceId: null });
  await seedUser(env, "kit", "member");
});

const ask = async (as: string, body: Record<string, unknown> = {}) => {
  signIn(as);
  return call(createRequest, {
    path: "/api/onboarding/requests",
    body: { guildId: null, name: "Book Club", slug: "book-club", message: "for books", ...body },
  });
};

const notices = (userId: string) =>
  sql<{ id: string; kind: string; payload_json: string; read_at: string | null }>(
    "SELECT * FROM platform_notifications WHERE user_id = ? ORDER BY created_at, id",
    [userId],
  );

describe("asking for a workspace", () => {
  it("tells every current platform admin, in-app, with the request details", async () => {
    const res = await ask("newbie");
    expect(res.status).toBe(201);
    expect(res.body.workspace).toBeNull();
    const id = res.body.request.id;
    for (const admin of ["root", "ada"]) {
      const mine = await notices(admin);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.kind).toBe("workspace_request");
      expect(JSON.parse(mine[0]!.payload_json)).toMatchObject({
        requestId: id,
        name: "Book Club",
        slug: "book-club",
        message: "for books",
        requester: "newbie",
      });
    }
    expect(await notices("old")).toHaveLength(0);
    expect(await notices("newbie")).toHaveLength(0);
    expect(await notices("kit")).toHaveLength(0);
  });

  it("does not notify an admin about their own request", async () => {
    await ask("ada", { slug: "ada-club" });
    expect(await notices("ada")).toHaveLength(0);
    expect(await notices("root")).toHaveLength(1);
  });

  it("shows up in the admin's Inbox in any workspace, and as unread", async () => {
    await ask("newbie");
    signIn("root");
    const listed = await call(inbox.GET, { path: "/api/notifications" });
    expect(listed.status).toBe(200);
    const item = listed.body.notifications.find((n: any) => n.kind === "workspace_request");
    expect(item).toMatchObject({
      platform: true,
      actor_id: "newbie",
      workspace_request: { status: "pending", automatic: false },
    });
    expect(listed.body.unread).toBe(1);
    expect(await unreadCount("root", DEFAULT_WORKSPACE)).toBe(1);
  });

  it("checks addresses live", async () => {
    signIn("newbie");
    const check = async (slug: string) =>
      (await call(slugCheck, { path: `/api/onboarding/slug?slug=${encodeURIComponent(slug)}` }))
        .body;
    expect(await check("fresh-one")).toEqual({ available: true });
    expect(await check("easel")).toMatchObject({ available: false, reason: "taken" });
    expect(await check("admin")).toMatchObject({ available: false, reason: "reserved" });
    expect(await check("A b")).toMatchObject({ available: false, reason: "format" });
    await ask("kit", { slug: "fresh-one" });
    signIn("newbie");
    expect(await check("fresh-one")).toMatchObject({ available: false, reason: "pending" });
  });
});

describe("approving", () => {
  it("creates the workspace, tells the requester, and settles every admin's notice", async () => {
    const id = (await ask("newbie")).body.request.id;
    signIn("ada");
    const res = await call(approve.POST, { params: { id }, body: {} });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug: "book-club", name: "Book Club" });

    const requester = await notices("newbie");
    expect(requester).toHaveLength(1);
    expect(requester[0]!.kind).toBe("workspace_approved");
    expect(JSON.parse(requester[0]!.payload_json)).toMatchObject({
      requestId: id,
      workspaceId: res.body.workspaceId,
      slug: "book-club",
    });
    for (const admin of ["root", "ada"])
      expect((await notices(admin)).every((n) => n.read_at !== null)).toBe(true);

    // The requester has no workspace Inbox yet: /welcome polls the status instead.
    signIn("newbie");
    const st = await call(status, { path: "/api/onboarding/status" });
    expect(st.body.requests[0]).toMatchObject({
      status: "approved",
      workspace: { slug: "book-club", status: "active" },
    });
    expect(st.body.notifications).toHaveLength(1);
    expect(st.body.notifications[0]).toMatchObject({
      kind: "workspace_approved",
      approved_workspace: { slug: "book-club" },
    });
    expect(st.body.platformAdmin).toBe(false);
    expect(st.body.pendingReview).toBeNull();

    // And in the new workspace's Inbox, the same notification, until read.
    expect((await listNotifications("newbie", res.body.workspaceId)).map((n) => n.kind)).toEqual([
      "workspace_approved",
    ]);
    await call(readPlatform, { body: {} });
    expect(await unreadCount("newbie", res.body.workspaceId)).toBe(0);
  });

  it("takes quota overrides", async () => {
    const id = (await ask("newbie")).body.request.id;
    signIn("root");
    const quotas = {
      storageBytes: 1024,
      perFileBytes: 512,
      maxPages: 10,
      maxMembers: 3,
      maxGuests: 0,
      guestInvitesPerDay: 0,
      exportsPerDay: 1,
      apiTokensPerUser: 1,
    };
    const res = await call(approve.POST, { params: { id }, body: { quotas } });
    expect(res.status).toBe(200);
    const row = (
      await sql("SELECT * FROM workspace_quotas WHERE workspace_id = ?", [res.body.workspaceId])
    )[0];
    expect(row).toMatchObject({ max_members: 3, max_pages: 10, storage_bytes: 1024 });
  });

  it("lets only one of two admins approve, and says who got there first", async () => {
    const id = (await ask("newbie")).body.request.id;
    signIn("root");
    const [a, b] = await Promise.all([
      call(approve.POST, { params: { id }, body: {} }),
      call(approve.POST, { params: { id }, body: { slug: "book-club-2" } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await sql("SELECT id FROM workspace WHERE slug LIKE 'book-club%'")).length).toBe(1);
    expect(
      (await sql("SELECT id FROM admin_audit_log WHERE action = 'request.approve'")).length,
    ).toBe(1);
    signIn("ada");
    const late = await call(reject.POST, { params: { id }, body: { note: "nope" } });
    expect(late.status).toBe(409);
    expect(late.body.error.message).toBe("Already approved by root");
    expect(await notices("newbie")).toHaveLength(1);
  });

  it("refuses once the requester has withdrawn, and the other way round", async () => {
    const first = (await ask("newbie")).body.request.id;
    await call(withdraw, { method: "POST", params: { id: first } });
    signIn("root");
    const res = await call(approve.POST, { params: { id: first }, body: {} });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("The requester withdrew this request");
    expect((await notices("root")).every((n) => n.read_at)).toBe(true);
    expect((await sql("SELECT id FROM workspace WHERE slug = 'book-club'")).length).toBe(0);

    const second = (await ask("newbie", { slug: "club-two" })).body.request.id;
    signIn("root");
    expect((await call(approve.POST, { params: { id: second }, body: {} })).status).toBe(200);
    signIn("newbie");
    const late = await call(withdraw, { method: "POST", params: { id: second } });
    expect(late.status).toBe(409);
    expect(late.body.error.message).toMatch(/approved already/);
  });

  it("says when the address was taken meanwhile, and leaves the request pending", async () => {
    const id = (await ask("newbie")).body.request.id;
    await env.DB.prepare("UPDATE workspace SET slug = 'book-club' WHERE id = ?")
      .bind(DEFAULT_WORKSPACE)
      .run();
    signIn("root");
    const res = await call(approve.POST, { params: { id }, body: {} });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toMatchObject({ reason: "slug_taken" });
    expect((await sql("SELECT status FROM workspace_requests WHERE id = ?", [id]))[0].status).toBe(
      "pending",
    );
    const listed = await call(adminRequests.GET, { path: "/api/admin/requests" });
    expect(listed.body.requests[0]).toMatchObject({ id, slug_free: 0 });
    expect(listed.body.counts).toMatchObject({ pending: 1 });
    // Picking another address works.
    expect(
      (await call(approve.POST, { params: { id }, body: { slug: "book-club-two" } })).status,
    ).toBe(200);
  });
});

describe("declining", () => {
  it("needs a reason, which the requester sees", async () => {
    const id = (await ask("newbie")).body.request.id;
    signIn("root");
    expect((await call(reject.POST, { params: { id }, body: { note: "" } })).status).toBe(400);
    expect(
      (await call(reject.POST, { params: { id }, body: { note: "Please use your team's" } }))
        .status,
    ).toBe(200);
    const mine = await notices("newbie");
    expect(mine.map((n) => n.kind)).toEqual(["workspace_declined"]);
    expect(JSON.parse(mine[0]!.payload_json)).toMatchObject({ note: "Please use your team's" });
    signIn("newbie");
    const st = await call(status, { path: "/api/onboarding/status" });
    expect(st.body.requests[0]).toMatchObject({
      status: "rejected",
      reviewNote: "Please use your team's",
    });
    // The address is free again.
    expect((await ask("newbie")).status).toBe(201);
  });
});

describe("the admin's own view", () => {
  it("returns the pending count to admins only, and reads platform notices from any workspace", async () => {
    await ask("newbie");
    signIn("root");
    const st = await call(status, { path: "/api/onboarding/status" });
    expect(st.body).toMatchObject({ platformAdmin: true, pendingReview: 1 });
    signIn("kit");
    expect((await call(status, { path: "/api/onboarding/status" })).body).toMatchObject({
      platformAdmin: false,
      pendingReview: null,
    });

    signIn("root");
    const [notice] = await notices("root");
    expect((await call(inboxRead.POST, { body: { ids: [notice!.id] } })).status).toBe(200);
    expect((await notices("root"))[0]!.read_at).not.toBeNull();
    expect((await call(inboxUnread.POST, { body: { ids: [notice!.id] } })).status).toBe(200);
    expect((await notices("root"))[0]!.read_at).toBeNull();
    const all = await call(inboxRead.POST, { body: {} });
    expect(all.body.marked).toContain(notice!.id);
    // Someone else can't touch another person's notices.
    signIn("ada");
    const [adaNotice] = await notices("ada");
    signIn("kit");
    await call(inboxRead.POST, { body: { ids: [adaNotice!.id] } });
    expect((await notices("ada"))[0]!.read_at).toBeNull();
  });
});

describe("automatic approval", () => {
  const turnOn = async (maxPerPerson = 1) => {
    signIn("root");
    const res = await call(settings.PUT, {
      method: "PUT",
      body: { autoApprove: { enabled: true, maxPerPerson } },
    });
    expect(res.status).toBe(200);
  };

  it("is off by default and only platform admins can change it", async () => {
    signIn("root");
    expect((await call(settings.GET, {})).body.autoApprove).toEqual({
      enabled: false,
      maxPerPerson: 1,
    });
    signIn("kit");
    expect(
      (
        await call(settings.PUT, {
          method: "PUT",
          body: { autoApprove: { enabled: true, maxPerPerson: 5 } },
        })
      ).status,
    ).toBe(404);
    expect((await ask("newbie")).body.request.status).toBe("pending");
  });

  it("approves server-less requests up to the cap per person, then asks an admin", async () => {
    await turnOn(1);
    expect(
      (await sql("SELECT action FROM admin_audit_log WHERE action = 'platform.auto_approve'"))
        .length,
    ).toBe(1);
    const first = await ask("newbie");
    expect(first.body.request.status).toBe("approved");
    expect(first.body.workspace).toMatchObject({ slug: "book-club" });
    const audit = (
      await sql("SELECT * FROM admin_audit_log WHERE action = 'request.approve'")
    )[0] as any;
    expect(audit).toMatchObject({ actor_kind: "system", actor_user_id: null });
    expect(JSON.parse(audit.metadata_json)).toMatchObject({ automatic: true });
    expect((await notices("newbie")).map((n) => n.kind)).toEqual(["workspace_approved"]);
    expect(await notices("root")).toHaveLength(0);

    const second = await ask("newbie", { slug: "second-club" });
    expect(second.body.request.status).toBe("pending");
    expect(await notices("root")).toHaveLength(1);
    // Another person still gets their first one.
    expect((await ask("kit", { slug: "kit-club" })).body.request.status).toBe("approved");
  });

  it("never applies to Discord server requests", async () => {
    await turnOn(5);
    await env.SESSIONS.put(
      managedGuildsKey("newbie"),
      JSON.stringify([{ id: "11111", name: "G", icon: null, relation: "owner" }]),
    );
    // No bot in the server, so this is refused before anything else; the point is that a
    // server request is never decided by the setting.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    const res = await ask("newbie", { guildId: "11111", slug: "guild-club" });
    expect(res.body.request?.status ?? "refused").not.toBe("approved");
  });
});
