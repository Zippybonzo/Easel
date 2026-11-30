import { sourceDatabase, sourcesOf } from "@/database/sources";
import type { DatabaseDTO } from "@/database/types";
import { DATABASE_TEMPLATES, resolveDatabaseTemplate } from "@/templates/databases";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase } = await import("@/server/db/queries/properties");
const { createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { duplicatePage } = await import("@/server/db/queries/pages");
const databaseRoute = await import("@app/api/databases/[databaseId]/route");
const sourcesRoute = await import("@app/api/databases/[databaseId]/sources/route");
const sourceRoute = await import("@app/api/databases/[databaseId]/sources/[sourceId]/route");
const propsRoute = await import("@app/api/databases/[databaseId]/properties/route");
const viewsRoute = await import("@app/api/databases/[databaseId]/views/route");
const viewRoute = await import("@app/api/views/[viewId]/route");
const queryRoute = await import("@app/api/databases/[databaseId]/query/route");
const templateRoute = await import("@app/api/databases/from-template/route");

const B = "ws-b";
let env: TestEnv;
let replaced: { pageId: string; blocks: any[] }[];

const asUser = (userId: string, workspaceId: string = DEFAULT_WORKSPACE) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const newDatabase = async (title: string, teamspace = "open", workspaceId?: string) =>
  (
    await createDatabase({
      parentType: "teamspace",
      parentId: teamspace,
      title,
      actorId: "ann",
      workspaceId,
    })
  ).databaseId;

const load = async (databaseId: string): Promise<DatabaseDTO> => {
  const res = await call(databaseRoute.GET, { params: { databaseId } });
  expect(res.status).toBe(200);
  return res.body;
};

const addSource = (databaseId: string, body: unknown) =>
  call(sourcesRoute.POST, { params: { databaseId }, body });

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
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedUser(env, "vic", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "readers", { access: "open", defaultRole: "viewer" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  asUser("ann");
});

describe("data sources", () => {
  it("adds a new data source as its own database inside the container", async () => {
    const crm = await newDatabase("CRM");
    const res = await addSource(crm, { mode: "new", title: "Customers" });
    expect(res.status).toBe(201);
    const { sourceId, view } = res.body;
    expect(view.databaseId).toBe(sourceId);
    expect(view.containerId).toBe(crm);
    expect(view.name).toBe("Customers");

    const [page] = await rows<any>(
      env,
      "SELECT kind, parent_type, parent_id, title FROM pages WHERE id = ?",
      [sourceId],
    );
    expect(page).toMatchObject({
      kind: "database",
      parent_type: "page",
      parent_id: crm,
      title: "Customers",
    });

    const dto = await load(crm);
    expect(dto.sources?.map((s) => [s.title, s.origin])).toEqual([
      ["CRM", "self"],
      ["Customers", "child"],
    ]);
    expect(dto.views.map((v) => v.databaseId)).toEqual([crm, sourceId]);
    expect(dto.sources?.[1]?.properties.some((p) => p.type === "title")).toBe(true);

    const own = await load(sourceId);
    expect(own.views.every((v) => v.databaseId === sourceId && !v.containerId)).toBe(true);
    expect(own.views.some((v) => v.id === view.id)).toBe(false);
  });

  it("links an existing database and queries it through the container's view", async () => {
    const crm = await newDatabase("CRM");
    const suppliers = await newDatabase("Suppliers");
    await createRow({ databaseId: suppliers, actorId: "ann", title: "Acme" });

    const linked = await addSource(crm, { mode: "link", sourceId: suppliers });
    expect(linked.status).toBe(201);
    expect(linked.body.view).toMatchObject({ databaseId: suppliers, containerId: crm });

    const again = await addSource(crm, { mode: "link", sourceId: suppliers });
    expect(again.status).toBe(409);
    expect((await addSource(crm, { mode: "link", sourceId: crm })).status).toBe(400);

    const dto = await load(crm);
    expect(dto.sources?.[1]).toMatchObject({ id: suppliers, origin: "linked", accessible: true });

    const query = await call(queryRoute.POST, {
      params: { databaseId: suppliers },
      body: { viewId: linked.body.view.id },
    });
    expect(query.status).toBe(200);
    expect(query.body.rows.map((r: any) => r.title)).toEqual(["Acme"]);
  });

  it("refuses databases from another workspace", async () => {
    const crm = await newDatabase("CRM");
    asUser("bea", B);
    const foreign = await newDatabase("Foreign", "b-open", B);
    asUser("ann");
    const res = await addSource(crm, { mode: "link", sourceId: foreign });
    expect(res.status).toBe(404);
  });

  it("hides a linked source the viewer cannot open", async () => {
    const crm = await newDatabase("CRM");
    await seedPage(env, "secret", { kind: "database", title: "Payroll", createdBy: "ann" });
    await createDatabase({
      pageId: "secret",
      parentType: "workspace_private",
      parentId: null,
      title: "Payroll",
      actorId: "ann",
    });
    expect((await addSource(crm, { mode: "link", sourceId: "secret" })).status).toBe(201);

    asUser("abe");
    const dto = await load(crm);
    const hidden = dto.sources?.find((s) => s.id === "secret");
    expect(hidden).toMatchObject({ accessible: false, title: "", properties: [] });
    expect(JSON.stringify(dto.sources)).not.toContain("Payroll");
  });

  it("creates views for any source and moves a view between sources", async () => {
    const crm = await newDatabase("CRM");
    const { sourceId } = (await addSource(crm, { mode: "new", title: "Deals" })).body;
    const created = await call(viewsRoute.POST, {
      params: { databaseId: crm },
      body: { layout: "board", sourceId },
    });
    expect(created.status).toBe(201);
    expect(created.body.view).toMatchObject({ databaseId: sourceId, containerId: crm });

    const other = await newDatabase("Other");
    const stray = await call(viewsRoute.POST, {
      params: { databaseId: crm },
      body: { layout: "table", sourceId: other },
    });
    expect(stray.status).toBe(404);

    const [own] = (await load(crm)).views;
    const moved = await call(viewRoute.PATCH, {
      params: { viewId: own!.id },
      body: { sourceId },
    });
    expect(moved.status).toBe(200);
    expect(moved.body.view).toMatchObject({ databaseId: sourceId, containerId: crm, filter: null });

    const back = await call(viewRoute.PATCH, {
      params: { viewId: own!.id },
      body: { sourceId: crm },
    });
    expect(back.body.view).toMatchObject({ databaseId: crm, containerId: null });
  });

  it("checks view edits against the container, not the source", async () => {
    const crm = await createDatabase({
      parentType: "teamspace",
      parentId: "readers",
      title: "CRM",
      actorId: "ann",
    });
    const shared = await newDatabase("Shared");
    const added = await addSource(crm.databaseId, { mode: "link", sourceId: shared });
    asUser("abe");
    const res = await call(viewRoute.PATCH, {
      params: { viewId: added.body.view.id },
      body: { name: "Mine now" },
    });
    expect(res.status).toBe(403);
  });

  it("renames, removes and deletes sources", async () => {
    const crm = await newDatabase("CRM");
    const child = (await addSource(crm, { mode: "new", title: "Leads" })).body.sourceId;
    const linkedDb = await newDatabase("Vendors");
    await addSource(crm, { mode: "link", sourceId: linkedDb });

    await call(sourceRoute.PATCH, {
      params: { databaseId: crm, sourceId: crm },
      body: { title: "Companies" },
      method: "PATCH",
    });
    await call(sourceRoute.PATCH, {
      params: { databaseId: crm, sourceId: child },
      body: { title: "Prospects" },
      method: "PATCH",
    });
    let dto = await load(crm);
    expect(dto.title).toBe("CRM");
    expect(dto.sources?.map((s) => s.title)).toEqual(["Companies", "Prospects", "Vendors"]);

    const own = await call(sourceRoute.DELETE, {
      params: { databaseId: crm, sourceId: crm },
      method: "DELETE",
    });
    expect(own.status).toBe(400);

    const unlinked = await call(sourceRoute.DELETE, {
      params: { databaseId: crm, sourceId: linkedDb },
      method: "DELETE",
    });
    expect(unlinked.body).toEqual({ archived: false });
    const [vendors] = await rows<any>(env, "SELECT archived FROM pages WHERE id = ?", [linkedDb]);
    expect(vendors.archived).toBe(0);

    const deleted = await call(sourceRoute.DELETE, {
      path: "/?delete=1",
      params: { databaseId: crm, sourceId: child },
      method: "DELETE",
    });
    expect(deleted.body).toEqual({ archived: true });
    dto = await load(crm);
    expect(dto.sources?.map((s) => s.id)).toEqual([crm]);
    expect(dto.views.every((v) => v.databaseId === crm)).toBe(true);
    expect(dto.views.length).toBeGreaterThan(0);
  });

  it("drops a trashed child source until it is restored", async () => {
    const crm = await newDatabase("CRM");
    const child = (await addSource(crm, { mode: "new", title: "Leads" })).body.sourceId;
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = ?").bind(child).run();
    const dto = await load(crm);
    expect(dto.sources?.map((s) => s.id)).toEqual([crm]);
    expect(dto.views.some((v) => v.databaseId === child)).toBe(false);
  });

  it("duplicates a container with its child sources and their views", async () => {
    const crm = await newDatabase("CRM");
    const child = (await addSource(crm, { mode: "new", title: "Leads" })).body.sourceId;
    const prop = await createProperty({
      databaseId: child,
      name: "Score",
      type: "number",
      actorId: "ann",
    });
    const view = (
      await call(viewsRoute.POST, {
        params: { databaseId: crm },
        body: { layout: "table", sourceId: child },
      })
    ).body.view;
    await call(viewRoute.PATCH, {
      params: { viewId: view.id },
      body: { sorts: [{ property: prop.id, direction: "desc" }] },
    });

    const copy = await duplicatePage(crm, "ann");
    const dto = await load(copy.id);
    const copiedChild = dto.sources?.[1];
    expect(copiedChild?.origin).toBe("child");
    expect(copiedChild?.id).not.toBe(child);
    const score = copiedChild?.properties.find((p) => p.name === "Score");
    const sorted = dto.views.find((v) => v.sorts.length);
    expect(sorted?.databaseId).toBe(copiedChild?.id);
    expect(sorted?.sorts[0]?.property).toBe(score?.id);
    const [copiedPage] = await rows<any>(env, "SELECT parent_type FROM pages WHERE id = ?", [
      copiedChild!.id,
    ]);
    expect(copiedPage.parent_type).toBe("page");
  });
});

describe("duplicating a container with related sources", () => {
  it("points relations and rollups between its sources at the copies", async () => {
    const crm = await newDatabase("CRM");
    const contacts = (await addSource(crm, { mode: "new", title: "Contacts" })).body.sourceId;
    const seats = await createProperty({
      databaseId: crm,
      name: "Seats",
      type: "number",
      actorId: "ann",
    });
    const company = (
      await call(propsRoute.POST, {
        params: { databaseId: contacts },
        body: {
          name: "Company",
          type: "relation",
          config: { targetDatabaseId: crm, twoWay: true, limit: "multiple" },
        },
      })
    ).body.property;
    const total = (
      await call(propsRoute.POST, {
        params: { databaseId: contacts },
        body: {
          name: "Seats",
          type: "rollup",
          config: {
            relationPropertyId: company.id,
            targetPropertyId: seats.id,
            function: "sum",
          },
        },
      })
    ).body.property;
    const outside = await newDatabase("Outside");
    const external = (
      await call(propsRoute.POST, {
        params: { databaseId: contacts },
        body: {
          name: "Partner",
          type: "relation",
          config: { targetDatabaseId: outside, twoWay: true, limit: "multiple" },
        },
      })
    ).body.property;

    const copy = await duplicatePage(crm, "ann");
    const dto = await load(copy.id);
    const [copiedSelf, copiedContacts] = dto.sources!;
    const find = (source: typeof copiedSelf, name: string) =>
      source!.properties.find((p) => p.name === name)!;

    const toSelf = find(copiedContacts, "Company");
    const mirror = find(copiedSelf, "Contacts");
    expect(toSelf.config).toMatchObject({
      targetDatabaseId: copiedSelf!.id,
      twoWay: true,
      syncedPropertyId: mirror.id,
    });
    expect(mirror.config).toMatchObject({
      targetDatabaseId: copiedContacts!.id,
      twoWay: true,
      syncedPropertyId: toSelf.id,
    });
    expect(find(copiedContacts, "Seats").config).toMatchObject({
      relationPropertyId: toSelf.id,
      targetPropertyId: find(copiedSelf, "Seats").id,
    });
    // A relation to a database outside the copy stays on it, but its mirror isn't the copy's.
    expect(find(copiedContacts, "Partner").config).toMatchObject({
      targetDatabaseId: outside,
      twoWay: false,
      syncedPropertyId: null,
    });

    // The original is untouched.
    const original = await load(crm);
    expect(original.sources![1]!.properties.find((p) => p.id === company.id)!.config).toMatchObject(
      { targetDatabaseId: crm, syncedPropertyId: expect.any(String) },
    );
    expect(original.sources![1]!.properties.find((p) => p.id === total.id)!.config).toMatchObject({
      relationPropertyId: company.id,
      targetPropertyId: seats.id,
    });
    expect(external.config.twoWay).toBe(true);
  });
});

describe("source resolution on the client", () => {
  it("swaps in the view's source schema and keeps the container id", () => {
    const container: DatabaseDTO = {
      pageId: "c",
      title: "CRM",
      isInline: false,
      titlePropertyId: "t1",
      locked: false,
      properties: [],
      views: [],
      containerId: "c",
      sources: [
        {
          id: "c",
          title: "Companies",
          origin: "self",
          accessible: true,
          canEdit: true,
          titlePropertyId: "t1",
          locked: false,
          properties: [],
        },
        {
          id: "s",
          title: "Deals",
          origin: "child",
          accessible: true,
          canEdit: true,
          titlePropertyId: "t2",
          locked: true,
          properties: [
            {
              id: "t2",
              databaseId: "s",
              name: "Name",
              type: "title",
              config: {},
              sortIndex: 0,
              hiddenByDefault: false,
            },
          ],
        },
      ],
    };
    expect(sourceDatabase(container, "c")).toBe(container);
    const deals = sourceDatabase(container, "s");
    expect(deals).toMatchObject({
      pageId: "s",
      containerId: "c",
      titlePropertyId: "t2",
      locked: true,
    });
    expect(deals.properties).toHaveLength(1);
    expect(sourcesOf({ ...container, sources: undefined }).map((s) => s.id)).toEqual(["c"]);
  });
});

describe("database templates", () => {
  it("ships unique ids and relations that point at sources in the same template", () => {
    expect(new Set(DATABASE_TEMPLATES.map((t) => t.id)).size).toBe(DATABASE_TEMPLATES.length);
    for (const template of DATABASE_TEMPLATES) {
      const keys = new Set(template.sources.map((s) => s.key));
      expect(keys.size).toBe(template.sources.length);
      for (const source of template.sources) {
        expect(source.views.length).toBeGreaterThan(0);
        const names = new Set(source.properties.map((p) => p.name));
        for (const property of source.properties)
          if (property.config?.relationTo)
            expect(keys.has(String(property.config.relationTo))).toBe(true);
        for (const row of source.rows ?? [])
          for (const name of Object.keys(row.values ?? {})) expect(names.has(name)).toBe(true);
      }
    }
  });

  it.each(DATABASE_TEMPLATES.map((t) => [t.id] as const))("builds %s", async (templateId) => {
    const res = await call(templateRoute.POST, {
      body: { target: { parentType: "teamspace", parentId: "open" }, templateId },
    });
    expect(res.status).toBe(201);
    const template = resolveDatabaseTemplate(DATABASE_TEMPLATES.find((t) => t.id === templateId)!);
    const dto = await load(res.body.databaseId);
    expect(dto.sources?.length).toBe(template.sources.length);
    const expectedViews = template.sources.reduce((n, s) => n + s.views.length, 0);
    expect(dto.views).toHaveLength(expectedViews);
    expect(dto.views[0]?.id).toBe(res.body.viewId);
    expect(dto.views.find((v) => v.isDefault)?.id).toBe(res.body.viewId);
    for (const [index, source] of template.sources.entries()) {
      const built = dto.sources?.[index];
      expect(built).toBeTruthy();
      if (template.sources.length > 1) expect(built?.title).toBe(source.title);
      for (const property of source.properties)
        expect(built?.properties.some((p) => p.name === property.name)).toBe(true);
      const count = await rows<{ n: number }>(
        env,
        `SELECT COUNT(*) AS n FROM pages WHERE parent_type = 'database' AND parent_id = ?
         AND json_extract(properties_cache_json, '$.__is_template') IS NOT 1`,
        [built!.id],
      );
      expect(count[0]?.n).toBe(source.rows.length);
    }
  });

  it("links CRM contacts to their companies", async () => {
    const res = await call(templateRoute.POST, {
      body: { target: { parentType: "teamspace", parentId: "open" }, templateId: "crm" },
    });
    const dto = await load(res.body.databaseId);
    expect(dto.title).toBe("CRM");
    expect(dto.sources?.map((s) => s.title)).toEqual(["Deals", "Companies", "Contacts"]);
    const contacts = dto.sources![2]!;
    const company = contacts.properties.find((p) => p.name === "Company")!;
    expect(company.config.targetDatabaseId).toBe(dto.sources![1]!.id);
    const ada = await rows<{ value_json: string }>(
      env,
      `SELECT v.value_json FROM property_values v JOIN pages p ON p.id = v.page_id
       WHERE p.title = 'Maya Patel' AND v.property_id = ?`,
      [company.id],
    );
    const [contoso] = await rows<{ id: string }>(
      env,
      "SELECT id FROM pages WHERE title = 'Contoso'",
    );
    expect(JSON.parse(ada[0]!.value_json)).toEqual([contoso!.id]);
  });

  it("turns an empty page into a database from a template or a layout", async () => {
    await seedPage(env, "blank", { teamspaceId: "open", title: "", createdBy: "ann" });
    const res = await call(templateRoute.POST, {
      body: { target: { pageId: "blank" }, templateId: "tasks" },
    });
    expect(res.status).toBe(201);
    expect(res.body.databaseId).toBe("blank");
    const [page] = await rows<any>(
      env,
      "SELECT kind, title, icon_json FROM pages WHERE id = 'blank'",
    );
    expect(page).toMatchObject({ kind: "database", title: "Tasks Tracker" });
    expect(JSON.parse(page.icon_json)).toEqual({ type: "emoji", emoji: "✅" });

    await seedPage(env, "blank-form", { teamspaceId: "open", title: "Feedback", createdBy: "ann" });
    const form = await call(templateRoute.POST, {
      body: { target: { pageId: "blank-form" }, layout: "form" },
    });
    expect(form.status).toBe(201);
    const dto = await load("blank-form");
    expect(dto.title).toBe("Feedback");
    expect(dto.views[0]?.layout).toBe("form");
  });

  it("puts a linked view of an existing database on the page", async () => {
    const tasks = await newDatabase("Team tasks");
    await seedPage(env, "blank", { teamspaceId: "open", title: "", createdBy: "ann" });
    const res = await call(templateRoute.POST, {
      body: { target: { pageId: "blank" }, linkSourceId: tasks },
    });
    expect(res.status).toBe(201);
    const blocks = replaced.find((r) => r.pageId === "blank")?.blocks ?? [];
    expect(blocks[0]).toMatchObject({ type: "linkedDatabase", props: { databaseId: tasks } });
    const [page] = await rows<any>(env, "SELECT kind, title FROM pages WHERE id = 'blank'");
    expect(page).toMatchObject({ kind: "page", title: "Team tasks" });
  });

  it("rejects ambiguous requests and pages that already have content", async () => {
    const both = await call(templateRoute.POST, {
      body: {
        target: { parentType: "teamspace", parentId: "open" },
        templateId: "crm",
        layout: "table",
      },
    });
    expect(both.status).toBe(400);
    await seedPage(env, "full", {
      teamspaceId: "open",
      createdBy: "ann",
      snapshot: [{ type: "paragraph", content: [{ type: "text", text: "Hi", styles: {} }] }],
    });
    const res = await call(templateRoute.POST, {
      body: { target: { pageId: "full" }, templateId: "tasks" },
    });
    expect(res.status).toBe(409);
  });

  it("needs edit access to the destination", async () => {
    asUser("abe");
    const res = await call(templateRoute.POST, {
      body: { target: { parentType: "teamspace", parentId: "readers" }, templateId: "tasks" },
    });
    expect(res.status).toBe(403);
  });
});
