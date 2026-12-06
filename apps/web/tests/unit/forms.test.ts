import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createView } = await import("@/server/db/queries/views");
const { submitForm, updateForm, resolvePublicForm, loadForm } = await import(
  "@/server/db/queries/forms"
);
const { issueFillToken } = await import("@/server/forms/rules");
const store = await import("@/server/automations/store");
const { PATCH: patchForm } = await import("@app/api/forms/[viewId]/route");
const { POST: submitRoute } = await import("@app/f/[token]/submit/route");
const { localClear } = await import("@/server/cache/local");

const OTHER = "ws-other";

let env: TestEnv;
let databaseId: string;
let viewId: string;
let token: string;
let ip = 0;

type Prop = { id: string; type: string; options?: { id: string; name: string }[] };
let titleId: string;
let kind: Prop;
let details: string;
let other: string;
let followUp: string;
let score: string;
let tags: Prop;
let when: string;
let files: string;
let person: string;
let flag: string;

const text = (value: string) => [{ type: "text", text: value, styles: {} }];
const nextIp = () => `10.0.0.${++ip}`;

const question = (
  id: string,
  propertyId: string,
  extra: {
    required?: boolean;
    conditional?: unknown;
    override?: Record<string, unknown>;
  } = {},
) => ({
  id,
  type: "question",
  props: {
    propertyId,
    required: !!extra.required,
    conditional: extra.conditional ? JSON.stringify(extra.conditional) : "",
    inputOverride: JSON.stringify(extra.override ?? {}),
  },
  content: [],
  children: [],
});

const optionId = (prop: Prop, name: string) => prop.options!.find((o) => o.name === name)!.id;

const rule = (questionId: string, operator: string, value?: unknown) => ({
  match: "all",
  rules: [{ questionId, operator, value }],
});

async function setup(settings: Record<string, unknown> = {}, questions?: unknown[]) {
  const document = questions ?? [
    question("q-title", titleId, { required: true }),
    question("q-kind", kind.id),
    question("q-details", details, {
      required: true,
      conditional: rule("q-kind", "is", optionId(kind, "Bug")),
    }),
    question("q-other", other, {
      conditional: rule("q-kind", "is", optionId(kind, "Other")),
    }),
    question("q-follow", followUp, { conditional: rule("q-other", "is_not_empty") }),
  ];
  const form = await updateForm(viewId, {
    document: document as any[],
    settings: { title: "Intake", requireLogin: false, accepting: true, ...settings } as any,
  });
  token = form.publicToken;
  return form;
}

const sendAnon = (answers: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  submitForm({ token, answers, ip: nextIp(), ...extra });

const sendAs = (userId: string, answers: Record<string, unknown>) =>
  submitForm({ token, answers, userId, ip: nextIp() });

const stored = async (pageId: string) => {
  const found = await rows<{ properties_cache_json: string }>(
    env,
    "SELECT properties_cache_json FROM pages WHERE id = ?",
    [pageId],
  );
  return JSON.parse(found[0]!.properties_cache_json) as Record<string, unknown>;
};

const submissionCount = async () =>
  (await rows<{ n: number }>(env, "SELECT COUNT(*) AS n FROM form_submissions"))[0]!.n;

const seedFile = (
  id: string,
  uploadedBy: string,
  over: { size?: number; mime?: string; name?: string; workspace?: string; status?: string } = {},
) =>
  env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026', '2026', ?)",
  )
    .bind(
      id,
      `uploads/${id}`,
      over.name ?? "f.png",
      over.mime ?? "image/png",
      over.size ?? 10,
      `sha-${id}`,
      uploadedBy,
      over.status ?? "ready",
      over.workspace ?? "ws-default",
    )
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, OTHER, { slug: "other" });
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "carl", "member", { workspaceId: OTHER });
  await seedTeamspace(env, "ts-open");
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Requests",
      actorId: "alice",
    })
  ).databaseId;
  viewId = (await createView({ databaseId, layout: "form", actorId: "alice", name: "Intake" })).id;
  const make = (name: string, type: string, extra: Record<string, unknown> = {}) =>
    createProperty({ databaseId, name, type: type as any, actorId: "alice", ...extra });
  titleId = (await loadForm(viewId)).properties.find((p) => p.type === "title")!.id;
  kind = (await make("Kind", "select", {
    options: [{ name: "Bug" }, { name: "Other" }],
  })) as unknown as Prop;
  details = (await make("Details", "text")).id;
  other = (await make("Other note", "text")).id;
  followUp = (await make("Follow up", "text")).id;
  score = (await make("Score", "number")).id;
  tags = (await make("Tags", "multi_select", {
    options: [{ name: "a" }, { name: "b" }, { name: "c" }],
  })) as unknown as Prop;
  when = (await make("When", "date")).id;
  files = (await make("Attachments", "files")).id;
  person = (await make("Owner", "person")).id;
  flag = (await make("Flag", "checkbox")).id;
  signIn(null);
  await setup();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("required and conditional validation", () => {
  it("rejects a missing required question", async () => {
    await expect(sendAnon({})).rejects.toMatchObject({ status: 400 });
    expect(await submissionCount()).toBe(0);
  });

  it("requires a conditional question only while it is shown", async () => {
    const bug = optionId(kind, "Bug");
    await expect(sendAnon({ [titleId]: text("x"), [kind.id]: bug })).rejects.toMatchObject({
      status: 400,
    });
    const ok = await sendAnon({
      [titleId]: text("x"),
      [kind.id]: bug,
      [details]: text("steps"),
    });
    expect(ok.pageId).toBeTruthy();
    expect(await sendAnon({ [titleId]: text("y") })).toBeTruthy();
  });

  it("drops the answers of hidden questions", async () => {
    const bug = optionId(kind, "Bug");
    const result = await sendAnon({
      [titleId]: text("x"),
      [kind.id]: bug,
      [details]: text("steps"),
      [other]: text("stale"),
    });
    const values = JSON.stringify(await stored(result.pageId));
    expect(values).toContain("steps");
    expect(values).not.toContain("stale");
  });

  it("does not let a hidden answer reveal the questions that depend on it", async () => {
    const bug = optionId(kind, "Bug");
    const result = await sendAnon({
      [titleId]: text("x"),
      [kind.id]: bug,
      [details]: text("steps"),
      [other]: text("stale"),
      [followUp]: text("chained"),
    });
    expect(JSON.stringify(await stored(result.pageId))).not.toContain("chained");

    const shown = await sendAnon({
      [titleId]: text("x"),
      [kind.id]: optionId(kind, "Other"),
      [other]: text("real"),
      [followUp]: text("chained"),
    });
    const values = JSON.stringify(await stored(shown.pageId));
    expect(values).toContain("real");
    expect(values).toContain("chained");
  });

  it("supports is, is not and contains", async () => {
    await setup({}, [
      question("q-title", titleId, { required: true }),
      question("q-a", details, { conditional: rule("q-title", "contains", "urgent") }),
      question("q-b", other, { conditional: rule("q-title", "is_not", "x") }),
    ]);
    const first = await sendAnon({
      [titleId]: text("x"),
      [details]: text("A"),
      [other]: text("B"),
    });
    const values = JSON.stringify(await stored(first.pageId));
    expect(values).not.toContain('"A"');
    expect(values).not.toContain('"B"');
    const second = await sendAnon({
      [titleId]: text("very urgent"),
      [details]: text("A"),
      [other]: text("B"),
    });
    const both = JSON.stringify(await stored(second.pageId));
    expect(both).toContain("A");
    expect(both).toContain("B");
  });

  it("rejects option ids that do not belong to the property", async () => {
    await expect(sendAnon({ [titleId]: text("x"), [kind.id]: "made-up" })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe("question options", () => {
  beforeEach(async () => {
    await setup({}, [
      question("q-title", titleId),
      question("q-score", score, { override: { min: 1, max: 5 } }),
      question("q-tags", tags.id, { override: { maxSelections: 2 } }),
      question("q-when", when, { override: { withTime: false } }),
    ]);
  });

  it("enforces number bounds", async () => {
    await expect(sendAnon({ [score]: 9 })).rejects.toMatchObject({ status: 400 });
    await expect(sendAnon({ [score]: 0 })).rejects.toMatchObject({ status: 400 });
    expect((await sendAnon({ [score]: 3 })).pageId).toBeTruthy();
  });

  it("enforces the multi-select limit", async () => {
    const ids = tags.options!.map((o) => o.id);
    await expect(sendAnon({ [tags.id]: ids })).rejects.toMatchObject({ status: 400 });
    expect((await sendAnon({ [tags.id]: ids.slice(0, 2) })).pageId).toBeTruthy();
  });

  it("stores dates without time unless the question asks for it", async () => {
    const result = await sendAnon({
      [when]: { start: "2026-05-01T13:45:00.000Z", hasTime: true },
    });
    const found = await rows<{ value_json: string }>(
      env,
      "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
      [result.pageId, when],
    );
    expect(JSON.parse(found[0]!.value_json).hasTime).toBe(false);
  });
});

describe("access modes", () => {
  it("lets anyone with the link respond anonymously", async () => {
    expect((await sendAnon({ [titleId]: text("hi") })).pageId).toBeTruthy();
    const access = await resolvePublicForm(token, null);
    expect(access.state).toBe("ok");
  });

  it("limits workspace forms to signed-in active members", async () => {
    await setup({ requireLogin: true });
    expect((await resolvePublicForm(token, null)).state).toBe("signin");
    await expect(sendAnon({ [titleId]: text("hi") })).rejects.toMatchObject({ status: 400 });
    await expect(sendAs("carl", { [titleId]: text("hi") })).rejects.toMatchObject({ status: 403 });
    await expect(sendAs("gus", { [titleId]: text("hi") })).rejects.toMatchObject({ status: 403 });
    expect((await sendAs("bob", { [titleId]: text("hi") })).pageId).toBeTruthy();
  });

  it("does not let a suspended member respond", async () => {
    await setup({ requireLogin: true });
    await seedMembership(env, "ws-default", "bob", "member", "suspended");
    await expect(sendAs("bob", { [titleId]: text("hi") })).rejects.toMatchObject({ status: 403 });
    expect((await resolvePublicForm(token, "bob")).state).toBe("members_only");
  });

  it("hides the submitter when responses are anonymous", async () => {
    const byId = await createProperty({
      databaseId,
      name: "By",
      type: "person",
      actorId: "alice",
    });
    await setup({ requireLogin: true, anonymousResponses: true });
    env.jobs.length = 0;
    const result = await sendAs("bob", { [titleId]: text("secret") });
    const submission = await rows<any>(env, "SELECT * FROM form_submissions WHERE page_id = ?", [
      result.pageId,
    ]);
    expect(submission[0].submitted_by).toBeNull();
    expect(submission[0].ip_hash).toBeNull();
    const page = await rows<any>(env, "SELECT created_by FROM pages WHERE id = ?", [result.pageId]);
    expect(page[0].created_by).not.toBe("bob");
    expect(JSON.stringify(await stored(result.pageId))).not.toContain(byId.id);
    const job = env.jobs.find((j) => j.body.type === "notify_form_submission");
    expect(job?.body.submittedBy).toBeNull();
    const activity = await rows<any>(env, "SELECT actor_id FROM activity WHERE page_id = ?", [
      result.pageId,
    ]);
    expect(activity.every((a) => a.actor_id !== "bob")).toBe(true);
  });

  it("records the submitter on signed-in forms that are not anonymous", async () => {
    await setup({ requireLogin: true });
    const result = await sendAs("bob", { [titleId]: text("named") });
    const submission = await rows<any>(env, "SELECT submitted_by FROM form_submissions");
    expect(submission[0].submitted_by).toBe("bob");
    expect(result.pageId).toBeTruthy();
  });

  it("refuses to combine anonymous responses with a recorded responder", async () => {
    signIn("alice");
    const patch = (settings: Record<string, unknown>) =>
      call(patchForm, { method: "PATCH", params: { viewId }, body: { settings } });
    expect((await patch({ requireLogin: true, onePerUser: true })).status).toBe(200);
    expect((await patch({ anonymousResponses: true })).status).toBe(400);
    expect((await patch({ onePerUser: false, anonymousResponses: true })).status).toBe(200);
  });

  it("closes the form with the toggle", async () => {
    await setup({ accepting: false });
    await expect(sendAnon({ [titleId]: text("late") })).rejects.toMatchObject({ status: 400 });
    const access = await resolvePublicForm(token, null);
    expect(access).toMatchObject({ state: "closed", reason: "closed" });
  });

  it("closes the form on the close date", async () => {
    await setup({ closesAt: "2020-01-01T00:00:00.000Z" });
    await expect(sendAnon({ [titleId]: text("late") })).rejects.toMatchObject({ status: 400 });
    expect(await resolvePublicForm(token, null)).toMatchObject({ state: "closed", reason: "date" });
    await setup({ closesAt: "2999-01-01T00:00:00.000Z" });
    expect((await sendAnon({ [titleId]: text("early") })).pageId).toBeTruthy();
    expect((await resolvePublicForm(token, null)).state).toBe("ok");
  });

  it("closes once the response limit is reached", async () => {
    await setup({ responseLimit: 1 });
    await sendAnon({ [titleId]: text("one") });
    await expect(sendAnon({ [titleId]: text("two") })).rejects.toMatchObject({ status: 400 });
    expect(await resolvePublicForm(token, null)).toMatchObject({
      state: "closed",
      reason: "limit",
    });
  });

  it("only accepts https redirects and exposes the thank-you settings", async () => {
    signIn("alice");
    const patch = (settings: Record<string, unknown>) =>
      call(patchForm, { method: "PATCH", params: { viewId }, body: { settings } });
    expect((await patch({ redirectUrl: "http://example.com" })).status).toBe(400);
    expect((await patch({ redirectUrl: "https://user:pw@example.com" })).status).toBe(400);
    expect(
      (
        await patch({
          confirmationType: "redirect",
          redirectUrl: "https://example.com/thanks",
          confirmationMessage: "Cheers",
        })
      ).status,
    ).toBe(200);
    const access = await resolvePublicForm(token, null);
    if (access.state !== "ok") throw new Error(access.state);
    expect(access.form.settings.redirectUrl).toBe("https://example.com/thanks");
    expect(access.form.settings.confirmationMessage).toBe("Cheers");
  });
});

describe("abuse protection", () => {
  it("rate limits anonymous submissions per form and address", async () => {
    const same = "203.0.113.9";
    for (let i = 0; i < 10; i++)
      await submitForm({ token, answers: { [titleId]: text(`r${i}`) }, ip: same });
    await expect(
      submitForm({ token, answers: { [titleId]: text("more") }, ip: same }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      (await submitForm({ token, answers: { [titleId]: text("elsewhere") }, ip: "203.0.113.10" }))
        .pageId,
    ).toBeTruthy();
  });

  it("silently discards submissions that fill the honeypot", async () => {
    const result = await sendAnon({ [titleId]: text("bot") }, { honeypot: "http://spam" });
    expect(result.discarded).toBe(true);
    expect(await submissionCount()).toBe(0);
    const pages = await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM pages WHERE database_id = ?",
      [databaseId],
    );
    expect(pages[0]!.n).toBe(0);
  });

  it("can turn the honeypot off", async () => {
    await setup({ honeypot: false });
    const result = await sendAnon({ [titleId]: text("hi") }, { honeypot: "filled" });
    expect(result.discarded).toBeUndefined();
    expect(result.pageId).toBeTruthy();
  });

  it("honeypot values sent through the route are discarded", async () => {
    const res = await call(submitRoute, {
      method: "POST",
      params: { token },
      body: { answers: { [titleId]: text("bot") }, website: "x" },
    });
    expect(res.status).toBe(201);
    expect(await submissionCount()).toBe(0);
  });

  it("enforces a minimum fill time", async () => {
    await setup({ minFillSeconds: 5 });
    const answers = { [titleId]: text("fast") };
    await expect(sendAnon(answers)).rejects.toMatchObject({ status: 400 });
    await expect(sendAnon(answers, { fillToken: "1.abc" })).rejects.toMatchObject({ status: 400 });
    const access = await resolvePublicForm(token, null);
    if (access.state !== "ok" || !access.fillToken) throw new Error("no fill token");
    await expect(sendAnon(answers, { fillToken: access.fillToken })).rejects.toMatchObject({
      status: 400,
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    const issued = await issueFillToken("test-secret", viewId);
    vi.setSystemTime(Date.now() + 6000);
    expect((await sendAnon(answers, { fillToken: issued })).pageId).toBeTruthy();
    const forged = await issueFillToken("wrong-secret", viewId);
    vi.setSystemTime(Date.now() + 6000);
    await expect(sendAnon(answers, { fillToken: forged })).rejects.toMatchObject({ status: 400 });
    const otherForm = (await createView({ databaseId, layout: "form", actorId: "alice" })).id;
    const foreign = await issueFillToken("test-secret", otherForm);
    vi.setSystemTime(Date.now() + 6000);
    await expect(sendAnon(answers, { fillToken: foreign })).rejects.toMatchObject({ status: 400 });
  });
});

describe("signed-in only questions", () => {
  beforeEach(async () => {
    await seedFile("01JFILE000000000000000000A", "bob", { size: 100 });
  });

  const doc = (override: Record<string, unknown> = {}) => [
    question("q-title", titleId),
    question("q-files", files, { override }),
    question("q-person", person),
  ];

  it("leaves person and file questions off anonymous forms", async () => {
    await setup({}, doc());
    const access = await resolvePublicForm(token, null);
    if (access.state !== "ok") throw new Error(access.state);
    const types = access.form.properties.map((p) => p.type);
    expect(types).not.toContain("person");
    expect(types).not.toContain("files");
    const result = await sendAnon({
      [titleId]: text("x"),
      [files]: ["01JFILE000000000000000000A"],
      [person]: ["bob"],
    });
    const values = JSON.stringify(await stored(result.pageId));
    expect(values).not.toContain("01JFILE000000000000000000A");
    expect(values).not.toContain("bob");
  });

  it("offers workspace members for person questions on signed-in forms", async () => {
    await setup({ requireLogin: true }, doc());
    const access = await resolvePublicForm(token, "bob");
    if (access.state !== "ok") throw new Error(access.state);
    const ids = access.form.members?.map((m) => m.id) ?? [];
    expect(ids).toContain("alice");
    expect(ids).toContain("bob");
    expect(ids).not.toContain("carl");
    expect(ids).not.toContain("gus");
  });

  it("only accepts people from this workspace", async () => {
    await setup({ requireLogin: true }, doc());
    await expect(sendAs("bob", { [titleId]: text("x"), [person]: ["carl"] })).rejects.toThrow();
    expect(
      (await sendAs("bob", { [titleId]: text("x"), [person]: ["alice"] })).pageId,
    ).toBeTruthy();
  });

  it("accepts the responder's own uploads", async () => {
    await setup({ requireLogin: true }, doc());
    const result = await sendAs("bob", {
      [titleId]: text("x"),
      [files]: ["01JFILE000000000000000000A"],
    });
    const refs = await rows(env, "SELECT file_id, page_id FROM file_refs");
    expect(refs).toEqual([{ file_id: "01JFILE000000000000000000A", page_id: result.pageId }]);
  });

  it("rejects files uploaded by someone else, in another workspace, or unfinished", async () => {
    await setup({ requireLogin: true }, doc());
    await seedFile("01JFILE000000000000000000B", "alice");
    await seedFile("01JFILE000000000000000000C", "bob", { workspace: OTHER });
    await seedFile("01JFILE000000000000000000D", "bob", { status: "pending" });
    for (const id of [
      "01JFILE000000000000000000B",
      "01JFILE000000000000000000C",
      "01JFILE000000000000000000D",
      "01JFILE000000000000000000Z",
    ])
      await expect(sendAs("bob", { [titleId]: text("x"), [files]: [id] })).rejects.toMatchObject({
        status: expect.any(Number),
      });
    expect(await submissionCount()).toBe(0);
  });

  it("enforces the question's file count, size and type rules", async () => {
    await seedFile("01JFILE000000000000000000E", "bob", { size: 5_000_000 });
    await seedFile("01JFILE000000000000000000F", "bob", {
      name: "a.exe",
      mime: "application/x-msdownload",
    });
    await setup(
      { requireLogin: true },
      doc({ maxCount: 1, maxSizeBytes: 1_000_000, accept: ["image/*"] }),
    );
    const send = (ids: string[]) => sendAs("bob", { [titleId]: text("x"), [files]: ids });
    await expect(
      send(["01JFILE000000000000000000A", "01JFILE000000000000000000E"]),
    ).rejects.toMatchObject({ status: 400 });
    await expect(send(["01JFILE000000000000000000E"])).rejects.toMatchObject({ status: 400 });
    await expect(send(["01JFILE000000000000000000F"])).rejects.toMatchObject({ status: 400 });
    expect((await send(["01JFILE000000000000000000A"])).pageId).toBeTruthy();
  });

  it("holds files to the workspace's per-file quota", async () => {
    await env.DB.prepare(
      "UPDATE workspace_quotas SET per_file_bytes = 50 WHERE workspace_id = 'ws-default'",
    ).run();
    localClear();
    await setup({ requireLogin: true }, doc());
    await expect(
      sendAs("bob", { [titleId]: text("x"), [files]: ["01JFILE000000000000000000A"] }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("row creation", () => {
  it("fires page added automations", async () => {
    await store.createAutomation({ id: "alice" } as any, databaseId, "ws-default", {
      name: "On form",
      triggers: [{ type: "page_added" }],
      filter: null,
      actions: [{ type: "set_properties", values: { [flag]: { kind: "value", value: true } } }],
    } as any);
    env.jobs.length = 0;
    const result = await sendAnon({ [titleId]: text("auto") });
    const queued = env.jobs.filter((j) => j.body.type === "automation");
    expect(queued).toHaveLength(1);
    expect(queued[0]!.body.pageId).toBe(result.pageId);
    expect(queued[0]!.body.event).toBe("page_added");
  });

  it("notifies the form owners", async () => {
    await setup({ notifyInApp: true });
    env.jobs.length = 0;
    const result = await sendAs("bob", { [titleId]: text("hello") });
    const job = env.jobs.find((j) => j.body.type === "notify_form_submission");
    expect(job?.body).toMatchObject({
      formViewId: viewId,
      pageId: result.pageId,
      submittedBy: "bob",
    });
    const { handleJob } = await import("@/server/queue/handlers");
    await handleJob(job!.body);
    const notes = await rows<any>(
      env,
      "SELECT * FROM notifications WHERE kind = 'form_submission'",
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].user_id).toBe("alice");
    expect(notes[0].workspace_id).toBe("ws-default");
  });

  it("stops at the workspace page quota", async () => {
    await env.DB.prepare(
      "UPDATE workspace_quotas SET max_pages = 0 WHERE workspace_id = 'ws-default'",
    ).run();
    localClear();
    await expect(sendAnon({ [titleId]: text("over") })).rejects.toMatchObject({ status: 400 });
  });
});

describe("workspace isolation", () => {
  it("keeps rows in the form's own workspace", async () => {
    const result = await sendAnon({ [titleId]: text("mine") });
    const page = await rows<any>(env, "SELECT workspace_id FROM pages WHERE id = ?", [
      result.pageId,
    ]);
    expect(page[0].workspace_id).toBe("ws-default");
  });

  it("does not let another workspace's member use a workspace-only form", async () => {
    await setup({ requireLogin: true });
    expect((await resolvePublicForm(token, "carl")).state).toBe("members_only");
    await expect(sendAs("carl", { [titleId]: text("x") })).rejects.toMatchObject({ status: 403 });
  });

  it("does not resolve forms of a suspended workspace", async () => {
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = 'ws-default'").run();
    localClear();
    expect((await resolvePublicForm(token, null)).state).toBe("missing");
    await expect(sendAnon({ [titleId]: text("x") })).rejects.toMatchObject({ status: 404 });
  });
});

describe("reading responses", () => {
  it("names each response by its first answer and leaves out rows in Trash", async () => {
    const { formResponses } = await import("@/server/db/queries/forms");
    const { archivePage } = await import("@/server/db/queries/pages");
    await setup({}, [question("q-details", details), question("q-flag", flag)]);
    const kept = await sendAnon({ [details]: "Printer   on fire", [flag]: true });
    const binned = await sendAnon({ [details]: "Old one" });
    await archivePage(binned.pageId!, "alice", true);
    const list = await formResponses(viewId, databaseId, [details]);
    expect(list.map((r: any) => [r.page_id, r.preview])).toEqual([
      [kept.pageId, "Printer on fire"],
    ]);
    expect(list[0]).not.toHaveProperty("properties_cache_json");
  });
});
