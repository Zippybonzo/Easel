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
import { setRequestCookies, setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createSession } = await import("@/server/auth/session");
const { getAuth } = await import("@/server/auth/current-user");
const { resolvePagePermission } = await import("@/server/permissions");
const { localClear } = await import("@/server/cache/local");
const { purgeWorkspaceStep } = await import("@/server/admin/purge");
const { handleJob } = await import("@/server/queue/handlers");
const { runDailyCron } = await import("@/server/cron/index");
const { rollupUsage } = await import("@/server/tenancy/usage");
const { PATCH: patchPage } = await import("@app/api/pages/[pageId]/route");

const overview = await import("@app/api/admin/overview/route");
const requests = await import("@app/api/admin/requests/route");
const approve = await import("@app/api/admin/requests/[id]/approve/route");
const reject = await import("@app/api/admin/requests/[id]/reject/route");
const workspacesRoute = await import("@app/api/admin/workspaces/route");
const workspaceRoute = await import("@app/api/admin/workspaces/[id]/route");
const quotasRoute = await import("@app/api/admin/workspaces/[id]/quotas/route");
const statusRoute = await import("@app/api/admin/workspaces/[id]/status/route");
const usersRoute = await import("@app/api/admin/users/route");
const userRoute = await import("@app/api/admin/users/[id]/route");
const adminsRoute = await import("@app/api/admin/admins/route");
const adminRoute = await import("@app/api/admin/admins/[userId]/route");
const auditRoute = await import("@app/api/admin/audit/route");
const jobsRoute = await import("@app/api/admin/jobs/route");
const inspectRoute = await import("@app/api/admin/inspect/route");
const inspectEndRoute = await import("@app/api/admin/inspect/end/route");
const workspaceAudit = await import("@app/api/workspace/audit/route");

let env: TestEnv;

const discordGuild = (over: Record<string, unknown> = {}) => ({
  id: "g-new",
  name: "New Guild",
  icon: "abc",
  owner_id: "d-req",
  ...over,
});

function mockDiscord(guild: Record<string, unknown> | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      guild
        ? new Response(JSON.stringify(guild), { status: 200 })
        : new Response("{}", { status: 404 }),
    ),
  );
}

async function seedRequest(
  id: string,
  options: { guild?: string; relation?: string; slug?: string; user?: string } = {},
) {
  await env.DB.prepare(
    "INSERT INTO workspace_requests (id, discord_guild_id, guild_name, requested_by, requester_relation, requested_name, requested_slug, status, created_at, updated_at) VALUES (?, ?, 'Guild', ?, ?, 'Team Rocket', ?, 'pending', '2026-01-01', '2026-01-01')",
  )
    .bind(
      id,
      options.guild ?? "g-new",
      options.user ?? "req",
      options.relation ?? "owner",
      options.slug ?? "team-rocket",
    )
    .run();
}

const count = async (sql: string, ...params: unknown[]) =>
  (await rows<{ n: number }>(env, sql, params))[0]!.n;

async function signInWithSession(userId: string): Promise<string> {
  const session = (await createSession(userId, {})).id;
  setRequestHeaders({});
  setRequestCookies({ easel_session: session });
  localClear();
  return session;
}

beforeEach(async () => {
  env = installTestEnv();
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  (env as any).DISCORD_BOT_TOKEN = "bot-token";
  vi.unstubAllGlobals();
  await seedUser(env, "root", "member", { workspaceId: null });
  await seedUser(env, "owner", "owner");
  await seedUser(env, "bob", "member");
  await seedUser(env, "req", "member", { workspaceId: null });
  signIn("root");
});

describe("access", () => {
  const targets: [string, (...a: any[]) => Promise<any>, Record<string, unknown>][] = [
    ["GET", overview.GET, {}],
    ["GET", requests.GET, {}],
    ["POST", approve.POST, { params: { id: "r" }, body: {} }],
    ["POST", reject.POST, { params: { id: "r" }, body: { note: "no thanks" } }],
    ["GET", workspacesRoute.GET, {}],
    ["GET", workspaceRoute.GET, { params: { id: DEFAULT_WORKSPACE } }],
    ["PATCH", workspaceRoute.PATCH, { params: { id: DEFAULT_WORKSPACE }, body: { name: "x" } }],
    ["PUT", quotasRoute.PUT, { params: { id: DEFAULT_WORKSPACE }, body: {} }],
    [
      "POST",
      statusRoute.POST,
      { params: { id: DEFAULT_WORKSPACE }, body: { action: "suspend", reason: "because" } },
    ],
    ["GET", usersRoute.GET, {}],
    ["GET", userRoute.GET, { params: { id: "bob" } }],
    ["POST", userRoute.POST, { params: { id: "bob" }, body: { action: "ban", reason: "spam" } }],
    ["GET", adminsRoute.GET, {}],
    ["POST", adminsRoute.POST, { body: { userId: "bob" } }],
    ["DELETE", adminRoute.DELETE, { params: { userId: "bob" } }],
    ["GET", auditRoute.GET, {}],
    ["GET", jobsRoute.GET, {}],
    ["POST", jobsRoute.POST, { body: { id: "x" } }],
    [
      "POST",
      inspectRoute.POST,
      {
        body: {
          workspaceId: DEFAULT_WORKSPACE,
          subjectUserId: "bob",
          reason: "long enough reason",
        },
      },
    ],
    ["POST", inspectEndRoute.POST, { body: {} }],
  ];

  for (const who of ["bob", "owner"]) {
    it(`every admin route answers 404 to ${who}`, async () => {
      signIn(who);
      for (const [method, handler, options] of targets) {
        const res = await call(handler, { method, ...options });
        expect(res.status, `${method} ${JSON.stringify(options)}`).toBe(404);
      }
      expect(await count("SELECT COUNT(*) AS n FROM admin_audit_log")).toBe(0);
    });
  }

  it("does not let a workspace API token reach the console", async () => {
    setRequestHeaders({ authorization: "Bearer nope" });
    setRequestCookies({});
    expect((await call(overview.GET)).status).toBe(401);
  });

  it("lets a listed platform admin in", async () => {
    signIn("root");
    expect((await call(overview.GET)).status).toBe(200);
  });
});

describe("requests", () => {
  it("approve creates the workspace, quotas, membership, audit row and queues a sync", async () => {
    await seedRequest("r1");
    mockDiscord(discordGuild());
    const res = await call(approve.POST, { params: { id: "r1" }, body: {} });
    expect(res.status).toBe(200);
    const ws = await rows<any>(env, "SELECT * FROM workspace WHERE discord_guild_id = 'g-new'");
    expect(ws).toHaveLength(1);
    expect(ws[0]).toMatchObject({
      slug: "team-rocket",
      name: "Team Rocket",
      status: "active",
      is_default: 0,
      created_by: "root",
      discord_guild_name: "New Guild",
    });
    expect(res.body.workspaceId).toBe(ws[0].id);
    expect(
      await count("SELECT COUNT(*) AS n FROM workspace_quotas WHERE workspace_id = ?", ws[0].id),
    ).toBe(1);
    const members = await rows<any>(env, "SELECT * FROM workspace_members WHERE workspace_id = ?", [
      ws[0].id,
    ]);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      user_id: "req",
      role: "owner",
      status: "active",
      source: "discord",
    });
    const request = (await rows<any>(env, "SELECT * FROM workspace_requests WHERE id = 'r1'"))[0];
    expect(request).toMatchObject({
      status: "approved",
      workspace_id: ws[0].id,
      reviewed_by: "root",
    });
    const audit = await rows<any>(
      env,
      "SELECT * FROM admin_audit_log WHERE action = 'request.approve'",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ workspace_id: ws[0].id, actor_user_id: "root" });
    expect(env.jobs.map((j) => j.body)).toContainEqual({
      type: "sync_workspace",
      workspaceId: ws[0].id,
    });
  });

  it("approves a request with no Discord server without calling Discord", async () => {
    await env.DB.prepare(
      "INSERT INTO workspace_requests (id, requested_by, requested_name, requested_slug, message, status, created_at, updated_at) VALUES ('r1', 'req', 'Book Club', 'book-club', 'for our club', 'pending', '2026-01-01', '2026-01-01')",
    ).run();
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);
    const res = await call(approve.POST, { params: { id: "r1" }, body: {} });
    expect(res.status).toBe(200);
    const ws = (await rows<any>(env, "SELECT * FROM workspace WHERE slug = 'book-club'"))[0];
    expect(ws).toMatchObject({ name: "Book Club", discord_guild_id: null, status: "active" });
    const members = await rows<any>(env, "SELECT * FROM workspace_members WHERE workspace_id = ?", [
      ws.id,
    ]);
    expect(members).toEqual([
      expect.objectContaining({
        user_id: "req",
        role: "owner",
        role_source: "manual",
        source: "link",
        status: "active",
      }),
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(env.jobs.map((j) => j.body)).not.toContainEqual(
      expect.objectContaining({ type: "sync_workspace" }),
    );
    const listed = await call(requests.GET, { path: "/api/admin/requests?status=approved" });
    expect(listed.body.requests[0]).toMatchObject({ discord_guild_id: null, guild_name: null });
  });

  it("makes a manager an admin and honours the name and slug override", async () => {
    await seedRequest("r1", { relation: "manager" });
    mockDiscord(discordGuild());
    const res = await call(approve.POST, {
      params: { id: "r1" },
      body: { name: "Rocket HQ", slug: "rocket-hq" },
    });
    expect(res.status).toBe(200);
    const ws = (await rows<any>(env, "SELECT * FROM workspace WHERE slug = 'rocket-hq'"))[0];
    expect(ws.name).toBe("Rocket HQ");
    const member = (
      await rows<any>(env, "SELECT * FROM workspace_members WHERE workspace_id = ?", [ws.id])
    )[0];
    expect(member).toMatchObject({ role: "admin", role_source: "guild_permission" });
  });

  it("refuses bad, reserved and taken slugs", async () => {
    await seedRequest("r1");
    mockDiscord(discordGuild());
    for (const slug of ["ab", "Has Space", "UPPER", "admin", "settings", "a".repeat(41)]) {
      const res = await call(approve.POST, { params: { id: "r1" }, body: { slug } });
      expect(res.status, slug).toBe(400);
    }
    const taken = await call(approve.POST, { params: { id: "r1" }, body: { slug: "easel" } });
    expect(taken.status).toBe(409);
    expect(await count("SELECT COUNT(*) AS n FROM workspace")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit_log")).toBe(0);
  });

  it("refuses when the bot is not in the server", async () => {
    await seedRequest("r1");
    mockDiscord(null);
    const res = await call(approve.POST, { params: { id: "r1" }, body: {} });
    expect(res.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM workspace")).toBe(1);
    expect((await rows<any>(env, "SELECT status FROM workspace_requests"))[0].status).toBe(
      "pending",
    );
  });

  it("refuses a second workspace for the same server and a request that was already handled", async () => {
    await seedRequest("r1");
    mockDiscord(discordGuild());
    expect((await call(approve.POST, { params: { id: "r1" }, body: {} })).status).toBe(200);
    expect((await call(approve.POST, { params: { id: "r1" }, body: {} })).status).toBe(409);
    await seedRequest("r2", { slug: "another-one" });
    const dup = await call(approve.POST, { params: { id: "r2" }, body: {} });
    expect(dup.status).toBe(409);
    expect(
      await count("SELECT COUNT(*) AS n FROM workspace WHERE discord_guild_id = 'g-new'"),
    ).toBe(1);
    expect(
      await count("SELECT COUNT(*) AS n FROM admin_audit_log WHERE action = 'request.approve'"),
    ).toBe(1);
  });

  it("rejects with a note, only while pending", async () => {
    await seedRequest("r1");
    expect((await call(reject.POST, { params: { id: "r1" }, body: { note: "" } })).status).toBe(
      400,
    );
    expect(
      (await call(reject.POST, { params: { id: "r1" }, body: { note: "Not a fit" } })).status,
    ).toBe(200);
    const row = (await rows<any>(env, "SELECT * FROM workspace_requests WHERE id = 'r1'"))[0];
    expect(row).toMatchObject({
      status: "rejected",
      review_note: "Not a fit",
      reviewed_by: "root",
    });
    expect(
      (await call(reject.POST, { params: { id: "r1" }, body: { note: "again" } })).status,
    ).toBe(409);
    mockDiscord(discordGuild());
    expect((await call(approve.POST, { params: { id: "r1" }, body: {} })).status).toBe(409);
    const list = await call(requests.GET, { path: "/?status=rejected" });
    expect(list.body.requests).toHaveLength(1);
  });
});

describe("workspaces", () => {
  beforeEach(async () => {
    await seedWorkspace(env, "ws-b", { slug: "bee", guildId: "g-b" });
    await seedUser(env, "b-owner", "owner", { workspaceId: "ws-b" });
    await seedTeamspace(env, "b-team", { workspaceId: "ws-b", access: "open" });
    await seedPage(env, "b-page", {
      teamspaceId: "b-team",
      workspaceId: "ws-b",
      createdBy: "b-owner",
    });
  });

  it("suspend hides everything from members and restore brings it back", async () => {
    await seedShare(env, "b-page", "user", "b-owner", "full");
    localClear();
    const member = { id: "b-owner" } as any;
    expect(await resolvePagePermission(member, "b-page")).not.toBe("none");

    const noReason = await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "suspend" },
    });
    expect(noReason.status).toBe(400);
    const res = await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "suspend", reason: "abuse report" },
    });
    expect(res.status).toBe(200);
    expect(await resolvePagePermission(member, "b-page")).toBe("none");
    expect(
      (await rows<any>(env, "SELECT status, status_reason FROM workspace WHERE id = 'ws-b'"))[0],
    ).toEqual({
      status: "suspended",
      status_reason: "abuse report",
    });

    expect(
      (await call(statusRoute.POST, { params: { id: "ws-b" }, body: { action: "restore" } }))
        .status,
    ).toBe(200);
    expect(await resolvePagePermission(member, "b-page")).not.toBe("none");
    const audit = await rows<any>(
      env,
      "SELECT action, reason FROM admin_audit_log ORDER BY created_at",
    );
    expect(audit.map((a) => a.action)).toEqual(["workspace.suspend", "workspace.restore"]);
    expect(audit[0].reason).toBe("abuse report");
  });

  it("refuses to suspend or delete the default workspace", async () => {
    await seedWorkspace(env, "ws-def2");
    await env.DB.prepare("UPDATE workspace SET is_default = 0").run();
    await env.DB.prepare("UPDATE workspace SET is_default = 1 WHERE id = ?")
      .bind(DEFAULT_WORKSPACE)
      .run();
    localClear();
    for (const action of ["suspend", "delete"]) {
      const res = await call(statusRoute.POST, {
        params: { id: DEFAULT_WORKSPACE },
        body: { action, reason: "test reason" },
      });
      expect(res.status).toBe(400);
    }
  });

  it("saves validated quotas with an audit trail", async () => {
    const good = {
      storageBytes: 5 * 1024 ** 3,
      perFileBytes: 50 * 1024 ** 2,
      maxPages: 1000,
      maxMembers: 20,
      maxGuests: 5,
      guestInvitesPerDay: 10,
      exportsPerDay: 2,
      apiTokensPerUser: 3,
    };
    expect(
      (await call(quotasRoute.PUT, { params: { id: "ws-b" }, body: { ...good, maxMembers: 0 } }))
        .status,
    ).toBe(400);
    expect(
      (await call(quotasRoute.PUT, { params: { id: "ws-b" }, body: { ...good, maxPages: -1 } }))
        .status,
    ).toBe(400);
    expect(
      (
        await call(quotasRoute.PUT, {
          params: { id: "ws-b" },
          body: { ...good, exportsPerDay: 1.5 },
        })
      ).status,
    ).toBe(400);
    expect((await call(quotasRoute.PUT, { params: { id: "ws-b" }, body: good })).status).toBe(200);
    const q = (
      await rows<any>(env, "SELECT * FROM workspace_quotas WHERE workspace_id = 'ws-b'")
    )[0];
    expect(q).toMatchObject({ max_members: 20, storage_bytes: 5 * 1024 ** 3, updated_by: "root" });
    expect(
      await count("SELECT COUNT(*) AS n FROM admin_audit_log WHERE action = 'workspace.quotas'"),
    ).toBe(1);
  });

  it("renames and changes the slug, keeping slugs unique", async () => {
    expect(
      (await call(workspaceRoute.PATCH, { params: { id: "ws-b" }, body: { slug: "easel" } }))
        .status,
    ).toBe(409);
    expect(
      (await call(workspaceRoute.PATCH, { params: { id: "ws-b" }, body: { slug: "api" } })).status,
    ).toBe(400);
    expect(
      (
        await call(workspaceRoute.PATCH, {
          params: { id: "ws-b" },
          body: { name: "Bee Hive", slug: "bee-hive" },
        })
      ).status,
    ).toBe(200);
    expect((await rows<any>(env, "SELECT name, slug FROM workspace WHERE id = 'ws-b'"))[0]).toEqual(
      {
        name: "Bee Hive",
        slug: "bee-hive",
      },
    );
  });

  it("lists workspaces with usage from the latest row only", async () => {
    await env.DB.prepare(
      "INSERT INTO workspace_usage_daily (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes, members, guests, active_1d, active_30d, edits, created_at) VALUES ('ws-b', ?, ?, 0, 0, 0, ?, 0, ?, 0, 0, 0, 0, 'x')",
    )
      .bind("2026-01-01", 1, 10, 1)
      .run();
    await env.DB.prepare(
      "INSERT INTO workspace_usage_daily (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes, members, guests, active_1d, active_30d, edits, created_at) VALUES ('ws-b', ?, ?, 0, 0, 0, ?, 0, ?, 0, 0, 0, 0, 'x')",
    )
      .bind("2026-01-02", 7, 700, 3)
      .run();
    const res = await call(workspacesRoute.GET);
    const b = res.body.workspaces.find((w: any) => w.id === "ws-b");
    expect(b).toMatchObject({ pages: 7, storage_bytes: 700, members: 3 });
    const detail = await call(workspaceRoute.GET, { params: { id: "ws-b" } });
    expect(detail.body.usage.map((u: any) => u.day)).toEqual(["2026-01-01", "2026-01-02"]);
    // That rollup is months old, so the overview counts now instead of showing stale numbers.
    const ov = await call(overview.GET);
    expect(ov.body.usageSource).toEqual({ kind: "live" });
    expect(ov.body.workspaces.active).toBe(2);
    const today = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO workspace_usage_daily (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes, members, guests, active_1d, active_30d, edits, created_at) VALUES ('ws-b', ?, 7, 0, 0, 0, 700, 0, 3, 0, 0, 0, 0, 'x')",
    )
      .bind(today)
      .run();
    const fresh = await call(overview.GET);
    expect(fresh.body.usageSource).toEqual({ kind: "rollup", day: today });
    expect(fresh.body.totals.pages).toBeGreaterThanOrEqual(7);
  });

  it("counts usage live for workspaces the rollup has not reached yet", async () => {
    await seedPage(env, "fresh-page", { workspaceId: "ws-b", createdBy: "owner" });
    const res = await call(workspacesRoute.GET);
    const b = res.body.workspaces.find((w: any) => w.id === "ws-b");
    expect(b).toMatchObject({ live: true });
    expect(b.pages).toBeGreaterThanOrEqual(1);
    expect((await call(overview.GET)).body.totals.pages).toBeGreaterThanOrEqual(1);
  });

  it("does not let the overview count a rollup for deleted workspaces", async () => {
    await rollupUsage("2026-02-01");
    const ov = await call(overview.GET);
    expect(ov.body.usageDay).toBe("2026-02-01");
  });
});

async function seedContent(ws: string, tag: string, ownerId: string) {
  const db = env.DB;
  const run = (sql: string, ...params: unknown[]) =>
    db
      .prepare(sql)
      .bind(...params)
      .run();
  await seedTeamspace(env, `${tag}-ts`, { workspaceId: ws, members: { [ownerId]: "owner" } });
  await env.DB.prepare(
    "INSERT INTO teamspace_discord_roles (teamspace_id, discord_role_id, granted_role, created_at, updated_at) VALUES (?, 'role', 'viewer', 'x', 'x')",
  )
    .bind(`${tag}-ts`)
    .run();
  await seedPage(env, `${tag}-page`, {
    teamspaceId: `${tag}-ts`,
    workspaceId: ws,
    createdBy: ownerId,
  });
  await seedPage(env, `${tag}-db`, {
    teamspaceId: `${tag}-ts`,
    workspaceId: ws,
    kind: "database",
    createdBy: ownerId,
  });
  await seedPage(env, `${tag}-row`, {
    parentType: "database",
    parentId: `${tag}-db`,
    databaseId: `${tag}-db`,
    teamspaceId: `${tag}-ts`,
    workspaceId: ws,
    createdBy: ownerId,
  });
  await seedShare(env, `${tag}-page`, "user", ownerId, "full");
  await run(
    "INSERT INTO databases (page_id, title_property_id, created_at, updated_at) VALUES (?, ?, 'x', 'x')",
    `${tag}-db`,
    `${tag}-prop`,
  );
  await run(
    "INSERT INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES (?, ?, 'Tag', 'select', '{}', 'x', 'x')",
    `${tag}-prop`,
    `${tag}-db`,
  );
  await run(
    "INSERT INTO select_options (id, property_id, name, created_at, updated_at) VALUES (?, ?, 'opt', 'x', 'x')",
    `${tag}-opt`,
    `${tag}-prop`,
  );
  await run(
    "INSERT INTO property_values (page_id, property_id, updated_at) VALUES (?, ?, 'x')",
    `${tag}-row`,
    `${tag}-prop`,
  );
  await run(
    "INSERT INTO property_history (id, page_id, property_id, created_at) VALUES (?, ?, ?, 'x')",
    `${tag}-hist`,
    `${tag}-row`,
    `${tag}-prop`,
  );
  await run(
    "INSERT INTO relations (from_page_id, from_property_id, to_page_id) VALUES (?, ?, ?)",
    `${tag}-row`,
    `${tag}-prop`,
    `${tag}-page`,
  );
  await run(
    "INSERT INTO views (id, database_id, name, layout, created_at, updated_at) VALUES (?, ?, 'v', 'form', 'x', 'x')",
    `${tag}-view`,
    `${tag}-db`,
  );
  await run(
    "INSERT INTO forms (view_id, document_json, settings_json, public_token, created_at, updated_at) VALUES (?, '{}', '{}', ?, 'x', 'x')",
    `${tag}-view`,
    `${tag}-token`,
  );
  await run(
    "INSERT INTO form_submissions (id, form_view_id, page_id, submitted_at) VALUES (?, ?, ?, 'x')",
    `${tag}-sub`,
    `${tag}-view`,
    `${tag}-row`,
  );
  await run(
    "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', 'x', 'x')",
    `${tag}-c`,
    `${tag}-page`,
    `${tag}-c`,
    ownerId,
  );
  await run(
    "INSERT INTO comment_reactions (comment_id, user_id, emoji, created_at) VALUES (?, ?, 'x', 'x')",
    `${tag}-c`,
    ownerId,
  );
  await run(
    "INSERT INTO page_versions (id, page_id, created_at) VALUES (?, ?, 'x')",
    `${tag}-ver`,
    `${tag}-page`,
  );
  await run("INSERT INTO page_favorites (user_id, page_id) VALUES (?, ?)", ownerId, `${tag}-page`);
  await run(
    "INSERT INTO page_visits (user_id, page_id, visited_at) VALUES (?, ?, 'x')",
    ownerId,
    `${tag}-page`,
  );
  await run(
    "INSERT INTO page_block_index (page_id, block_id, block_type) VALUES (?, 'b', 'paragraph')",
    `${tag}-page`,
  );
  await run(
    "INSERT INTO published_pages (page_id, slug, workspace_id, published_at) VALUES (?, ?, ?, 'x')",
    `${tag}-page`,
    `${tag}-slug`,
    ws,
  );
  await run(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, workspace_id, status, created_at, updated_at) VALUES (?, ?, 'f', 'text/plain', 3, 'h', ?, 'ready', 'x', 'x')",
    `${tag}-file`,
    `ws/${ws}/uploads/${tag}-file/f`,
    ws,
  );
  await run(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, workspace_id, status, created_at, updated_at) VALUES (?, ?, 'old', 'text/plain', 3, 'h2', ?, 'ready', 'x', 'x')",
    `${tag}-old`,
    `legacy/${tag}/old`,
    ws,
  );
  await run(
    "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES (?, 'page', ?, ?, 'x')",
    `${tag}-file`,
    `${tag}-page`,
    `${tag}-page`,
  );
  env.objects.set(`ws/${ws}/uploads/${tag}-file/f`, new Uint8Array([1, 2, 3]));
  env.objects.set(`ws/${ws}/exports/${tag}.zip`, new Uint8Array([1]));
  env.objects.set(`legacy/${tag}/old`, new Uint8Array([1, 2, 3]));
  await run(
    "INSERT INTO activity (id, workspace_id, kind, created_at) VALUES (?, ?, 'edit', 'x')",
    `${tag}-act`,
    ws,
  );
  await run(
    "INSERT INTO notifications (id, user_id, workspace_id, kind, payload_json, created_at) VALUES (?, ?, ?, 'k', '{}', 'x')",
    `${tag}-note`,
    ownerId,
    ws,
  );
  await run(
    "INSERT INTO api_tokens (id, user_id, name, token_hash, scopes, workspace_id, created_at, updated_at) VALUES (?, ?, 't', ?, '[]', ?, 'x', 'x')",
    `${tag}-tok`,
    ownerId,
    `${tag}-hash`,
    ws,
  );
  await run(
    "INSERT INTO import_jobs (id, user_id, workspace_id, kind, status, created_at, updated_at) VALUES (?, ?, ?, 'x', 'done', 'x', 'x')",
    `${tag}-imp`,
    ownerId,
    ws,
  );
  await run(
    "INSERT INTO job_failures (id, type, payload_json, workspace_id, created_at) VALUES (?, 'x', '{}', ?, 'x')",
    `${tag}-fail`,
    ws,
  );
  await run("INSERT INTO search_rowmap (page_id, workspace_id) VALUES (?, ?)", `${tag}-page`, ws);
  await run(
    "INSERT INTO search_fts (rowid, ws, title, plain_text, properties_text) SELECT rowid, ?, 'title', 'text', '' FROM search_rowmap WHERE page_id = ?",
    `w${ws}`,
    `${tag}-page`,
  );
  await run(
    "INSERT INTO workspace_role_mappings (workspace_id, discord_role_id, workspace_role, created_at, updated_at) VALUES (?, 'r1', 'member', 'x', 'x')",
    ws,
  );
  await run(
    "INSERT INTO workspace_invites (id, workspace_id, page_id, token_hash, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 'x', 'x')",
    `${tag}-inv`,
    ws,
    `${tag}-page`,
    `${tag}-invhash`,
    ownerId,
  );
  await run(
    "INSERT INTO workspace_usage_daily (workspace_id, day, pages, databases, database_rows, files, storage_bytes, doc_bytes, members, guests, active_1d, active_30d, edits, created_at) VALUES (?, '2026-01-01', 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 'x')",
    ws,
  );
}

const TENANT_TABLES: [string, string][] = [
  ["pages", "workspace_id"],
  ["teamspaces", "workspace_id"],
  ["files", "workspace_id"],
  ["activity", "workspace_id"],
  ["notifications", "workspace_id"],
  ["api_tokens", "workspace_id"],
  ["import_jobs", "workspace_id"],
  ["job_failures", "workspace_id"],
  ["published_pages", "workspace_id"],
  ["search_rowmap", "workspace_id"],
  ["workspace_members", "workspace_id"],
  ["workspace_role_mappings", "workspace_id"],
  ["workspace_quotas", "workspace_id"],
  ["workspace_invites", "workspace_id"],
  ["workspace_usage_daily", "workspace_id"],
];

const PAGE_TABLES: [string, string][] = [
  ["page_documents", "page_id"],
  ["page_block_index", "page_id"],
  ["page_shares", "page_id"],
  ["page_favorites", "page_id"],
  ["page_visits", "page_id"],
  ["databases", "page_id"],
  ["properties", "database_id"],
  ["property_values", "page_id"],
  ["property_history", "page_id"],
  ["relations", "from_page_id"],
  ["views", "database_id"],
  ["comments", "page_id"],
  ["page_versions", "page_id"],
  ["file_refs", "page_id"],
];

describe("delete and purge", () => {
  const snapshot = async (ws: string, tag: string) => {
    const out: Record<string, number> = {};
    for (const [table, column] of TENANT_TABLES)
      out[table] = await count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, ws);
    for (const [table, column] of PAGE_TABLES)
      out[table] = await count(
        `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} LIKE ?`,
        `${tag}-%`,
      );
    out.forms = await count("SELECT COUNT(*) AS n FROM forms WHERE view_id LIKE ?", `${tag}-%`);
    out.form_submissions = await count(
      "SELECT COUNT(*) AS n FROM form_submissions WHERE form_view_id LIKE ?",
      `${tag}-%`,
    );
    out.select_options = await count(
      "SELECT COUNT(*) AS n FROM select_options WHERE property_id LIKE ?",
      `${tag}-%`,
    );
    out.comment_reactions = await count(
      "SELECT COUNT(*) AS n FROM comment_reactions WHERE comment_id LIKE ?",
      `${tag}-%`,
    );
    out.teamspace_members = await count(
      "SELECT COUNT(*) AS n FROM teamspace_members WHERE teamspace_id LIKE ?",
      `${tag}-%`,
    );
    out.teamspace_discord_roles = await count(
      "SELECT COUNT(*) AS n FROM teamspace_discord_roles WHERE teamspace_id LIKE ?",
      `${tag}-%`,
    );
    out.search_fts = await count("SELECT COUNT(*) AS n FROM search_fts WHERE ws = ?", `w${ws}`);
    return out;
  };

  beforeEach(async () => {
    await seedWorkspace(env, "ws-b", { slug: "bee", guildId: "g-b" });
    await seedUser(env, "b-owner", "owner", { workspaceId: "ws-b" });
    await seedContent("ws-b", "b", "b-owner");
    await seedContent(DEFAULT_WORKSPACE, "a", "owner");
  });

  it("soft delete keeps data, blocks access, and can be undone until purge", async () => {
    const res = await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "delete", reason: "customer asked" },
    });
    expect(res.status).toBe(200);
    const ws = (await rows<any>(env, "SELECT * FROM workspace WHERE id = 'ws-b'"))[0];
    expect(ws.status).toBe("deleted");
    expect(ws.deleted_at).toBeTruthy();
    const days =
      (new Date(ws.purge_after).getTime() - new Date(ws.deleted_at).getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    expect(await count("SELECT COUNT(*) AS n FROM pages WHERE workspace_id = 'ws-b'")).toBe(3);
    expect(await resolvePagePermission({ id: "b-owner" } as any, "b-page")).toBe("none");

    expect(await purgeWorkspaceStep("ws-b")).toBe(true);
    expect(await count("SELECT COUNT(*) AS n FROM pages WHERE workspace_id = 'ws-b'")).toBe(3);

    expect(
      (await call(statusRoute.POST, { params: { id: "ws-b" }, body: { action: "undelete" } }))
        .status,
    ).toBe(200);
    const back = (await rows<any>(env, "SELECT * FROM workspace WHERE id = 'ws-b'"))[0];
    expect(back).toMatchObject({ status: "active", deleted_at: null, purge_after: null });

    await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "delete", reason: "second time" },
    });
    await env.DB.prepare("UPDATE workspace SET purge_after = ? WHERE id = 'ws-b'")
      .bind(new Date(Date.now() - 1000).toISOString())
      .run();
    localClear();
    expect(
      (await call(statusRoute.POST, { params: { id: "ws-b" }, body: { action: "undelete" } }))
        .status,
    ).toBe(409);
  });

  it("purge removes only the deleted workspace's rows and objects", async () => {
    const before = await snapshot("ws-b", "b");
    expect(Object.values(before).every((n) => n > 0)).toBe(true);
    const otherBefore = await snapshot(DEFAULT_WORKSPACE, "a");
    await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "delete", reason: "customer asked" },
    });
    await env.DB.prepare("UPDATE workspace SET purge_after = ? WHERE id = 'ws-b'")
      .bind(new Date(Date.now() - 1000).toISOString())
      .run();
    localClear();

    await handleJob({ type: "purge_workspace", workspaceId: "ws-b" });
    expect(env.jobs.filter((j) => j.body.type === "purge_workspace")).toHaveLength(0);

    const after = await snapshot("ws-b", "b");
    expect(
      Object.values(after).every((n) => n === 0),
      JSON.stringify(after),
    ).toBe(true);
    expect(await snapshot(DEFAULT_WORKSPACE, "a")).toEqual(otherBefore);
    expect([...env.objects.keys()].sort()).toEqual(
      [
        `ws/${DEFAULT_WORKSPACE}/exports/a.zip`,
        `ws/${DEFAULT_WORKSPACE}/uploads/a-file/f`,
        "legacy/a/old",
      ].sort(),
    );

    const ws = (await rows<any>(env, "SELECT * FROM workspace WHERE id = 'ws-b'"))[0];
    expect(ws).toMatchObject({ status: "deleted", purge_after: null, discord_guild_id: null });
    expect(ws.deleted_at).toBeTruthy();
    const audit = await rows<any>(
      env,
      "SELECT action FROM admin_audit_log WHERE workspace_id = 'ws-b' ORDER BY created_at",
    );
    expect(audit.map((a) => a.action)).toEqual(["workspace.delete", "workspace.purge"]);
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE id = 'b-owner'")).toBe(1);

    expect(await purgeWorkspaceStep("ws-b")).toBe(true);
  });

  it("purges large workspaces in bounded batches", async () => {
    const stmts =
      "INSERT INTO activity (id, workspace_id, kind, created_at) VALUES (?, 'ws-b', 'edit', 'x')";
    for (let i = 0; i < 1200; i++) await env.DB.prepare(stmts).bind(`bulk-${i}`).run();
    await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "delete", reason: "customer asked" },
    });
    await env.DB.prepare("UPDATE workspace SET purge_after = ? WHERE id = 'ws-b'")
      .bind(new Date(Date.now() - 1000).toISOString())
      .run();
    localClear();
    let maxRowsPerStatement = 0;
    const batchOriginal = env.DB.batch.bind(env.DB);
    (env.DB as any).batch = async (statements: any[]) => {
      const result = await batchOriginal(statements);
      for (const r of result) maxRowsPerStatement = Math.max(maxRowsPerStatement, r.meta.changes);
      return result;
    };
    await handleJob({ type: "purge_workspace", workspaceId: "ws-b" });
    expect(maxRowsPerStatement).toBeLessThanOrEqual(500);
    expect(await count("SELECT COUNT(*) AS n FROM activity WHERE workspace_id = 'ws-b'")).toBe(0);
  });

  it("the daily cron queues purges only for workspaces past their date", async () => {
    await seedWorkspace(env, "ws-c", { slug: "cee" });
    await seedWorkspace(env, "ws-d", { slug: "dee" });
    await call(statusRoute.POST, {
      params: { id: "ws-b" },
      body: { action: "delete", reason: "customer asked" },
    });
    await call(statusRoute.POST, {
      params: { id: "ws-c" },
      body: { action: "delete", reason: "customer asked" },
    });
    await env.DB.prepare("UPDATE workspace SET purge_after = ? WHERE id = 'ws-b'")
      .bind(new Date(Date.now() - 1000).toISOString())
      .run();
    localClear();
    await runDailyCron();
    const queued = env.jobs
      .filter((j) => j.body.type === "purge_workspace")
      .map((j) => j.body.workspaceId);
    expect(queued).toEqual(["ws-b"]);
  });
});

describe("users", () => {
  it("ban signs the person out everywhere and blocks getAuth until unbanned", async () => {
    const session = await createSession("bob", {});
    setRequestHeaders({});
    setRequestCookies({ easel_session: session.id });
    localClear();
    expect((await getAuth())?.user.id).toBe("bob");

    signIn("root");
    expect(
      (await call(userRoute.POST, { params: { id: "bob" }, body: { action: "ban" } })).status,
    ).toBe(400);
    const res = await call(userRoute.POST, {
      params: { id: "bob" },
      body: { action: "ban", reason: "spamming" },
    });
    expect(res.status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = 'bob'")).toBe(0);
    expect(
      (await rows<any>(env, "SELECT banned_reason, banned_at FROM users WHERE id = 'bob'"))[0]
        .banned_reason,
    ).toBe("spamming");

    setRequestHeaders({});
    setRequestCookies({ easel_session: session.id });
    localClear();
    expect(await getAuth()).toBeNull();
    signIn("bob");
    expect(await getAuth()).toBeNull();

    signIn("root");
    expect(
      (await call(userRoute.POST, { params: { id: "bob" }, body: { action: "unban" } })).status,
    ).toBe(200);
    signIn("bob");
    expect((await getAuth())?.user.id).toBe("bob");
    const actions = await rows<any>(
      env,
      "SELECT action FROM admin_audit_log ORDER BY created_at, id",
    );
    expect(actions.map((a) => a.action)).toEqual(["user.ban", "user.unban"]);
  });

  it("revokes sessions without banning and refuses to act on yourself", async () => {
    const session = await createSession("bob", {});
    expect(
      (await call(userRoute.POST, { params: { id: "bob" }, body: { action: "revoke_sessions" } }))
        .status,
    ).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE id = ?", session.id)).toBe(0);
    expect(
      (await rows<any>(env, "SELECT banned_at FROM users WHERE id = 'bob'"))[0].banned_at,
    ).toBeNull();
    const self = await call(userRoute.POST, {
      params: { id: "root" },
      body: { action: "ban", reason: "oops" },
    });
    expect(self.status).toBe(400);
  });

  it("searches by username or Discord id and shows memberships", async () => {
    const byName = await call(usersRoute.GET, { path: "/?q=bo" });
    expect(byName.body.users.map((u: any) => u.id)).toContain("bob");
    const byDiscord = await call(usersRoute.GET, { path: "/?q=d-owner" });
    expect(byDiscord.body.users.map((u: any) => u.id)).toEqual(["owner"]);
    const detail = await call(userRoute.GET, { params: { id: "bob" } });
    expect(detail.body.memberships[0]).toMatchObject({
      workspace_id: DEFAULT_WORKSPACE,
      role: "member",
      status: "active",
    });
    expect(detail.body.sessionCount).toBe(0);
  });
});

describe("platform admins", () => {
  it("grants by user, then that user can use the console", async () => {
    signIn("bob");
    expect((await call(overview.GET)).status).toBe(404);
    signIn("root");
    expect((await call(adminsRoute.POST, { body: { userId: "bob", note: "ops" } })).status).toBe(
      200,
    );
    expect((await call(adminsRoute.POST, { body: { userId: "bob" } })).status).toBe(409);
    signIn("bob");
    expect((await call(overview.GET)).status).toBe(200);
    const list = await call(adminsRoute.GET);
    expect(list.body.envIds).toEqual(["d-root"]);
    expect(list.body.tableAdmins.map((a: any) => a.id)).toEqual(["bob"]);
  });

  it("revokes table admins but never yourself or environment admins", async () => {
    signIn("root");
    await call(adminsRoute.POST, { body: { userId: "bob" } });
    expect((await call(adminRoute.DELETE, { params: { userId: "root" } })).status).toBe(400);
    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root,d-bob";
    localClear();
    expect((await call(adminRoute.DELETE, { params: { userId: "bob" } })).status).toBe(400);
    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
    localClear();
    expect((await call(adminRoute.DELETE, { params: { userId: "bob" } })).status).toBe(200);
    signIn("bob");
    expect((await call(overview.GET)).status).toBe(404);
    expect((await call(adminRoute.DELETE, { params: { userId: "bob" } })).status).toBe(404);
  });

  it("a granted admin who is revoked lands back on the table row", async () => {
    signIn("root");
    await call(adminsRoute.POST, { body: { userId: "bob" } });
    await call(adminRoute.DELETE, { params: { userId: "bob" } });
    expect((await call(adminsRoute.POST, { body: { userId: "bob" } })).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM platform_admins")).toBe(1);
  });
});

describe("audit log", () => {
  it("cannot be updated or deleted", async () => {
    await call(userRoute.POST, { params: { id: "bob" }, body: { action: "revoke_sessions" } });
    await expect(env.DB.prepare("UPDATE admin_audit_log SET action = 'x'").run()).rejects.toThrow();
    await expect(env.DB.prepare("DELETE FROM admin_audit_log").run()).rejects.toThrow();
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit_log")).toBe(1);
  });

  it("pages with a cursor and filters by workspace, action and actor", async () => {
    for (let i = 0; i < 7; i++)
      await env.DB.prepare(
        "INSERT INTO admin_audit_log (id, created_at, actor_user_id, actor_kind, action, target_type, workspace_id, metadata_json, visible_to_workspace) VALUES (?, ?, ?, 'platform_admin', ?, 'x', ?, '{}', 0)",
      )
        .bind(
          `a${i}`,
          `2026-03-0${i + 1}T00:00:00.000Z`,
          i % 2 ? "root" : "owner",
          i < 3 ? "one" : "two",
          i < 5 ? "ws-a" : "ws-b",
        )
        .run();
    const first = await call(auditRoute.GET, { path: "/" });
    expect(first.body.rows.map((r: any) => r.id)).toEqual(
      ["a6", "a5", "a4", "a3", "a2", "a1", "a0"].slice(0, 7),
    );
    expect(first.body.nextCursor).toBeNull();
    const byWorkspace = await call(auditRoute.GET, { path: "/?workspaceId=ws-b" });
    expect(byWorkspace.body.rows.map((r: any) => r.id)).toEqual(["a6", "a5"]);
    const byAction = await call(auditRoute.GET, { path: "/?action=one" });
    expect(byAction.body.rows).toHaveLength(3);
    const byActor = await call(auditRoute.GET, { path: "/?actorUserId=root" });
    expect(byActor.body.rows.map((r: any) => r.id)).toEqual(["a5", "a3", "a1"]);
  });

  it("paginates past 100 entries by cursor", async () => {
    const stmt =
      "INSERT INTO admin_audit_log (id, created_at, actor_kind, action, target_type, metadata_json, visible_to_workspace) VALUES (?, '2026-04-01T00:00:00.000Z', 'system', 'tick', 'x', '{}', 0)";
    for (let i = 0; i < 120; i++)
      await env.DB.prepare(stmt)
        .bind(`t${String(i).padStart(3, "0")}`)
        .run();
    const page1 = await call(auditRoute.GET);
    expect(page1.body.rows).toHaveLength(50);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await call(auditRoute.GET, {
      path: `/?cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    });
    const ids = [...page1.body.rows, ...page2.body.rows].map((r: any) => r.id);
    expect(new Set(ids).size).toBe(100);
    expect(ids[0]).toBe("t119");
    expect(ids[99]).toBe("t020");
  });
});

describe("jobs", () => {
  it("lists failures across workspaces with their names and retries them", async () => {
    await seedWorkspace(env, "ws-b", { slug: "bee" });
    await env.DB.prepare(
      "INSERT INTO job_failures (id, type, payload_json, error, attempts, workspace_id, created_at) VALUES ('f1', 'index_page', '{\"type\":\"gc_files\"}', 'boom', 3, 'ws-b', '2026-01-01')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO job_failures (id, type, payload_json, error, attempts, workspace_id, created_at) VALUES ('f2', 'x', '{\"type\":\"gc_files\"}', 'bang', 1, ?, '2026-01-02')",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    const list = await call(jobsRoute.GET);
    expect(list.body.failures.map((f: any) => [f.id, f.workspaceName])).toEqual([
      ["f2", DEFAULT_WORKSPACE],
      ["f1", "ws-b"],
    ]);
    expect((await call(jobsRoute.POST, { body: { id: "f1" } })).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM job_failures")).toBe(1);
    expect(env.jobs.map((j) => j.body)).toContainEqual({ type: "gc_files" });
    expect(
      await count("SELECT COUNT(*) AS n FROM admin_audit_log WHERE action = 'job.retry'"),
    ).toBe(1);
    expect((await call(jobsRoute.POST, { body: { id: "missing" } })).status).toBe(404);
  });
});

describe("inspect", () => {
  beforeEach(async () => {
    await seedWorkspace(env, "ws-b", { slug: "bee" });
    await seedUser(env, "b-member", "member", { workspaceId: "ws-b" });
    await seedUser(env, "b-gone", "member", { workspaceId: "ws-b" });
    await seedMembership(env, "ws-b", "b-gone", "member", "removed");
    await seedTeamspace(env, "b-team", { workspaceId: "ws-b", access: "open" });
    await seedPage(env, "b-page", {
      teamspaceId: "b-team",
      workspaceId: "ws-b",
      createdBy: "b-member",
    });
    await seedShare(env, "b-page", "user", "b-member", "full");
  });

  const start = (body: Record<string, unknown>) =>
    call(inspectRoute.POST, {
      body: {
        workspaceId: "ws-b",
        subjectUserId: "b-member",
        reason: "support ticket 42",
        ...body,
      },
    });

  it("requires a reason, an active member and a browser session", async () => {
    await signInWithSession("root");
    expect((await start({ reason: "short" })).status).toBe(400);
    expect((await start({ reason: "" })).status).toBe(400);
    expect((await start({ subjectUserId: "bob" })).status).toBe(400);
    expect((await start({ subjectUserId: "b-gone" })).status).toBe(400);
    expect((await start({ subjectUserId: "missing" })).status).toBe(400);
    expect((await start({ workspaceId: "nope" })).status).toBe(404);
    signIn("root");
    expect((await start({})).status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM admin_inspect_sessions")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit_log")).toBe(0);
  });

  it("starts read-only inspection as the subject and ends it, even though writes are blocked", async () => {
    const adminSession = await signInWithSession("root");
    const res = await start({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ redirect: "/w/bee" });

    const row = (await rows<any>(env, "SELECT * FROM admin_inspect_sessions"))[0];
    expect(row).toMatchObject({
      actor_user_id: "root",
      actor_session_id: adminSession,
      subject_user_id: "b-member",
      workspace_id: "ws-b",
      reason: "support ticket 42",
      ended_at: null,
    });
    const ttl = new Date(row.expires_at).getTime() - new Date(row.created_at).getTime();
    expect(ttl).toBeGreaterThan(29 * 60_000);
    expect(ttl).toBeLessThanOrEqual(30 * 60_000 + 5000);
    const audit = (await rows<any>(env, "SELECT * FROM admin_audit_log"))[0];
    expect(audit).toMatchObject({
      action: "inspect.start",
      visible_to_workspace: 1,
      workspace_id: "ws-b",
      target_id: "b-member",
      reason: "support ticket 42",
    });

    localClear();
    const auth = await getAuth();
    expect(auth?.user.id).toBe("b-member");
    expect(auth?.user.inspect?.workspaceId).toBe("ws-b");

    const blocked = await call(patchPage, {
      method: "PATCH",
      params: { pageId: "b-page" },
      body: { title: "x" },
    });
    expect(blocked.status).toBe(403);
    expect(
      (
        await call(inspectRoute.POST, {
          body: { workspaceId: "ws-b", subjectUserId: "b-member", reason: "second inspect" },
        })
      ).status,
    ).toBe(403);
    expect((await call(quotasRoute.PUT, { params: { id: "ws-b" }, body: {} })).status).toBe(403);

    const end = await call(inspectEndRoute.POST, { body: {} });
    expect(end.status).toBe(200);
    const ended = (await rows<any>(env, "SELECT ended_at FROM admin_inspect_sessions"))[0];
    expect(ended.ended_at).toBeTruthy();
    const actions = await rows<any>(
      env,
      "SELECT action, visible_to_workspace, actor_user_id FROM admin_audit_log ORDER BY created_at, id",
    );
    expect(actions).toEqual([
      { action: "inspect.start", visible_to_workspace: 1, actor_user_id: "root" },
      { action: "inspect.end", visible_to_workspace: 1, actor_user_id: "root" },
    ]);
    localClear();
    expect((await getAuth())?.user.id).toBe("root");
    expect((await call(inspectEndRoute.POST, { body: {} })).status).toBe(404);
  });

  it("only the admin's own session can end it", async () => {
    await signInWithSession("root");
    await start({});
    const inspectId = (await rows<any>(env, "SELECT id FROM admin_inspect_sessions"))[0].id;
    const other = (await createSession("root", {})).id;
    setRequestHeaders({});
    setRequestCookies({ easel_session: other, easel_inspect: inspectId });
    localClear();
    expect((await call(inspectEndRoute.POST, { body: {} })).status).toBe(404);
    expect(
      (await rows<any>(env, "SELECT ended_at FROM admin_inspect_sessions"))[0].ended_at,
    ).toBeNull();
  });

  it("shows workspace owners the inspect activity on their workspace only", async () => {
    await signInWithSession("root");
    await start({});
    await call(userRoute.POST, {
      params: { id: "bob" },
      body: { action: "revoke_sessions" },
    }).catch(() => undefined);
    await env.DB.prepare(
      "INSERT INTO admin_audit_log (id, created_at, actor_kind, action, target_type, workspace_id, metadata_json, visible_to_workspace) VALUES ('hidden', '2026-01-01', 'system', 'workspace.quotas', 'workspace', 'ws-b', '{}', 0)",
    ).run();
    await env.DB.prepare(
      "INSERT INTO admin_audit_log (id, created_at, actor_kind, action, target_type, workspace_id, metadata_json, visible_to_workspace) VALUES ('other', '2026-01-01', 'system', 'inspect.start', 'user', ?, '{}', 1)",
    )
      .bind(DEFAULT_WORKSPACE)
      .run();
    await seedMembership(env, "ws-b", "b-member", "owner");
    setRequestCookies({});
    setRequestHeaders({ "x-easel-test-user": "b-member", "x-easel-workspace": "ws-b" });
    localClear();
    const res = await call(workspaceAudit.GET);
    expect(res.status).toBe(200);
    expect(res.body.entries.map((e: any) => e.action)).toEqual(["inspect.start"]);
    expect(res.body.entries[0]).toMatchObject({ actorName: "root", reason: "support ticket 42" });
    expect(JSON.stringify(res.body)).not.toContain("ip_hash");

    await seedMembership(env, "ws-b", "b-member", "member");
    localClear();
    expect((await call(workspaceAudit.GET)).status).toBe(403);
    setRequestHeaders({ "x-easel-test-user": "bob", "x-easel-workspace": "ws-b" });
    localClear();
    expect((await call(workspaceAudit.GET)).status).toBe(404);
  });
});
