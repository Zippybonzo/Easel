import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const route = await import("@app/api/pages/[pageId]/convert-to-database/route");

let env: TestEnv;

const vendors = {
  title: "Vendors",
  columns: [{ name: "Vendor" }, { name: "Status" }, { name: "Amount" }, { name: "Due" }],
  rows: [
    ["Acme", "Paid", "1200", "2026-11-20"],
    ["Globex", "Pending", "450", "2026-12-01"],
    ["Initech", "Paid", "80", "2026-11-02"],
  ],
};

const convert = (pageId: string, table: unknown) =>
  call(route.POST, { params: { pageId }, body: { table } });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedUser(env, "kit", "member");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "notes", { teamspaceId: "open", title: "Notes", createdBy: "ann" });
  await seedShare(env, "notes", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("turning a table into a database", () => {
  it("makes an inline database inside the page with typed columns and the rows in order", async () => {
    const res = await convert("notes", vendors);
    expect(res.status).toBe(200);
    const { databaseId, viewId } = res.body;
    expect(viewId).toBeTruthy();

    const [db] = await rows<any>(
      env,
      "SELECT p.title, p.parent_type, p.parent_id, d.is_inline FROM pages p JOIN databases d ON d.page_id = p.id WHERE p.id = ?",
      [databaseId],
    );
    expect(db).toMatchObject({
      title: "Vendors",
      parent_type: "page",
      parent_id: "notes",
      is_inline: 1,
    });

    const props = await rows<any>(
      env,
      "SELECT name, type FROM properties WHERE database_id = ? ORDER BY sort_index",
      [databaseId],
    );
    expect(props).toEqual([
      { name: "Vendor", type: "title" },
      { name: "Status", type: "select" },
      { name: "Amount", type: "number" },
      { name: "Due", type: "date" },
    ]);

    const made = await rows<any>(
      env,
      "SELECT title FROM pages WHERE database_id = ? AND archived = 0 ORDER BY sort_index",
      [databaseId],
    );
    expect(made.map((r) => r.title)).toEqual(["Acme", "Globex", "Initech"]);
  });

  it("keeps to-dos' ticks in a Done checkbox", async () => {
    const res = await convert("notes", {
      title: "",
      columns: [{ name: "Name" }, { name: "Done", type: "checkbox" }],
      rows: [
        ["Call Sam", "false"],
        ["Send invoice", "true"],
      ],
    });
    expect(res.status).toBe(200);
    const [done] = await rows<any>(
      env,
      "SELECT id, type FROM properties WHERE database_id = ? AND name = 'Done'",
      [res.body.databaseId],
    );
    expect(done.type).toBe("checkbox");
    const [db] = await rows<any>(env, "SELECT title FROM pages WHERE id = ?", [
      res.body.databaseId,
    ]);
    expect(db.title).toBe("Untitled");
  });

  it("needs edit access to the page", async () => {
    setRequestHeaders({ "x-easel-test-user": "kit" });
    const res = await convert("notes", vendors);
    expect(res.status).toBe(403);
    expect(
      await rows(env, "SELECT id FROM pages WHERE parent_id = 'notes' AND kind = 'database'"),
    ).toHaveLength(0);
  });

  it("refuses a locked or trashed page", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'notes'").run();
    expect((await convert("notes", vendors)).status).toBe(403);
    await env.DB.prepare("UPDATE pages SET locked = 0, archived = 1 WHERE id = 'notes'").run();
    expect((await convert("notes", vendors)).status).toBeGreaterThanOrEqual(400);
    expect(
      await rows(env, "SELECT id FROM pages WHERE parent_id = 'notes' AND kind = 'database'"),
    ).toHaveLength(0);
  });

  it("rejects tables beyond the limits", async () => {
    const wide = {
      title: "",
      columns: Array.from({ length: 31 }, (_, i) => ({ name: `C${i}` })),
      rows: [],
    };
    expect((await convert("notes", wide)).status).toBe(400);
    const long = {
      title: "",
      columns: [{ name: "Name" }],
      rows: Array.from({ length: 201 }, () => ["x"]),
    };
    expect((await convert("notes", long)).status).toBe(400);
  });
});
