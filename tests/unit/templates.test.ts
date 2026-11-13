import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import {
  BUILT_IN_TEMPLATES,
  DATABASE_REF_PREFIX,
  TEMPLATE_CATEGORIES,
  type TemplateBlock,
  previewBlocks,
} from "@/templates";
import { isEmptyDocument } from "@/templates/empty";
import { gettingStarted } from "@/templates/getting-started";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const applyRoute = await import("@app/api/pages/[pageId]/apply-template/route");
const convertRoute = await import("@app/api/pages/[pageId]/convert-to-database/route");
const flagRoute = await import("@app/api/pages/[pageId]/template/route");
const listRoute = await import("@app/api/templates/workspace/route");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
let env: TestEnv;
let replaced: { pageId: string; blocks: any[]; actorId: string | null }[];

const asUser = (userId: string, workspaceId: string = A) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const apply = (pageId: string, body: unknown) =>
  call(applyRoute.POST, { params: { pageId }, body });

const flatten = (blocks: any[], out: any[] = []): any[] => {
  for (const block of blocks) {
    out.push(block);
    flatten(block.children ?? [], out);
  }
  return out;
};

const textOf = (block: any): string =>
  Array.isArray(block.content) ? block.content.map((n: any) => n.text ?? textOf(n)).join("") : "";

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
  await seedUser(env, "mia", "member");
  await seedUser(env, "vic", "member");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "blank", { teamspaceId: "open", title: "", createdBy: "ann" });
  await seedShare(env, "blank", "user", "abe", "edit");
  await seedShare(env, "blank", "user", "mia", "full");
  await seedShare(env, "blank", "user", "gus", "edit");
});

describe("built-in templates", () => {
  it("ships at least ten templates with unique ids and known categories", () => {
    expect(BUILT_IN_TEMPLATES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size).toBe(BUILT_IN_TEMPLATES.length);
    const categories = new Set(TEMPLATE_CATEGORIES.map((c) => c.id));
    for (const t of BUILT_IN_TEMPLATES) expect(categories.has(t.category)).toBe(true);
  });

  // The onboarding page is built the same way, though it is not in the gallery.
  const ALL_TEMPLATES = [...BUILT_IN_TEMPLATES, gettingStarted];

  it.each(ALL_TEMPLATES.map((t) => [t.id, t] as const))(
    "%s validates against the block schema without dropping anything",
    (_id, template) => {
      const normalised = normaliseBlocks(template.blocks, EASEL_BLOCK_SCHEMA);
      const walk = (blocks: TemplateBlock[], out: TemplateBlock[] = []) => {
        for (const b of blocks) {
          out.push(b);
          walk(b.children ?? [], out);
        }
        return out;
      };
      const before = walk(template.blocks);
      const after = flatten(normalised);
      expect(after.map((b) => b.type)).toEqual(before.map((b) => b.type));
      expect(after.map(textOf)).toEqual(
        before.map((b) =>
          Array.isArray(b.content)
            ? (b.content as { text?: string; content?: { text: string }[] }[])
                .map((n) => n.text ?? (n.content ?? []).map((c) => c.text).join(""))
                .join("")
            : "",
        ),
      );
      expect(normaliseBlocks(previewBlocks(template), EASEL_BLOCK_SCHEMA).length).toBe(
        template.blocks.length,
      );
    },
  );

  it("declares every database its blocks refer to", () => {
    for (const template of ALL_TEMPLATES) {
      const keys = new Set((template.databases ?? []).map((d) => d.key));
      const refs = new Set<string>();
      const visit = (blocks: TemplateBlock[]) => {
        for (const b of blocks) {
          const id = String(b.props?.databaseId ?? "");
          if (b.type === "childDatabase") {
            expect(id.startsWith(DATABASE_REF_PREFIX)).toBe(true);
            refs.add(id.slice(DATABASE_REF_PREFIX.length));
          }
          visit(b.children ?? []);
        }
      };
      visit(template.blocks);
      expect([...refs].sort()).toEqual([...keys].sort());
    }
  });

  it("keeps the Getting started page out of the gallery", () => {
    expect(BUILT_IN_TEMPLATES.some((t) => t.id === gettingStarted.id)).toBe(false);
  });

  it("includes a database-backed project tracker and a timeline roadmap", () => {
    expect(BUILT_IN_TEMPLATES.find((t) => t.id === "project-tracker")?.databases).toHaveLength(1);
    const roadmap = BUILT_IN_TEMPLATES.find((t) => t.id === "roadmap");
    expect(roadmap?.databases?.[0]?.layout).toBe("timeline");
  });
});

describe("empty document detection", () => {
  it("treats blank paragraphs as empty and anything else as content", () => {
    expect(isEmptyDocument([])).toBe(true);
    expect(isEmptyDocument([{ type: "paragraph", content: [] }])).toBe(true);
    expect(
      isEmptyDocument([{ type: "paragraph", content: [{ type: "text", text: "  ", styles: {} }] }]),
    ).toBe(true);
    expect(
      isEmptyDocument([{ type: "paragraph", content: [{ type: "text", text: "hi", styles: {} }] }]),
    ).toBe(false);
    expect(isEmptyDocument([{ type: "divider" }])).toBe(false);
    expect(
      isEmptyDocument([{ type: "paragraph", content: [{ type: "mention", props: {} }] }]),
    ).toBe(false);
    expect(
      isEmptyDocument([{ type: "paragraph", content: [], children: [{ type: "paragraph" }] }]),
    ).toBe(false);
  });
});

describe("applying a built-in template", () => {
  it("writes the document and creates its databases in the page's workspace", async () => {
    asUser("abe");
    const res = await apply("blank", { templateId: "project-tracker" });
    expect(res.status).toBe(200);
    expect(res.body.databaseIds).toHaveLength(1);
    const databaseId = res.body.databaseIds[0];

    const dbPage = (await rows<any>(env, "SELECT * FROM pages WHERE id = ?", [databaseId]))[0];
    expect(dbPage.kind).toBe("database");
    expect(dbPage.workspace_id).toBe(A);
    expect(dbPage.parent_id).toBe("blank");

    const props = await rows<any>(
      env,
      "SELECT name, type FROM properties WHERE database_id = ? ORDER BY sort_index",
      [databaseId],
    );
    expect(props.map((p) => p.name)).toEqual(["Name", "Status", "Assignee", "Due", "Priority"]);

    const viewLayouts = (
      await rows<any>(env, "SELECT layout FROM views WHERE database_id = ?", [databaseId])
    ).map((v) => v.layout);
    expect(viewLayouts.sort()).toEqual(["board", "table"]);

    const rowPages = await rows<any>(
      env,
      "SELECT workspace_id, title FROM pages WHERE parent_id = ? AND parent_type = 'database' ORDER BY title",
      [databaseId],
    );
    expect(rowPages).toHaveLength(3);
    expect(rowPages.every((r) => r.workspace_id === A)).toBe(true);

    const values = await rows<any>(
      env,
      "SELECT COUNT(*) AS n FROM property_values WHERE page_id IN (SELECT id FROM pages WHERE parent_id = ?) AND value_json IS NOT NULL",
      [databaseId],
    );
    expect(values[0].n).toBeGreaterThan(3);

    const write = replaced.find((r) => r.pageId === "blank");
    expect(write?.actorId).toBe("abe");
    const embedded = flatten(write!.blocks).find((b) => b.type === "childDatabase");
    expect(embedded.props.databaseId).toBe(databaseId);
    expect(embedded.props.viewId).toBeTruthy();
    expect(String(embedded.props.databaseId).startsWith(DATABASE_REF_PREFIX)).toBe(false);

    const page = (await rows<any>(env, "SELECT title, icon_json FROM pages WHERE id = 'blank'"))[0];
    expect(page.title).toBe("Project tracker");
    expect(JSON.parse(page.icon_json).type).toBe("emoji");
  });

  it("keeps a title the person already typed", async () => {
    await seedPage(env, "named", { teamspaceId: "open", title: "My plan", createdBy: "ann" });
    await seedShare(env, "named", "user", "abe", "edit");
    asUser("abe");
    expect((await apply("named", { templateId: "meeting-notes" })).status).toBe(200);
    const page = (await rows<any>(env, "SELECT title FROM pages WHERE id = 'named'"))[0];
    expect(page.title).toBe("My plan");
    expect(replaced.at(-1)?.blocks.length).toBeGreaterThan(5);
  });

  it("uses a template without databases without creating any", async () => {
    asUser("abe");
    const res = await apply("blank", { templateId: "meeting-notes" });
    expect(res.body.databaseIds).toEqual([]);
    const dbs = await rows<any>(env, "SELECT id FROM pages WHERE kind = 'database'");
    expect(dbs).toHaveLength(0);
  });

  it("requires edit access", async () => {
    asUser("vic");
    expect((await apply("blank", { templateId: "meeting-notes" })).status).toBe(403);
    expect(replaced).toHaveLength(0);
  });

  it("hides the page from people in another workspace", async () => {
    asUser("bea", B);
    expect((await apply("blank", { templateId: "meeting-notes" })).status).toBe(404);
    expect(replaced).toHaveLength(0);
  });

  it("refuses to overwrite a page that already has content", async () => {
    await seedPage(env, "full", {
      teamspaceId: "open",
      createdBy: "ann",
      snapshot: [{ type: "paragraph", content: [{ type: "text", text: "Hello", styles: {} }] }],
    });
    await seedShare(env, "full", "user", "abe", "edit");
    asUser("abe");
    expect((await apply("full", { templateId: "meeting-notes" })).status).toBe(409);
    expect(replaced).toHaveLength(0);
  });

  it("refuses locked pages, databases and unknown templates", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'blank'").run();
    asUser("abe");
    expect((await apply("blank", { templateId: "meeting-notes" })).status).toBe(403);
    await env.DB.prepare("UPDATE pages SET locked = 0 WHERE id = 'blank'").run();
    expect((await apply("blank", { templateId: "nope" })).status).toBe(404);
    await seedPage(env, "db", { teamspaceId: "open", kind: "database", createdBy: "ann" });
    await seedShare(env, "db", "user", "abe", "edit");
    expect((await apply("db", { templateId: "meeting-notes" })).status).toBe(400);
  });
});

describe("workspace templates", () => {
  const withText = (text: string) => [
    { type: "paragraph", content: [{ type: "text", text, styles: {} }] },
  ];

  beforeEach(async () => {
    await seedPage(env, "tpl", {
      teamspaceId: "open",
      title: "Kickoff",
      createdBy: "ann",
      template: true,
      icon: { type: "emoji", emoji: "🎯" },
      snapshot: withText("Kickoff agenda"),
    });
    await seedPage(env, "b-tpl", {
      teamspaceId: "b-open",
      workspaceId: B,
      title: "B template",
      createdBy: "bea",
      template: true,
    });
    await seedPage(env, "plain", { teamspaceId: "open", createdBy: "ann" });
    await seedPage(env, "archived-tpl", {
      teamspaceId: "open",
      createdBy: "ann",
      template: true,
      archived: true,
    });
  });

  it("lists only this workspace's live page templates", async () => {
    asUser("abe");
    const a = await call(listRoute.GET);
    expect(a.body.templates.map((t: any) => t.id)).toEqual(["tpl"]);
    asUser("bea", B);
    const b = await call(listRoute.GET);
    expect(b.body.templates.map((t: any) => t.id)).toEqual(["b-tpl"]);
  });

  it("hides templates the viewer cannot open and excludes guests", async () => {
    await seedPage(env, "secret-tpl", { createdBy: "ann", template: true });
    asUser("abe");
    const ids = (await call(listRoute.GET)).body.templates.map((t: any) => t.id);
    expect(ids).not.toContain("secret-tpl");
    asUser("gus");
    expect((await call(listRoute.GET)).status).toBeGreaterThanOrEqual(400);
  });

  it("does not list database row templates", async () => {
    await seedPage(env, "grid", { teamspaceId: "open", kind: "database", createdBy: "ann" });
    await seedPage(env, "row-tpl", {
      parentType: "database",
      parentId: "grid",
      databaseId: "grid",
      teamspaceId: "open",
      createdBy: "ann",
      template: true,
    });
    asUser("abe");
    const ids = (await call(listRoute.GET)).body.templates.map((t: any) => t.id);
    expect(ids).not.toContain("row-tpl");
  });

  it("toggles the flag for people with full access only", async () => {
    asUser("abe");
    const denied = await call(flagRoute.PUT, {
      params: { pageId: "blank" },
      method: "PUT",
      body: { isTemplate: true },
    });
    expect(denied.status).toBe(403);
    asUser("mia");
    const ok = await call(flagRoute.PUT, {
      params: { pageId: "blank" },
      method: "PUT",
      body: { isTemplate: true },
    });
    expect(ok.status).toBe(200);
    expect((await call(flagRoute.GET, { params: { pageId: "blank" } })).body.isTemplate).toBe(true);
    asUser("abe");
    expect((await call(listRoute.GET)).body.templates.map((t: any) => t.id)).toContain("blank");
    asUser("mia");
    await call(flagRoute.PUT, {
      params: { pageId: "blank" },
      method: "PUT",
      body: { isTemplate: false },
    });
    expect((await call(flagRoute.GET, { params: { pageId: "blank" } })).body.isTemplate).toBe(
      false,
    );
  });

  it("copies a workspace template into an empty page", async () => {
    asUser("abe");
    const res = await apply("blank", { sourcePageId: "tpl" });
    expect(res.status).toBe(200);
    const write = replaced.find((r) => r.pageId === "blank");
    expect(flatten(write!.blocks).map(textOf)).toContain("Kickoff agenda");
    const page = (await rows<any>(env, "SELECT title, icon_json FROM pages WHERE id = 'blank'"))[0];
    expect(page.title).toBe("Kickoff");
    expect(JSON.parse(page.icon_json).emoji).toBe("🎯");
    expect((await rows<any>(env, "SELECT title FROM pages WHERE id = 'tpl'"))[0].title).toBe(
      "Kickoff",
    );
  });

  it("duplicates databases the template owns instead of sharing them", async () => {
    await seedPage(env, "tpl-db", {
      parentType: "page",
      parentId: "tpl",
      teamspaceId: "open",
      kind: "database",
      title: "Tasks",
      createdBy: "ann",
    });
    await env.DB.prepare("UPDATE page_documents SET snapshot_json = ? WHERE page_id = 'tpl'")
      .bind(
        JSON.stringify([
          ...withText("Kickoff agenda"),
          { type: "childDatabase", props: { databaseId: "tpl-db", viewId: "old-view" } },
        ]),
      )
      .run();
    asUser("abe");
    const res = await apply("blank", { sourcePageId: "tpl" });
    expect(res.status).toBe(200);
    expect(res.body.databaseIds).toHaveLength(1);
    expect(res.body.databaseIds[0]).not.toBe("tpl-db");
    const copy = (
      await rows<any>(env, "SELECT * FROM pages WHERE id = ?", [res.body.databaseIds[0]])
    )[0];
    expect(copy.parent_id).toBe("blank");
    expect(copy.workspace_id).toBe(A);
    const embedded = flatten(replaced.find((r) => r.pageId === "blank")!.blocks).find(
      (b) => b.type === "childDatabase",
    );
    expect(embedded.props.databaseId).toBe(res.body.databaseIds[0]);
  });

  it("rejects templates from another workspace, non-templates and archived ones", async () => {
    asUser("abe");
    expect((await apply("blank", { sourcePageId: "b-tpl" })).status).toBe(404);
    expect((await apply("blank", { sourcePageId: "plain" })).status).toBe(400);
    expect((await apply("blank", { sourcePageId: "archived-tpl" })).status).toBe(404);
    expect(replaced).toHaveLength(0);
  });

  it("does not let guests apply workspace templates", async () => {
    await seedShare(env, "tpl", "user", "gus", "view");
    asUser("gus");
    expect((await apply("blank", { sourcePageId: "tpl" })).status).toBe(403);
  });
});

describe("converting an empty page into a database", () => {
  it("turns the page into a full-page database with the chosen layout", async () => {
    asUser("abe");
    const res = await call(convertRoute.POST, {
      params: { pageId: "blank" },
      body: { layout: "board" },
    });
    expect(res.status).toBe(200);
    expect(res.body.databaseId).toBe("blank");
    const page = (
      await rows<any>(env, "SELECT kind, workspace_id FROM pages WHERE id = 'blank'")
    )[0];
    expect(page.kind).toBe("database");
    expect(page.workspace_id).toBe(A);
    const view = (await rows<any>(env, "SELECT layout FROM views WHERE database_id = 'blank'"))[0];
    expect(view.layout).toBe("board");
  });

  it("requires edit access and an empty page", async () => {
    asUser("vic");
    expect(
      (await call(convertRoute.POST, { params: { pageId: "blank" }, body: { layout: "table" } }))
        .status,
    ).toBe(403);
    await seedPage(env, "full", {
      teamspaceId: "open",
      createdBy: "ann",
      snapshot: [{ type: "divider" }],
    });
    await seedShare(env, "full", "user", "abe", "edit");
    asUser("abe");
    expect(
      (await call(convertRoute.POST, { params: { pageId: "full" }, body: { layout: "table" } }))
        .status,
    ).toBe(409);
  });

  it("refuses to turn a database row into a database", async () => {
    await seedPage(env, "grid", { teamspaceId: "open", kind: "database", createdBy: "ann" });
    await seedPage(env, "row", {
      parentType: "database",
      parentId: "grid",
      databaseId: "grid",
      teamspaceId: "open",
      createdBy: "ann",
    });
    await seedShare(env, "row", "user", "abe", "edit");
    asUser("abe");
    expect(
      (await call(convertRoute.POST, { params: { pageId: "row" }, body: { layout: "table" } }))
        .status,
    ).toBe(400);
  });
});
