import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const verificationRoute = await import("@app/api/pages/[pageId]/verification/route");
const { notifyExpiredVerifications, readVerification, setVerification, clearVerification } =
  await import("@/server/wiki/verification");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { queryRows } = await import("@/server/db/queries/rows");
const { propertyMap } = await import("@/server/db/queries/database");
const { evaluateFilter } = await import("@/database/filters");
const { sortRows } = await import("@/database/sorts");
const { verificationExpiry, verificationStatus } = await import(
  "@/database/properties/verification"
);
const { runHourlyCron } = await import("@/server/cron");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
let env: TestEnv;

const asUser = (userId: string, workspaceId: string = A) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const get = (pageId: string) => call(verificationRoute.GET, { params: { pageId } });
const verify = (pageId: string, body: unknown) =>
  call(verificationRoute.POST, { params: { pageId }, body });
const unverify = (pageId: string) => call(verificationRoute.DELETE, { params: { pageId } });

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedUser(env, "mia", "member");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "doc", { teamspaceId: "open", title: "Doc", createdBy: "abe" });
  await seedShare(env, "doc", "user", "mia", "full");
  await seedShare(env, "doc", "user", "gus", "full");
  await seedPage(env, "b-doc", { teamspaceId: "b-open", workspaceId: B, title: "B doc" });
});

describe("verification", () => {
  it("lets a member with full access verify, re-verify and remove", async () => {
    asUser("mia");
    const done = await verify("doc", { expiry: "week" });
    expect(done.status).toBe(200);
    expect(done.body.verification.status).toBe("verified");
    expect(done.body.verification.verifiedBy.id).toBe("mia");
    expect(done.body.verification.expiresAt).toBeTruthy();

    const again = await verify("doc", { expiry: "never" });
    expect(again.body.verification.expiresAt).toBeNull();

    const read = await get("doc");
    expect(read.body.canVerify).toBe(true);
    expect(read.body.verification.status).toBe("verified");

    expect((await unverify("doc")).status).toBe(200);
    expect((await get("doc")).body.verification).toBeNull();
  });

  it("reads verification, wiki and backlinks mode for the page chrome in one query", async () => {
    await env.DB.prepare(
      `UPDATE pages SET page_settings_json = '{"wiki":true,"backlinks":"expanded"}' WHERE id = 'doc'`,
    ).run();
    asUser("mia");
    await verify("doc", { expiry: "never" });
    const { wrapD1, newStats } = await import("@/server/perf-log");
    const stats = newStats();
    const real = env.DB;
    (env as { DB: D1Database }).DB = wrapD1(real, stats);
    try {
      const read = await get("doc");
      expect(read.body).toMatchObject({
        verification: { status: "verified", verifiedBy: { id: "mia" } },
        wiki: true,
        backlinksMode: "expanded",
        canVerify: true,
      });
    } finally {
      (env as { DB: D1Database }).DB = real;
    }
    const pageRowReads = Object.entries(stats.sql).filter(([sql]) =>
      /^SELECT (verified_by|json_extract\(page_settings_json)/.test(sql),
    );
    expect(pageRowReads.reduce((n, [, count]) => n + count, 0)).toBe(1);
  });

  it("refuses members who can only edit, guests and outsiders", async () => {
    asUser("abe");
    expect((await verify("doc", { expiry: "week" })).status).toBe(403);
    expect((await unverify("doc")).status).toBe(403);
    expect((await get("doc")).body.canVerify).toBe(false);

    asUser("gus");
    expect((await verify("doc", { expiry: "week" })).status).toBe(403);

    asUser("bea", B);
    expect((await verify("doc", { expiry: "week" })).status).toBe(404);
    expect((await get("doc")).status).toBe(404);

    expect(await rows(env, "SELECT verified_at FROM pages WHERE id = 'doc'")).toEqual([
      { verified_at: null },
    ]);
  });

  it("accepts every expiry option and rejects bad ones", async () => {
    asUser("ann");
    for (const expiry of ["week", "days90", "year", "never"])
      expect((await verify("doc", { expiry })).status).toBe(200);
    const past = await verify("doc", { expiry: "custom", customDate: "2001-01-01" });
    expect(past.status).toBe(400);
    const missing = await verify("doc", { expiry: "custom" });
    expect(missing.status).toBe(400);
    const future = await verify("doc", { expiry: "custom", customDate: "2999-05-06" });
    expect(future.status).toBe(200);
    expect(future.body.verification.expiresAt).toBe("2999-05-06T23:59:59.999Z");
    expect((await verify("doc", { expiry: "sometime" })).status).toBe(400);
  });

  it("computes expiry dates and status", () => {
    const from = new Date("2026-03-01T00:00:00.000Z");
    expect(verificationExpiry("week", from)).toBe("2026-03-08T00:00:00.000Z");
    expect(verificationExpiry("days90", from)).toBe("2026-05-30T00:00:00.000Z");
    expect(verificationExpiry("year", from)).toBe("2027-03-01T00:00:00.000Z");
    expect(verificationExpiry("never", from)).toBeNull();
    const value = {
      verifiedBy: "u",
      verifiedAt: from.toISOString(),
      expiresAt: "2026-03-08T00:00:00.000Z",
    };
    expect(verificationStatus(value, new Date("2026-03-07T23:59:59.000Z"))).toBe("verified");
    expect(verificationStatus(value, new Date("2026-03-08T00:00:00.000Z"))).toBe("expired");
    expect(verificationStatus({ ...value, expiresAt: null }, new Date("2999-01-01"))).toBe(
      "verified",
    );
    expect(verificationStatus(null)).toBe("unverified");
  });

  it("reports a lapsed verification as expired", async () => {
    await setVerification({
      pageId: "doc",
      workspaceId: A,
      userId: "mia",
      expiry: "week",
      now: new Date("2020-01-01T00:00:00.000Z"),
    });
    expect((await readVerification("doc", A))?.status).toBe("expired");
    expect((await readVerification("doc", A, new Date("2020-01-02")))?.status).toBe("verified");
    expect(await readVerification("doc", B)).toBeNull();
    await clearVerification("doc", B);
    expect((await readVerification("doc", A))?.status).toBe("expired");
    await clearVerification("doc", A);
    expect(await readVerification("doc", A)).toBeNull();
  });
});

describe("verification expiry notices", () => {
  const lapse = async (id: string, expires: string, verifiedBy = "mia") =>
    env.DB.prepare(
      "UPDATE pages SET verified_by = ?, verified_at = '2026-01-01T00:00:00.000Z', verification_expires_at = ? WHERE id = ?",
    )
      .bind(verifiedBy, expires, id)
      .run();

  const now = new Date("2026-06-10T12:00:00.000Z");
  const notices = () =>
    rows<{ user_id: string; page_id: string; workspace_id: string }>(
      env,
      "SELECT user_id, page_id, workspace_id FROM notifications WHERE kind = 'verification_expired'",
    );

  it("tells the verifier once when a verification lapses", async () => {
    await lapse("doc", "2026-06-10T09:00:00.000Z");
    expect(await notifyExpiredVerifications(now)).toBe(1);
    expect(await notices()).toEqual([{ user_id: "mia", page_id: "doc", workspace_id: A }]);
    expect(await notifyExpiredVerifications(now)).toBe(0);
    expect(await notices()).toHaveLength(1);
  });

  it("notifies again after a fresh verification lapses", async () => {
    await lapse("doc", "2026-06-10T09:00:00.000Z");
    await notifyExpiredVerifications(now);
    await env.DB.prepare(
      "UPDATE pages SET verified_at = '2026-06-11T00:00:00.000Z', verification_expires_at = '2026-06-12T00:00:00.000Z' WHERE id = 'doc'",
    ).run();
    expect(await notifyExpiredVerifications(new Date("2026-06-12T06:00:00.000Z"))).toBe(1);
    expect(await notices()).toHaveLength(2);
  });

  it("skips live, indefinite, long-lapsed, archived and inactive-workspace pages", async () => {
    await seedPage(env, "live", { teamspaceId: "open" });
    await seedPage(env, "forever", { teamspaceId: "open" });
    await seedPage(env, "ancient", { teamspaceId: "open" });
    await seedPage(env, "trashed", { teamspaceId: "open", archived: true });
    await lapse("live", "2026-06-11T00:00:00.000Z");
    await lapse("ancient", "2026-05-01T00:00:00.000Z");
    await lapse("trashed", "2026-06-10T00:00:00.000Z");
    await env.DB.prepare(
      "UPDATE pages SET verified_by = 'mia', verified_at = '2026-01-01T00:00:00.000Z' WHERE id = 'forever'",
    ).run();
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(B).run();
    await env.DB.prepare(
      "UPDATE pages SET verified_by = 'bea', verified_at = '2026-01-01T00:00:00.000Z', verification_expires_at = '2026-06-10T00:00:00.000Z' WHERE id = 'b-doc'",
    ).run();
    expect(await notifyExpiredVerifications(now)).toBe(0);
    expect(await notices()).toEqual([]);
  });

  it("only notifies the verifier inside the page's workspace", async () => {
    await lapse("doc", "2026-06-10T09:00:00.000Z", "bea");
    expect(await notifyExpiredVerifications(now)).toBe(0);
    expect(await notices()).toEqual([]);
  });

  it("runs from the hourly cron", async () => {
    await lapse("doc", new Date(Date.now() - 3600_000).toISOString());
    const result = await runHourlyCron();
    expect(result.verificationsExpired).toBe(1);
  });
});

describe("verification property", () => {
  let dbId: string;
  let propId: string;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    dbId = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "open",
        title: "Wiki-ish",
        actorId: "ann",
        withDefaultProperties: false,
      })
    ).databaseId;
    propId = (
      await createProperty({
        databaseId: dbId,
        name: "Verification",
        type: "verification",
        actorId: "ann",
      })
    ).id;
    for (const name of ["ok", "lapsed", "none"])
      ids[name] = (await createRow({ databaseId: dbId, actorId: "ann", title: name })).id;
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    await env.DB.prepare(
      "UPDATE pages SET verified_by = 'ann', verified_at = ?, verification_expires_at = ? WHERE id = ?",
    )
      .bind(new Date().toISOString(), future, ids.ok)
      .run();
    await env.DB.prepare(
      "UPDATE pages SET verified_by = 'ann', verified_at = '2020-01-01T00:00:00.000Z', verification_expires_at = ? WHERE id = ?",
    )
      .bind(past, ids.lapsed)
      .run();
  });

  const titles = async (options: Record<string, unknown>) =>
    (await queryRows({ databaseId: dbId, ...options })).rows.map((r) => r.title);
  const filter = (operator: string, value?: string) => ({
    op: "and" as const,
    conditions: [{ property: propId, operator, value }],
  });

  it("filters by verified, expired and unverified", async () => {
    expect(await titles({ filter: filter("is", "verified") })).toEqual(["ok"]);
    expect(await titles({ filter: filter("is", "expired") })).toEqual(["lapsed"]);
    expect(await titles({ filter: filter("is", "unverified") })).toEqual(["none"]);
    expect((await titles({ filter: filter("is_not", "verified") })).sort()).toEqual([
      "lapsed",
      "none",
    ]);
    expect(await titles({ filter: filter("is_empty") })).toEqual(["none"]);
    expect((await titles({ filter: filter("is_not_empty") })).sort()).toEqual(["lapsed", "ok"]);
  });

  it("sorts by status", async () => {
    expect(await titles({ sorts: [{ property: propId, direction: "asc" }] })).toEqual([
      "lapsed",
      "none",
      "ok",
    ]);
    expect(await titles({ sorts: [{ property: propId, direction: "desc" }] })).toEqual([
      "ok",
      "none",
      "lapsed",
    ]);
  });

  it("reads the value off the page and agrees in memory", async () => {
    const result = await queryRows({ databaseId: dbId });
    const byTitle = new Map(result.rows.map((r) => [r.title, r]));
    expect((byTitle.get("ok")!.values[propId] as any).verifiedBy).toBe("ann");
    expect(byTitle.get("none")!.values[propId]).toBeNull();

    const props = await propertyMap(dbId);
    const env2 = { properties: props, now: new Date() };
    const cond = { property: propId, operator: "is", value: "expired" };
    expect(
      result.rows.filter((r) => evaluateFilter(r, cond as never, env2)).map((r) => r.title),
    ).toEqual(["lapsed"]);
    expect(
      sortRows(result.rows, [{ property: propId, direction: "asc" }], props).map((r) => r.title),
    ).toEqual(["lapsed", "none", "ok"]);
  });

  it("does not take a verification from another workspace's page", async () => {
    await env.DB.prepare(
      "UPDATE pages SET verified_by = 'bea', verified_at = '2026-01-01T00:00:00.000Z' WHERE id = 'b-doc'",
    ).run();
    expect((await queryRows({ databaseId: dbId })).rows.map((r) => r.id).sort()).toEqual(
      Object.values(ids).sort(),
    );
  });
});
