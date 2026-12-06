import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { pageOutline, pruneBlocks } = await import("@/server/db/queries/preview");
const { GET: preview } = await import("@app/api/pages/[pageId]/preview/route");

let env: TestEnv;
let teamDb: string;
let privateDb: string;
let firstRow: string;
let statusPropId: string;
let doneOptionId: string;

const paragraph = (text: string) => ({
  id: `b-${text}`,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

const load = (pageId: string) =>
  call(preview, { params: { pageId }, path: `/api/pages/${pageId}/preview?tz=Europe/London` });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  teamDb = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Projects",
      actorId: "alice",
    })
  ).databaseId;
  privateDb = (
    await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Alice private",
      actorId: "alice",
    })
  ).databaseId;
  const [status] = await rows<{ id: string }>(
    env,
    "SELECT id FROM properties WHERE database_id = ? AND type = 'status'",
    [teamDb],
  );
  statusPropId = status!.id;
  const [done] = await rows<{ id: string }>(
    env,
    "SELECT id FROM select_options WHERE property_id = ? AND name = 'Done'",
    [statusPropId],
  );
  doneOptionId = done!.id;
  const shipped = await createProperty({
    databaseId: teamDb,
    name: "Shipped",
    type: "checkbox",
    actorId: "alice",
  });
  for (let i = 0; i < 10; i++) {
    const row = await createRow({
      databaseId: teamDb,
      actorId: "alice",
      title: `Project ${i}`,
      values: i === 0 ? { [statusPropId]: doneOptionId, [shipped.id]: true } : {},
    });
    if (i === 0) firstRow = row.id;
  }
  await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret row" });
  await seedPage(env, "team-doc", {
    teamspaceId: "ts-open",
    title: "Roadmap",
    snapshot: Array.from({ length: 50 }, (_, i) => paragraph(`Line ${i}`)),
  });
  await seedPage(env, "alice-doc", {
    createdBy: "alice",
    title: "Alice diary",
    snapshot: [paragraph("Private thoughts")],
  });
  signIn("bob");
});

describe("page preview route", () => {
  it("returns a database's default view, first rows and row count", async () => {
    const { status, body } = await load(teamDb);
    expect(status).toBe(200);
    expect(body.kind).toBe("database");
    expect(body.title).toBe("Projects");
    expect(body.database.view.layout).toBe("table");
    expect(body.database.titleName).toBe("Name");
    expect(body.database.total).toBe(10);
    expect(body.database.rows).toHaveLength(8);
    expect(body.database.columns.map((c: { name: string }) => c.name)).toEqual([
      "Status",
      "Shipped",
    ]);
    const first = body.database.rows.find((r: { id: string }) => r.id === firstRow);
    expect(first.title).toBe("Project 0");
    expect(first.cells[statusPropId]).toEqual({
      type: "chips",
      status: true,
      chips: [{ name: "Done", color: "green" }],
    });
    expect(Object.values(first.cells)).toContainEqual({ type: "checkbox", checked: true });
    expect(body.blocks).toEqual([]);
  });

  it("returns a row's key properties alongside its content", async () => {
    const { status, body } = await load(firstRow);
    expect(status).toBe(200);
    expect(body.kind).toBe("page");
    expect(body.path).toEqual([{ id: teamDb, title: "Projects" }]);
    expect(body.properties).toContainEqual({
      id: statusPropId,
      name: "Status",
      type: "status",
      value: { type: "chips", status: true, chips: [{ name: "Done", color: "green" }] },
    });
    expect(body.database).toBeNull();
  });

  it("caps a page's blocks and reports the cut", async () => {
    const { status, body } = await load("team-doc");
    expect(status).toBe(200);
    expect(body.title).toBe("Roadmap");
    expect(body.blocks).toHaveLength(40);
    expect(body.truncated).toBe(true);
    expect(body.properties).toEqual([]);
  });

  it("never shows a page or database the viewer cannot open", async () => {
    for (const pageId of ["alice-doc", privateDb]) {
      const { status, body } = await load(pageId);
      expect(status).toBe(404);
      expect(JSON.stringify(body)).not.toMatch(/Alice diary|Private thoughts|Secret row/);
      expect(body.blocks).toBeUndefined();
      expect(body.database).toBeUndefined();
    }
    const { status } = await load("missing-page");
    expect(status).toBe(404);
  });

  it("requires a signed-in viewer", async () => {
    signIn(null);
    const { status, body } = await load("team-doc");
    expect(status).toBe(401);
    expect(body.title).toBeUndefined();
  });

  it("lets the owner see their own private database", async () => {
    signIn("alice");
    const { status, body } = await load(privateDb);
    expect(status).toBe(200);
    expect(body.database.rows.map((r: { title: string }) => r.title)).toEqual(["Secret row"]);
    expect(body.database.total).toBe(1);
  });
});

describe("pruneBlocks", () => {
  it("counts nested blocks, keeps collapsed toggle children and clips long text", () => {
    const long = "x".repeat(5000);
    const { blocks, truncated } = pruneBlocks(
      [
        {
          id: "t",
          type: "toggleListItem",
          props: {},
          content: [],
          children: [paragraph("hidden")],
        },
        { ...paragraph("parent"), children: [paragraph("child")] },
        paragraph(long),
        paragraph("over"),
      ],
      4,
    );
    expect(truncated).toBe(true);
    expect(blocks).toHaveLength(3);
    expect((blocks[0] as { children: unknown[] }).children).toHaveLength(1);
    expect((blocks[1] as { children: unknown[] }).children).toHaveLength(1);
    const clipped = (blocks[2] as { content: { text: string }[] }).content[0]!.text;
    expect(clipped.length).toBeLessThan(long.length);
  });
});

describe("pageOutline", () => {
  it("lists headings at any depth, including toggle headings, with their level", () => {
    const heading = (id: string, level: number, text: string, type = "heading") => ({
      id,
      type,
      props: { level },
      content: [{ type: "text", text, styles: {} }],
      children: [],
    });
    const outline = pageOutline([
      heading("h1", 1, "Intro"),
      { ...heading("t", 2, "Toggle", "toggleHeading"), children: [heading("h3", 3, "Nested")] },
      heading("empty", 2, "  "),
      paragraph("body"),
    ]);
    expect(outline).toEqual([
      { id: "h1", level: 1, text: "Intro" },
      { id: "t", level: 2, text: "Toggle" },
      { id: "h3", level: 3, text: "Nested" },
    ]);
  });
});
