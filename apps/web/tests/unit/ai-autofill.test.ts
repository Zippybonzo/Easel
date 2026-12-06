import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL, grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { autofillOf, canAutofill, kindsForType } = await import("@/ai/autofill");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { propertyMap } = await import("@/server/db/queries/database");
const { localClear } = await import("@/server/cache/local");
const {
  aiProperties,
  autoAutofillDatabases,
  autofillRow,
  autofillRows,
  handleAutofillJob,
  noteRowChanged,
  rowContext,
  toPropertyValue,
  valueAsText,
} = await import("@/server/ai/autofill");
const { normaliseAiDate, parseAiBool, parseAiNumber } = await import("@/ai/coerce");
const { POST: autofill } = await import("@app/api/ai/autofill/route");
const { POST: formula } = await import("@app/api/ai/formula/route");
const { PATCH: patchProperty } = await import("@app/api/properties/[propertyId]/route");

let env: TestEnv;
let db: string;
let summary: string;
let tags: string;
let mood: string;
let row: string;

type Sent = { body: any };
let sent: Sent[] = [];

/** A fake OpenRouter for single-shot JSON calls: answers from `answers`, in order. */
function fakeJson(answers: (Record<string, unknown> | { status: number })[]) {
  const queue = [...answers];
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ body: JSON.parse(String(init.body)) });
      const next = queue.shift() ?? {};
      if ("status" in next && typeof next.status === "number")
        return new Response(JSON.stringify({ error: { message: "nope", code: next.status } }), {
          status: next.status,
        });
      return new Response(
        JSON.stringify({
          model: MODEL.id,
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(next) } }],
          usage: { prompt_tokens: 200, completion_tokens: 30, cost: 0.0004 },
        }),
        { status: 200 },
      );
    }),
  );
}

const cellOf = async (pageId: string, propertyId: string) => {
  const found = await rows<{ value_json: string | null }>(
    env,
    "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
    [pageId, propertyId],
  );
  return found[0]?.value_json ? JSON.parse(found[0].value_json) : null;
};

const plainToInlineText = (text: string) => [{ type: "text", text, styles: {} }];

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  env = installTestEnv();
  localClear();
  await seedUser(env, "alice", "owner");
  await seedUser(env, "bob");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open");
  db = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      workspaceId: DEFAULT_WORKSPACE,
      title: "Feedback",
      actorId: "alice",
    })
  ).databaseId;
  summary = (
    await createProperty({
      databaseId: db,
      name: "Summary",
      type: "text",
      config: { ai: { kind: "summary", auto: true } },
      actorId: "alice",
    })
  ).id;
  tags = (
    await createProperty({
      databaseId: db,
      name: "Topics",
      type: "multi_select",
      config: { ai: { kind: "keywords", allowNewOptions: true } },
      options: [{ name: "Billing" }, { name: "Onboarding" }],
      actorId: "alice",
    })
  ).id;
  mood = (
    await createProperty({
      databaseId: db,
      name: "Mood",
      type: "select",
      config: { ai: { kind: "categorize" } },
      options: [{ name: "Happy" }, { name: "Upset" }],
      actorId: "alice",
    })
  ).id;
  row = (await createRow({ databaseId: db, actorId: "alice", title: "Invoice was wrong twice" }))
    .id;
  await grantAi(env, DEFAULT_WORKSPACE);
  signIn("alice");
});

describe("autofill settings", () => {
  it("only accepts kinds that suit the property type", () => {
    expect(canAutofill("text")).toBe(true);
    expect(canAutofill("person")).toBe(false);
    expect(canAutofill("formula")).toBe(false);
    expect(kindsForType("number")).toEqual(["extract", "custom"]);
    expect(autofillOf({ type: "number", config: { ai: { kind: "summary" } } })).toBeNull();
    expect(autofillOf({ type: "person", config: { ai: { kind: "custom" } } })).toBeNull();
    expect(autofillOf({ type: "text", config: { ai: { kind: "nonsense" } } })).toBeNull();
    expect(
      autofillOf({ type: "text", config: { ai: { kind: "custom", prompt: "x".repeat(5000) } } })
        ?.prompt,
    ).toHaveLength(1000);
  });

  it("the property route keeps a clean setting and refuses when the feature is off", async () => {
    const saved = await call(patchProperty, {
      method: "PATCH",
      params: { propertyId: summary },
      body: { config: { ai: { kind: "translate", language: "French", auto: 1, extra: "x" } } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.property.config.ai).toEqual({
      kind: "translate",
      language: "French",
      auto: false,
      allowNewOptions: false,
    });

    await env.DB.prepare("UPDATE workspace_ai SET settings_json = ?")
      .bind(JSON.stringify({ features: { autofill: false } }))
      .run();
    localClear();
    const refused = await call(patchProperty, {
      method: "PATCH",
      params: { propertyId: mood },
      body: { config: { ai: { kind: "categorize" } } },
    });
    expect(refused.status).toBe(403);
    // Turning it off always works, feature or no feature.
    const off = await call(patchProperty, {
      method: "PATCH",
      params: { propertyId: mood },
      body: { config: { ai: null } },
    });
    expect(off.status).toBe(200);
    expect(off.body.property.config.ai).toBeNull();
  });
});

describe("what the model reads and writes", () => {
  it("sends the row's own content and never the properties it is about to fill", async () => {
    const props = await propertyMap(db);
    const items = aiProperties(props);
    expect(items.map((i) => i.property.name).sort()).toEqual(["Mood", "Summary", "Topics"]);
    const context = rowContext(
      {
        id: row,
        title: "Invoice was wrong twice",
        sortIndex: 0,
        createdAt: "",
        archived: false,
        values: { [summary]: [{ type: "text", text: "OLD SUMMARY", styles: {} }] },
      },
      props,
      "They were charged twice in March.",
      new Set(items.map((i) => i.property.id)),
    );
    expect(context).toContain("Title: Invoice was wrong twice");
    expect(context).toContain("They were charged twice in March.");
    expect(context).not.toContain("OLD SUMMARY");
  });

  it("turns values into text a model can read", async () => {
    const props = await propertyMap(db);
    const topics = props.get(tags)!;
    const ids = topics.options!.map((o) => o.id);
    expect(valueAsText(topics, ids)).toBe("Billing, Onboarding");
    expect(valueAsText({ ...topics, type: "checkbox" }, true)).toBe("Yes");
    expect(valueAsText({ ...topics, type: "date" }, { start: "2026-03-01" })).toBe("2026-03-01");
    expect(valueAsText({ ...topics, type: "person" }, ["u1"])).toBe("");
  });

  it("maps answers onto real options, creating new ones only when allowed", async () => {
    const props = await propertyMap(db);
    const byName = Object.fromEntries(aiProperties(props).map((i) => [i.property.name, i]));
    const billing = props.get(tags)!.options!.find((o) => o.name === "Billing")!.id;
    expect(toPropertyValue(byName.Topics!, ["billing", "Refunds", "billing"])).toEqual([
      billing,
      "new:Refunds",
    ]);
    const happy = props.get(mood)!.options!.find((o) => o.name === "Happy")!.id;
    expect(toPropertyValue(byName.Mood!, "HAPPY")).toBe(happy);
    // Mood may not grow new options, so an invented one is dropped rather than written.
    expect(toPropertyValue(byName.Mood!, "Furious")).toBeUndefined();
    expect(toPropertyValue(byName.Summary!, "  ")).toBeUndefined();
  });

  it("rejects malformed dates, numbers and links", async () => {
    const props = await propertyMap(db);
    const base = aiProperties(props)[0]!;
    const as = (type: any) => ({ ...base, property: { ...base.property, type, options: [] } });
    expect(toPropertyValue(as("date"), "2026-02-30T00:00")).toBeUndefined();
    expect(toPropertyValue(as("date"), "2026-03-01")).toEqual({
      start: "2026-03-01",
      end: null,
      hasTime: false,
    });
    expect(toPropertyValue(as("number"), "twelve")).toBeUndefined();
    expect(toPropertyValue(as("number"), Number.NaN)).toBeUndefined();
    expect(toPropertyValue(as("number"), 12)).toBe(12);
    expect(toPropertyValue(as("url"), "javascript:alert(1)")).toBeUndefined();
    expect(toPropertyValue(as("url"), "https://example.com/a")).toBe("https://example.com/a");
  });
});

describe("POST /api/ai/autofill", () => {
  it("fills every AI property of a row with one model call and bills it once", async () => {
    fakeJson([{ f0: "Customer was charged twice.", f1: ["Billing", "Refunds"], f2: "Upset" }]);
    env.jobs.length = 0;
    const res = await call(autofill, {
      body: { databaseId: db, pageIds: [row], requestId: "req-1" },
    });
    expect(res.status).toBe(200);
    // The request only queues: the fill runs on the queue and reaches views as live updates.
    expect(res.body).toMatchObject({ queued: 1, requestId: "req-1", pageIds: [row] });
    expect(sent).toHaveLength(0);
    const job = env.jobs.map((j) => j.body).find((j) => j.type === "ai_autofill");
    expect(job).toMatchObject({ requestId: "req-1", force: true, pageIds: [row] });
    await handleAutofillJob(job);
    expect(sent).toHaveLength(1);
    // The page is wrapped as data, and the reply is constrained to a schema.
    expect(sent[0]!.body.messages[1].content).toContain("<page>");
    expect(sent[0]!.body.response_format.type).toBe("json_schema");
    expect(sent[0]!.body.max_tokens).toBeLessThanOrEqual(700);

    expect((await cellOf(row, summary))[0].text).toBe("Customer was charged twice.");
    expect(await cellOf(row, tags)).toHaveLength(2);
    const options = await rows<{ name: string }>(
      env,
      "SELECT name FROM select_options WHERE property_id = ?",
      [tags],
    );
    expect(options.map((o) => o.name).sort()).toEqual(["Billing", "Onboarding", "Refunds"]);

    await settle();
    const usage = await rows<{ kind: string; requests: number; cost_micros: number }>(
      env,
      "SELECT kind, requests, cost_micros FROM ai_usage_daily",
    );
    expect(usage).toEqual([{ kind: "autofill", requests: 1, cost_micros: 400 }]);
  });

  it("needs edit access, the feature, and rows that belong to the database", async () => {
    fakeJson([]);
    signIn("gus");
    expect((await call(autofill, { body: { databaseId: db, pageIds: [row] } })).status).toBe(403);

    signIn("alice");
    expect(
      (await call(autofill, { body: { databaseId: db, pageIds: ["01J9NOTAROW000000000000000"] } }))
        .status,
    ).toBe(404);
    expect((await call(autofill, { body: { databaseId: db } })).status).toBe(400);

    await env.DB.prepare("UPDATE workspace_ai SET enabled = 0").run();
    localClear();
    const off = await call(autofill, { body: { databaseId: db, pageIds: [row] } });
    expect(off.status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it("refuses once the month's budget is spent", async () => {
    await grantAi(env, DEFAULT_WORKSPACE, {}, 1000);
    await env.DB.prepare(
      "INSERT INTO ai_usage_daily (workspace_id, day, kind, model, cost_micros) VALUES (?, ?, 'agent', 'm', 5000)",
    )
      .bind(DEFAULT_WORKSPACE, new Date().toISOString().slice(0, 10))
      .run();
    localClear();
    fakeJson([]);
    const res = await call(autofill, { body: { databaseId: db, pageIds: [row] } });
    expect(res.status).toBe(402);
    expect(sent).toHaveLength(0);
  });

  it("queues large fills in chunks instead of running them in the request", async () => {
    fakeJson([]);
    const ids: string[] = [row];
    for (let i = 0; i < 14; i++)
      ids.push((await createRow({ databaseId: db, actorId: "alice", title: `Row ${i}` })).id);
    env.jobs.length = 0;
    const res = await call(autofill, { body: { databaseId: db, all: true } });
    expect(res.body).toMatchObject({ filled: 0, queued: 15 });
    expect(sent).toHaveLength(0);
    const jobs = env.jobs.map((j) => j.body).filter((j) => j.type === "ai_autofill");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ databaseId: db, actorId: "alice", force: false });
    expect(jobs[0].pageIds).toHaveLength(15);
  });
});

describe("automatic refills", () => {
  it("knows which databases have an automatic AI property, and nothing else is queued", async () => {
    expect([...(await autoAutofillDatabases(DEFAULT_WORKSPACE))]).toEqual([db]);
    env.jobs.length = 0;
    await noteRowChanged(row);
    const queued = env.jobs.map((j) => j.body).filter((j) => j.type === "ai_autofill");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ pageIds: [row], auto: true, databaseId: db });
    // A second change inside the delay does not queue a second refill.
    await noteRowChanged(row);
    expect(env.jobs.map((j) => j.body).filter((j) => j.type === "ai_autofill")).toHaveLength(1);
  });

  it("fills only automatic properties, and skips a row whose content has not changed", async () => {
    fakeJson([{ f0: "First summary." }, { f0: "Second summary." }]);
    const job = {
      type: "ai_autofill" as const,
      workspaceId: DEFAULT_WORKSPACE,
      databaseId: db,
      pageIds: [row],
      auto: true,
    };
    await handleAutofillJob(job);
    expect(sent).toHaveLength(1);
    // Only Summary is automatic, so only it is asked for and written.
    expect(Object.keys(sent[0]!.body.response_format.json_schema.schema.properties)).toEqual([
      "f0",
    ]);
    expect((await cellOf(row, summary))[0].text).toBe("First summary.");
    expect(await cellOf(row, mood)).toBeNull();

    // Filling changed only AI properties, which the model never reads: nothing new to say.
    await handleAutofillJob(job);
    expect(sent).toHaveLength(1);

    await env.DB.prepare("UPDATE pages SET title = 'Invoice was wrong three times' WHERE id = ?")
      .bind(row)
      .run();
    await handleAutofillJob(job);
    expect(sent).toHaveLength(2);
    expect((await cellOf(row, summary))[0].text).toBe("Second summary.");
  });

  it("does nothing for a workspace with AI off or over budget", async () => {
    fakeJson([{ f0: "x" }]);
    await env.DB.prepare("UPDATE workspace_ai SET enabled = 0").run();
    localClear();
    await handleAutofillJob({
      type: "ai_autofill",
      workspaceId: DEFAULT_WORKSPACE,
      databaseId: db,
      pageIds: [row],
      auto: true,
    });
    expect(sent).toHaveLength(0);
  });

  it("walks a long job a chunk at a time", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 13; i++)
      ids.push((await createRow({ databaseId: db, actorId: "alice", title: `Row ${i}` })).id);
    fakeJson(Array.from({ length: 13 }, () => ({ f0: "s", f1: [], f2: null })));
    env.jobs.length = 0;
    await handleAutofillJob({
      type: "ai_autofill",
      workspaceId: DEFAULT_WORKSPACE,
      databaseId: db,
      pageIds: ids,
      actorId: "alice",
    });
    expect(sent).toHaveLength(10);
    const next = env.jobs.map((j) => j.body).filter((j) => j.type === "ai_autofill");
    expect(next).toHaveLength(1);
    expect(next[0].pageIds).toEqual(ids.slice(10));
  });
});

describe("POST /api/ai/formula", () => {
  it("returns a formula only once it compiles, sending the error back once", async () => {
    fakeJson([
      { formula: 'prop("Nope") + 1', explanation: "Adds one." },
      {
        formula: 'length(prop("Summary")) > 0 ? "Done" : "To do"',
        explanation: "Says if there is a summary.",
      },
    ]);
    const res = await call(formula, { body: { databaseId: db, request: "is there a summary" } });
    expect(res.status).toBe(200);
    expect(res.body.formula).toBe('length(prop("Summary")) > 0 ? "Done" : "To do"');
    expect(res.body.returns).toBe("string");
    expect(sent).toHaveLength(2);
    // The retry carries the compiler's complaint, and the system prompt lists real properties.
    expect(sent[1]!.body.messages[1].content).toContain("did not compile");
    expect(sent[0]!.body.messages[0].content).toContain('"Summary" (text');
  });

  it("tells the model why the current formula is broken, and lists argument types", async () => {
    fakeJson([{ formula: 'length(prop("Summary"))', explanation: "The length." }]);
    const res = await call(formula, {
      body: { databaseId: db, request: "fix it", current: '= prop("Nope") +' },
    });
    expect(res.status).toBe(200);
    const user = sent[0]!.body.messages[1].content as string;
    expect(user).toContain('Current formula:\n= prop("Nope") +');
    expect(user).toContain("It does not compile:");
    expect(sent[0]!.body.messages[0].content).toMatch(/\nif\(boolean, any, any\)/);
  });

  it("strips a spreadsheet-style leading equals sign", async () => {
    fakeJson([{ formula: '= length(prop("Summary"))', explanation: "x" }]);
    const res = await call(formula, { body: { databaseId: db, request: "length of summary" } });
    expect(res.body.formula).toBe('length(prop("Summary"))');
  });

  it("gives a calm error when the model never produces a valid formula", async () => {
    fakeJson([
      { formula: "((", explanation: "" },
      { formula: "nope(", explanation: "" },
    ]);
    const res = await call(formula, { body: { databaseId: db, request: "anything at all" } });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toMatch(/Try describing it another way/);
  });

  it("needs edit access to the database", async () => {
    fakeJson([]);
    signIn("gus");
    const res = await call(formula, { body: { databaseId: db, request: "count the tags" } });
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
  });
});

describe("reading what a model wrote", () => {
  it("normalises dates that cannot be misread and drops the rest", () => {
    expect(normaliseAiDate("2026-03-01")).toBe("2026-03-01");
    expect(normaliseAiDate("2026-3-1")).toBe("2026-03-01");
    expect(normaliseAiDate("2026/03/01")).toBe("2026-03-01");
    expect(normaliseAiDate("2026-03-01T23:30:00-08:00")).toBe("2026-03-01");
    expect(normaliseAiDate("March 3, 2026")).toBe("2026-03-03");
    expect(normaliseAiDate("Mar 3rd 2026")).toBe("2026-03-03");
    expect(normaliseAiDate("3 March 2026")).toBe("2026-03-03");
    expect(normaliseAiDate("Tuesday, 3 March 2026")).toBe("2026-03-03");
    // Ambiguous, not on the calendar, or not a date at all.
    expect(normaliseAiDate("03/04/2026")).toBeNull();
    expect(normaliseAiDate("2026-02-30")).toBeNull();
    expect(normaliseAiDate("31 February 2026")).toBeNull();
    expect(normaliseAiDate("Smarch 3, 2026")).toBeNull();
    expect(normaliseAiDate("next Friday")).toBeNull();
  });

  it("reads numbers written as text", () => {
    expect(parseAiNumber("1,200")).toBe(1200);
    expect(parseAiNumber("$40")).toBe(40);
    expect(parseAiNumber(" £1,200.50 ")).toBe(1200.5);
    expect(parseAiNumber("1.200,50")).toBe(1200.5);
    expect(parseAiNumber("3,5")).toBe(3.5);
    expect(parseAiNumber("1.200.000")).toBe(1200000);
    expect(parseAiNumber("-7")).toBe(-7);
    expect(parseAiNumber("12 apples")).toBeUndefined();
    expect(parseAiNumber("1,2,3")).toBeUndefined();
    expect(parseAiNumber("")).toBeUndefined();
    expect(parseAiNumber(null)).toBeUndefined();
  });

  it("reads yes and no", () => {
    expect(parseAiBool(true)).toBe(true);
    expect(parseAiBool("Yes")).toBe(true);
    expect(parseAiBool(" no ")).toBe(false);
    expect(parseAiBool("maybe")).toBeUndefined();
    expect(parseAiBool(1)).toBeUndefined();
  });

  it("writes converted values onto date, number, checkbox and url properties", async () => {
    const props = await propertyMap(db);
    const base = aiProperties(props)[0]!;
    const as = (type: any) => ({ ...base, property: { ...base.property, type, options: [] } });
    expect(toPropertyValue(as("date"), "March 3, 2026")).toEqual({
      start: "2026-03-03",
      end: null,
      hasTime: false,
    });
    expect(toPropertyValue(as("number"), "1,200")).toBe(1200);
    expect(toPropertyValue(as("checkbox"), "yes")).toBe(true);
    expect(toPropertyValue(as("url"), "example.com/pricing")).toBe("https://example.com/pricing");
    expect(toPropertyValue(as("url"), "not a link")).toBeUndefined();
    expect(toPropertyValue(as("text"), ["a", "b"])).toEqual(plainToInlineText("a, b"));
  });

  it("matches options ignoring case, spacing and accents, and never creates a near-duplicate", async () => {
    const props = await propertyMap(db);
    const byName = Object.fromEntries(aiProperties(props).map((i) => [i.property.name, i]));
    const billing = props.get(tags)!.options!.find((o) => o.name === "Billing")!.id;
    expect(toPropertyValue(byName.Topics!, ["  BILLING ", "Billing"])).toEqual([billing]);
    // Two spellings of one new label become one option.
    expect(toPropertyValue(byName.Topics!, ["Café menu", "cafe  MENU"])).toEqual(["new:Café menu"]);
    // A model that answered "a, b" instead of a list is understood.
    expect(toPropertyValue(byName.Topics!, "billing, Refunds")).toEqual([billing, "new:Refunds"]);
    const accented = {
      ...byName.Mood!,
      property: {
        ...byName.Mood!.property,
        options: [{ id: "o1", name: "Désolé", color: "red", sortIndex: 0 }],
      },
    };
    expect(toPropertyValue(accented, "desole")).toBe("o1");
  });

  it("limits categorise to three options and asks for no more", async () => {
    const props = await propertyMap(db);
    const base = aiProperties(props).find((i) => i.property.name === "Topics")!;
    const categorise = {
      ...base,
      config: { ...base.config, kind: "categorize" as const },
    };
    const many = ["a", "b", "c", "d", "e"];
    expect(toPropertyValue(categorise, many)).toHaveLength(3);
    expect(toPropertyValue(base, many)).toHaveLength(5);
  });
});

describe("autofill state", () => {
  const job = (extra: Record<string, unknown> = {}) => ({
    type: "ai_autofill" as const,
    workspaceId: DEFAULT_WORKSPACE,
    databaseId: db,
    pageIds: [row],
    ...extra,
  });

  it("keeps a hash per property, so filling one never makes another look stale", async () => {
    fakeJson([{ f0: "Charged twice." }, { f0: "Upset" }]);
    // Someone fills only Mood; then the automatic refill covers Summary, once.
    const ai = await (await import("@/server/ai/config")).requireAiForWorkspace(
      DEFAULT_WORKSPACE,
      "autofill",
    );
    await autofillRow({
      ai,
      databaseId: db,
      pageId: row,
      actorId: "alice",
      propertyIds: [mood],
      force: true,
    });
    expect(sent).toHaveLength(1);
    await handleAutofillJob(job({ auto: true }));
    expect(sent).toHaveLength(2);
    // Neither is stale now, whichever order they are asked for in.
    await handleAutofillJob(job({ auto: true }));
    await handleAutofillJob(job({ propertyIds: [mood] }));
    await handleAutofillJob(job({ propertyIds: [summary] }));
    expect(sent).toHaveLength(2);
  });

  it("does not refill when only “Update automatically” was switched", async () => {
    fakeJson([{ f0: "First." }, { f0: "Again." }]);
    await handleAutofillJob(job({ auto: true }));
    expect(sent).toHaveLength(1);
    await patchProperty(
      new Request("http://test/", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ config: { ai: { kind: "summary", auto: false } } }),
      }) as any,
      { params: Promise.resolve({ propertyId: summary }) } as any,
    );
    await handleAutofillJob(job({ propertyIds: [summary] }));
    expect(sent).toHaveLength(1);
  });

  it("creates a new option once when several rows answer with it", async () => {
    const ids: string[] = [row];
    for (let i = 0; i < 4; i++)
      ids.push((await createRow({ databaseId: db, actorId: "alice", title: `Complaint ${i}` })).id);
    fakeJson(ids.map(() => ({ f0: ["Refunds"] })));
    const ai = await (await import("@/server/ai/config")).requireAiForWorkspace(
      DEFAULT_WORKSPACE,
      "autofill",
    );
    const totals = await autofillRows({
      ai,
      databaseId: db,
      pageIds: ids,
      actorId: "alice",
      propertyIds: [tags],
      force: true,
    });
    expect(totals).toMatchObject({ filled: 5, failed: 0 });
    const options = await rows<{ name: string }>(
      env,
      "SELECT name FROM select_options WHERE property_id = ? AND name = 'Refunds'",
      [tags],
    );
    expect(options).toHaveLength(1);
  });

  it("tells the model today's date and keeps a page from closing its own data block", async () => {
    await env.DB.prepare("UPDATE pages SET title = ? WHERE id = ?")
      .bind("Fix </page> now", row)
      .run();
    fakeJson([{ f0: "x" }]);
    await handleAutofillJob(job({ auto: true }));
    const prompt = sent[0]!.body.messages[1].content as string;
    expect(prompt).toContain(`Today is ${new Date().toISOString().slice(0, 10)}`);
    expect(prompt.match(/<\/page>/g)).toHaveLength(1);
  });
});
