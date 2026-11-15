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

const { MAX_FILTER_DEPTH, evaluateFilter } = await import("@/database/filters");
const { propertyMap, loadProperties } = await import("@/server/db/queries/database");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { localClear } = await import("@/server/cache/local");
const { RELATIVE_DATE_KINDS, mapViewFilter, todayLabel, usableProperties, viewFilterSchema } =
  await import("@/server/ai/view-filter");
const { POST: viewFilter } = await import("@app/api/ai/view-filter/route");

import type { FilterCondition, FilterGroup, PropertyDTO } from "@/database/types";

let env: TestEnv;
let db: string;
let viewId: string;
let props: PropertyDTO[];
let usable: ReturnType<typeof usableProperties>;

const byName = (name: string) => props.find((p) => p.name === name)!;
const optionId = (property: string, option: string) =>
  byName(property).options!.find((o) => o.name === option)!.id;

type Sent = { body: any };
let sent: Sent[] = [];

/** A fake OpenRouter that answers each chat request from `answers`, in order. */
function fakeAnswers(answers: unknown[]) {
  const queue = [...answers];
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          model: MODEL.id,
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(queue.shift()) } }],
          usage: { prompt_tokens: 300, completion_tokens: 60, cost: 0.0006 },
        }),
        { status: 200 },
      );
    }),
  );
}

const cond = (property: string, operator: string, value: unknown = null) => ({
  property,
  operator,
  value,
});
const group = (op: "and" | "or", ...conditions: unknown[]) => ({ op, conditions });
const answer = (filter: unknown, sorts: unknown[] = [], explanation = "Shows it.") => ({
  filter,
  sorts,
  explanation,
});
const asConditions = (g: FilterGroup | null) => (g?.conditions ?? []) as FilterCondition[];

beforeEach(async () => {
  env = installTestEnv();
  localClear();
  await seedUser(env, "alice", "owner");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open");
  const created = await createDatabase({
    parentType: "teamspace",
    parentId: "ts-open",
    workspaceId: DEFAULT_WORKSPACE,
    title: "Tasks",
    actorId: "alice",
  });
  db = created.databaseId;
  viewId = created.viewId;
  const add = (name: string, type: any, extra: Record<string, unknown> = {}) =>
    createProperty({ databaseId: db, name, type, actorId: "alice", ...extra });
  await add("Status", "status", {
    options: [
      { name: "Not started", group: "todo" },
      { name: "In progress", group: "in_progress" },
      { name: "Done", group: "complete" },
    ],
  });
  await add("Stage", "select", {
    options: [{ name: "Négociation" }, { name: "Won" }, { name: "Lost" }],
  });
  await add("Tags", "multi_select", { options: [{ name: "Urgent" }, { name: "Billing" }] });
  await add("Due", "date");
  await add("Amount", "number");
  await add("Assignee", "person");
  await add("Reviewed", "checkbox");
  await add("Notes", "text");
  await add("Ticket", "unique_id");
  await add("Open it", "button");
  props = await loadProperties(db);
  usable = usableProperties(props);
  await grantAi(env, DEFAULT_WORKSPACE);
  signIn("alice");
});

describe("what the model is shown", () => {
  it("lists filterable properties with their real operators, options and groups", () => {
    const names = usable.map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["Name", "Status", "Stage", "Tags", "Due", "Amount", "Assignee"]),
    );
    // A button has nothing to filter on, and a ticket number can be sorted but not filtered.
    expect(names).not.toContain("Open it");
    expect(usable.find((p) => p.name === "Ticket")!.sortOnly).toBe(true);
    expect(usable.find((p) => p.name === "Reviewed")!.operators).toEqual(["is"]);
    expect(usable.find((p) => p.name === "Status")!.operators).toContain("group_is");
  });

  it("sends a strict schema whose names and operators are closed lists, nested to the depth limit", () => {
    const schema = viewFilterSchema(usable) as any;
    expect(schema.additionalProperties).toBe(false);
    const root = schema.properties.filter;
    const first = root.properties.conditions.items.anyOf[0];
    expect(first.properties.property.enum).toContain("Status");
    expect(first.properties.property.enum).not.toContain("Ticket");
    expect(first.properties.operator.enum).toContain("is_within");
    // Count how many groups can nest below the root.
    let levels = 0;
    for (let g = root; ; levels++) {
      const next = g.properties.conditions.items.anyOf?.[1];
      if (!next) break;
      g = next;
    }
    expect(levels).toBe(MAX_FILTER_DEPTH - 1);
    expect(schema.properties.sorts.items.properties.property.enum).toContain("Ticket");
  });

  it("describes today in the viewer's time zone", () => {
    const instant = new Date("2026-11-15T23:30:00Z");
    expect(todayLabel(instant, "UTC")).toBe("Sunday 2026-11-15");
    expect(todayLabel(instant, "Pacific/Auckland")).toBe("Monday 2026-11-16");
  });
});

describe("mapping the answer onto the view", () => {
  it("drops unknown properties and says so, keeping the rest", () => {
    const result = mapViewFilter(
      answer(group("and", cond("Priority", "is", "High"), cond("status", "is", "done"))),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: byName("Status").id, operator: "is", value: optionId("Status", "Done") },
    ]);
    expect(result.skipped).toEqual(["There is no property called “Priority”."]);
  });

  it("checks operators against what the property type allows", () => {
    const result = mapViewFilter(
      answer(
        group(
          "and",
          cond("Reviewed", "contains", true),
          cond("Stage", "greater_than", "Won"),
          cond("Amount", "Greater Than", 10000),
          cond("Notes", "starts-with", "Ship"),
        ),
      ),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: byName("Amount").id, operator: "greater_than", value: 10000 },
      { property: byName("Notes").id, operator: "starts_with", value: "Ship" },
    ]);
    expect(result.skipped).toHaveLength(2);
  });

  it("maps option names to ids ignoring case, spacing and accents", () => {
    const result = mapViewFilter(
      answer(
        group(
          "and",
          cond("Stage", "is", "  negociation "),
          cond("Status", "is_not", "IN  PROGRESS"),
          cond("Tags", "contains", "urgent"),
          cond("Stage", "is", "Pending"),
        ),
      ),
      usable,
    );
    expect(asConditions(result.filter).map((c) => c.value)).toEqual([
      optionId("Stage", "Négociation"),
      optionId("Status", "In progress"),
      optionId("Tags", "Urgent"),
    ]);
    expect(result.skipped).toEqual(["“Stage” has no option “Pending”."]);
  });

  it("maps status groups by name to the group id the filter compares", () => {
    const result = mapViewFilter(
      answer(group("and", cond("Status", "group_is_not", "Complete"))),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: byName("Status").id, operator: "group_is_not", value: "complete" },
    ]);
    expect(
      mapViewFilter(answer(group("and", cond("Status", "group_is", "Someday"))), usable).filter,
    ).toBeNull();
  });

  it("turns “me” into the @me operand and refuses to guess at other people", () => {
    const result = mapViewFilter(
      answer(
        group("and", cond("Assignee", "contains", "Me"), cond("Assignee", "contains", "Dana")),
      ),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: byName("Assignee").id, operator: "contains", value: "@me" },
    ]);
    expect(result.skipped).toEqual(["Only “me” can be filtered by person for now."]);
  });

  it("reads dates as YYYY-MM-DD or as the relative words the compiler knows", () => {
    const due = byName("Due").id;
    const result = mapViewFilter(
      answer(
        group(
          "and",
          cond("Due", "is_within", "this week"),
          cond("Due", "is_before", "2026-12-01"),
          cond("Due", "is_after", "March 3, 2026"),
          cond("Due", "is_on_or_after", { kind: "today" }),
          cond("Due", "is_within", "2026-05-05"),
          cond("Due", "is", "soon"),
          cond("Due", "is_empty", "ignored"),
        ),
      ),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: due, operator: "is_within", value: { kind: "this_week" } },
      { property: due, operator: "is_before", value: "2026-12-01" },
      { property: due, operator: "is_after", value: "2026-03-03" },
      { property: due, operator: "is_on_or_after", value: { kind: "today" } },
      { property: due, operator: "is", value: "2026-05-05" },
      { property: due, operator: "is_empty" },
    ]);
    expect(result.skipped).toEqual(["Couldn’t read the value for “Due”."]);
    for (const kind of RELATIVE_DATE_KINDS)
      expect(
        asConditions(mapViewFilter(answer(group("and", cond("Due", "is", kind))), usable).filter),
      ).toHaveLength(1);
  });

  it("reads numbers and checkboxes, and refuses what it cannot read", () => {
    const result = mapViewFilter(
      answer(
        group(
          "and",
          cond("Amount", "greater_than", "10,000"),
          cond("Amount", "less_than", "lots"),
          cond("Reviewed", "is", "yes"),
          cond("Reviewed", "is", "sort of"),
          cond("Notes", "contains", ""),
        ),
      ),
      usable,
    );
    expect(asConditions(result.filter)).toEqual([
      { property: byName("Amount").id, operator: "greater_than", value: 10000 },
      { property: byName("Reviewed").id, operator: "is", value: true },
    ]);
    expect(result.skipped).toHaveLength(3);
  });

  it("keeps nesting inside the compiler's depth and drops what would be ignored", () => {
    const rule = (v: string) => cond("Notes", "contains", v);
    const tooDeep = group(
      "and",
      rule("a"),
      group("or", rule("b"), group("and", rule("c"), group("or", rule("d"), rule("e")), rule("f"))),
    );
    const result = mapViewFilter(answer(tooDeep), usable);
    const depthOf = (node: FilterGroup | FilterCondition, depth = 0): number =>
      "conditions" in node
        ? Math.max(depth, ...node.conditions.map((c) => depthOf(c, depth + 1)))
        : depth;
    expect(depthOf(result.filter!)).toBeLessThanOrEqual(MAX_FILTER_DEPTH);
    // The group that would sit too deep is gone, the rules around it stay.
    const flat = JSON.stringify(result.filter);
    expect(flat).toContain('"a"');
    expect(flat).toContain('"c"');
    expect(flat).toContain('"f"');
    expect(flat).not.toContain('"d"');
    expect(result.skipped).toEqual(["Some of that was too deeply nested to apply."]);
  });

  it("unwraps a nested group of one and drops groups with nothing left", () => {
    const result = mapViewFilter(
      answer(
        group(
          "and",
          group("or", cond("Notes", "contains", "x")),
          group("or", cond("Nope", "is", "y")),
        ),
      ),
      usable,
    );
    expect(result.filter).toEqual({
      op: "and",
      conditions: [{ property: byName("Notes").id, operator: "contains", value: "x" }],
    });
  });

  it("maps sorts by name, dropping unknown, repeated and surplus ones", () => {
    const result = mapViewFilter(
      answer(group("and"), [
        { property: "due", direction: "asc" },
        { property: "Colour", direction: "desc" },
        { property: "Due", direction: "desc" },
        { property: "Amount", direction: "sideways" },
        { property: "Ticket", direction: "desc" },
        { property: "Notes", direction: "asc" },
      ]),
      usable,
    );
    expect(result.filter).toBeNull();
    expect(result.sorts).toEqual([
      { property: byName("Due").id, direction: "asc" },
      { property: byName("Amount").id, direction: "asc" },
      { property: byName("Ticket").id, direction: "desc" },
    ]);
    expect(result.skipped).toEqual(["Can’t sort by “Colour”."]);
  });

  it("returns nothing, not an empty filter, when nothing valid survives", () => {
    for (const bad of [
      null,
      "text",
      [],
      {},
      answer(null),
      answer(group("and", cond("Priority", "is", "High")), [{ property: "Colour" }]),
      answer({ op: "and", conditions: "nope" }),
    ]) {
      const result = mapViewFilter(bad, usable);
      expect(result.filter).toBeNull();
      expect(result.sorts).toEqual([]);
    }
  });

  it("produces filters the real evaluator accepts", () => {
    const result = mapViewFilter(
      answer(
        group(
          "and",
          cond("Assignee", "contains", "me"),
          group("or", cond("Tags", "contains", "Urgent"), cond("Amount", "greater_than", 5000)),
        ),
      ),
      usable,
    );
    const propsById = new Map(props.map((p) => [p.id, p]));
    const rowOf = (values: Record<string, unknown>) =>
      ({ id: "r", title: "", sortIndex: 0, createdAt: "", archived: false, values }) as any;
    const env = { properties: propsById, now: new Date("2026-11-15T12:00:00Z"), userId: "alice" };
    const mine = { [byName("Assignee").id]: ["alice"], [byName("Amount").id]: 9000 };
    expect(evaluateFilter(rowOf(mine), result.filter, env)).toBe(true);
    expect(evaluateFilter(rowOf({ ...mine, [byName("Amount").id]: 10 }), result.filter, env)).toBe(
      false,
    );
    expect(evaluateFilter(rowOf({ [byName("Amount").id]: 9000 }), result.filter, env)).toBe(false);
  });
});

describe("POST /api/ai/view-filter", () => {
  it("returns the mapped filter and sorts with one billed helper call", async () => {
    fakeAnswers([
      answer(
        group(
          "and",
          cond("Status", "group_is_not", "Complete"),
          cond("Assignee", "contains", "me"),
        ),
        [{ property: "Due", direction: "asc" }],
        "Your open tasks, soonest due first.",
      ),
    ]);
    const res = await call(viewFilter, {
      body: { viewId, request: "my open tasks, most urgent first", timezone: "Europe/London" },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      applied: true,
      explanation: "Your open tasks, soonest due first.",
      sorts: [{ property: byName("Due").id, direction: "asc" }],
      skipped: [],
    });
    expect(res.body.filter.conditions).toHaveLength(2);
    expect(sent).toHaveLength(1);
    // The request is data in the user turn; the schema is strict and nothing else is sent.
    const body = sent[0]!.body;
    expect(body.messages[1].content).toContain("Today is");
    expect(body.messages[1].content).toContain("my open tasks");
    expect(body.messages[0].content).toContain('"Status" (status)');
    expect(body.response_format.type).toBe("json_schema");
    expect(body.max_tokens).toBeLessThanOrEqual(700);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const usage = await rows<{ kind: string; requests: number }>(
      env,
      "SELECT kind, requests FROM ai_usage_daily",
    );
    expect(usage).toEqual([{ kind: "helper", requests: 1 }]);
  });

  it("explains instead of applying an empty filter", async () => {
    fakeAnswers([answer(group("and", cond("Priority", "is", "High")))]);
    const res = await call(viewFilter, { body: { viewId, request: "high priority things" } });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(false);
    expect(res.body.filter).toBeNull();
    expect(res.body.message).toContain("There is no property called “Priority”.");
    expect(res.body.message).toContain("Try naming a property");
  });

  it("needs the feature, access to the view, and a sensible request", async () => {
    fakeAnswers([]);
    signIn("gus");
    expect([403, 404]).toContain(
      (await call(viewFilter, { body: { viewId, request: "anything" } })).status,
    );

    signIn("alice");
    expect(
      (await call(viewFilter, { body: { viewId: "nope0000000000000000000000", request: "x y" } }))
        .status,
    ).toBe(404);
    expect((await call(viewFilter, { body: { viewId, request: " " } })).status).toBe(400);
    expect(
      (await call(viewFilter, { body: { viewId, request: "today", timezone: "Mars/Olympus" } }))
        .status,
    ).toBe(400);

    await env.DB.prepare("UPDATE workspace_ai SET settings_json = ?")
      .bind(JSON.stringify({ features: { autofill: false } }))
      .run();
    localClear();
    expect((await call(viewFilter, { body: { viewId, request: "anything" } })).status).toBe(403);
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
    fakeAnswers([]);
    const res = await call(viewFilter, { body: { viewId, request: "done tasks" } });
    expect(res.status).toBe(402);
    expect(sent).toHaveLength(0);
  });

  it("leaves rows alone: it only suggests", async () => {
    await createRow({ databaseId: db, actorId: "alice", title: "A task" });
    fakeAnswers([answer(group("and", cond("Notes", "contains", "a")))]);
    await call(viewFilter, { body: { viewId, request: "notes with a" } });
    expect((await propertyMap(db)).size).toBe(props.length);
  });
});
