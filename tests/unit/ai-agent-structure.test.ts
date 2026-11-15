import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolveAi } = await import("@/server/ai/config");
const { builtinTools } = await import("@/server/ai/agent/tools");
const { localClear } = await import("@/server/cache/local");
const { queryDatabaseTool, readPageTool } = await import("@/server/ai/agent/tools/read");
const { addPropertiesTool, addRowsTool, createDatabaseTool, updateRowsTool } = await import(
  "@/server/ai/agent/tools/write"
);
const { addViewTool, buildStructureTool, LIMITS } = await import(
  "@/server/ai/agent/tools/structure"
);

import type { AgentScope, ToolContext } from "@/server/ai/agent/types";
import type { WorkspaceRole } from "@/server/db/schema";

let env: TestEnv;

const VIEW_ONLY = "01JB0000000000000000000022";
const SECRET_DB = "01JB0000000000000000000023";

const user = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: null,
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

async function ctx(
  userId: string,
  options: {
    settings?: Record<string, unknown>;
    role?: WorkspaceRole;
    scope?: AgentScope | null;
  } = {},
): Promise<ToolContext & { emitted: any[] }> {
  await grantAi(env, DEFAULT_WORKSPACE, options.settings ?? {});
  localClear();
  const role = options.role ?? "member";
  const ai = await resolveAi(DEFAULT_WORKSPACE, role);
  const emitted: any[] = [];
  return {
    ai,
    actor: { user: user(userId), role },
    workspaceId: DEFAULT_WORKSPACE,
    runId: `run-${Math.random()}`,
    agentId: null,
    pageId: null,
    scope: options.scope ?? null,
    depth: 0,
    signal: new AbortController().signal,
    emit: (e) => emitted.push(e),
    addUsage: () => {},
    cite: () => 1,
    emitted,
  };
}

const names = (c: ToolContext, toolsets: any[]) =>
  builtinTools({ ai: c.ai, actor: c.actor, toolsets }).tools.map((t) => t.name);

const count = async (sql: string, params: unknown[] = []) =>
  (await rows<{ n: number }>(env, sql, params))[0]!.n;
const pageCount = () => count("SELECT COUNT(*) AS n FROM pages");

/** Companies, Contacts and Deals, linked, with rollups, a formula, views and rows. */
const CRM = {
  title: "CRM",
  markdown: "Where we track customers.",
  icon: "🤝",
  pages: [{ ref: "playbook", title: "Sales playbook", markdown: "## Steps\n\n1. Qualify" }],
  databases: [
    {
      ref: "companies",
      title: "Companies",
      parent: "root",
      properties: [
        { name: "Industry", type: "select", options: ["Retail", "Software"] },
        { name: "Employees", type: "number", format: "number_with_commas" },
        {
          name: "Open pipeline",
          type: "rollup",
          via: "Deals",
          of: "Amount",
          function: "sum",
          format: "currency_usd",
        },
        { name: "Contact count", type: "rollup", via: "Contacts", function: "count_all" },
      ],
      views: [
        { name: "All companies", layout: "table", sorts: [{ property: "Name", direction: "asc" }] },
        { name: "By industry", layout: "board", group_by: "Industry" },
      ],
      rows: [
        { Name: "Acme", Industry: "Retail", Employees: 1200 },
        { Name: "Globex", Industry: "Software", Employees: 80 },
      ],
    },
    {
      ref: "contacts",
      title: "Contacts",
      properties: [
        { name: "Email", type: "email" },
        { name: "Company", type: "relation", target: "companies", single: true },
      ],
      rows: [
        { Name: "Ada", Email: "ada@acme.test", Company: ["Acme"] },
        { Name: "Grace", Email: "grace@globex.test", Company: "Globex" },
        { Name: "Linus", Company: ["Acme"] },
      ],
    },
    {
      ref: "deals",
      title: "Deals",
      parent: "playbook",
      properties: [
        { name: "Deal ID", type: "unique_id", prefix: "D" },
        { name: "Amount", type: "number", format: "currency_usd" },
        { name: "Probability", type: "number", format: "percent" },
        {
          name: "Stage",
          type: "status",
          options: [
            { name: "Lead", color: "gray", group: "todo" },
            { name: "Negotiation", color: "orange", group: "in_progress" },
            { name: "Won", color: "green", group: "complete" },
          ],
        },
        { name: "Company", type: "relation", target: "companies", reverse_name: "Deals" },
        { name: "Weighted", type: "formula", expression: 'prop("Amount") * prop("Probability")' },
      ],
      views: [
        {
          name: "Pipeline",
          layout: "board",
          group_by: "Stage",
          filter: {
            op: "and",
            conditions: [{ property: "Stage", operator: "is_not", value: "Won" }],
          },
          properties: ["Amount", "Company"],
        },
        { name: "All deals", layout: "table" },
      ],
      rows: [
        {
          Name: "Acme renewal",
          Amount: 1000,
          Probability: 0.5,
          Stage: "Negotiation",
          Company: ["Acme"],
        },
        { Name: "Acme upsell", Amount: 500, Probability: 0.2, Stage: "Lead", Company: ["Acme"] },
        { Name: "Globex pilot", Amount: 300, Probability: 1, Stage: "Won", Company: ["Globex"] },
      ],
    },
  ],
};

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada", "member");
  await seedUser(env, "kit", "member");
  await seedUser(env, "boss", "admin");
  await seedTeamspace(env, "ts-open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "ts-secret", { access: "open", defaultRole: "editor" });
  await seedPage(env, VIEW_ONLY, { title: "Read only", createdBy: "ada" });
  await seedShare(env, VIEW_ONLY, "user", "kit", "view");
  signIn("kit");
});

afterEach(() => vi.unstubAllGlobals());

const dbId = (tree: any, title: string): string => {
  const found: any[] = [];
  const walk = (n: any) => {
    for (const d of n.databases ?? []) if (d.title === title) found.push(d);
    for (const p of n.pages ?? []) walk(p);
  };
  walk(tree);
  return found[0].id;
};
const props = (id: string) =>
  rows<any>(env, "SELECT * FROM properties WHERE database_id = ? ORDER BY sort_index", [id]);
const propNamed = async (id: string, name: string) =>
  (await props(id)).find((p) => p.name === name);
const rowId = async (db: string, title: string) =>
  (await rows<any>(env, "SELECT id FROM pages WHERE database_id = ? AND title = ?", [db, title]))[0]
    ?.id as string;
const valueIn = async (page: string, propId: string) => {
  const [r] = await rows<any>(
    env,
    "SELECT value_json FROM property_values WHERE page_id = ? AND property_id = ?",
    [page, propId],
  );
  return r?.value_json ? JSON.parse(r.value_json) : null;
};

describe("build_structure: a CRM", () => {
  it("builds three linked databases with rollups, a formula, views and rows", async () => {
    const c = await ctx("kit");
    const out = await buildStructureTool.run(CRM, c);
    expect(out.isError).toBeFalsy();
    const tree = JSON.parse(out.content);
    expect(tree.title).toBe("CRM");
    expect(tree.pages[0].title).toBe("Sales playbook");
    expect(tree.pages[0].databases.map((d: any) => d.title)).toEqual(["Deals"]);
    expect(tree.databases.map((d: any) => d.title)).toEqual(["Companies", "Contacts"]);
    expect(tree.url).toBe(`/${tree.id}`);

    const companies = dbId(tree, "Companies");
    const contacts = dbId(tree, "Contacts");
    const deals = dbId(tree, "Deals");

    // Relations, with back-links named as asked.
    const company = await propNamed(contacts, "Company");
    expect(company.type).toBe("relation");
    const config = JSON.parse(company.config_json);
    expect(config).toMatchObject({ targetDatabaseId: companies, twoWay: true, limit: "single" });
    expect((await propNamed(deals, "Company")).type).toBe("relation");
    expect((await propNamed(companies, "Deals")).type).toBe("relation");
    // Contacts' back-link takes the source database's title.
    expect((await propNamed(companies, "Contacts")).type).toBe("relation");

    // Properties keep the order the model gave them.
    expect((await props(deals)).map((p) => p.name)).toEqual([
      "Name",
      "Deal ID",
      "Amount",
      "Probability",
      "Stage",
      "Company",
      "Weighted",
    ]);

    // Number formats, unique ids, status groups.
    expect(JSON.parse((await propNamed(companies, "Employees")).config_json).format).toBe(
      "number_with_commas",
    );
    expect(JSON.parse((await propNamed(deals, "Deal ID")).config_json).prefix).toBe("D");
    const stage = await propNamed(deals, "Stage");
    const options = await rows<any>(
      env,
      'SELECT name, color, "group" AS grp FROM select_options WHERE property_id = ? ORDER BY sort_index',
      [stage.id],
    );
    expect(options).toEqual([
      { name: "Lead", color: "gray", grp: "todo" },
      { name: "Negotiation", color: "orange", grp: "in_progress" },
      { name: "Won", color: "green", grp: "complete" },
    ]);

    // The formula compiled, with the real parser, to a number.
    const weighted = JSON.parse((await propNamed(deals, "Weighted")).config_json);
    expect(weighted.resultType).toBe("number");
    const renewal = await rowId(deals, "Acme renewal");
    expect(await valueIn(renewal, (await propNamed(deals, "Weighted")).id)).toBe(500);
    expect(await valueIn(renewal, (await propNamed(deals, "Deal ID")).id)).toMatchObject({
      prefix: "D",
    });

    // Rows are linked by title, both ways.
    const acme = await rowId(companies, "Acme");
    expect(await valueIn(acme, (await propNamed(companies, "Deals")).id)).toHaveLength(2);
    expect(await valueIn(acme, (await propNamed(companies, "Contacts")).id)).toHaveLength(2);
    expect(await valueIn(await rowId(contacts, "Grace"), company.id)).toEqual([
      await rowId(companies, "Globex"),
    ]);

    // Rollups worked out over the linked rows.
    expect(await valueIn(acme, (await propNamed(companies, "Open pipeline")).id)).toBe(1500);
    expect(await valueIn(acme, (await propNamed(companies, "Contact count")).id)).toBe(2);
    const globex = await rowId(companies, "Globex");
    expect(await valueIn(globex, (await propNamed(companies, "Open pipeline")).id)).toBe(300);

    // Views: the placeholder table is gone, the first view is the default.
    const views = await rows<any>(
      env,
      "SELECT name, layout, is_default, filter_json, group_json, visible_properties_json FROM views WHERE database_id = ? ORDER BY sort_index",
      [deals],
    );
    expect(views.map((v) => `${v.name}:${v.layout}`)).toEqual([
      "Pipeline:board",
      "All deals:table",
    ]);
    expect(views.map((v) => v.is_default)).toEqual([1, 0]);
    expect(JSON.parse(views[0].group_json).propertyId).toBe(stage.id);
    const filter = JSON.parse(views[0].filter_json);
    const optionId = (
      await rows<any>(env, "SELECT id FROM select_options WHERE property_id = ? AND name = 'Won'", [
        stage.id,
      ])
    )[0].id;
    expect(filter.conditions[0]).toMatchObject({
      property: stage.id,
      operator: "is_not",
      value: optionId,
    });
    const visible = JSON.parse(views[0].visible_properties_json);
    expect(visible).toHaveLength(3);
    const companyViews = await rows<any>(
      env,
      "SELECT name, layout FROM views WHERE database_id = ? ORDER BY sort_index",
      [companies],
    );
    expect(companyViews.map((v) => v.layout)).toEqual(["table", "board"]);

    // Artifacts: every page and database, once.
    const artifacts = c.emitted.filter((e) => e.t === "artifact");
    expect(artifacts.map((a) => a.title)).toEqual([
      "CRM",
      "Sales playbook",
      "Companies",
      "Contacts",
      "Deals",
    ]);
    expect(artifacts.filter((a) => a.kind === "database")).toHaveLength(3);

    // Page bodies were written.
    const [body] = await rows<any>(
      env,
      "SELECT plain_text, snapshot_json FROM page_documents WHERE page_id = ?",
      [tree.pages[0].id],
    );
    expect(`${body.plain_text}${body.snapshot_json}`).toContain("Qualify");
  });

  it("answers a person querying the result with titles, not ids", async () => {
    const c = await ctx("kit");
    const tree = JSON.parse((await buildStructureTool.run(CRM, c)).content);
    const out = await queryDatabaseTool.run({ database_id: dbId(tree, "Companies") }, c);
    expect(out.content).toContain("Acme renewal");
    expect(out.content).toMatch(/Acme \|.*1,?500/);
  });

  it("builds under a page the person can edit, and only there", async () => {
    const c = await ctx("kit");
    await expect(
      buildStructureTool.run({ title: "Hub", parent: { type: "page", id: VIEW_ONLY } }, c),
    ).rejects.toThrow(/only view|can’t be changed/);
    expect(await pageCount()).toBe(1 + 0);
    const own = await seedPage(env, "01JB0000000000000000000031", {
      title: "Mine",
      createdBy: "kit",
    });
    const out = await buildStructureTool.run(
      { title: "Hub", parent: { type: "page", id: own } },
      c,
    );
    const hub = JSON.parse(out.content);
    expect(out.content).toContain('"in":"Mine"');
    const [row] = await rows<any>(env, "SELECT parent_type, parent_id FROM pages WHERE id = ?", [
      hub.id,
    ]);
    expect(row).toEqual({ parent_type: "page", parent_id: own });
  });
});

describe("build_structure: a project hub", () => {
  const HUB = {
    title: "Project hub",
    markdown: "Everything for the launch.",
    pages: [
      { ref: "plan", title: "Planning", markdown: "Goals and scope." },
      { ref: "meetings", title: "Meeting notes", parent: "plan" },
      { ref: "kickoff", title: "Kickoff", parent: "meetings", markdown: "Agenda\n\n- Intro" },
      { ref: "retro", title: "Retro", parent: "kickoff" },
    ],
    databases: [
      {
        ref: "tasks",
        title: "Tasks",
        parent: "plan",
        properties: [
          { name: "Status", type: "status", options: ["Not started", "Doing", "Done"] },
          { name: "Due", type: "date" },
          { name: "Done?", type: "formula", expression: 'prop("Status") == "Done"' },
        ],
        views: [
          { name: "Board", layout: "board", group_by: "Status" },
          { name: "Calendar", layout: "calendar", date: "Due" },
          { name: "Timeline", layout: "timeline" },
        ],
        rows: [{ Name: "Write brief", Status: "Doing", Due: "2026-12-01" }],
      },
    ],
  };

  it("makes the page tree in order, with the databases under the right pages", async () => {
    const c = await ctx("kit");
    const out = await buildStructureTool.run(HUB, c);
    const tree = JSON.parse(out.content);
    expect(tree.pages[0].title).toBe("Planning");
    expect(tree.pages[0].pages[0].pages[0].pages[0].title).toBe("Retro");
    expect(tree.pages[0].databases[0].title).toBe("Tasks");
    const parents = await rows<any>(
      env,
      "SELECT title, parent_type, parent_id FROM pages WHERE kind = 'page' AND database_id IS NULL ORDER BY created_at, title",
    );
    const id = (title: string) => parents.find((p) => p.title === title);
    expect(id("Project hub").parent_type).toBe("workspace_private");
    expect(id("Retro").parent_type).toBe("page");
    const kickoff = await rows<any>(env, "SELECT id FROM pages WHERE title = 'Kickoff'");
    expect(id("Retro").parent_id).toBe(kickoff[0].id);
    const views = await rows<any>(
      env,
      "SELECT name, layout, options_json FROM views WHERE name IN ('Calendar','Timeline')",
    );
    expect(views.map((v) => v.layout).sort()).toEqual(["calendar", "timeline"]);
    const [tasks] = await rows<any>(env, "SELECT id FROM pages WHERE title = 'Tasks'");
    const due = await propNamed(tasks.id, "Due");
    for (const v of views) expect(JSON.parse(v.options_json).dateProperty).toBe(due.id);
    expect(out.content).not.toContain("problems");
  });

  it("is offered with both write toolsets and both permissions, and works under review mode", async () => {
    const full = await ctx("kit");
    expect(names(full, ["write_pages", "write_databases"])).toContain("build_structure");
    expect(names(full, ["write_pages"])).not.toContain("build_structure");
    expect(names(full, ["write_databases"])).not.toContain("build_structure");
    const noPages = await ctx("kit", { settings: { permissions: { createPages: false } } });
    expect(names(noPages, ["write_pages", "write_databases"])).not.toContain("build_structure");
    const noDbs = await ctx("kit", { settings: { permissions: { editDatabases: false } } });
    expect(names(noDbs, ["write_pages", "write_databases"])).not.toContain("build_structure");
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    const reviewNames = names(review, ["write_pages", "write_databases"]);
    expect(reviewNames).toContain("build_structure");
    expect(reviewNames).not.toContain("add_view");
    expect(reviewNames).not.toContain("add_properties");
    // New tools come after the old ones.
    const all = names(full, ["write_pages", "write_databases"]);
    expect(all.indexOf("add_view")).toBe(all.indexOf("add_properties") + 1);
    expect(all.indexOf("build_structure")).toBeGreaterThan(all.indexOf("add_view"));
    const out = await buildStructureTool.run({ title: "Reviewed" }, review);
    expect(JSON.parse(out.content).title).toBe("Reviewed");
  });
});

describe("build_structure: the plan is checked before anything is written", () => {
  const snapshot = async () => ({
    pages: await pageCount(),
    props: await count("SELECT COUNT(*) AS n FROM properties"),
  });

  it("returns every problem at once and writes nothing", async () => {
    const c = await ctx("kit");
    const start = await snapshot();
    const bad = {
      title: "Broken",
      pages: [
        { ref: "a", title: "A" },
        { ref: "a", title: "Duplicate ref" },
        { ref: "b", title: "B", parent: "nowhere" },
      ],
      databases: [
        {
          ref: "x",
          title: "X",
          properties: [
            { name: "Total", type: "formula", expression: 'prop("Nope") + 1' },
            { name: "Link", type: "relation", target: "missing" },
            { name: "Sum", type: "rollup", via: "Total", of: "Name", function: "sum" },
            { name: "Mood", type: "sparkle" },
          ],
        },
        {
          ref: "y",
          title: "Y",
          properties: [{ name: "Stage", type: "select", options: ["Open", "Closed"] }],
          views: [
            { layout: "board", group_by: "Nothing" },
            {
              name: "Late",
              layout: "table",
              filter: {
                op: "and",
                conditions: [{ property: "Stage", operator: "is", value: "Lost" }],
              },
            },
            { name: "Odd", layout: "hologram" },
          ],
          rows: [{ Name: "One", Stage: "Open", Colour: "red" }, { Stage: "Closed" }],
        },
        {
          ref: "z",
          title: "Z",
          properties: [{ name: "Parent", type: "relation", target: "z", two_way: true }],
        },
      ],
    };
    const err = await buildStructureTool.run(bad, c).catch((e) => e as Error);
    const message = (err as Error).message;
    expect(message).toMatch(/Nothing was created/);
    for (const expected of [
      /the ref “a” is used more than once/,
      /parent “nowhere”/,
      /formula “Total” doesn’t compile/,
      /unknown type “sparkle”/,
      /relation target “missing”.*no database has the ref/,
      /rollup “Sum”: via “Total” isn’t a relation/,
      /can’t link a database to itself two-way/,
      /group_by “Nothing” isn’t a property/,
      /“Stage” has no option “Lost”/,
      /unknown layout “hologram”/,
      /row 1 \(“One”\): no property “Colour”/,
      /row 2 has no Name/,
    ])
      expect(message).toMatch(expected);
    expect(await snapshot()).toEqual(start);
    expect(c.emitted).toEqual([]);
  });

  it("names a row a relation points at that doesn’t exist, and duplicates", async () => {
    const c = await ctx("kit");
    const start = await snapshot();
    const err = await buildStructureTool
      .run(
        {
          title: "Rel",
          databases: [
            {
              ref: "co",
              title: "Companies",
              rows: [{ Name: "Acme" }, { Name: "Acme" }, { Name: "Globex" }],
            },
            {
              ref: "ct",
              title: "Contacts",
              properties: [{ name: "Company", type: "relation", target: "co", single: true }],
              rows: [
                { Name: "A", Company: ["Initech"] },
                { Name: "B", Company: ["Acme"] },
                { Name: "C", Company: ["Globex", "Acme"] },
              ],
            },
          ],
        },
        c,
      )
      .catch((e) => e as Error);
    const message = (err as Error).message;
    expect(message).toMatch(/names “Initech”, which isn’t a row of “Companies” in this plan/);
    expect(message).toMatch(/“Acme”, but “Companies” has 2 rows with that title/);
    expect(message).toMatch(/takes one row, but 2 are given/);
    expect(await snapshot()).toEqual(start);
  });

  it("enforces the limits", async () => {
    const c = await ctx("kit");
    const start = await snapshot();
    const manyPages = Array.from({ length: LIMITS.pages + 1 }, (_, i) => ({ title: `P${i}` }));
    const deep = [
      { ref: "l1", title: "L1" },
      { ref: "l2", title: "L2", parent: "l1" },
      { ref: "l3", title: "L3", parent: "l2" },
      { ref: "l4", title: "L4", parent: "l3" },
      { ref: "l5", title: "L5", parent: "l4" },
    ];
    const err1 = await buildStructureTool
      .run({ title: "Big", pages: manyPages }, c)
      .catch((e) => e as Error);
    expect((err1 as Error).message).toMatch(/41 pages is over the limit of 40/);
    const err2 = await buildStructureTool
      .run({ title: "Deep", pages: deep }, c)
      .catch((e) => e as Error);
    expect((err2 as Error).message).toMatch(/“L5” is 5 levels below the root; the limit is 4/);
    const manyRows = (n: number) => Array.from({ length: n }, (_, i) => ({ Name: `R${i}` }));
    const err3 = await buildStructureTool
      .run(
        {
          title: "Rows",
          databases: [
            { ref: "a", title: "A", rows: manyRows(LIMITS.rowsPerDatabase + 1) },
            { ref: "b", title: "B", rows: manyRows(30) },
            { ref: "c", title: "C", rows: manyRows(30) },
            { ref: "d", title: "D", rows: manyRows(30) },
            { ref: "e", title: "E", rows: manyRows(30) },
          ],
        },
        c,
      )
      .catch((e) => e as Error);
    expect((err3 as Error).message).toMatch(/31 rows; the limit is 30 per database/);
    expect((err3 as Error).message).toMatch(/rows in all is over the limit of 120/);
    const err4 = await buildStructureTool
      .run({ title: "Long", markdown: "x".repeat(LIMITS.body + 1) }, c)
      .catch((e) => e as Error);
    expect((err4 as Error).message).toMatch(/edit_page/);
    expect(await snapshot()).toEqual(start);
  });
});

describe("build_structure: permissions and reach", () => {
  it("won’t build in an excluded teamspace, or outside a custom agent’s scope", async () => {
    const excluded = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    await expect(
      buildStructureTool.run(
        { title: "Hub", parent: { type: "teamspace", id: "ts-secret" } },
        excluded,
      ),
    ).rejects.toThrow(/No teamspace with that id/);
    const open = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    const ok = await buildStructureTool.run(
      { title: "Hub", parent: { type: "teamspace", id: "ts-open" } },
      open,
    );
    expect(JSON.parse(ok.content).title).toBe("Hub");

    const home = await seedPage(env, "01JB0000000000000000000041", {
      title: "Scoped home",
      createdBy: "kit",
    });
    const elsewhere = await seedPage(env, "01JB0000000000000000000042", {
      title: "Elsewhere",
      createdBy: "kit",
    });
    const scope = { pageIds: [home], teamspaceIds: [] };
    const scoped = await ctx("kit", { scope });
    await expect(buildStructureTool.run({ title: "Private hub" }, scoped)).rejects.toThrow(
      /only create pages inside the pages it was given/,
    );
    await expect(
      buildStructureTool.run({ title: "Hub", parent: { type: "page", id: elsewhere } }, scoped),
    ).rejects.toThrow(/No page with that id/);
    const inside = await buildStructureTool.run(
      { title: "Hub", parent: { type: "page", id: home } },
      scoped,
    );
    expect(JSON.parse(inside.content).title).toBe("Hub");
  });

  it("links to an existing database one-way only, and never changes it", async () => {
    const c = await ctx("kit");
    const existing = JSON.parse(
      (await createDatabaseTool.run({ title: "Existing", rows: [{ Name: "Old row" }] }, c)).content,
    ).id;
    const before = await props(existing);
    const err = await buildStructureTool
      .run(
        {
          title: "New",
          databases: [
            {
              ref: "n",
              title: "New things",
              properties: [{ name: "Old", type: "relation", target: existing, two_way: true }],
            },
          ],
        },
        c,
      )
      .catch((e) => e as Error);
    expect((err as Error).message).toMatch(/can’t add a back-link here/);

    const out = await buildStructureTool.run(
      {
        title: "New",
        databases: [
          {
            ref: "n",
            title: "New things",
            properties: [{ name: "Old", type: "relation", target: existing }],
            rows: [{ Name: "Fresh", Old: ["Old row"] }],
          },
        ],
      },
      c,
    );
    const tree = JSON.parse(out.content);
    const made = dbId(tree, "New things");
    const old = await propNamed(made, "Old");
    expect(JSON.parse(old.config_json)).toMatchObject({
      targetDatabaseId: existing,
      twoWay: false,
    });
    expect(await valueIn(await rowId(made, "Fresh"), old.id)).toEqual([
      await rowId(existing, "Old row"),
    ]);
    expect(await props(existing)).toEqual(before);
  });

  it("refuses a relation to a database the person can’t open or the run can’t reach", async () => {
    await seedPage(env, SECRET_DB, {
      kind: "database",
      title: "Payroll",
      teamspaceId: "ts-secret",
      createdBy: "ada",
    });
    await env.DB.prepare(
      "INSERT INTO databases (page_id, is_inline, title_property_id, next_id, dep_graph_json, time_dependent, created_at, updated_at) VALUES (?, 0, 'tp', 1, '{}', 0, '2026-01-01', '2026-01-01')",
    )
      .bind(SECRET_DB)
      .run();
    const plan = {
      title: "Hub",
      databases: [
        {
          ref: "n",
          title: "N",
          properties: [{ name: "Pay", type: "relation", target: SECRET_DB }],
        },
      ],
    };
    const excluded = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    const err = await buildStructureTool.run(plan, excluded).catch((e) => e as Error);
    expect((err as Error).message).toMatch(/No page with that id exists/);
    // Without the exclusion kit can open it (an open teamspace), so the same plan builds.
    const open = await ctx("kit");
    expect(JSON.parse((await buildStructureTool.run(plan, open)).content).title).toBe("Hub");
  });
});

describe("create_database and add_properties: richer properties", () => {
  it("reports a formula that doesn’t compile, and creates nothing", async () => {
    const c = await ctx("kit");
    const start = await pageCount();
    const err = await createDatabaseTool
      .run(
        {
          title: "Broken",
          properties: [
            { name: "Amount", type: "number" },
            { name: "Double", type: "formula", expression: 'prop("Amount") *' },
            { name: "Missing", type: "formula", expression: 'prop("Nope")' },
          ],
        },
        c,
      )
      .catch((e) => e as Error);
    expect((err as Error).message).toMatch(/formula “Double” doesn’t compile/);
    expect((err as Error).message).toMatch(/formula “Missing” doesn’t compile/);
    expect((err as Error).message).toMatch(/this database has/);
    expect(await pageCount()).toBe(start);
  });

  it("creates formulas, unique ids, number formats, option colours and explicit status groups", async () => {
    const c = await ctx("kit");
    const made = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Tasks",
            properties: [
              { name: "Cost", type: "number", format: "currency_gbp", precision: 2 },
              {
                name: "Cost x2",
                type: "formula",
                expression: '= prop("Cost") * 2',
                format: "currency_gbp",
              },
              { name: "Ref", type: "unique_id", prefix: "T-1" },
              {
                name: "Kind",
                type: "select",
                options: [
                  { name: "Bug", color: "red" },
                  { name: "Idea", color: "mauve" },
                ],
              },
              {
                name: "State",
                type: "status",
                options: [
                  { name: "Backlog", group: "todo" },
                  { name: "Blocked", group: "in_progress" },
                  { name: "Shipped", group: "complete" },
                  { name: "Dropped", group: "complete" },
                ],
              },
            ],
            rows: [{ Name: "First", Cost: "12.5", Kind: "Bug", State: "Blocked" }],
          },
          c,
        )
      ).content,
    );
    expect(made.problems).toEqual([expect.stringMatching(/unknown colour “mauve”/)]);
    const cost = await propNamed(made.id, "Cost");
    expect(JSON.parse(cost.config_json)).toMatchObject({ format: "currency_gbp", precision: 2 });
    const double = await propNamed(made.id, "Cost x2");
    expect(JSON.parse(double.config_json)).toMatchObject({
      expression: 'prop("Cost") * 2',
      resultType: "number",
      numberFormat: "currency_gbp",
    });
    expect(JSON.parse((await propNamed(made.id, "Ref")).config_json).prefix).toBe("T1");
    const kind = await rows<any>(
      env,
      "SELECT name, color FROM select_options WHERE property_id = ? ORDER BY sort_index",
      [(await propNamed(made.id, "Kind")).id],
    );
    expect(kind[0]).toEqual({ name: "Bug", color: "red" });
    const state = await propNamed(made.id, "State");
    const groups = await rows<any>(
      env,
      'SELECT name, "group" AS grp FROM select_options WHERE property_id = ? ORDER BY sort_index',
      [state.id],
    );
    expect(groups.map((g) => g.grp)).toEqual(["todo", "in_progress", "complete", "complete"]);
    // A new row starts in the first to-do option.
    const added = JSON.parse(
      (await addRowsTool.run({ database_id: made.id, rows: [{ Name: "Second" }] }, c)).content,
    );
    const [defaultOption] = await rows<any>(
      env,
      "SELECT id FROM select_options WHERE property_id = ? AND name = 'Backlog'",
      [state.id],
    );
    expect(await valueIn(added.ids[0], state.id)).toBe(defaultOption.id);
    expect(await valueIn(await rowId(made.id, "First"), double.id)).toBe(25);
  });

  it("adds relations and rollups to existing databases, one- or two-way", async () => {
    const c = await ctx("kit");
    const a = JSON.parse(
      (await createDatabaseTool.run({ title: "Projects", rows: [{ Name: "Alpha" }] }, c)).content,
    ).id;
    const b = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Tasks",
            properties: [{ name: "Hours", type: "number" }],
            rows: [
              { Name: "T1", Hours: 3 },
              { Name: "T2", Hours: 4 },
            ],
          },
          c,
        )
      ).content,
    ).id;
    const out = await addPropertiesTool.run(
      {
        database_id: a,
        properties: [
          { name: "Tasks", type: "relation", target: b, two_way: true, reverse_name: "Project" },
          { name: "Hours", type: "rollup", via: "Tasks", of: "Hours", function: "sum" },
          { name: "Others", type: "relation", target: b },
        ],
      },
      c,
    );
    expect(JSON.parse(out.content).added.map((p: any) => p.name)).toEqual([
      "Tasks",
      "Others",
      "Hours",
    ]);
    expect((await propNamed(b, "Project")).type).toBe("relation");
    expect(JSON.parse((await propNamed(a, "Others")).config_json)).toMatchObject({ twoWay: false });
    await updateRowsTool.run(
      {
        database_id: a,
        updates: [{ row_id: await rowId(a, "Alpha"), values: { Tasks: ["T1", "T2"] } }],
      },
      c,
    );
    expect(await valueIn(await rowId(a, "Alpha"), (await propNamed(a, "Hours")).id)).toBe(7);
    // The back-link shows on the other side.
    expect(await valueIn(await rowId(b, "T1"), (await propNamed(b, "Project")).id)).toEqual([
      await rowId(a, "Alpha"),
    ]);
  });

  it("refuses a rollup that doesn’t make sense, naming the problem", async () => {
    const c = await ctx("kit");
    const a = JSON.parse((await createDatabaseTool.run({ title: "A" }, c)).content).id;
    const b = JSON.parse(
      (
        await createDatabaseTool.run(
          { title: "B", properties: [{ name: "Label", type: "text" }] },
          c,
        )
      ).content,
    ).id;
    const err = await addPropertiesTool
      .run(
        {
          database_id: a,
          properties: [
            { name: "Link", type: "relation", target: b },
            { name: "Total", type: "rollup", via: "Link", of: "Label", function: "sum" },
            { name: "Ghost", type: "rollup", via: "Link", of: "Absent", function: "sum" },
            { name: "Dated", type: "rollup", via: "Link", of: "Label", function: "bogus" },
          ],
        },
        c,
      )
      .catch((e) => e as Error);
    const message = (err as Error).message;
    expect(message).toMatch(/sum needs a number property, and “Label” is text/);
    expect(message).toMatch(/“B” has no property “Absent”/);
    expect(message).toMatch(/unknown function “bogus”/);
    expect(await props(a)).toHaveLength(1);
  });

  it("checks the relation target: an id, a database, reachable and editable for two-way", async () => {
    const c = await ctx("kit");
    const a = JSON.parse((await createDatabaseTool.run({ title: "A" }, c)).content).id;
    const page = await seedPage(env, "01JB0000000000000000000051", {
      title: "Plain",
      createdBy: "kit",
    });
    const notDb = await addPropertiesTool
      .run({ database_id: a, properties: [{ name: "L", type: "relation", target: page }] }, c)
      .catch((e) => e as Error);
    expect((notDb as Error).message).toMatch(/is not a database/);
    const notId = await addPropertiesTool
      .run(
        { database_id: a, properties: [{ name: "L", type: "relation", target: "companies" }] },
        c,
      )
      .catch((e) => e as Error);
    expect((notId as Error).message).toMatch(/isn’t a database id/);
    // A database kit may only view can be linked one-way, not two-way.
    const viewDb = JSON.parse(
      (await createDatabaseTool.run({ title: "Theirs" }, await ctx("ada"))).content,
    ).id;
    await seedShare(env, viewDb, "user", "kit", "view");
    const twoWay = await addPropertiesTool
      .run(
        {
          database_id: a,
          properties: [{ name: "L", type: "relation", target: viewDb, two_way: true }],
        },
        c,
      )
      .catch((e) => e as Error);
    expect((twoWay as Error).message).toMatch(/only view/);
    const oneWay = await addPropertiesTool.run(
      { database_id: a, properties: [{ name: "L", type: "relation", target: viewDb }] },
      c,
    );
    expect(JSON.parse(oneWay.content).added).toHaveLength(1);
    // In review mode create_database can’t add a back-link to an existing database either.
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    const reviewed = await createDatabaseTool
      .run(
        { title: "R", properties: [{ name: "L", type: "relation", target: a, two_way: true }] },
        review,
      )
      .catch((e) => e as Error);
    expect((reviewed as Error).message).toMatch(/can’t add a back-link here/);
  });
});

describe("add_view", () => {
  async function tasks(c: ToolContext) {
    return JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Tasks",
            properties: [
              { name: "Status", type: "status", options: ["Todo", "Doing", "Done"] },
              { name: "Due", type: "date" },
              { name: "Owner", type: "person" },
              { name: "Hours", type: "number" },
              { name: "Link", type: "url" },
            ],
          },
          c,
        )
      ).content,
    ).id as string;
  }

  it("adds each layout with grouping, sorts, filters and columns", async () => {
    const c = await ctx("kit");
    const id = await tasks(c);
    const status = await propNamed(id, "Status");
    const due = await propNamed(id, "Due");
    const hours = await propNamed(id, "Hours");
    const add = async (spec: Record<string, unknown>) =>
      JSON.parse((await addViewTool.run({ database_id: id, ...spec }, c)).content);

    const open = await add({
      name: "Open",
      layout: "list",
      filter: {
        op: "and",
        conditions: [
          { property: "Status", operator: "group_is_not", value: "Complete" },
          { property: "Due", operator: "is_before", value: "next_week" },
          { property: "Owner", operator: "contains", value: "me" },
          { property: "Hours", operator: "greater_than", value: "2" },
        ],
      },
      sorts: [{ property: "Due", direction: "desc" }],
      properties: ["Due", "Hours"],
    });
    const [stored] = await rows<any>(env, "SELECT * FROM views WHERE id = ?", [open.view_id]);
    expect(stored.layout).toBe("list");
    const filter = JSON.parse(stored.filter_json);
    expect(filter.op).toBe("and");
    expect(filter.conditions.map((x: any) => x.operator)).toEqual([
      "group_is_not",
      "is_before",
      "contains",
      "greater_than",
    ]);
    expect(filter.conditions[0].value).toBe("complete");
    expect(filter.conditions[1].value).toEqual({ kind: "next_week" });
    expect(filter.conditions[3].value).toBe(2);
    expect(JSON.parse(stored.sorts_json)).toEqual([{ property: due.id, direction: "desc" }]);
    expect(JSON.parse(stored.visible_properties_json)).toEqual([
      (await propNamed(id, "Name")).id,
      due.id,
      hours.id,
    ]);

    const board = await add({ layout: "board" });
    const [b] = await rows<any>(env, "SELECT name, group_json FROM views WHERE id = ?", [
      board.view_id,
    ]);
    expect(b.name).toBe("Board");
    expect(JSON.parse(b.group_json).propertyId).toBe(status.id);
    const gallery = await add({ layout: "gallery", card_size: "large", group_by: "Status" });
    const [g] = await rows<any>(env, "SELECT options_json FROM views WHERE id = ?", [
      gallery.view_id,
    ]);
    expect(JSON.parse(g.options_json).cardSize).toBe("large");
    await add({ layout: "calendar" });
    await add({ layout: "timeline", date: "Due" });
    const chart = await add({
      layout: "chart",
      chart: { type: "bar", x: "Status", aggregate: "sum", of: "Hours" },
    });
    const [ch] = await rows<any>(env, "SELECT options_json FROM views WHERE id = ?", [
      chart.view_id,
    ]);
    expect(JSON.parse(ch.options_json)).toMatchObject({
      chartType: "bar",
      xAxis: { propertyId: status.id },
      yAxis: { aggregation: "sum", propertyId: hours.id },
    });
  });

  it("reports invalid filters, sorts and layouts instead of dropping them", async () => {
    const c = await ctx("kit");
    const id = await tasks(c);
    const before = await count("SELECT COUNT(*) AS n FROM views WHERE database_id = ?", [id]);
    const bad = async (spec: Record<string, unknown>) =>
      ((await addViewTool.run({ database_id: id, ...spec }, c).catch((e) => e)) as Error).message;
    expect(
      await bad({
        layout: "table",
        filter: { op: "and", conditions: [{ property: "Status", operator: "is", value: "Lost" }] },
      }),
    ).toMatch(/“Status” has no option “Lost”/);
    expect(
      await bad({
        layout: "table",
        filter: { op: "and", conditions: [{ property: "Nope", operator: "is", value: "x" }] },
      }),
    ).toMatch(/There is no property called “Nope”/);
    expect(
      await bad({
        layout: "table",
        filter: {
          op: "and",
          conditions: [{ property: "Hours", operator: "contains", value: "x" }],
        },
      }),
    ).toMatch(/“Hours” can’t be filtered that way/);
    expect(
      await bad({
        layout: "table",
        filter: {
          op: "and",
          conditions: [{ property: "Hours", operator: "equals", value: "lots" }],
        },
      }),
    ).toMatch(/Couldn’t read the value for “Hours”/);
    expect(await bad({ layout: "table", sorts: [{ property: "Nope" }] })).toMatch(
      /Can’t sort by “Nope”/,
    );
    expect(await bad({ layout: "table", filter: "everything" })).toMatch(
      /filter must be an object/,
    );
    expect(await bad({ layout: "table", group_by: "Hours" })).toMatch(
      /“Hours” is number, which can’t be used/,
    );
    expect(await bad({ layout: "table", properties: ["Ghost"] })).toMatch(
      /column “Ghost” isn’t a property/,
    );
    expect(await bad({ layout: "pie" })).toMatch(/unknown layout “pie”/);
    expect(await bad({ layout: "chart" })).toMatch(/chart x “” isn’t a property/);
    // Several problems come back together.
    const many = await bad({
      layout: "calendar",
      date: "Hours",
      group_by: "Nope",
      sorts: [{ property: "X" }],
    });
    expect(many).toMatch(/3 problems/);
    expect(await count("SELECT COUNT(*) AS n FROM views WHERE database_id = ?", [id])).toBe(before);
  });

  it("needs a group or date property where the layout does, and edit access", async () => {
    const c = await ctx("kit");
    const bare = JSON.parse(
      (
        await createDatabaseTool.run(
          { title: "Bare", properties: [{ name: "Note", type: "text" }] },
          c,
        )
      ).content,
    ).id;
    expect(
      ((await addViewTool.run({ database_id: bare, layout: "board" }, c).catch((e) => e)) as Error)
        .message,
    ).toMatch(/board needs a select or status property/);
    expect(
      (
        (await addViewTool
          .run({ database_id: bare, layout: "calendar" }, c)
          .catch((e) => e)) as Error
      ).message,
    ).toMatch(/calendar needs a date property/);
    const theirs = JSON.parse(
      (await createDatabaseTool.run({ title: "Theirs" }, await ctx("ada"))).content,
    ).id;
    await seedShare(env, theirs, "user", "kit", "view");
    await expect(addViewTool.run({ database_id: theirs, layout: "table" }, c)).rejects.toThrow(
      /only view/,
    );
    await expect(addViewTool.run({ database_id: VIEW_ONLY, layout: "table" }, c)).rejects.toThrow(
      /only view/,
    );
  });
});

describe("add_rows and update_rows: relation values", () => {
  async function linked(c: ToolContext) {
    const companies = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Companies",
            rows: [
              { Name: "Acme" },
              { Name: "Acme, Inc." },
              { Name: "Globex" },
              { Name: "Twin" },
              { Name: "Twin" },
            ],
          },
          c,
        )
      ).content,
    ).id;
    const contacts = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Contacts",
            properties: [
              { name: "Company", type: "relation", target: companies, two_way: true },
              { name: "Boss", type: "relation", target: companies, single: true },
            ],
          },
          c,
        )
      ).content,
    ).id;
    return { companies, contacts };
  }

  it("takes titles or ids, in a list or a text, and writes the back-link", async () => {
    const c = await ctx("kit");
    const { companies, contacts } = await linked(c);
    const globex = await rowId(companies, "Globex");
    const out = JSON.parse(
      (
        await addRowsTool.run(
          {
            database_id: contacts,
            rows: [
              { Name: "Ada", Company: ["acme", globex] },
              { Name: "Grace", Company: "Acme | Globex" },
              { Name: "Linus", Company: "Acme, Inc." },
              { Name: "Kim", Company: "Acme, Globex" },
            ],
          },
          c,
        )
      ).content,
    );
    expect(out.problems).toBeUndefined();
    const company = await propNamed(contacts, "Company");
    const acme = await rowId(companies, "Acme");
    expect(await valueIn(await rowId(contacts, "Ada"), company.id)).toEqual([acme, globex]);
    expect(await valueIn(await rowId(contacts, "Grace"), company.id)).toEqual([acme, globex]);
    expect(await valueIn(await rowId(contacts, "Linus"), company.id)).toEqual([
      await rowId(companies, "Acme, Inc."),
    ]);
    expect(await valueIn(await rowId(contacts, "Kim"), company.id)).toEqual([acme, globex]);
    // The back-link lists everyone who links to Acme.
    const back = (await props(companies)).find((p) => p.name === "Contacts")!;
    expect(await valueIn(acme, back.id)).toHaveLength(3);
  });

  it("says plainly when a title is missing, ambiguous, or a row takes only one", async () => {
    const c = await ctx("kit");
    const { companies, contacts } = await linked(c);
    const out = JSON.parse(
      (
        await addRowsTool.run(
          {
            database_id: contacts,
            rows: [
              { Name: "A", Company: ["Initech"] },
              { Name: "B", Company: ["Twin"] },
              { Name: "C", Boss: ["Acme", "Globex"] },
              { Name: "D", Company: ["Globex"] },
            ],
          },
          c,
        )
      ).content,
    );
    expect(out.added).toBe(4);
    expect(out.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Company: no row “Initech” in “Companies”/),
        expect.stringMatching(/Company: “Twin” matches 2 rows in “Companies”; give a row id/),
        expect.stringMatching(/Boss: only one row can be linked here/),
      ]),
    );
    const company = await propNamed(contacts, "Company");
    expect(await valueIn(await rowId(contacts, "A"), company.id)).toBeNull();
    expect(await valueIn(await rowId(contacts, "D"), company.id)).toEqual([
      await rowId(companies, "Globex"),
    ]);
    const boss = await propNamed(contacts, "Boss");
    expect(await valueIn(await rowId(contacts, "C"), boss.id)).toEqual([
      await rowId(companies, "Acme"),
    ]);
  });

  it("updates, and clears with an empty list; ids from another database are refused", async () => {
    const c = await ctx("kit");
    const { companies, contacts } = await linked(c);
    const added = JSON.parse(
      (
        await addRowsTool.run(
          { database_id: contacts, rows: [{ Name: "Ada", Company: ["Acme"] }] },
          c,
        )
      ).content,
    );
    const company = await propNamed(contacts, "Company");
    const ada = added.ids[0];
    await updateRowsTool.run(
      { database_id: contacts, updates: [{ row_id: ada, values: { Company: ["Globex"] } }] },
      c,
    );
    expect(await valueIn(ada, company.id)).toEqual([await rowId(companies, "Globex")]);
    const stray = await rowId(contacts, "Ada");
    const bad = await updateRowsTool.run(
      { database_id: contacts, updates: [{ row_id: ada, values: { Company: [stray] } }] },
      c,
    );
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/no row “[0-9A-Z]{26}” in “Companies”/);
    await updateRowsTool.run(
      { database_id: contacts, updates: [{ row_id: ada, values: { Company: [] } }] },
      c,
    );
    expect(await valueIn(ada, company.id)).toEqual([]);
  });

  it("won’t link rows of a database the run can’t reach", async () => {
    const ada = await ctx("ada");
    const secret = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Payroll",
            parent: { type: "teamspace", id: "ts-secret" },
            rows: [{ Name: "Salary" }],
          },
          ada,
        )
      ).content,
    ).id;
    const mine = JSON.parse(
      (
        await createDatabaseTool.run(
          { title: "Mine", properties: [{ name: "Pay", type: "relation", target: secret }] },
          ada,
        )
      ).content,
    ).id;
    const excluded = await ctx("ada", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    const out = await addRowsTool.run(
      { database_id: mine, rows: [{ Name: "Row", Pay: ["Salary"] }] },
      excluded,
    );
    expect(JSON.parse(out.content).problems[0]).toMatch(/Pay: No page with that id exists/);
    const pay = await propNamed(mine, "Pay");
    expect(await valueIn(await rowId(mine, "Row"), pay.id)).toBeNull();
    // A custom agent scoped away from it can’t either.
    const home = await seedPage(env, "01JB0000000000000000000061", {
      title: "Home",
      createdBy: "ada",
    });
    await env.DB.prepare(
      "UPDATE pages SET parent_type = 'page', parent_id = ?, teamspace_id = NULL WHERE id = ?",
    )
      .bind(home, mine)
      .run();
    const scoped = await ctx("ada", { scope: { pageIds: [home], teamspaceIds: [] } });
    const scopedOut = await addRowsTool.run(
      { database_id: mine, rows: [{ Name: "Row 2", Pay: ["Salary"] }] },
      scoped,
    );
    expect(JSON.parse(scopedOut.content).problems[0]).toMatch(/Pay: No page with that id exists/);
  });
});

describe("related pages out of reach do not leak through relations and rollups", () => {
  async function world() {
    const ada = await ctx("ada");
    const secretDb = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "Payroll",
            parent: { type: "teamspace", id: "ts-secret" },
            properties: [{ name: "Amount", type: "number" }],
            rows: [{ Name: "TOPSECRET salary", Amount: 90000 }],
          },
          ada,
        )
      ).content,
    ).id;
    const open = JSON.parse(
      (
        await createDatabaseTool.run(
          {
            title: "People",
            parent: { type: "teamspace", id: "ts-open" },
            properties: [
              { name: "Pay", type: "relation", target: secretDb },
              { name: "Pay total", type: "rollup", via: "Pay", of: "Amount", function: "sum" },
              {
                name: "Pay names",
                type: "rollup",
                via: "Pay",
                of: "Name",
                function: "show_original",
              },
              { name: "Pay label", type: "formula", expression: 'prop("Pay").map(current.name())' },
              { name: "Note", type: "text" },
            ],
            rows: [{ Name: "Ada", Pay: ["TOPSECRET salary"], Note: "visible text" }],
          },
          ada,
        )
      ).content,
    ).id;
    return { secretDb, open };
  }

  it("shows “No access” and withholds computed cells for pages outside reach", async () => {
    const { open } = await world();
    const full = await ctx("kit");
    const fullRead = await queryDatabaseTool.run({ database_id: open }, full);
    expect(fullRead.content).toContain("TOPSECRET salary");

    const excluded = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    const query = await queryDatabaseTool.run({ database_id: open }, excluded);
    expect(query.content).not.toContain("TOPSECRET");
    expect(query.content).not.toContain("90000");
    expect(query.content).toContain("No access");
    expect(query.content).toContain("hidden");
    expect(query.content).toContain("visible text");
    const overview = await readPageTool.run({ page_id: open }, excluded);
    expect(overview.content).not.toContain("TOPSECRET");
    const rowPage = await readPageTool.run({ page_id: await rowId(open, "Ada") }, excluded);
    expect(rowPage.content).not.toContain("TOPSECRET");
    expect(rowPage.content).not.toContain("90000");
    expect(rowPage.content).toContain("Pay: No access");
    expect(rowPage.content).toContain("Note: visible text");
  });

  it("applies a custom agent’s scope the same way", async () => {
    const { open } = await world();
    const scoped = await ctx("kit", { scope: { pageIds: [], teamspaceIds: ["ts-open"] } });
    const out = await queryDatabaseTool.run({ database_id: open }, scoped);
    expect(out.content).not.toContain("TOPSECRET");
    expect(out.content).toContain("No access");
    const rowPage = await readPageTool.run({ page_id: await rowId(open, "Ada") }, scoped);
    expect(rowPage.content).not.toContain("TOPSECRET");
  });
});

describe("guidance and size", () => {
  it("tells the model about build_structure only when it has it", async () => {
    const { buildSystemPrompt } = await import("@/server/ai/agent/prompt");
    const base = {
      agentName: "Easel Agent",
      personName: "Kit",
      workspaceName: null,
      today: "Sunday, 15 November 2026",
      page: null,
      webSearch: false,
      reviewEdits: false,
      skills: [],
      house: "",
    };
    const withTool = buildSystemPrompt({ ...base, tools: new Set(["build_structure"]) });
    expect(withTool).toMatch(/build it with build_structure in one call/);
    expect(withTool).toMatch(/relations and rollups rather than repeating data/);
    expect(buildSystemPrompt({ ...base, tools: new Set(["create_page"]) })).not.toMatch(
      /build_structure/,
    );
  });

  it("keeps a realistic plan, and the tool definitions, small", async () => {
    // A hub like the CRM above is a few thousand tokens: well inside one step’s output.
    expect(Math.ceil(JSON.stringify(CRM).length / 4)).toBeLessThan(2500);
    const tools = builtinTools({
      ai: (await ctx("kit")).ai,
      actor: { user: user("kit"), role: "member" },
      toolsets: ["write_pages", "write_databases"],
    }).tools;
    for (const name of ["build_structure", "add_view"]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(Math.ceil(JSON.stringify(tool).length / 4)).toBeLessThan(2500);
    }
  });
});

describe("add_rows and update_rows: person values", () => {
  const ownerOf = async (db: string, title: string) => {
    const [prop] = await rows<{ id: string }>(
      env,
      "SELECT id FROM properties WHERE database_id = ? AND name = 'Owner'",
      [db],
    );
    return valueIn(await rowId(db, title), prop!.id);
  };

  it("takes names, @handles and “me”, and never empties a cell over a name it can't place", async () => {
    await env.DB.prepare("UPDATE users SET global_name = 'Ada Lovelace' WHERE id = 'ada'").run();
    const c = await ctx("kit");
    const db = JSON.parse(
      (
        await createDatabaseTool.run(
          { title: "Tasks", properties: [{ name: "Owner", type: "person" }] },
          c,
        )
      ).content,
    ).id;
    const out = JSON.parse(
      (
        await addRowsTool.run(
          {
            database_id: db,
            rows: [
              { Name: "One", Owner: "ada lovelace" },
              { Name: "Two", Owner: "me and @boss" },
              { Name: "Three", Owner: "Zed" },
            ],
          },
          c,
        )
      ).content,
    );
    expect(await ownerOf(db, "One")).toEqual(["ada"]);
    expect(await ownerOf(db, "Two")).toEqual(["kit", "boss"]);
    expect(JSON.stringify(out)).toContain("no active member called “Zed”");

    const one = await rowId(db, "One");
    const res = await updateRowsTool.run(
      { database_id: db, updates: [{ row_id: one, values: { Owner: "Zed" } }] },
      c,
    );
    expect(res.content).toContain("Zed");
    // A name that matches nobody leaves the owner as it was.
    expect(await ownerOf(db, "One")).toEqual(["ada"]);
  });

  it("asks for a handle when two members share a name", async () => {
    await env.DB.prepare("UPDATE users SET global_name = 'Sam' WHERE id IN ('ada', 'boss')").run();
    const c = await ctx("kit");
    const db = JSON.parse(
      (
        await createDatabaseTool.run(
          { title: "Tasks", properties: [{ name: "Owner", type: "person" }] },
          c,
        )
      ).content,
    ).id;
    const out = await addRowsTool.run({ database_id: db, rows: [{ Name: "X", Owner: "Sam" }] }, c);
    expect(out.content).toContain("more than one member is called “Sam”");
    expect(out.content).toContain("@ada");
    expect(out.content).toContain("@boss");
  });
});
