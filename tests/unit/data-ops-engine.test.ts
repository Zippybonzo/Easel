import type { PropertyDTO, RowDTO } from "@/database/types";
import { fromProperty, toProperty } from "@/server/data-ops/coerce";
import { type Side, checkSpec, combine, planOperation, previewOf } from "@/server/data-ops/engine";
import { KeyIndex, keysOf, normaliseKey } from "@/server/data-ops/keys";
import { type OperationSpec, zOperationSpec } from "@/server/data-ops/spec";
import { describe, expect, it } from "vitest";

const text = (s: string) => (s ? [{ type: "text", text: s, styles: {} }] : []);

const prop = (
  id: string,
  type: PropertyDTO["type"],
  extra: Partial<PropertyDTO> = {},
): PropertyDTO => ({
  id,
  databaseId: extra.databaseId ?? "db",
  name: extra.name ?? id,
  type,
  config: extra.config ?? {},
  sortIndex: 0,
  hiddenByDefault: false,
  options: extra.options,
});

const row = (id: string, title: string, values: Record<string, unknown>): RowDTO => ({
  id,
  title,
  sortIndex: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  archived: false,
  values,
});

const side = (databaseId: string, props: PropertyDTO[], rows: RowDTO[]): Side => ({
  databaseId,
  props: new Map(props.map((p) => [p.id, p])),
  rows,
  lookup: {
    pages: new Map(rows.map((r) => [r.id, { id: r.id, title: r.title }])),
  },
});

const taskProps = [
  prop("t-name", "title", { name: "Name", databaseId: "tasks" }),
  prop("t-project-name", "text", { name: "Project name", databaseId: "tasks" }),
  prop("t-project", "relation", {
    name: "Project",
    databaseId: "tasks",
    config: { targetDatabaseId: "projects", limit: "multiple" },
  }),
  prop("t-budget", "number", { name: "Budget", databaseId: "tasks" }),
  prop("t-owner", "text", { name: "Owner", databaseId: "tasks" }),
  prop("t-stage", "select", {
    name: "Stage",
    databaseId: "tasks",
    options: [{ id: "opt-live", name: "Live", color: "green", sortIndex: 1 }],
  }),
  prop("t-due", "date", { name: "Due", databaseId: "tasks" }),
  prop("t-formula", "formula", { name: "Score", databaseId: "tasks" }),
];

const projectProps = [
  prop("p-name", "title", { name: "Name", databaseId: "projects" }),
  prop("p-budget", "number", { name: "Budget", databaseId: "projects" }),
  prop("p-lead", "text", { name: "Lead", databaseId: "projects" }),
  prop("p-stage", "select", {
    name: "Stage",
    databaseId: "projects",
    options: [
      { id: "p-live", name: "Live", color: "green", sortIndex: 1 },
      { id: "p-draft", name: "Draft", color: "gray", sortIndex: 2 },
    ],
  }),
  prop("p-launch", "date", { name: "Launch", databaseId: "projects" }),
];

const projects = () =>
  side("projects", projectProps, [
    row("P1", "Website", {
      "p-name": text("Website"),
      "p-budget": 1200,
      "p-lead": text("Ada"),
      "p-stage": "p-live",
      "p-launch": { start: "2026-03-01", hasTime: false },
    }),
    row("P2", "Mobile app", {
      "p-name": text("Mobile app"),
      "p-budget": 800,
      "p-lead": text("Kit"),
      "p-stage": "p-draft",
    }),
    row("P3", "Mobile App", {
      "p-name": text("Mobile App"),
      "p-budget": 50,
      "p-lead": text("Lin"),
    }),
  ]);

const tasks = () =>
  side("tasks", taskProps, [
    row("T1", "Design", { "t-project-name": text("website"), "t-owner": text("") }),
    row("T2", "Ship", { "t-project-name": text("  Mobile   app "), "t-owner": text("Someone") }),
    row("T3", "Plan", { "t-project-name": text("Billing") }),
    row("T4", "Nothing", {}),
  ]);

const backfill = (overrides: Partial<OperationSpec> = {}): OperationSpec => ({
  databaseId: "tasks",
  filter: null,
  source: {
    databaseId: "projects",
    filter: null,
    join: {
      kind: "match",
      conditions: [
        {
          target: { kind: "property", propertyId: "t-project-name" },
          source: { kind: "property", propertyId: "p-name" },
          mode: "ignore_case",
        },
      ],
    },
    multiple: "first",
  },
  assignments: [
    { propertyId: "t-owner", value: { kind: "source", propertyId: "p-lead" }, write: "overwrite" },
  ],
  ...overrides,
});

describe("keys", () => {
  it("normalises by mode", () => {
    expect(normaliseKey("  Mobile   App ", "trimmed")).toBe("Mobile App");
    expect(normaliseKey("  Mobile   App ", "ignore_case")).toBe("mobile app");
    expect(normaliseKey("Mobile", "equals")).toBe("Mobile");
    expect(normaliseKey("1,200.50", "number")).toBe("1200.5");
    expect(normaliseKey("abc", "number")).toBeNull();
    expect(normaliseKey("", "equals")).toBeNull();
    expect(normaliseKey("2026-03-01T10:00:00Z", "date")).toBe("2026-03-01");
  });

  it("takes every name of a multi-valued property as a key", () => {
    const tags = prop("tags", "multi_select", {
      options: [
        { id: "a", name: "Red", color: "red", sortIndex: 1 },
        { id: "b", name: "Blue", color: "blue", sortIndex: 2 },
      ],
    });
    expect(keysOf(fromProperty(tags, ["a", "b"]), "ignore_case")).toEqual(["red", "blue"]);
  });

  it("indexes exact keys and scans for contains", () => {
    const exact = new KeyIndex([["a"], ["b"], ["a"]], "equals");
    expect(exact.find(["a"])).toEqual([0, 2]);
    const contains = new KeyIndex([["web"], ["app"]], "contains");
    expect(contains.find(["website relaunch"])).toEqual([0]);
  });
});

describe("coercion", () => {
  it("maps select options between databases by name", () => {
    const from = projectProps.find((p) => p.id === "p-stage")!;
    const to = taskProps.find((p) => p.id === "t-stage")!;
    expect(toProperty(fromProperty(from, "p-live"), to)).toEqual({ ok: true, value: "opt-live" });
    expect(toProperty(fromProperty(from, "p-draft"), to)).toEqual({ ok: true, value: "new:Draft" });
  });

  it("parses numbers from text and refuses nonsense", () => {
    const num = prop("n", "number");
    expect(toProperty({ t: "text", text: "1,500" }, num)).toEqual({ ok: true, value: 1500 });
    expect(toProperty({ t: "text", text: "lots" }, num).ok).toBe(false);
  });

  it("keeps rich text when copying text to text", () => {
    const rich = [{ type: "text", text: "Bold", styles: { bold: true } }];
    const t = prop("x", "text");
    expect(toProperty(fromProperty(t, rich), t)).toEqual({ ok: true, value: rich });
  });

  it("combines several matches", () => {
    const values = [
      { t: "number" as const, n: 2 },
      { t: "number" as const, n: 5 },
    ];
    expect(combine(values, "sum")).toEqual({ t: "number", n: 7 });
    expect(combine(values, "max")).toEqual({ t: "number", n: 5 });
    expect(combine(values, "min")).toEqual({ t: "number", n: 2 });
    expect(combine(values, "count")).toEqual({ t: "number", n: 2 });
    expect(
      combine(
        [
          { t: "text", text: "a" },
          { t: "text", text: "b" },
        ],
        "concat",
      ),
    ).toEqual({
      t: "text",
      text: "a, b",
    });
  });
});

describe("backfill", () => {
  it("copies a property from the matching row", () => {
    const plan = planOperation({ spec: backfill(), target: tasks(), source: projects() });
    const byId = new Map(plan.rows.map((r) => [r.row.id, r]));
    expect(byId.get("T1")!.status).toBe("change");
    expect(byId.get("T1")!.patch["t-owner"]).toEqual(text("Ada"));
    expect(byId.get("T3")!.status).toBe("unmatched");
    expect(byId.get("T4")!.status).toBe("unmatched");
    expect(plan.totals).toMatchObject({ rows: 4, matched: 2, unmatched: 2, ambiguous: 1 });
  });

  it("uses the first match, skips ambiguous rows, or combines them", () => {
    const first = planOperation({ spec: backfill(), target: tasks(), source: projects() });
    expect(first.rows.find((r) => r.row.id === "T2")!.patch["t-owner"]).toEqual(text("Kit"));

    const skip = backfill();
    skip.source!.multiple = "skip";
    const skipped = planOperation({ spec: skip, target: tasks(), source: projects() });
    expect(skipped.rows.find((r) => r.row.id === "T2")!.status).toBe("ambiguous");

    const sum = backfill({
      assignments: [
        {
          propertyId: "t-budget",
          value: { kind: "source", propertyId: "p-budget" },
          write: "overwrite",
        },
      ],
    });
    sum.source!.multiple = "combine";
    const summed = planOperation({ spec: sum, target: tasks(), source: projects() });
    expect(summed.rows.find((r) => r.row.id === "T2")!.patch["t-budget"]).toBe(850);
  });

  it("only fills empty cells when asked", () => {
    const spec = backfill({
      assignments: [
        {
          propertyId: "t-owner",
          value: { kind: "source", propertyId: "p-lead" },
          write: "fill_empty",
        },
      ],
    });
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T1")!.status).toBe("change");
    expect(plan.rows.find((r) => r.row.id === "T2")!.status).toBe("same");
  });

  it("reports rows that already hold the value as unchanged", () => {
    const target = tasks();
    target.rows[0]!.values["t-owner"] = text("Ada");
    const plan = planOperation({ spec: backfill(), target, source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T1")!.status).toBe("same");
  });

  it("matches on exact text only in equals mode", () => {
    const spec = backfill();
    if (spec.source!.join.kind === "match") spec.source!.join.conditions[0]!.mode = "equals";
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    expect(plan.totals.matched).toBe(0);
  });

  it("supports a formula as the value, with the match under Match.", () => {
    const spec = backfill({
      assignments: [
        {
          propertyId: "t-owner",
          value: { kind: "formula", expression: 'prop("Match.Lead") + " on " + prop("Name")' },
          write: "overwrite",
        },
      ],
    });
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    const t1 = plan.rows.find((r) => r.row.id === "T1")!;
    expect(t1.patch["t-owner"]).toEqual(text("Ada on "));
  });

  it("matches on a formula key", () => {
    const spec = backfill();
    if (spec.source!.join.kind === "match")
      spec.source!.join.conditions[0] = {
        target: { kind: "formula", expression: 'replaceAll(lower(prop("Project name")), " ", "")' },
        source: { kind: "formula", expression: 'replaceAll(lower(prop("Name")), " ", "")' },
        mode: "equals",
      };
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T2")!.matches.map((m) => m.id)).toEqual([
      "P2",
      "P3",
    ]);
  });

  it("needs every condition to match", () => {
    const spec = backfill();
    if (spec.source!.join.kind === "match")
      spec.source!.join.conditions.push({
        target: { kind: "property", propertyId: "t-owner" },
        source: { kind: "property", propertyId: "p-lead" },
        mode: "ignore_case",
      });
    const target = tasks();
    target.rows[1]!.values["t-owner"] = text("kit");
    const plan = planOperation({ spec, target, source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T2")!.matches.map((m) => m.id)).toEqual(["P2"]);
    expect(plan.rows.find((r) => r.row.id === "T1")!.status).toBe("unmatched");
  });

  it("joins through an existing relation", () => {
    const target = tasks();
    target.rows[0]!.values["t-project"] = ["P2"];
    const spec = backfill();
    spec.source!.join = { kind: "relation", propertyId: "t-project" };
    const plan = planOperation({ spec, target, source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T1")!.patch["t-owner"]).toEqual(text("Kit"));
  });

  it("copies dates and converts select options", () => {
    const spec = backfill({
      assignments: [
        {
          propertyId: "t-due",
          value: { kind: "source", propertyId: "p-launch" },
          write: "overwrite",
        },
        {
          propertyId: "t-stage",
          value: { kind: "source", propertyId: "p-stage" },
          write: "overwrite",
        },
      ],
    });
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    const t1 = plan.rows.find((r) => r.row.id === "T1")!;
    expect(t1.patch["t-due"]).toMatchObject({ start: "2026-03-01" });
    expect(t1.patch["t-stage"]).toBe("opt-live");
    expect(plan.rows.find((r) => r.row.id === "T2")!.patch["t-stage"]).toBe("new:Draft");
  });

  it("warns about values that cannot be converted", () => {
    const spec = backfill({
      assignments: [
        {
          propertyId: "t-budget",
          value: { kind: "source", propertyId: "p-lead" },
          write: "overwrite",
        },
      ],
    });
    const plan = planOperation({ spec, target: tasks(), source: projects() });
    expect(plan.totals.changed).toBe(0);
    expect(plan.warnings[0]).toMatch(/could not be converted to Budget/);
  });
});

describe("auto-link", () => {
  const link = (overrides: Partial<NonNullable<OperationSpec["source"]>> = {}): OperationSpec =>
    backfill({
      source: { ...backfill().source!, ...overrides },
      assignments: [{ propertyId: "t-project", value: { kind: "link" }, write: "overwrite" }],
    });

  it("links each row to its match", () => {
    const plan = planOperation({ spec: link(), target: tasks(), source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T1")!.patch["t-project"]).toEqual(["P1"]);
    expect(plan.rows.find((r) => r.row.id === "T2")!.patch["t-project"]).toEqual(["P2"]);
  });

  it("links every match when combining", () => {
    const plan = planOperation({
      spec: link({ multiple: "combine" }),
      target: tasks(),
      source: projects(),
    });
    expect(plan.rows.find((r) => r.row.id === "T2")!.patch["t-project"]).toEqual(["P2", "P3"]);
  });

  it("adds to existing links in append mode", () => {
    const spec = link();
    spec.assignments[0]!.write = "append";
    const target = tasks();
    target.rows[0]!.values["t-project"] = ["P3"];
    const plan = planOperation({ spec, target, source: projects() });
    expect(plan.rows.find((r) => r.row.id === "T1")!.patch["t-project"]).toEqual(["P3", "P1"]);
  });

  it("plans one new row per missing key", () => {
    const target = tasks();
    target.rows.push(row("T5", "Invoice", { "t-project-name": text("billing ") }));
    const plan = planOperation({ spec: link({ createMissing: true }), target, source: projects() });
    expect(plan.creates).toHaveLength(1);
    expect(plan.creates[0]!.values["p-name"]).toEqual(text("Billing"));
    expect(plan.rows.find((r) => r.row.id === "T3")!.status).toBe("create");
    const preview = previewOf(plan, target, projects(), link({ createMissing: true }));
    expect(preview.totals.creates).toBe(1);
    expect(preview.sample.find((r) => r.pageId === "T3")!.cells[0]!.after).toBe("Billing");
  });

  it("never links a row to itself in a self-join", () => {
    const people = side(
      "tasks",
      taskProps,
      tasks().rows.map((r) => ({ ...r, values: { ...r.values, "t-name": text(r.title) } })),
    );
    const spec: OperationSpec = {
      databaseId: "tasks",
      filter: null,
      source: {
        databaseId: "tasks",
        filter: null,
        multiple: "first",
        join: {
          kind: "match",
          conditions: [
            {
              target: { kind: "property", propertyId: "t-name" },
              source: { kind: "property", propertyId: "t-name" },
              mode: "equals",
            },
          ],
        },
      },
      assignments: [
        {
          propertyId: "t-owner",
          value: { kind: "constant", value: text("x") },
          write: "overwrite",
        },
      ],
    };
    const plan = planOperation({ spec, target: people, source: people });
    expect(plan.totals.matched).toBe(0);
  });
});

describe("updates without a source", () => {
  it("sets a constant, copies a property, finds and replaces", () => {
    const spec: OperationSpec = {
      databaseId: "tasks",
      filter: null,
      source: null,
      assignments: [
        { propertyId: "t-budget", value: { kind: "constant", value: 10 }, write: "overwrite" },
        {
          propertyId: "t-owner",
          value: { kind: "target", propertyId: "t-project-name" },
          write: "overwrite",
        },
        {
          propertyId: "t-project-name",
          value: { kind: "replace", find: "app", replace: "App", matchCase: true },
          write: "overwrite",
        },
      ],
    };
    const plan = planOperation({ spec, target: tasks(), source: null });
    const t2 = plan.rows.find((r) => r.row.id === "T2")!;
    expect(t2.patch["t-budget"]).toBe(10);
    expect(t2.patch["t-owner"]).toEqual(text("  Mobile   app "));
    expect(t2.patch["t-project-name"]).toEqual(text("  Mobile   App "));
    expect(plan.rows.find((r) => r.row.id === "T1")!.patch["t-project-name"]).toBeUndefined();
  });

  it("restricts to the given rows", () => {
    const spec: OperationSpec = {
      databaseId: "tasks",
      filter: null,
      source: null,
      assignments: [
        { propertyId: "t-budget", value: { kind: "constant", value: 1 }, write: "overwrite" },
      ],
    };
    const plan = planOperation({ spec, target: tasks(), source: null, pageIds: new Set(["T3"]) });
    expect(plan.rows.map((r) => r.row.id)).toEqual(["T3"]);
  });
});

describe("validation", () => {
  const target = new Map(taskProps.map((p) => [p.id, p]));
  const source = new Map(projectProps.map((p) => [p.id, p]));

  it("accepts a well-formed spec", () => {
    expect(zOperationSpec.safeParse(backfill()).success).toBe(true);
    expect(checkSpec(backfill(), target, source)).toEqual([]);
  });

  it("rejects malformed specs", () => {
    expect(zOperationSpec.safeParse({ ...backfill(), assignments: [] }).success).toBe(false);
    const twice = backfill({
      assignments: [
        { propertyId: "t-owner", value: { kind: "clear" }, write: "overwrite" },
        { propertyId: "t-owner", value: { kind: "clear" }, write: "overwrite" },
      ],
    });
    expect(zOperationSpec.safeParse(twice).success).toBe(false);
    const orphan = { ...backfill(), source: null };
    expect(zOperationSpec.safeParse(orphan).success).toBe(false);
    const bad = {
      ...backfill(),
      source: { ...backfill().source, join: { kind: "sql", query: "DROP" } },
    };
    expect(zOperationSpec.safeParse(bad).success).toBe(false);
  });

  it("explains problems against the databases", () => {
    expect(
      checkSpec(
        backfill({
          assignments: [{ propertyId: "t-formula", value: { kind: "clear" }, write: "overwrite" }],
        }),
        target,
        source,
      )[0],
    ).toMatch(/calculated/);
    expect(
      checkSpec(
        backfill({
          assignments: [{ propertyId: "t-owner", value: { kind: "link" }, write: "overwrite" }],
        }),
        target,
        source,
      )[0],
    ).toMatch(/must be a relation/);
    expect(
      checkSpec(
        backfill({
          assignments: [
            {
              propertyId: "t-owner",
              value: { kind: "formula", expression: "prop(" },
              write: "overwrite",
            },
          ],
        }),
        target,
        source,
      )[0],
    ).toMatch(/Owner/);
    expect(
      checkSpec(
        backfill({
          assignments: [{ propertyId: "t-owner", value: { kind: "clear" }, write: "append" }],
        }),
        target,
        source,
      )[0],
    ).toMatch(/added to/);
    const viaWrongRelation = backfill();
    viaWrongRelation.source!.join = { kind: "relation", propertyId: "t-owner" };
    expect(checkSpec(viaWrongRelation, target, source)[0]).toMatch(/relation/);
  });
});

describe("query text", () => {
  it("renders an auto-link as readable SQL", async () => {
    const { operationToQuery } = await import("@/server/data-ops/query-text");
    const spec: OperationSpec = {
      ...backfill(),
      assignments: [{ propertyId: "t-project", value: { kind: "link" }, write: "overwrite" }],
    };
    spec.source!.createMissing = true;
    expect(
      operationToQuery(
        spec,
        { title: "Tasks", properties: taskProps },
        { title: "Projects", properties: projectProps },
      ),
    ).toBe(
      [
        "UPDATE Tasks",
        "SET Project = LINK(Projects)",
        "FROM Projects",
        'WHERE lower(Tasks."Project name") = lower(Projects.Name)',
        "ON MANY MATCHES TAKE FIRST",
        "INSERT MISSING INTO Projects",
      ].join("\n"),
    );
  });

  it("shows fill-empty, combine and filters", async () => {
    const { operationToQuery } = await import("@/server/data-ops/query-text");
    const spec = backfill({
      filter: { op: "and", conditions: [{ property: "t-owner", operator: "is_empty" }] },
      assignments: [
        {
          propertyId: "t-budget",
          value: { kind: "source", propertyId: "p-budget" },
          write: "fill_empty",
          combine: "sum",
        },
      ],
    });
    spec.source!.multiple = "combine";
    const text = operationToQuery(
      spec,
      { title: "Tasks", properties: taskProps },
      { title: "Projects", properties: projectProps },
    );
    expect(text).toContain("SET Budget = COALESCE(Budget, SUM(Projects.Budget))");
    expect(text).toContain("AND Tasks.Owner is empty");
    expect(text).toContain("ON MANY MATCHES COMBINE");
  });
});
