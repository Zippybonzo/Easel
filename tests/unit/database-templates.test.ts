import { propertyType } from "@/database/properties/registry";
import type { DatabaseDTO } from "@/database/types";
import { buildTemplatePreview } from "@/templates/database-preview";
import {
  DATABASE_TEMPLATES,
  DATABASE_TEMPLATE_CATEGORIES,
  type DatabaseTemplate,
  databaseTemplate,
  defaultFeatures,
  normaliseFeatures,
  resolveDatabaseTemplate,
  seedTitle,
  seedValue,
  templateFeatures,
  templateMatches,
  toggleFeature,
} from "@/templates/databases";
import * as lucide from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedTeamspace,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const databaseRoute = await import("@app/api/databases/[databaseId]/route");
const templateRoute = await import("@app/api/databases/from-template/route");

const NOW = new Date("2026-10-02T09:00:00Z");
const icons = new Set(Object.keys(lucide));
const template = (id: string) => databaseTemplate(id)!;
const allOf = (t: DatabaseTemplate) => templateFeatures(t).map((f) => f.id);
const variants = (t: DatabaseTemplate) =>
  [
    ["default", defaultFeatures(t)],
    ["none", []],
    ["all", allOf(t)],
  ] as const;

const SAMPLE_EXEMPT = new Set([
  "files",
  "formula",
  "rollup",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "unique_id",
  "button",
]);

describe("database template catalogue", () => {
  it("covers the commonly used kinds of database", () => {
    const ids = DATABASE_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      "tasks",
      "projects",
      "roadmap",
      "docs",
      "meeting-notes",
      "crm",
      "content-calendar",
      "hiring",
      "bug-tracker",
      "reading-list",
      "habit-tracker",
      "budget",
      "inventory",
      "goals",
      "classes",
      "job-applications",
      "travel",
      "recipes",
      "events",
    ])
      expect(ids).toContain(id);
    const categories = new Set(DATABASE_TEMPLATE_CATEGORIES.map((c) => c.id));
    for (const t of DATABASE_TEMPLATES) expect(categories.has(t.category)).toBe(true);
  });

  it.each(DATABASE_TEMPLATES.map((t) => [t.id, t] as const))(
    "declares well-formed features for %s",
    (_id, t) => {
      const features = templateFeatures(t);
      expect(features.length).toBeGreaterThan(2);
      expect(new Set(features.map((f) => f.id)).size).toBe(features.length);
      const keys = new Set(t.sources.map((s) => s.key));
      for (const f of features) {
        expect(f.label.trim()).not.toBe("");
        expect(f.description.trim()).not.toBe("");
        expect(icons.has(f.icon), `${t.id}/${f.id} icon ${f.icon}`).toBe(true);
        expect(keys.has(f.source ?? t.sources[0].key)).toBe(true);
        for (const id of f.requires ?? [])
          expect(features.some((other) => other.id === id)).toBe(true);
        const source = t.sources.find((s) => s.key === (f.source ?? t.sources[0].key))!;
        const own = new Set(f.properties.map((p) => p.name));
        for (const [name, values] of Object.entries(f.samples ?? {})) {
          expect(own.has(name), `${t.id}/${f.id} samples ${name}`).toBe(true);
          expect(values.length).toBeLessThanOrEqual(source.rows?.length ?? 0);
        }
      }
      for (const source of t.sources)
        for (const view of source.views)
          if (view.icon)
            expect(icons.has(view.icon), `${t.id}/${view.name} ${view.icon}`).toBe(true);
    },
  );

  it.each(
    DATABASE_TEMPLATES.flatMap((t) => variants(t).map(([name, ids]) => [t.id, name, ids] as const)),
  )("builds a valid preview of %s with %s features", (id, _variant, ids) => {
    const resolved = resolveDatabaseTemplate(template(id), ids);
    const preview = buildTemplatePreview(resolved, { userId: "me", now: NOW });
    expect(preview.problems).toEqual([]);
    for (const [index, source] of resolved.sources.entries()) {
      expect(source.views.length, `${id}/${source.key} views`).toBeGreaterThan(0);
      const built = preview.sources[index]!;
      for (const property of built.database.properties) {
        if (SAMPLE_EXEMPT.has(property.type) || property.type === "title") continue;
        if (property.type === "relation" && property.config.mirrorOf) continue;
        const filled = built.rows.some(
          (row) => !propertyType(property.type).isEmpty(row.values[property.id], property.config),
        );
        expect(filled, `${id}/${source.key}: ${property.name} has no sample value`).toBe(true);
      }
      for (const view of source.views) {
        const props = new Map(built.database.properties.map((p) => [p.name, p]));
        if (view.group) expect(props.has(view.group.property)).toBe(true);
        if (view.date) expect(props.get(view.date)?.type).toBe("date");
        for (const name of view.properties ?? []) expect(props.has(name)).toBe(true);
      }
    }
  });

  it("finds templates by name, keyword and feature", () => {
    const hits = (q: string) =>
      DATABASE_TEMPLATES.filter((t) => templateMatches(t, q)).map((t) => t.id);
    expect(hits("university")).toContain("classes");
    expect(hits("kanban")).toContain("tasks");
    expect(hits("effort level")).toContain("tasks");
    expect(hits("")).toHaveLength(DATABASE_TEMPLATES.length);
  });
});

describe("choosing features", () => {
  const tasks = template("tasks");
  const propertyNames = (ids: string[]) =>
    resolveDatabaseTemplate(tasks, ids).sources[0].properties.map((p) => p.name);

  it("turns the default features on when none are given", () => {
    expect(defaultFeatures(tasks)).toEqual(["priority", "task-type", "effort", "description"]);
    expect(propertyNames(defaultFeatures(tasks))).toEqual([
      "Status",
      "Assignee",
      "Due date",
      "Priority",
      "Task type",
      "Effort level",
      "Description",
    ]);
    expect(resolveDatabaseTemplate(tasks).features).toEqual(defaultFeatures(tasks));
  });

  it("drops a feature's properties, sample values and view columns when it is off", () => {
    const resolved = resolveDatabaseTemplate(tasks, []);
    const [source] = resolved.sources;
    expect(source.properties.map((p) => p.name)).toEqual(["Status", "Assignee", "Due date"]);
    expect(source.rows.every((row) => !("Priority" in row.values))).toBe(true);
    expect(source.views.map((v) => [v.name, v.layout, v.icon])).toEqual([
      ["All Tasks", "table", "Star"],
      ["By Status", "board", "CircleArrowRight"],
      ["My Tasks", "table", "User"],
    ]);
    const mine = source.views[2]!;
    expect(mine.properties).toEqual(["Status", "Due date"]);
    expect(mine.filter).toEqual({
      op: "and",
      conditions: [{ property: "Assignee", operator: "contains", value: "@me" }],
    });
  });

  it("adds the Past due formula and works it out from the sample rows", () => {
    const resolved = resolveDatabaseTemplate(tasks, ["past-due"]);
    const preview = buildTemplatePreview(resolved, { userId: "me", now: NOW });
    const [built] = preview.sources;
    const pastDue = built!.database.properties.find((p) => p.name === "Past due")!;
    expect(pastDue.type).toBe("formula");
    expect(pastDue.config.resultType).toBe("boolean");
    const value = (title: string) => built!.rows.find((r) => r.title === title)!.values[pastDue.id];
    expect(value("Fix broken sign-up link in welcome email")).toBe(true);
    expect(value("Refresh pricing page screenshots")).toBe(true);
    expect(value("Improve website copy")).toBe(false);
    expect(value("Publish release notes")).toBe(false);
  });

  it("filters My Tasks to the viewer and groups By Status in the preview", () => {
    const preview = buildTemplatePreview(resolveDatabaseTemplate(tasks), {
      userId: "me",
      now: NOW,
    });
    const [mine, board] = [preview.views[2]!, preview.views[1]!];
    const assignee = preview.sources[0]!.database.properties.find((p) => p.name === "Assignee")!;
    const status = preview.sources[0]!.database.properties.find((p) => p.name === "Status")!;
    expect(mine.filter?.conditions).toEqual([
      { property: assignee.id, operator: "contains", value: "@me" },
    ]);
    expect(board.group?.propertyId).toBe(status.id);
    expect(preview.sources[0]!.templates.map((t) => t.title)).toEqual(["New task"]);
  });

  it("keeps the views that need a feature only while it is on", () => {
    const roadmap = template("roadmap");
    const names = (ids: string[]) =>
      resolveDatabaseTemplate(roadmap, ids).sources[0].views.map((v) => v.name);
    expect(names(["quarter"])).toContain("By Quarter");
    expect(names([])).not.toContain("By Quarter");
  });

  it("switches on what a feature needs and off what needs it", () => {
    const classes = template("classes");
    const on = toggleFeature(classes, [], "class-grade");
    expect(on).toEqual(expect.arrayContaining(["grade", "class-grade"]));
    expect(toggleFeature(classes, on, "grade")).not.toContain("class-grade");
    expect(normaliseFeatures(classes, ["class-grade", "nonsense"])).toEqual([]);
  });

  it("builds the habit score from the habits that are on", () => {
    const habits = template("habit-tracker");
    const score = (ids: string[]) =>
      resolveDatabaseTemplate(habits, ids).sources[0].properties.find((p) => p.name === "Score")
        ?.config?.expression;
    expect(score(["exercise", "read", "score"])).toBe(
      '(if(prop("Exercise"), 1, 0) + if(prop("Read"), 1, 0)) / 2',
    );
    const preview = buildTemplatePreview(
      resolveDatabaseTemplate(habits, ["exercise", "read", "score"]),
      {
        userId: "me",
        now: NOW,
      },
    );
    const prop = preview.sources[0]!.database.properties.find((p) => p.name === "Score")!;
    expect(preview.sources[0]!.rows.map((r) => r.values[prop.id])).toEqual([1, 1, 0.5, 1, 0, 1, 1]);
  });

  it("turns relative sample dates and titles into real ones", () => {
    expect(seedValue("+3d", NOW)).toBe("2026-10-05");
    expect(seedValue("-1d 14:30", NOW)).toBe("2026-10-01T14:30:00");
    expect(seedValue("-7d -> +2d", NOW)).toBe("2026-09-25 -> 2026-10-04");
    expect(seedTitle("{+0d}", NOW)).toBe("Fri, Oct 2");
    expect(seedValue("Done", NOW)).toBe("Done");
  });
});

describe("creating a database from a template", () => {
  let env: TestEnv;
  let replaced: { pageId: string; blocks: any[] }[];

  const load = async (databaseId: string): Promise<DatabaseDTO> => {
    const res = await call(databaseRoute.GET, { params: { databaseId } });
    expect(res.status).toBe(200);
    return res.body;
  };
  const create = async (templateId: string, features?: string[]) => {
    const res = await call(templateRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "open" },
        templateId,
        ...(features ? { features } : {}),
      },
    });
    expect(res.status).toBe(201);
    return res.body as { databaseId: string; viewId: string };
  };
  const storedValue = async (title: string, propertyId: string) => {
    const [row] = await rows<{ value_json: string | null }>(
      env,
      `SELECT v.value_json FROM property_values v JOIN pages p ON p.id = v.page_id
       WHERE p.title = ? AND v.property_id = ?`,
      [title, propertyId],
    );
    return row?.value_json ? JSON.parse(row.value_json) : undefined;
  };

  beforeEach(async () => {
    env = installTestEnv();
    replaced = [];
    (env as any).PAGE_DOC = {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async (_url: string, init?: RequestInit) => {
          if (init?.body) replaced.push(JSON.parse(String(init.body)));
          return Response.json({ ok: true });
        },
      }),
    };
    await seedUser(env, "ann", "owner");
    await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
    setRequestHeaders({ "x-easel-test-user": "ann", "x-easel-workspace": "ws-default" });
  });

  it("creates only the chosen features, with views, filters and sample values", async () => {
    const { databaseId, viewId } = await create("tasks", ["priority"]);
    const dto = await load(databaseId);
    expect(dto.title).toBe("Tasks Tracker");
    expect(dto.properties.map((p) => p.name)).toEqual([
      "Task name",
      "Status",
      "Assignee",
      "Due date",
      "Priority",
    ]);
    const byName = new Map(dto.properties.map((p) => [p.name, p]));
    expect(dto.views.map((v) => [v.name, v.layout, v.icon])).toEqual([
      ["All Tasks", "table", "Star"],
      ["By Status", "board", "CircleArrowRight"],
      ["My Tasks", "table", "User"],
    ]);
    expect(dto.views[0]!.id).toBe(viewId);
    const [all, board, mine] = dto.views;
    expect(all!.visibleProperties).toEqual([...byName.values()].map((p) => p.id));
    expect(board!.group?.propertyId).toBe(byName.get("Status")!.id);
    expect(board!.visibleProperties).toEqual([
      byName.get("Task name")!.id,
      byName.get("Assignee")!.id,
      byName.get("Due date")!.id,
      byName.get("Priority")!.id,
    ]);
    expect(mine!.filter).toEqual({
      op: "and",
      conditions: [{ property: byName.get("Assignee")!.id, operator: "contains", value: "@me" }],
    });
    expect(mine!.sorts).toEqual([{ property: byName.get("Due date")!.id, direction: "asc" }]);

    const priority = byName.get("Priority")!;
    const high = priority.options!.find((o) => o.name === "High")!;
    expect(await storedValue("Update help center & FAQ", priority.id)).toBe(high.id);
    expect(await storedValue("Improve website copy", byName.get("Assignee")!.id)).toEqual(["ann"]);
    expect(
      await storedValue("Fix broken sign-up link in welcome email", byName.get("Assignee")!.id),
    ).toBeUndefined();
    const status = byName.get("Status")!;
    expect(status.config.defaultOptionId).toBe(
      status.options!.find((o) => o.name === "Not started")!.id,
    );

    const templates = await rows<{ id: string; title: string }>(
      env,
      `SELECT id, title FROM pages WHERE database_id = ? AND json_extract(properties_cache_json, '$.__is_template') = 1`,
      [databaseId],
    );
    expect(templates.map((t) => t.title)).toEqual(["New task"]);
    expect(replaced.find((r) => r.pageId === templates[0]!.id)?.blocks.length).toBeGreaterThan(3);
  });

  it("uses the default features when none are chosen and computes formulas", async () => {
    const { databaseId } = await create("tasks", [
      ...defaultFeatures(template("tasks")),
      "past-due",
    ]);
    const dto = await load(databaseId);
    expect(dto.properties.map((p) => p.name)).toContain("Effort level");
    const pastDue = dto.properties.find((p) => p.name === "Past due")!;
    expect(pastDue.config.resultType).toBe("boolean");
    expect(await storedValue("Fix broken sign-up link in welcome email", pastDue.id)).toBe(true);
    expect(await storedValue("Improve website copy", pastDue.id)).toBe(false);

    const plain = await create("tasks");
    const names = (await load(plain.databaseId)).properties.map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["Priority", "Task type", "Effort level", "Description"]),
    );
    expect(names).not.toContain("Past due");
  });

  it("links sources, names the reverse relations and rolls up progress", async () => {
    const { databaseId } = await create("goals");
    const dto = await load(databaseId);
    const [objectives, results] = dto.sources!;
    const keyResults = objectives!.properties.find((p) => p.name === "Key Results")!;
    expect(keyResults.type).toBe("relation");
    expect(keyResults.config.targetDatabaseId).toBe(results!.id);
    const progress = objectives!.properties.find((p) => p.name === "Progress")!;
    expect(progress.type).toBe("rollup");
    expect(progress.config.relationPropertyId).toBe(keyResults.id);
    expect(progress.config.targetPropertyId).toBe(
      results!.properties.find((p) => p.name === "Progress")!.id,
    );
    const linked = await storedValue("Make onboarding effortless", keyResults.id);
    expect(linked).toHaveLength(2);
    const average = await storedValue("Make onboarding effortless", progress.id);
    expect(average).toBeCloseTo((3 / 5 + 62 / 80) / 2, 5);
  });

  it.each(DATABASE_TEMPLATES.map((t) => [t.id] as const))(
    "builds %s with every feature on",
    async (templateId) => {
      const t = template(templateId);
      const resolved = resolveDatabaseTemplate(t, allOf(t));
      const { databaseId } = await create(templateId, allOf(t));
      const dto = await load(databaseId);
      expect(dto.sources?.length ?? 1).toBe(resolved.sources.length);
      expect(dto.views.map((v) => v.name)).toEqual(
        resolved.sources.flatMap((s) => s.views.map((v) => v.name)),
      );
      for (const [index, source] of resolved.sources.entries()) {
        const built = dto.sources?.[index] ?? { id: databaseId, properties: dto.properties };
        const names = new Set(built.properties.map((p) => p.name));
        expect(names.has(source.titleName)).toBe(true);
        for (const property of source.properties) expect(names.has(property.name)).toBe(true);
        for (const mirror of source.mirrors) expect(names.has(mirror.name)).toBe(true);
        const [count] = await rows<{ n: number; t: number }>(
          env,
          `SELECT SUM(CASE WHEN json_extract(properties_cache_json, '$.__is_template') = 1 THEN 0 ELSE 1 END) AS n,
                  SUM(CASE WHEN json_extract(properties_cache_json, '$.__is_template') = 1 THEN 1 ELSE 0 END) AS t
           FROM pages WHERE parent_type = 'database' AND parent_id = ?`,
          [built.id],
        );
        expect(count?.n ?? 0).toBe(source.rows.length);
        expect(count?.t ?? 0).toBe(source.pages.length);
      }
    },
  );
});
