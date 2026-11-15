import type { DatabaseDTO } from "@/database/types";
import { normaliseDatabaseDraft } from "@/server/ai/database-draft-spec";
import { buildTemplatePreview } from "@/templates/database-preview";
import { resolveDatabaseTemplate } from "@/templates/databases";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshEnv, setupAi, signIn } from "./ai-agents-support";
import {
  type TestEnv,
  call,
  rows,
  seedMembership,
  seedTeamspace,
  seedUser,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const draftRoute = await import("@app/api/ai/database-draft/route");
const createRoute = await import("@app/api/ai/database-draft/create/route");
const databaseRoute = await import("@app/api/databases/[databaseId]/route");

const source = (raw: unknown) => normaliseDatabaseDraft(raw).template.sources[0];
const names = (raw: unknown) => source(raw).properties.map((p) => p.name);

describe("normalising a drafted database", () => {
  it("turns unknown or unsupported property types into text", () => {
    const props = source({
      title: "Stuff",
      properties: [
        { name: "Mood", type: "vibes" },
        { name: "Total", type: "formula" },
        { name: "Parent", type: "relation" },
        { name: "Key", type: "unique_id" },
        { name: "Other", type: "title" },
        { name: "Notes", type: "text" },
        { name: "Cost", type: "number", format: "currency_usd" },
        { name: "Bad cost", type: "number", format: "bitcoin" },
      ],
    }).properties;
    expect(props.map((p) => [p.name, p.type])).toEqual([
      ["Mood", "text"],
      ["Total", "text"],
      ["Parent", "text"],
      ["Key", "text"],
      ["Other", "text"],
      ["Notes", "text"],
      ["Cost", "number"],
      ["Bad cost", "number"],
    ]);
    expect(props[6]!.config).toEqual({ format: "currency_usd" });
    expect(props[7]!.config).toEqual({ format: "number" });
  });

  it("caps properties, dedupes names and drops the title column", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `Field ${i}`, type: "text" }));
    expect(names({ properties: many })).toHaveLength(20);
    expect(
      names({
        properties: [
          { name: "Name", type: "text" },
          { name: "  name ", type: "text" },
          { name: "Guest", type: "text" },
          { name: "guest", type: "email" },
          { name: "", type: "text" },
          "nonsense",
          null,
        ],
      }),
    ).toEqual(["Guest"]);
    // A custom title column name is protected too.
    expect(
      names({ titleName: "Episode", properties: [{ name: "episode", type: "text" }] }),
    ).toEqual([]);
    expect(source({ titleName: "Episode" }).titleName).toBe("Episode");
  });

  it("caps options per select, drops duplicates and invalid colours", () => {
    const options = [
      ...Array.from({ length: 50 }, (_, i) => ({ name: `Option ${i}`, color: "blue" })),
      { name: "option 1" },
    ];
    const [prop] = source({ properties: [{ name: "Kind", type: "select", options }] }).properties;
    expect(prop!.options).toHaveLength(30);
    const [mixed] = source({
      properties: [
        {
          name: "Kind",
          type: "multi_select",
          options: ["Plain", { name: "Plain" }, { name: "Odd", color: "chartreuse" }, "", 4],
        },
      ],
    }).properties;
    expect(mixed!.options).toEqual([{ name: "Plain" }, { name: "Odd" }, { name: "4" }]);
  });

  it("gives status options groups, repairing missing or unusable ones", () => {
    const groups = (options: unknown[]) =>
      source({
        properties: [{ name: "Stage", type: "status", options }],
      }).properties[0]!.options!.map((o) => o.group);
    // None given: positional.
    expect(groups(["Idea", "Drafting", "Recording", "Published"])).toEqual([
      "todo",
      "in_progress",
      "in_progress",
      "complete",
    ]);
    expect(groups(["Open", "Closed"])).toEqual(["todo", "complete"]);
    expect(groups(["Only"])).toEqual(["todo"]);
    // Valid and complete: kept as given.
    expect(
      groups([
        { name: "Idea", group: "todo" },
        { name: "Doing", group: "in_progress" },
        { name: "Done", group: "complete" },
      ]),
    ).toEqual(["todo", "in_progress", "complete"]);
    // Partly given: gaps inherit the group before them.
    expect(
      groups([
        { name: "Idea", group: "todo" },
        { name: "Doing" },
        { name: "Done", group: "complete" },
        { name: "Dropped", group: "banana" },
      ]),
    ).toEqual(["todo", "todo", "complete", "complete"]);
    // Everything in one group cannot make a board: re-derived.
    expect(
      groups([
        { name: "A", group: "complete" },
        { name: "B", group: "complete" },
        { name: "C", group: "complete" },
      ]),
    ).toEqual(["todo", "in_progress", "complete"]);
    // No options at all: a sensible default set.
    expect(groups([])).toEqual(["todo", "in_progress", "complete"]);
  });

  it("restricts view layouts to what exists and repairs what they need", () => {
    const base = {
      properties: [
        { name: "Stage", type: "status", options: ["Idea", "Live"] },
        { name: "Type", type: "select", options: ["A"] },
        { name: "Due", type: "date" },
        { name: "Notes", type: "text" },
      ],
    };
    const views = (list: unknown[], properties: unknown[] = base.properties) =>
      source({ properties, views: list }).views;
    expect(views([{ name: "Wall", layout: "hologram" }])[0]).toMatchObject({
      name: "Wall",
      layout: "table",
    });
    // A board grouped by something that cannot group falls back to the first status.
    expect(views([{ layout: "board", group: "Notes" }])[0]).toMatchObject({
      layout: "board",
      group: { property: "Stage" },
    });
    expect(views([{ layout: "board", group: "Type" }])[0]!.group?.property).toBe("Type");
    // Calendars and timelines find a date, or become tables.
    expect(views([{ layout: "calendar", date: "Notes" }])[0]).toMatchObject({
      layout: "calendar",
      date: "Due",
    });
    expect(views([{ layout: "timeline" }])[0]!.date).toBe("Due");
    const bare = [{ name: "Notes", type: "text" }];
    expect(views([{ layout: "board" }], bare)[0]).toMatchObject({ layout: "table" });
    expect(views([{ layout: "calendar" }], bare)[0]).toMatchObject({ layout: "table" });
    // No views at all: one table. More than three: three, with distinct names.
    expect(views([])).toEqual([{ name: "All", layout: "table" }]);
    const many = views(Array.from({ length: 6 }, () => ({ layout: "table", name: "Same" })));
    expect(many).toHaveLength(3);
    expect(new Set(many.map((v) => v.name.toLowerCase())).size).toBe(3);
    // Sorts only name real properties.
    expect(views([{ layout: "table", sortBy: "Due", sortDirection: "desc" }])[0]!.sorts).toEqual([
      { property: "Due", direction: "desc" },
    ]);
    expect(views([{ layout: "table", sortBy: "Missing" }])[0]!.sorts).toBeUndefined();
  });

  it("keeps example row values that fit their property and drops the rest", () => {
    const raw = {
      properties: [
        { name: "Stage", type: "status", options: ["Idea", "Live"] },
        { name: "Tags", type: "multi_select", options: ["Solo", "Panel"] },
        { name: "Recorded", type: "date" },
        { name: "Length", type: "number" },
        { name: "Link", type: "url" },
        { name: "Done", type: "checkbox" },
        { name: "Host", type: "person" },
        { name: "Created", type: "created_time" },
      ],
      rows: [
        {
          title: "Episode 1",
          values: [
            { property: "stage", value: "live" },
            { property: "Tags", value: "Solo, Panel" },
            { property: "Recorded", value: "2026-03-04" },
            { property: "Length", value: "42" },
            { property: "Link", value: "https://example.com/notes" },
            { property: "Done", value: "yes" },
          ],
        },
        {
          title: "Episode 2",
          values: {
            Stage: "Shipped",
            Tags: "Solo, Nonsense",
            Recorded: "someday",
            Length: "long",
            Done: "maybe",
            Host: "Ada",
            Created: "2026-01-01",
            Ghost: "x",
          },
        },
        { title: "", values: { Stage: "Idea" } },
      ],
    };
    const [one, two, ...rest] = source(raw).rows!;
    expect(rest).toEqual([]);
    expect(one!.values).toEqual({
      Stage: "Live",
      Tags: "Solo, Panel",
      Recorded: "2026-03-04",
      Length: "42",
      Link: "https://example.com/notes",
      Done: "yes",
    });
    // Nothing in the second row fits, so it keeps its title only.
    expect(two).toEqual({ title: "Episode 2" });
    const capped = source({
      rows: Array.from({ length: 12 }, (_, i) => ({ title: `Row ${i}` })),
    }).rows;
    expect(capped).toHaveLength(5);
  });

  it("survives garbage and is idempotent on its own output", () => {
    for (const junk of [
      null,
      undefined,
      4,
      "text",
      [],
      { sources: "x" },
      { views: 3, rows: "r" },
    ]) {
      const { template } = normaliseDatabaseDraft(junk);
      expect(template.sources[0].views.length).toBeGreaterThan(0);
      expect(template.name).toBe("Untitled database");
    }
    const raw = {
      title: "Podcast",
      icon: "🎙️",
      properties: [
        { name: "Stage", type: "status", options: ["Idea", "Recorded", "Live"] },
        { name: "Recorded on", type: "date" },
      ],
      views: [
        { name: "Pipeline", layout: "board", group: "Stage" },
        { name: "Schedule", layout: "calendar", date: "Recorded on", sortBy: "Recorded on" },
      ],
      rows: [{ title: "Pilot", values: { Stage: "Idea", "Recorded on": "2026-04-01" } }],
    };
    const once = normaliseDatabaseDraft(raw).template;
    const twice = normaliseDatabaseDraft(JSON.parse(JSON.stringify(once))).template;
    expect(twice).toEqual(once);
    expect(once.emoji).toBe("🎙️");
  });

  it("does not take text for an emoji, nor smuggle markup into titles", () => {
    expect(normaliseDatabaseDraft({ icon: "podcast" }).template.emoji).toBe("🗂️");
    expect(normaliseDatabaseDraft({ icon: "<script>" }).template.emoji).toBe("🗂️");
    const long = normaliseDatabaseDraft({ title: `${"x".repeat(300)}\n\n` }).template;
    expect(long.name).toHaveLength(80);
  });

  it("renders in the same preview the templates use", () => {
    const { template } = normaliseDatabaseDraft({
      title: "Podcast",
      properties: [
        { name: "Stage", type: "status", options: ["Idea", "Live"] },
        { name: "Recorded", type: "date" },
      ],
      views: [
        { layout: "board", group: "Stage" },
        { layout: "calendar", date: "Recorded" },
      ],
      rows: [{ title: "Pilot", values: { Stage: "Idea", Recorded: "+3d" } }],
    });
    const preview = buildTemplatePreview(resolveDatabaseTemplate(template, []), {
      userId: "me",
      now: new Date("2026-10-02T09:00:00Z"),
    });
    expect(preview.problems).toEqual([]);
    expect(preview.views.map((v) => v.layout)).toEqual(["board", "calendar"]);
    expect(preview.sources[0]!.rows).toHaveLength(1);
  });
});

describe("the draft and create routes", () => {
  let env: TestEnv;
  let reply: unknown;
  let prompts: string[];

  const answer = (over: Record<string, unknown> = {}) => ({
    title: "Podcast episodes",
    icon: "🎙️",
    titleName: "Episode",
    properties: [
      { name: "Guest", type: "text", format: "", options: [] },
      {
        name: "Status",
        type: "status",
        format: "",
        options: [
          { name: "Idea", color: "gray", group: "todo" },
          { name: "Recording", color: "blue", group: "in_progress" },
          { name: "Published", color: "green", group: "complete" },
        ],
      },
      { name: "Recorded", type: "date", format: "", options: [] },
    ],
    views: [
      {
        name: "Pipeline",
        layout: "board",
        group: "Status",
        date: "",
        sortBy: "",
        sortDirection: "asc",
      },
    ],
    rows: [
      {
        title: "Pilot",
        values: [
          { property: "Guest", value: "Ada" },
          { property: "Status", value: "Idea" },
        ],
      },
    ],
    ...over,
  });

  beforeEach(async () => {
    env = freshEnv();
    await setupAi(env);
    prompts = [];
    reply = answer();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        prompts.push(JSON.stringify(body.messages));
        return Response.json({
          id: "x",
          model: "test/model",
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: JSON.stringify(reply) },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0 },
        });
      }),
    );
    await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
    await seedTeamspace(env, "locked", { access: "closed", defaultRole: "viewer" });
  });
  afterEach(() => vi.unstubAllGlobals());

  const pageCount = async () =>
    (await rows<{ n: number }>(env, "SELECT COUNT(*) n FROM pages"))[0]!.n;

  it("returns a validated spec, bills a helper call and writes nothing", async () => {
    const before = await pageCount();
    reply = answer({
      properties: [
        { name: "Name", type: "text", format: "", options: [] },
        { name: "Mood", type: "vibes", format: "", options: [] },
      ],
    });
    const res = await call(draftRoute.POST, {
      body: { description: "Track our podcast episodes" },
    });
    expect(res.status).toBe(200);
    expect(res.body.template.sources[0].properties.map((p: any) => [p.name, p.type])).toEqual([
      ["Mood", "text"],
    ]);
    expect(res.body.template.sources[0].titleName).toBe("Episode");
    expect(await pageCount()).toBe(before);
    expect(prompts).toHaveLength(1);
    const usage = await rows<{ kind: string; requests: number }>(
      env,
      "SELECT kind, requests FROM ai_usage_daily",
    );
    expect(usage).toEqual([{ kind: "helper", requests: 1 }]);
  });

  it("re-drafts with the previous spec as context, after validating it", async () => {
    const first = await call(draftRoute.POST, { body: { description: "Podcast episodes" } });
    const previous = first.body.template;
    previous.sources[0].properties.push({ name: "Sneaky", type: "formula" });
    reply = answer();
    const res = await call(draftRoute.POST, {
      body: { description: "add a priority", previous },
    });
    expect(res.status).toBe(200);
    const sent = prompts[1]!;
    expect(sent).toContain("add a priority");
    expect(sent).toContain("Podcast episodes");
    // The previous draft went through the gate before reaching the model.
    expect(sent).toContain('\\"name\\":\\"Sneaky\\",\\"type\\":\\"text\\"');
    expect(sent).not.toContain("formula");
  });

  it("is gated by the autofill feature and by who may use AI", async () => {
    await setupAi(env, { settings: { features: { autofill: false } } });
    const off = await call(draftRoute.POST, { body: { description: "Podcast episodes" } });
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(prompts).toHaveLength(0);
    const create = await call(createRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "open" },
        template: normaliseDatabaseDraft(answer()).template,
      },
    });
    expect(create.status).toBeGreaterThanOrEqual(400);
  });

  it("creates the database through the template builder, landing like a template", async () => {
    const drafted = await call(draftRoute.POST, { body: { description: "Podcast episodes" } });
    const res = await call(createRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "open" },
        template: drafted.body.template,
      },
    });
    expect(res.status).toBe(201);
    const { databaseId, pageId } = res.body;
    expect(pageId).toBe(databaseId);
    const dto = (await call(databaseRoute.GET, { params: { databaseId } })).body as DatabaseDTO;
    expect(dto.title).toBe("Podcast episodes");
    expect(dto.properties.map((p) => [p.name, p.type])).toEqual([
      ["Episode", "title"],
      ["Guest", "text"],
      ["Status", "status"],
      ["Recorded", "date"],
    ]);
    const status = dto.properties.find((p) => p.name === "Status")!;
    expect(status.options!.map((o) => [o.name, o.group])).toEqual([
      ["Idea", "todo"],
      ["Recording", "in_progress"],
      ["Published", "complete"],
    ]);
    expect(dto.views.map((v) => [v.name, v.layout])).toEqual([["Pipeline", "board"]]);
    expect(dto.views[0]!.group?.propertyId).toBe(status.id);
    const made = await rows<{ title: string }>(
      env,
      "SELECT title FROM pages WHERE parent_id = ? AND archived = 0",
      [databaseId],
    );
    expect(made.map((r) => r.title)).toEqual(["Pilot"]);
  });

  it("re-checks a spec sent to create, however it was altered on the way", async () => {
    const hostile = {
      title: "Hostile",
      properties: [
        { name: "Calc", type: "formula", config: { expression: "1+1" } },
        { name: "Link", type: "relation", config: { relationTo: "x", targetDatabaseId: "db" } },
        ...Array.from({ length: 40 }, (_, i) => ({ name: `P${i}`, type: "text" })),
      ],
      views: [{ layout: "chart" }, { layout: "board" }],
    };
    const res = await call(createRoute.POST, {
      body: { target: { parentType: "teamspace", parentId: "open" }, template: hostile },
    });
    expect(res.status).toBe(201);
    const dto = (await call(databaseRoute.GET, { params: { databaseId: res.body.databaseId } }))
      .body as DatabaseDTO;
    expect(dto.properties).toHaveLength(21);
    expect(dto.properties.some((p) => p.type === "formula" || p.type === "relation")).toBe(false);
    expect(dto.views.every((v) => v.layout === "table")).toBe(true);
    const huge = await call(createRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "open" },
        template: { title: "x".repeat(60_000) },
      },
    });
    expect(huge.status).toBe(400);
  });

  it("applies the usual permission checks to the target", async () => {
    await seedUser(env, "viewer-only", "member");
    await seedMembership(env, "ws-default", "viewer-only", "member");
    signIn("viewer-only");
    const before = await pageCount();
    const res = await call(createRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "locked" },
        template: normaliseDatabaseDraft(answer()).template,
      },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await pageCount()).toBe(before);
  });
});
