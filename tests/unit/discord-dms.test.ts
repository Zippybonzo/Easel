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
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const { getPrefs, setPrefs, defaultPrefs } = await import("@/server/db/queries/notifications");
const { handleJob, flushDigest } = await import("@/server/queue/handlers");
const { queueDiscordDm } = await import("@/server/notifications/dm");
const { digestDue, dueDigestUsers, localParts, runDigests, DIGEST_USER_CAP } = await import(
  "@/server/notifications/digest"
);
const { POST: testDmRoute } = await import("@app/api/notifications/test-dm/route");
const { POST: setPrefsRoute } = await import("@app/api/notifications/prefs/route");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
const MONDAY_9_UTC = new Date("2026-09-28T09:00:00.000Z");
const NOW_ISO = "2026-09-28T08:00:00.000Z";

let env: TestEnv;
let sent: { channel: string; content: string; body: any }[];

const enabled = (extra: Record<string, unknown> = {}) => ({
  ...defaultPrefs(),
  discordDmEnabled: true,
  digest: "daily",
  digestHour: 9,
  ...extra,
});

let seq = 0;
async function notification(
  userId: string,
  workspaceId: string,
  pageId: string | null,
  options: { kind?: string; actor?: string | null; createdAt?: string; read?: boolean } = {},
) {
  seq++;
  await env.DB.prepare(
    "INSERT INTO notifications (id, user_id, kind, payload_json, page_id, actor_id, read_at, workspace_id, created_at) VALUES (?, ?, ?, '{}', ?, ?, ?, ?, ?)",
  )
    .bind(
      `n${seq}`,
      userId,
      options.kind ?? "mention",
      pageId,
      options.actor === undefined ? "ann" : options.actor,
      options.read ? NOW_ISO : null,
      workspaceId,
      options.createdAt ?? new Date(Date.parse(NOW_ISO) - seq * 1000).toISOString(),
    )
    .run();
}

const queued = () =>
  env.jobs.map((j) => j.body).filter((b) => b.type === "discord_dm") as {
    type: "discord_dm";
    userId: string;
    content: string;
  }[];

beforeEach(async () => {
  env = installTestEnv();
  env.DISCORD_BOT_TOKEN = "bot-token";
  env.APP_URL = "https://easel.test";
  setEnvOverride(env);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (String(url).endsWith("/users/@me/channels"))
        return Response.json({ id: `dm-${body.recipient_id}` });
      const channel = String(url).split("/channels/")[1]?.split("/")[0] ?? "";
      sent.push({ channel, content: body.content, body });
      return Response.json({ id: "m1" });
    }),
  );
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedMembership(env, B, "abe", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "a-open", { access: "open" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "a-shared", { teamspaceId: "a-open", title: "Roadmap", createdBy: "ann" });
  await seedPage(env, "a-secret", { createdBy: "ann", title: "Hidden plan" });
  await seedPage(env, "b-shared", {
    teamspaceId: "b-open",
    workspaceId: B,
    title: "Bravo launch",
    createdBy: "bea",
  });
});

afterEach(() => {
  setEnvOverride(env);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("discord dms are opt-in", () => {
  const mention = (kind = "mention") =>
    handleJob({
      type: "notify",
      userId: "abe",
      kind,
      payload: { snippet: "hi" },
      pageId: "a-shared",
      actorId: "ann",
    } as any);

  it("defaults everything to off", async () => {
    const prefs = defaultPrefs();
    expect(prefs.discordDmEnabled).toBe(false);
    expect(Object.values(prefs.discordDm).every((v) => v === false)).toBe(true);
    expect(prefs.digest).toBe("off");
    expect((await getPrefs("abe")).discordDmEnabled).toBe(false);
  });

  it("sends nothing while the master switch is off, even with per-kind flags stored", async () => {
    await setPrefs("abe", { inApp: {}, discordDm: { mention: true, assigned: true } });
    expect((await getPrefs("abe")).discordDmEnabled).toBe(false);
    await mention();
    await flushDigest("abe");
    expect(sent).toHaveLength(0);
    expect(await rows(env, "SELECT id FROM notifications WHERE user_id = 'abe'")).toHaveLength(1);
  });

  it("gates per kind once the master switch is on", async () => {
    await setPrefs("abe", enabled({ discordDm: { ...defaultPrefs().discordDm, mention: true } }));
    await mention("comment_reply");
    await flushDigest("abe");
    expect(sent).toHaveLength(0);
    await mention("mention");
    await flushDigest("abe");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe("dm-d-abe");
    expect(sent[0]!.body.allowed_mentions).toEqual({ parse: [] });
  });

  it("gates reminders on the master switch and the reminder flag", async () => {
    const reminder = () =>
      queueDiscordDm({ userId: "abe", workspaceId: A, kind: "date_reminder", pageId: "a-shared" });
    expect(await reminder()).toBe(false);
    await setPrefs(
      "abe",
      enabled({ discordDm: { ...defaultPrefs().discordDm, date_reminder: true } }),
    );
    expect(await reminder()).toBe(true);
    await setPrefs(
      "abe",
      enabled({
        discordDmEnabled: false,
        discordDm: { ...defaultPrefs().discordDm, date_reminder: true },
      }),
    );
    expect(await reminder()).toBe(false);
  });

  it("keeps the digest bookkeeping when preferences are saved from the settings screen", async () => {
    await setPrefs("abe", enabled({ lastDigestAt: NOW_ISO }));
    setRequestHeaders({ "x-easel-test-user": "abe", "x-easel-workspace": A });
    const res = await call(setPrefsRoute, {
      body: { discordDmEnabled: true, digest: "weekly", digestHour: 7, timezone: "Europe/Paris" },
    });
    expect(res.status).toBe(200);
    const prefs = await getPrefs("abe");
    expect(prefs).toMatchObject({
      digest: "weekly",
      digestHour: 7,
      timezone: "Europe/Paris",
      lastDigestAt: NOW_ISO,
    });
    const bad = await call(setPrefsRoute, { body: { timezone: "Mars/Base" } });
    expect(bad.status).toBe(400);
    const badHour = await call(setPrefsRoute, { body: { digestHour: 24 } });
    expect(badHour.status).toBe(400);
  });
});

describe("digest scheduling", () => {
  it("resolves local hour and weekday for a zone", () => {
    expect(localParts(MONDAY_9_UTC, "America/New_York")).toMatchObject({ hour: 5, weekday: "Mon" });
    expect(localParts(MONDAY_9_UTC, "Asia/Tokyo")).toMatchObject({ hour: 18, weekday: "Mon" });
    expect(localParts(new Date("2026-09-28T00:30:00Z"), "Pacific/Auckland")).toMatchObject({
      hour: 13,
      weekday: "Mon",
    });
    expect(localParts(MONDAY_9_UTC, "Not/AZone").hour).toBe(9);
    expect(localParts(new Date("2026-09-28T00:00:00Z"), "UTC").hour).toBe(0);
  });

  it("is due only in the chosen local hour", async () => {
    const prefs = (await import("@/server/db/queries/notifications")).normalizePrefs;
    const base = prefs(enabled({ timezone: "America/New_York", digestHour: 9 }));
    expect(digestDue(base, new Date("2026-09-28T13:00:00Z")).due).toBe(true);
    expect(digestDue(base, new Date("2026-09-28T09:00:00Z")).due).toBe(false);
    expect(digestDue(base, new Date("2026-09-28T14:00:00Z")).due).toBe(false);
    expect(digestDue(prefs(enabled({ digestHour: 9 })), MONDAY_9_UTC).due).toBe(true);
  });

  it("weekly digests wait for Monday in the user's zone", async () => {
    const prefs = (await import("@/server/db/queries/notifications")).normalizePrefs;
    const weekly = prefs(enabled({ digest: "weekly", timezone: "Asia/Tokyo", digestHour: 9 }));
    expect(digestDue(weekly, new Date("2026-09-28T00:00:00Z")).due).toBe(true);
    expect(digestDue(weekly, new Date("2026-09-29T00:00:00Z")).due).toBe(false);
    expect(digestDue(weekly, new Date("2026-09-27T00:00:00Z")).due).toBe(false);
  });

  it("is not due when off, opted out, or sent recently", async () => {
    const prefs = (await import("@/server/db/queries/notifications")).normalizePrefs;
    expect(digestDue(prefs(enabled({ digest: "off" })), MONDAY_9_UTC).due).toBe(false);
    expect(digestDue(prefs(enabled({ discordDmEnabled: false })), MONDAY_9_UTC).due).toBe(false);
    expect(
      digestDue(prefs(enabled({ lastDigestAt: "2026-09-28T08:59:00.000Z" })), MONDAY_9_UTC).due,
    ).toBe(false);
    expect(
      digestDue(prefs(enabled({ lastDigestAt: "2026-09-27T09:00:00.000Z" })), MONDAY_9_UTC).due,
    ).toBe(true);
  });

  it("selects due users from stored prefs and caps the run", async () => {
    await setPrefs("abe", enabled());
    await setPrefs("ann", enabled({ discordDmEnabled: false }));
    await setPrefs("bea", enabled({ digest: "off" }));
    expect((await dueDigestUsers(MONDAY_9_UTC)).map((u) => u.userId)).toEqual(["abe"]);
    expect(await dueDigestUsers(new Date("2026-09-28T10:00:00Z"))).toEqual([]);

    for (let i = 0; i < 5; i++) {
      await seedUser(env, `x${i}`, "member");
      await setPrefs(`x${i}`, enabled());
    }
    expect((await dueDigestUsers(MONDAY_9_UTC, 3)).length).toBe(3);
    expect(DIGEST_USER_CAP).toBe(200);
  });

  it("skips disabled and banned users", async () => {
    await setPrefs("abe", enabled());
    await env.DB.prepare("UPDATE users SET disabled = 1 WHERE id = 'abe'").run();
    expect(await dueDigestUsers(MONDAY_9_UTC)).toEqual([]);
  });
});

describe("digest run", () => {
  beforeEach(async () => {
    await setPrefs("abe", enabled());
  });

  it("enqueues one message per user and does not repeat on a rerun", async () => {
    await notification("abe", A, "a-shared");
    await notification("abe", A, "a-shared", { kind: "comment_reply" });
    expect(await runDigests(MONDAY_9_UTC)).toBe(1);
    expect(queued()).toHaveLength(1);
    expect(queued()[0]!.userId).toBe("abe");
    expect((await getPrefs("abe")).lastDigestAt).toBeTruthy();

    expect(await runDigests(MONDAY_9_UTC)).toBe(0);
    expect(await runDigests(new Date("2026-09-28T09:40:00Z"))).toBe(0);
    expect(queued()).toHaveLength(1);
    expect(
      await rows(env, "SELECT key FROM jobs_dedup WHERE key LIKE 'digest:abe:%'"),
    ).toHaveLength(1);
  });

  it("holds the slot even if the stamp is lost", async () => {
    await notification("abe", A, "a-shared");
    await runDigests(MONDAY_9_UTC);
    await env.DB.prepare(
      "UPDATE notification_prefs SET prefs_json = json_remove(prefs_json, '$.lastDigestAt')",
    ).run();
    expect(await runDigests(MONDAY_9_UTC)).toBe(0);
    expect(queued()).toHaveLength(1);
  });

  it("sends nothing when there is nothing unread", async () => {
    await notification("abe", A, "a-shared", { read: true });
    expect(await runDigests(MONDAY_9_UTC)).toBe(0);
    expect(queued()).toHaveLength(0);
    expect((await getPrefs("abe")).lastDigestAt).toBeUndefined();
  });

  it("sends nothing while the master switch is off", async () => {
    await setPrefs("abe", enabled({ discordDmEnabled: false }));
    await notification("abe", A, "a-shared");
    expect(await runDigests(MONDAY_9_UTC)).toBe(0);
    expect(queued()).toHaveLength(0);
  });

  it("only covers notifications since the last digest", async () => {
    await setPrefs("abe", enabled({ lastDigestAt: "2026-09-27T08:00:00.000Z" }));
    await notification("abe", A, "a-shared", { createdAt: "2026-09-26T12:00:00.000Z" });
    await notification("abe", A, "a-shared", { createdAt: "2026-09-28T01:00:00.000Z" });
    await runDigests(MONDAY_9_UTC);
    expect(queued()[0]!.content).toContain("1 unread in");
  });

  it("only names pages the recipient can still view", async () => {
    await notification("abe", A, "a-shared");
    await notification("abe", A, "a-secret", { actor: "ann" });
    await runDigests(MONDAY_9_UTC);
    const text = queued()[0]!.content;
    expect(text).toContain("2 unread");
    expect(text).toContain("*Roadmap*");
    expect(text).toContain("<https://easel.test/w/");
    expect(text).not.toContain("Hidden plan");
    expect(text).not.toContain("a-secret");
    expect(text).toContain("mentioned you in a page");
  });

  it("groups by workspace and skips workspaces the person left", async () => {
    await notification("abe", A, "a-shared");
    await notification("abe", B, "b-shared");
    await runDigests(MONDAY_9_UTC);
    const text = queued()[0]!.content;
    expect(text).toContain("**Your Easel digest** — 2 unread across 2 workspaces");
    expect(text).toMatch(/^__[^_\n]+__$/m);

    env.jobs.length = 0;
    await env.DB.prepare("DELETE FROM jobs_dedup").run();
    await setPrefs("abe", enabled());
    await seedMembership(env, B, "abe", "member", "removed");
    await runDigests(MONDAY_9_UTC);
    const after = queued()[0]!.content;
    expect(after).toContain("1 unread in");
    expect(after).not.toContain("Bravo launch");
    expect(after).toContain("/w/easel/");
    expect(after).not.toContain("/w/bravo/");
  });

  it("truncates to ten lines and stays within the Discord limit", async () => {
    await env.DB.prepare("UPDATE pages SET title = ? WHERE id = 'a-shared'")
      .bind(`${"Very long title ".repeat(20)}*bold* @everyone`)
      .run();
    for (let i = 0; i < 30; i++) await notification("abe", A, "a-shared");
    await runDigests(MONDAY_9_UTC);
    const text = queued()[0]!.content;
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(10);
    expect(text).toContain("and 20 more");
    expect(text).toContain("30 unread");
    expect(text).not.toContain("*bold*");
  });

  it("delivers the queued message as a plain DM to the recipient only", async () => {
    await notification("abe", A, "a-shared");
    await runDigests(MONDAY_9_UTC);
    await handleJob(queued()[0] as any);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe("dm-d-abe");
    expect(sent[0]!.body.allowed_mentions).toEqual({ parse: [] });
    expect(sent[0]!.content.length).toBeLessThanOrEqual(2000);

    await setPrefs("abe", enabled({ discordDmEnabled: false }));
    await handleJob(queued()[0] as any);
    expect(sent).toHaveLength(1);
  });

  it("reads notifications for many users in bounded queries", async () => {
    for (let i = 0; i < 30; i++) {
      await seedUser(env, `m${i}`, "member");
      await setPrefs(`m${i}`, enabled());
      await notification(`m${i}`, A, "a-shared");
    }
    const spy = vi.spyOn(env.DB, "prepare");
    expect(await runDigests(MONDAY_9_UTC)).toBe(30);
    const reads = spy.mock.calls.filter(([sql]) => String(sql).includes("FROM notifications n"));
    expect(reads.length).toBe(2);
    expect(queued()).toHaveLength(30);
  });
});

describe("test dm endpoint", () => {
  const as = (id: string) => setRequestHeaders({ "x-easel-test-user": id, "x-easel-workspace": A });
  const asAbe = () => as("abe");

  it("messages only the caller", async () => {
    asAbe();
    const res = await call(testDmRoute, { method: "POST", body: {} });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe("dm-d-abe");
    expect(sent[0]!.body.allowed_mentions).toEqual({ parse: [] });
  });

  it("is rate limited", async () => {
    await seedUser(env, "rl", "member");
    as("rl");
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++)
      statuses.push((await call(testDmRoute, { method: "POST", body: {} })).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(sent).toHaveLength(3);
  });

  it("fails when discord is not configured", async () => {
    env.DISCORD_BOT_TOKEN = undefined;
    await seedUser(env, "nt", "member");
    as("nt");
    expect((await call(testDmRoute, { method: "POST", body: {} })).status).toBe(400);
  });

  it("requires a signed in user", async () => {
    setRequestHeaders({});
    expect((await call(testDmRoute, { method: "POST", body: {} })).status).toBe(401);
    expect(sent).toHaveLength(0);
  });
});
