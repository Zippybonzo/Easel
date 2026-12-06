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

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow, updateRowValues, bulkUpdateRows } = await import(
  "@/server/db/queries/row-writes"
);
const { setShare, removeShare } = await import("@/server/db/queries/shares");
const { defaultPrefs, setPrefs } = await import("@/server/db/queries/notifications");
const { handleJob } = await import("@/server/queue/handlers");
const deferred = await import("@/server/notifications/deferred");
const { POST: mentionRoute, GET: pagePeopleRoute } = await import(
  "@app/api/pages/[pageId]/mentions/route"
);

let env: TestEnv;
let sent: { body: any; delaySeconds?: number }[];
let teamDb: string;
let assignee: string;

const notifyJobs = (kind?: string) =>
  sent.filter((j) => j.body.type === "notify" && (!kind || j.body.kind === kind));
const inbox = (userId: string) =>
  rows<{ kind: string; page_id: string; actor_id: string; payload_json: string }>(
    env,
    "SELECT kind, page_id, actor_id, payload_json FROM notifications WHERE user_id = ? ORDER BY created_at",
    [userId],
  );
const runAll = async (kind: string) => {
  for (const job of notifyJobs(kind)) await handleJob(job.body);
};

beforeEach(async () => {
  env = installTestEnv();
  sent = [];
  env.JOBS.send = (async (body: unknown, options?: { delaySeconds?: number }) => {
    sent.push({ body, delaySeconds: options?.delaySeconds });
  }) as any;
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "carl");
  await seedTeamspace(env, "ts-open");
  teamDb = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Tasks",
      actorId: "alice",
    })
  ).databaseId;
  assignee = (
    await createProperty({ databaseId: teamDb, name: "Assignee", type: "person", actorId: "alice" })
  ).id;
});

describe("assignment diff", () => {
  const props = [
    { id: "p1", type: "person", config: { notifyOnAssign: true } },
    { id: "p2", type: "person", config: { notifyOnAssign: false } },
    { id: "s", type: "select", config: {} },
  ];

  it("finds people newly added, not the actor, not muted properties", () => {
    const added = deferred.addedAssignees(
      props,
      { p1: ["bob"], p2: [] },
      { p1: ["bob", "carl", "alice"], p2: ["dan"], s: "x" },
      "alice",
    );
    expect([...added]).toEqual([["carl", ["p1"]]]);
  });

  it("ignores properties the edit didn't touch and removals", () => {
    expect(deferred.addedAssignees(props, { p1: ["bob"] }, {}, "alice").size).toBe(0);
    expect(deferred.addedAssignees(props, { p1: ["bob"] }, { p1: [] }, "alice").size).toBe(0);
  });

  it("reads stored values in either shape", () => {
    expect(deferred.holdsPerson('["bob","carl"]', "carl")).toBe(true);
    expect(deferred.holdsPerson(["bob"], "carl")).toBe(false);
    expect(deferred.holdsPerson(null, "carl")).toBe(false);
  });
});

describe("assigning someone tells them", () => {
  it("queues one delayed notification for a newly assigned person", async () => {
    const row = await createRow({ databaseId: teamDb, actorId: "alice", title: "Fix login" });
    sent = [];
    await updateRowValues(row.id, { [assignee]: ["bob", "alice"] }, "alice");
    const jobs = notifyJobs("assigned");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.body).toMatchObject({ userId: "bob", pageId: row.id, actorId: "alice" });
    expect(jobs[0]!.delaySeconds).toBe(deferred.ASSIGN_DELAY_SECONDS);

    await runAll("assigned");
    const [n] = await inbox("bob");
    expect(n).toMatchObject({ kind: "assigned", page_id: row.id, actor_id: "alice" });
    expect(JSON.parse(n!.payload_json).snippet).toBe("Assignee");
  });

  it("sends nothing if they were unassigned before the job runs", async () => {
    const row = await createRow({ databaseId: teamDb, actorId: "alice", title: "Fix login" });
    await updateRowValues(row.id, { [assignee]: ["bob"] }, "alice");
    await updateRowValues(row.id, { [assignee]: [] }, "alice");
    await runAll("assigned");
    expect(await inbox("bob")).toEqual([]);
  });

  it("sends one notification for a quick unassign and reassign", async () => {
    const row = await createRow({ databaseId: teamDb, actorId: "alice", title: "Fix login" });
    await updateRowValues(row.id, { [assignee]: ["bob"] }, "alice");
    await updateRowValues(row.id, { [assignee]: [] }, "alice");
    await updateRowValues(row.id, { [assignee]: ["bob"] }, "alice");
    expect(notifyJobs("assigned")).toHaveLength(2);
    await runAll("assigned");
    expect(await inbox("bob")).toHaveLength(1);
  });

  it("keeps private rows private", async () => {
    const privateDb = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: "ws-default",
        parentId: null,
        title: "Mine",
        actorId: "alice",
      })
    ).databaseId;
    const prop = await createProperty({
      databaseId: privateDb,
      name: "Owner",
      type: "person",
      actorId: "alice",
    });
    const row = await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret" });
    sent = [];
    await updateRowValues(row.id, { [prop.id]: ["bob"] }, "alice");
    expect(notifyJobs("assigned")).toEqual([]);
  });

  it("skips templates, new rows' starting values and muted properties", async () => {
    const template = await createRow({
      databaseId: teamDb,
      actorId: "alice",
      title: "Template",
      isTemplate: true,
    });
    const muted = await createProperty({
      databaseId: teamDb,
      name: "Watcher",
      type: "person",
      config: { limit: "multiple", notifyOnAssign: false },
      actorId: "alice",
    });
    sent = [];
    await updateRowValues(template.id, { [assignee]: ["bob"] }, "alice");
    await createRow({ databaseId: teamDb, actorId: "alice", values: { [assignee]: ["bob"] } });
    const row = await createRow({ databaseId: teamDb, actorId: "alice", title: "Row" });
    await updateRowValues(row.id, { [muted.id]: ["bob"] }, "alice");
    expect(notifyJobs("assigned")).toEqual([]);
  });

  it("notifies a person assigned on creation by hand, never the creator", async () => {
    sent = [];
    const row = await createRow({
      databaseId: teamDb,
      actorId: "alice",
      values: { [assignee]: ["bob", "alice"] },
      notifyAssignees: true,
    });
    const jobs = notifyJobs("assigned");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.body).toMatchObject({ userId: "bob", pageId: row.id, actorId: "alice" });
  });

  it("sends one notification per person for a bulk edit, opening the database", async () => {
    const a = await createRow({ databaseId: teamDb, actorId: "alice", title: "Fix login" });
    const b = await createRow({ databaseId: teamDb, actorId: "alice", title: "Ship docs" });
    const c = await createRow({ databaseId: teamDb, actorId: "alice", title: "Plan" });
    sent = [];
    await bulkUpdateRows([a.id, b.id, c.id], { [assignee]: ["bob", "carl"] }, "alice");
    const jobs = notifyJobs("assigned");
    expect(jobs.map((j) => j.body.userId).sort()).toEqual(["bob", "carl"]);
    expect(jobs[0]!.body.payload.rowIds).toEqual([a.id, b.id, c.id]);

    await updateRowValues(c.id, { [assignee]: ["carl"] }, "alice");
    await runAll("assigned");
    const [n] = await inbox("bob");
    expect(n!.page_id).toBe(teamDb);
    expect(JSON.parse(n!.payload_json).snippet).toBe("Fix login and Ship docs");
  });

  it("respects the person's notification settings", async () => {
    await setPrefs("bob", {
      ...defaultPrefs(),
      inApp: { ...defaultPrefs().inApp, assigned: false },
    });
    const row = await createRow({ databaseId: teamDb, actorId: "alice", title: "Fix login" });
    await updateRowValues(row.id, { [assignee]: ["bob"] }, "alice");
    await runAll("assigned");
    expect(await inbox("bob")).toEqual([]);
  });
});

describe("page @-mentions notify", () => {
  const mention = (id: string, label = id) => ({
    type: "mention",
    props: { kind: "user", id, label },
  });
  const para = (id: string, content: unknown[], children: unknown[] = []) => ({
    id,
    type: "paragraph",
    props: {},
    content,
    children,
  });

  it("finds the mention in its block, or wherever it moved", () => {
    const doc = [
      para("b1", [{ type: "text", text: "Hi " }, mention("bob", "Bob")]),
      para("b2", [], [para("b3", [{ type: "text", text: "ask " }, mention("carl", "Carl")])]),
      {
        id: "t1",
        type: "table",
        content: { type: "tableContent", rows: [{ cells: [[mention("dan", "Dan")]] }] },
      },
    ];
    expect(deferred.findMention(doc, "bob", "b1")).toEqual({ blockId: "b1", text: "Hi @Bob" });
    expect(deferred.findMention(doc, "carl", "gone")).toEqual({ blockId: "b3", text: "ask @Carl" });
    expect(deferred.findMention(doc, "dan", "t1")?.blockId).toBe("t1");
    expect(deferred.findMention(doc, "erin", "b1")).toBeNull();
    expect(deferred.mentionedUserIds(doc).sort()).toEqual(["bob", "carl", "dan"]);
  });

  it("queues a delayed mention for an editor picking someone who can see the page", async () => {
    await seedPage(env, "pg", { teamspaceId: "ts-open" });
    signIn("alice");
    const res = await call(mentionRoute, {
      body: { userId: "bob", blockId: "b1" },
      params: { pageId: "pg" },
    });
    expect(res.status).toBe(200);
    expect(res.body.queued).toBe(true);
    const [job] = notifyJobs("mention");
    expect(job!.delaySeconds).toBe(deferred.MENTION_DELAY_SECONDS);
    expect(job!.body).toMatchObject({
      userId: "bob",
      pageId: "pg",
      actorId: "alice",
      payload: { source: "page", blockId: "b1" },
    });
  });

  it("refuses people who can't edit and targets who aren't members, and skips non-viewers", async () => {
    await seedPage(env, "secret", { createdBy: "alice" });
    await seedUser(env, "outsider", "member", { workspaceId: null });
    await seedPage(env, "pg", { teamspaceId: "ts-open" });

    signIn("bob");
    const denied = await call(mentionRoute, {
      body: { userId: "carl", blockId: "b1" },
      params: { pageId: "secret" },
    });
    expect(denied.status).toBeGreaterThanOrEqual(400);

    signIn("alice");
    const stranger = await call(mentionRoute, {
      body: { userId: "outsider", blockId: "b1" },
      params: { pageId: "pg" },
    });
    expect(stranger.status).toBe(404);

    const hidden = await call(mentionRoute, {
      body: { userId: "bob", blockId: "b1" },
      params: { pageId: "secret" },
    });
    expect(hidden.body.queued).toBe(false);
    expect(notifyJobs("mention")).toEqual([]);
  });

  const job = (actorId = "alice", blockId = "b1") => ({
    type: "notify" as const,
    userId: "bob",
    kind: "mention",
    pageId: "pg",
    actorId,
    payload: { source: "page", blockId },
  });

  it("sends only if the mention is still in the stored page, linking to its block", async () => {
    await seedPage(env, "pg", {
      teamspaceId: "ts-open",
      snapshot: [para("b2", [{ type: "text", text: "Ping " }, mention("bob", "Bob")])],
    });
    await seedPage(env, "gone", { teamspaceId: "ts-open", snapshot: [para("b1", [])] });
    await handleJob({ ...job(), pageId: "gone" });
    expect(await inbox("bob")).toEqual([]);

    await handleJob(job());
    const [n] = await inbox("bob");
    expect(n).toMatchObject({ kind: "mention", page_id: "pg", actor_id: "alice" });
    expect(JSON.parse(n!.payload_json)).toMatchObject({ blockId: "b2", snippet: "Ping @Bob" });
  });

  it("drops repeats from the same person within ten minutes", async () => {
    await seedPage(env, "pg", {
      teamspaceId: "ts-open",
      snapshot: [para("b1", [mention("bob", "Bob")])],
    });
    await handleJob(job());
    await handleJob(job());
    expect(await inbox("bob")).toHaveLength(1);
    await handleJob(job("carl"));
    expect(await inbox("bob")).toHaveLength(2);
  });

  it("respects the person's notification settings", async () => {
    await seedPage(env, "pg", {
      teamspaceId: "ts-open",
      snapshot: [para("b1", [mention("bob", "Bob")])],
    });
    await setPrefs("bob", {
      ...defaultPrefs(),
      inApp: { ...defaultPrefs().inApp, mention: false },
    });
    await handleJob(job());
    expect(await inbox("bob")).toEqual([]);
  });

  it("lists who is around a page for the pickers", async () => {
    await seedPage(env, "pg", {
      teamspaceId: "ts-open",
      snapshot: [para("b1", [mention("carl", "Carl")])],
    });
    await setShare("pg", "user", "bob", "view", "alice");
    signIn("alice");
    const res = await call(pagePeopleRoute, { params: { pageId: "pg" } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ involved: ["carl"], sharedWith: ["bob"] });
  });
});

describe("sharing waits for Undo", () => {
  it("drops the shared-with-you notification when the share was taken back", async () => {
    await seedPage(env, "pg", { teamspaceId: "ts-open" });
    await setShare("pg", "user", "bob", "edit", "alice");
    const [shareJob] = notifyJobs("page_shared");
    expect(shareJob!.delaySeconds).toBe(deferred.SHARE_DELAY_SECONDS);
    await removeShare("pg", "user", "bob");
    await handleJob(shareJob!.body);
    expect(await inbox("bob")).toEqual([]);

    await setShare("pg", "user", "bob", "edit", "alice");
    await handleJob(notifyJobs("page_shared").at(-1)!.body);
    expect((await inbox("bob")).map((n) => n.kind)).toEqual(["page_shared"]);
  });
});
