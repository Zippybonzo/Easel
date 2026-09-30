import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow, updateRowValues } = await import("@/server/db/queries/row-writes");
const { handleJob } = await import("@/server/queue/handlers");
const { consumeBatch } = await import("@/server/queue/consumer");
const { runHourlyCron } = await import("@/server/cron");
const { localClear } = await import("@/server/cache/local");
const { invalidateWorkspace } = await import("@/server/tenancy/workspaces");
const logic = await import("@/server/automations/logic");
const store = await import("@/server/automations/store");
const { runDueAutomations } = await import("@/server/automations/schedule");
const { takeRun } = await import("@/server/automations/run");
const { GET: listRoute, POST: createRoute } = await import(
  "@app/api/databases/[databaseId]/automations/route"
);
const { PATCH: patchRoute, DELETE: deleteRoute } = await import(
  "@app/api/databases/[databaseId]/automations/[automationId]/route"
);

const HOOK =
  "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_-ABCDEF";
const B = "ws-b";

let env: TestEnv;
let databaseId: string;
let otherDatabaseId: string;
let stage: any;
let owner: any;
let due: any;
let doneId: string;
let todoId: string;
let fetchMock: ReturnType<typeof vi.fn>;

const automationJobs = () => env.jobs.filter((j) => j.body.type === "automation");

async function drain() {
  for (let guard = 0; guard < 20; guard++) {
    const pending = automationJobs();
    if (!pending.length) return;
    env.jobs.splice(0, env.jobs.length, ...env.jobs.filter((j) => j.body.type !== "automation"));
    for (const job of pending) await handleJob(job.body);
  }
}

const trigger = (over: Record<string, unknown> = {}) => ({
  type: "property_edited" as const,
  propertyId: stage.id,
  ...over,
});

const input = (over: Record<string, unknown> = {}) => ({
  name: "Automation",
  triggers: [trigger()],
  filter: null,
  actions: [{ type: "set_properties", values: { [owner.id]: { kind: "me" } } }],
  ...over,
});

async function make(over: Record<string, unknown> = {}, who = "alice") {
  const record = await store.createAutomation({ id: who } as any, databaseId, DEFAULT_WORKSPACE, {
    ...input(),
    ...over,
  } as any);
  return record.id;
}

const record = async (id: string) =>
  (await rows<any>(env, "SELECT * FROM database_automations WHERE id = ?", [id]))[0];

const newRow = async (values: Record<string, unknown> = {}, title = "Task") =>
  (await createRow({ databaseId, actorId: "alice", title, values })).id;

const valueAt = async (pageId: string, propertyId: string) => {
  const r = (
    await rows<any>(
      env,
      "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
      [pageId, propertyId],
    )
  )[0];
  return r?.value_json ? JSON.parse(r.value_json) : null;
};

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "carl", "member", { workspaceId: B });
  await seedTeamspace(env, "ts", { members: { alice: "owner", bob: "editor", gus: "editor" } });
  await seedTeamspace(env, "ts-b", { workspaceId: B, members: { carl: "owner" } });
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts",
      title: "Tasks",
      actorId: "alice",
      withDefaultProperties: false,
    })
  ).databaseId;
  otherDatabaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts",
      title: "Log",
      actorId: "alice",
      withDefaultProperties: false,
    })
  ).databaseId;
  stage = await createProperty({
    databaseId,
    name: "Stage",
    type: "select",
    actorId: "alice",
    options: [{ name: "Todo" }, { name: "Done" }],
  });
  todoId = stage.options[0].id;
  doneId = stage.options[1].id;
  owner = await createProperty({ databaseId, name: "Owner", type: "person", actorId: "alice" });
  due = await createProperty({ databaseId, name: "Due", type: "date", actorId: "alice" });
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  env.jobs.length = 0;
  localClear();
  signIn("alice");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trigger matching and conditions", () => {
  it("matches page_added, property_edited and schedule events", () => {
    const now = new Date();
    const env2 = { now, userId: null };
    const map = new Map([[stage.id, stage]]);
    expect(
      logic.triggerMatches({ type: "page_added" }, { type: "page_added" }, null, map, env2),
    ).toBe(true);
    expect(
      logic.triggerMatches({ type: "page_added" }, { type: "property_edited" }, null, map, env2),
    ).toBe(false);
    expect(
      logic.triggerMatches(
        trigger(),
        { type: "property_edited", propertyIds: [stage.id] },
        null,
        map,
        env2,
      ),
    ).toBe(true);
    expect(
      logic.triggerMatches(
        trigger(),
        { type: "property_edited", propertyIds: ["other"] },
        null,
        map,
        env2,
      ),
    ).toBe(false);
    expect(
      logic.triggerMatches(
        { type: "schedule", frequency: "daily", hour: 9, timezone: "UTC" },
        { type: "schedule" },
        null,
        map,
        env2,
      ),
    ).toBe(true);
  });

  it("only fires 'to value' triggers when the new value matches", () => {
    const map = new Map([[stage.id, stage]]);
    const to = { operator: "is", value: doneId };
    const event = { type: "property_edited" as const, propertyIds: [stage.id] };
    const row = (value: string) => ({ id: "r", values: { [stage.id]: value } }) as any;
    const env2 = { now: new Date(), userId: null };
    expect(logic.triggerMatches(trigger({ to }), event, row(doneId), map, env2)).toBe(true);
    expect(logic.triggerMatches(trigger({ to }), event, row(todoId), map, env2)).toBe(false);
  });

  it("runs actions only for rows that pass the condition", async () => {
    const id = await make({
      triggers: [{ type: "page_added" }],
      filter: { op: "and", conditions: [{ property: stage.id, operator: "is", value: doneId }] },
    });
    const pass = await newRow({ [stage.id]: doneId }, "pass");
    const fail = await newRow({ [stage.id]: todoId }, "fail");
    await drain();
    expect(await valueAt(pass, owner.id)).toEqual(["alice"]);
    expect(await valueAt(fail, owner.id)).toBeNull();
    expect((await record(id)).run_count).toBe(1);
  });

  it("computes the next schedule slot in a time zone", () => {
    const next = logic.nextScheduledRun(
      { type: "schedule", frequency: "daily", hour: 9, timezone: "Asia/Tokyo" },
      new Date("2026-03-01T00:30:00Z"),
    );
    expect(next.toISOString()).toBe("2026-03-02T00:00:00.000Z");
    const weekly = logic.nextScheduledRun(
      { type: "schedule", frequency: "weekly", weekday: 3, hour: 14, timezone: "UTC" },
      new Date("2026-03-01T00:00:00Z"),
    );
    expect(weekly.toISOString()).toBe("2026-03-04T14:00:00.000Z");
  });
});

describe("discord helpers", () => {
  it("accepts only discord webhook URLs", () => {
    for (const ok of [
      HOOK,
      HOOK.replace("discord.com", "discordapp.com"),
      HOOK.replace("/api/", "/api/v10/"),
    ])
      expect(logic.isDiscordWebhookUrl(ok)).toBe(true);
    for (const bad of [
      "http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com.evil.test/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://evil.test/https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://user:pw@discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com:8443/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://discord.com/api/channels/123456789012345678/messages",
      "https://ptb.discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "https://localhost/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      "not a url",
      "",
      null,
    ])
      expect(logic.isDiscordWebhookUrl(bad)).toBe(false);
  });

  it("renders templates case-insensitively and blanks unknown variables", () => {
    const vars = logic.variableMap({ Page: "Launch", "Due date": "Friday" });
    expect(logic.renderTemplate("{{page}} is due {{ Due date }}{{missing}}!", vars)).toBe(
      "Launch is due Friday!",
    );
  });

  it("rejects an invalid custom URL when saving and never stores the response in the clear", async () => {
    const bad = await call(createRoute, {
      params: { databaseId },
      body: input({
        actions: [{ type: "discord", target: "custom", url: "https://evil.test/x", message: "hi" }],
      }),
    });
    expect(bad.status).toBe(400);

    const ok = await call(createRoute, {
      params: { databaseId },
      body: input({ actions: [{ type: "discord", target: "custom", url: HOOK, message: "hi" }] }),
    });
    expect(ok.status).toBe(201);
    expect(JSON.stringify(ok.body)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(ok.body.automation.actions[0].keepUrl).toBe(true);

    const kept = await call(patchRoute, {
      method: "PATCH",
      params: { databaseId, automationId: ok.body.automation.id },
      body: { name: "Renamed", actions: ok.body.automation.actions },
    });
    expect(kept.status).toBe(200);
    expect(JSON.parse((await record(ok.body.automation.id)).actions_json)[0].url).toBe(HOOK);
  });
});

describe("actions", () => {
  it("sets properties from static values, me, author, now and relative dates", async () => {
    await make({
      triggers: [{ type: "page_added" }],
      actions: [
        {
          type: "set_properties",
          values: {
            [stage.id]: { kind: "value", value: doneId },
            [owner.id]: { kind: "author" },
            [due.id]: { kind: "relative", amount: 2, unit: "day" },
          },
        },
      ],
    });
    signIn("bob");
    const page = (await createRow({ databaseId, actorId: "bob", title: "T" })).id;
    await drain();
    expect(await valueAt(page, stage.id)).toBe(doneId);
    expect(await valueAt(page, owner.id)).toEqual(["bob"]);
    const start = new Date((await valueAt(page, due.id)).start).getTime();
    expect(Math.abs(start - (Date.now() + 2 * 86_400_000))).toBeLessThan(86_400_000 + 5000);

    await make({
      name: "now",
      triggers: [trigger()],
      actions: [{ type: "set_properties", values: { [due.id]: { kind: "now" } } }],
    });
    await updateRowValues(page, { [stage.id]: todoId }, "bob");
    await drain();
    const stamped = await valueAt(page, due.id);
    expect(stamped.hasTime).toBe(true);
    expect(Math.abs(new Date(stamped.start).getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("adds a page to another database with preset values and a templated title", async () => {
    const logStatus = await createProperty({
      databaseId: otherDatabaseId,
      name: "Kind",
      type: "select",
      actorId: "alice",
      options: [{ name: "Event" }],
    });
    await make({
      actions: [
        {
          type: "add_page",
          databaseId: otherDatabaseId,
          title: "{{Page}} changed",
          values: { [logStatus.id]: { kind: "value", value: logStatus.options![0]!.id } },
        },
      ],
    });
    const page = await newRow({}, "Ship");
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    await drain();
    const created = await rows<any>(env, "SELECT id, title FROM pages WHERE database_id = ?", [
      otherDatabaseId,
    ]);
    expect(created.map((r) => r.title)).toEqual(["Ship changed"]);
    expect(await valueAt(created[0].id, logStatus.id)).toBe(logStatus.options![0]!.id);
  });

  it("notifies people from a person property, chosen members and the author, skipping non-members", async () => {
    await seedUser(env, "dee", "member", { workspaceId: null });
    await make({
      actions: [
        {
          type: "notify",
          propertyIds: [owner.id],
          userIds: ["bob"],
          author: true,
          message: "{{Page}} moved to {{Stage}}",
        },
      ],
    });
    const page = await newRow({ [owner.id]: ["alice", "dee"] }, "Ship");
    await updateRowValues(page, { [stage.id]: doneId }, "bob");
    await drain();
    const sent = await rows<any>(
      env,
      "SELECT user_id, page_id, payload_json FROM notifications WHERE kind = 'automation'",
    );
    expect(sent.map((n) => n.user_id).sort()).toEqual(["alice", "bob"]);
    expect(JSON.parse(sent[0].payload_json).snippet).toBe("Ship moved to Done");
    expect(sent[0].page_id).toBe(page);
  });

  it("posts to the workspace webhook and to a custom webhook with the rendered message", async () => {
    await env.DB.prepare("UPDATE workspace SET discord_webhook_url = ? WHERE id = ?")
      .bind(HOOK.replace("123456789012345678", "999999999999999999"), DEFAULT_WORKSPACE)
      .run();
    invalidateWorkspace();
    await make({
      actions: [
        {
          type: "discord",
          target: "workspace",
          message: "**{{Page}}** -> {{Stage}} by {{Author}} {{Link}}",
        },
        { type: "discord", target: "custom", url: HOOK, message: "custom {{Count}}" },
      ],
    });
    const page = await newRow({}, "Ship");
    await updateRowValues(page, { [stage.id]: doneId }, "bob");
    await drain();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [workspaceCall, customCall] = fetchMock.mock.calls as any[];
    expect(workspaceCall[0]).toContain("/999999999999999999/");
    const body = JSON.parse(workspaceCall[1].body);
    expect(body.content).toBe(`**Ship** -> Done by bob http://localhost/${page}`);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(customCall[0]).toBe(HOOK);
    expect(JSON.parse(customCall[1].body).content).toBe("custom 1");
  });

  it("records the failure when Discord rejects the message or no webhook is configured", async () => {
    const id = await make({
      actions: [{ type: "discord", target: "workspace", message: "hello" }],
    });
    const page = await newRow();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    await drain();
    expect((await record(id)).last_error).toMatch(/no Discord webhook/);
    expect(fetchMock).not.toHaveBeenCalled();

    const custom = await make({
      name: "custom",
      actions: [{ type: "discord", target: "custom", url: HOOK, message: "hello" }],
    });
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 404 }));
    await updateRowValues(page, { [stage.id]: todoId }, "alice");
    await drain();
    expect((await record(custom)).last_error).toMatch(/404/);
    expect((await record(custom)).run_count).toBe(1);
  });
});

describe("running and guarding", () => {
  it("creates no job when the database has no enabled automations, and caches that for 30 seconds", async () => {
    const page = await newRow();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    expect(automationJobs()).toHaveLength(0);

    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO database_automations (id, workspace_id, database_id, name, enabled, trigger_json, actions_json, created_by, created_at, updated_at, run_count)
       VALUES ('raw', ?, ?, 'raw', 1, ?, '[]', 'alice', ?, ?, 0)`,
    )
      .bind(
        DEFAULT_WORKSPACE,
        databaseId,
        JSON.stringify({ triggers: [trigger()], filter: null }),
        now,
        now,
      )
      .run();
    await updateRowValues(page, { [stage.id]: todoId }, "alice");
    expect(automationJobs()).toHaveLength(0);

    localClear();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    expect(automationJobs()).toHaveLength(1);
  });

  it("only queues for properties an enabled automation cares about, and skips no-op edits", async () => {
    await make();
    const page = await newRow();
    await updateRowValues(page, { [due.id]: { start: new Date().toISOString() } }, "alice");
    expect(automationJobs()).toHaveLength(0);
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    expect(automationJobs()).toHaveLength(1);
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    expect(automationJobs()).toHaveLength(1);
  });

  it("queues one job per new page, none for templates, and respects disabling", async () => {
    const id = await make({ triggers: [{ type: "page_added" }] });
    await newRow();
    expect(automationJobs()).toHaveLength(1);
    await createRow({ databaseId, actorId: "alice", isTemplate: true });
    expect(automationJobs()).toHaveLength(1);
    await call(patchRoute, {
      method: "PATCH",
      params: { databaseId, automationId: id },
      body: { enabled: false },
    });
    await newRow();
    expect(automationJobs()).toHaveLength(1);
  });

  it("does not re-trigger itself when an action edits the property it listens to", async () => {
    const id = await make({
      actions: [
        { type: "set_properties", values: { [stage.id]: { kind: "value", value: todoId } } },
      ],
    });
    const page = await newRow();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    expect(automationJobs()).toHaveLength(1);
    await drain();
    expect(await valueAt(page, stage.id)).toBe(todoId);
    expect(automationJobs()).toHaveLength(0);
    expect((await record(id)).run_count).toBe(1);
  });

  it("does not chain into pages that an automation adds", async () => {
    await make({
      actions: [{ type: "add_page", databaseId, title: "Copy", values: {} }],
      triggers: [{ type: "page_added" }],
    });
    await newRow();
    await drain();
    expect(
      (await rows(env, "SELECT id FROM pages WHERE database_id = ?", [databaseId])).length,
    ).toBe(2);
    expect(automationJobs()).toHaveLength(0);
  });

  it("drops identical events within the dedupe window", async () => {
    const id = await make({
      actions: [{ type: "discord", target: "custom", url: HOOK, message: "hi" }],
    });
    const page = await newRow();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    const job = automationJobs()[0]!.body;
    env.jobs.length = 0;
    const message = () => ({ body: job, attempts: 1, ack: vi.fn(), retry: vi.fn() });
    const first = message();
    const second = message();
    await consumeBatch({ messages: [first, second] } as any);
    expect(first.ack).toHaveBeenCalled();
    expect(second.ack).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await record(id)).run_count).toBe(1);
  });

  it("disables the automation when its creator lost membership or edit access", async () => {
    const gone = await make({}, "bob");
    const demoted = await make({ name: "demoted" }, "bob");
    const page = await newRow();
    await seedMembership(env, DEFAULT_WORKSPACE, "bob", "member", "removed");
    localClear();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    await drain();
    for (const id of [gone, demoted]) {
      const r = await record(id);
      expect(r.enabled).toBe(0);
      expect(r.last_error).toMatch(/no longer/);
      expect(r.run_count).toBe(0);
    }
    expect(await valueAt(page, owner.id)).toBeNull();

    await seedMembership(env, DEFAULT_WORKSPACE, "bob", "member", "active");
    const viewer = await make({ name: "viewer" }, "bob");
    await env.DB.prepare(
      "UPDATE teamspace_members SET role = 'viewer' WHERE user_id = 'bob'",
    ).run();
    localClear();
    await updateRowValues(page, { [stage.id]: todoId }, "alice");
    await drain();
    expect((await record(viewer)).enabled).toBe(0);
    expect(await valueAt(page, owner.id)).toBeNull();
  });

  it("stops at the workspace hourly cap", async () => {
    const id = await make();
    const bucket = new Date().toISOString().slice(0, 13);
    await env.DB.prepare(
      "INSERT INTO automation_rate (workspace_id, bucket, runs) VALUES (?, ?, 1000)",
    )
      .bind(DEFAULT_WORKSPACE, bucket)
      .run();
    const page = await newRow();
    await updateRowValues(page, { [stage.id]: doneId }, "alice");
    await drain();
    expect(await valueAt(page, owner.id)).toBeNull();
    expect((await record(id)).last_error).toMatch(/1000 automation runs/);
    expect(await takeRun(DEFAULT_WORKSPACE)).toBe(false);
    expect(await takeRun(B)).toBe(true);
  });

  it("does nothing in a suspended workspace", async () => {
    await make({ triggers: [{ type: "page_added" }] });
    const page = await newRow();
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?")
      .bind(DEFAULT_WORKSPACE)
      .run();
    invalidateWorkspace();
    await drain();
    expect(await valueAt(page, owner.id)).toBeNull();
  });
});

describe("schedules", () => {
  it("queues due automations once, moves the next run forward and runs the actions for matching rows", async () => {
    const id = await make({
      triggers: [{ type: "schedule", frequency: "daily", hour: 9, timezone: "UTC" }],
      filter: { op: "and", conditions: [{ property: stage.id, operator: "is", value: doneId }] },
      actions: [
        { type: "set_properties", values: { [owner.id]: { kind: "me" } } },
        { type: "discord", target: "custom", url: HOOK, message: "{{Count}} done" },
      ],
    });
    const hit = await newRow({ [stage.id]: doneId }, "hit");
    const miss = await newRow({ [stage.id]: todoId }, "miss");
    env.jobs.length = 0;

    expect(await runDueAutomations()).toBe(0);
    const past = new Date(Date.now() - 60_000).toISOString();
    await env.DB.prepare("UPDATE database_automations SET next_run_at = ? WHERE id = ?")
      .bind(past, id)
      .run();
    expect(await runDueAutomations()).toBe(1);
    expect(await runDueAutomations()).toBe(0);
    expect(new Date((await record(id)).next_run_at).getTime()).toBeGreaterThan(Date.now());

    await drain();
    expect(await valueAt(hit, owner.id)).toEqual(["alice"]);
    expect(await valueAt(miss, owner.id)).toBeNull();
    expect(JSON.parse((fetchMock.mock.calls[0] as any)[1].body).content).toBe("1 done");
    expect((await record(id)).run_count).toBe(1);
  });

  it("skips disabled automations and runs from the hourly cron", async () => {
    const id = await make({
      triggers: [{ type: "schedule", frequency: "daily", hour: 9, timezone: "UTC" }],
    });
    const past = new Date(Date.now() - 60_000).toISOString();
    await env.DB.prepare(
      "UPDATE database_automations SET next_run_at = ?, enabled = 0 WHERE id = ?",
    )
      .bind(past, id)
      .run();
    expect(await runDueAutomations()).toBe(0);
    await env.DB.prepare("UPDATE database_automations SET enabled = 1 WHERE id = ?").bind(id).run();
    const result = await runHourlyCron();
    expect(result.automations).toBe(1);
  });
});

describe("access and workspace isolation", () => {
  const post = (body: unknown = input(), id = databaseId) =>
    call(createRoute, { params: { databaseId: id }, body });

  it("lets a member with full access manage automations", async () => {
    const created = await post();
    expect(created.status).toBe(201);
    const listed = await call(listRoute, { params: { databaseId } });
    expect(listed.body.canManage).toBe(true);
    expect(listed.body.automations).toHaveLength(1);
    const id = created.body.automation.id;
    expect(
      (
        await call(patchRoute, {
          method: "PATCH",
          params: { databaseId, automationId: id },
          body: { name: "New" },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call(deleteRoute, { method: "DELETE", params: { databaseId, automationId: id } }))
        .status,
    ).toBe(200);
    expect((await call(listRoute, { params: { databaseId } })).body.automations).toHaveLength(0);
  });

  it("refuses editors without full access and guests", async () => {
    signIn("bob");
    expect((await post()).status).toBe(403);
    const list = await call(listRoute, { params: { databaseId } });
    expect(list.body).toMatchObject({ canManage: false, automations: [] });
    await seedShare(env, databaseId, "user", "gus", "full");
    localClear();
    signIn("gus");
    expect((await post()).status).toBe(403);
    expect((await call(listRoute, { params: { databaseId } })).body.canManage).toBe(false);
  });

  it("cannot reach or target another workspace", async () => {
    const created = await post();
    signIn("carl");
    expect((await call(listRoute, { params: { databaseId } })).status).toBe(404);
    expect(
      (
        await call(patchRoute, {
          method: "PATCH",
          params: { databaseId, automationId: created.body.automation.id },
          body: { name: "x" },
        })
      ).status,
    ).toBe(404);

    const foreign = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-b",
        title: "Theirs",
        actorId: "carl",
        workspaceId: B,
        withDefaultProperties: false,
      })
    ).databaseId;
    signIn("alice");
    const cross = await post(
      input({ actions: [{ type: "add_page", databaseId: foreign, values: {} }] }),
    );
    expect([400, 404]).toContain(cross.status);
  });

  it("scopes jobs to the automation's own workspace and database", async () => {
    const id = await make({ triggers: [{ type: "page_added" }] });
    const otherId = await make({ triggers: [{ type: "page_added" }], name: "other" });
    await env.DB.prepare("UPDATE database_automations SET workspace_id = ? WHERE id = ?")
      .bind(B, otherId)
      .run();
    const page = await newRow();
    await drain();
    expect((await record(id)).run_count).toBe(1);
    expect((await record(otherId)).run_count).toBe(0);
    expect(await valueAt(page, owner.id)).toEqual(["alice"]);
  });

  it("checks people, options and properties when saving", async () => {
    expect(
      (await post(input({ actions: [{ type: "notify", propertyIds: [], userIds: ["carl"] }] })))
        .status,
    ).toBe(400);
    expect(
      (await post(input({ actions: [{ type: "notify", propertyIds: [stage.id], userIds: [] }] })))
        .status,
    ).toBe(400);
    expect(
      (
        await post(
          input({
            actions: [
              { type: "set_properties", values: { [stage.id]: { kind: "value", value: "nope" } } },
            ],
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          input({ actions: [{ type: "set_properties", values: { [stage.id]: { kind: "me" } } }] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await post(input({ triggers: [{ type: "property_edited", propertyId: "ghost" }] }))).status,
    ).toBe(400);
    expect((await post(input({ name: "" }))).status).toBe(400);
  });
});
