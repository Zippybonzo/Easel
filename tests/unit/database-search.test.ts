import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, rows, seedTeamspace, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty, upsertSelectOption } = await import(
  "@/server/db/queries/properties"
);
const { createRow } = await import("@/server/db/queries/row-writes");
const { queryRows, searchClause } = await import("@/server/db/queries/rows");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { propertyMap } = await import("@/server/db/queries/database");

let env: TestEnv;
let databaseId: string;
let tagsId: string;
let ownerId: string;
let notesId: string;
let tagIds: Record<string, string>;
let stageId: string;
let stageIds: Record<string, string>;

const titles = async (search: string) =>
  (await queryRows({ databaseId, search, limit: 50 })).rows.map((r) => r.title).sort();

async function addRow(title: string, values: Record<string, unknown> = {}) {
  const row = await createRow({ databaseId, actorId: "alice", title });
  if (Object.keys(values).length)
    await setPropertyValues(row.id, databaseId, values, "alice", { skipRecompute: true });
  return row.id;
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await env.DB.prepare("UPDATE users SET global_name = 'Bartholomew Jones' WHERE id = 'bob'").run();
  await seedTeamspace(env, "ts-open");
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Tasks",
      actorId: "alice",
    })
  ).databaseId;
  const tags = await createProperty({
    databaseId,
    name: "Tags",
    type: "multi_select",
    actorId: "alice",
    options: [{ name: "Urgent" }, { name: "Backlog" }],
  });
  tagsId = tags.id;
  const stage = await createProperty({
    databaseId,
    name: "Stage",
    type: "select",
    actorId: "alice",
    options: [{ name: "Sketching" }, { name: "Inking" }],
  });
  stageId = stage.id;
  ownerId = (await createProperty({ databaseId, name: "Owner", type: "person", actorId: "alice" }))
    .id;
  notesId = (await createProperty({ databaseId, name: "Notes", type: "text", actorId: "alice" }))
    .id;
  const props = await propertyMap(databaseId);
  tagIds = Object.fromEntries(props.get(tagsId)!.options!.map((o) => [o.name, o.id]));
  stageIds = Object.fromEntries(props.get(stageId)!.options!.map((o) => [o.name, o.id]));
});

describe("database search", () => {
  it("matches titles and text values", async () => {
    await addRow("Paint the mural");
    await addRow("Order frames", { [notesId]: "Ask about the mural wall" });
    await addRow("Unrelated");
    expect(await titles("mural")).toEqual(["Order frames", "Paint the mural"]);
  });

  it("matches select, multi-select and status option names", async () => {
    await addRow("Hero shot", { [tagsId]: [tagIds.Urgent] });
    await addRow("Poster", { [stageId]: stageIds.Inking });
    await addRow("Thumbnail", { [tagsId]: [tagIds.Backlog] });
    expect(await titles("urgent")).toEqual(["Hero shot"]);
    expect(await titles("ink")).toEqual(["Poster"]);
    const props = await propertyMap(databaseId);
    const status = [...props.values()].find((p) => p.type === "status")!;
    const done = status.options!.find((o) => o.name === "Done")!;
    await addRow("Shipped", { [status.id]: done.id });
    expect(await titles("done")).toEqual(["Shipped"]);
  });

  it("follows an option rename instead of the stale text snapshot", async () => {
    await addRow("Hero shot", { [tagsId]: [tagIds.Urgent] });
    await upsertSelectOption({ propertyId: tagsId, id: tagIds.Urgent, name: "Critical" });
    expect(await titles("critical")).toEqual(["Hero shot"]);
    expect(await titles("urgent")).toEqual([]);
  });

  it("matches the names of assigned people and of the row's creator", async () => {
    await addRow("Storyboard", { [ownerId]: ["bob"] });
    await addRow("Colour pass");
    expect(await titles("bartholomew")).toEqual(["Storyboard"]);
    await createProperty({ databaseId, name: "Made by", type: "created_by", actorId: "alice" });
    expect(await titles("alice")).toEqual(["Colour pass", "Storyboard"]);
  });

  it("treats LIKE wildcards in the query literally", async () => {
    await addRow("100% done");
    await addRow("1000 things");
    expect(await titles("100%")).toEqual(["100% done"]);
    expect(await titles("_")).toEqual([]);
  });

  it("survives values that are not valid JSON", async () => {
    const id = await addRow("Broken");
    await env.DB.prepare(
      "INSERT OR REPLACE INTO property_values (page_id, property_id, value_json, value_text, updated_at) VALUES (?, ?, 'not json', 'x', '2026-01-01')",
    )
      .bind(id, tagsId)
      .run();
    expect(await titles("urgent")).toEqual([]);
  });

  it("is a single bounded statement that uses the primary-key and option indexes", async () => {
    const props = await propertyMap(databaseId);
    const clause = searchClause("urgent", databaseId, props)!;
    expect(clause.params.length).toBeLessThan(10);
    const plan = await rows<{ detail: string }>(
      env,
      `EXPLAIN QUERY PLAN SELECT p.id FROM pages p WHERE p.database_id = ? AND p.archived = 0 AND ${clause.sql}`,
      [databaseId, ...clause.params],
    );
    const details = plan.map((r) => r.detail);
    expect(details[0]).toMatch(/^SEARCH p USING INDEX pages_db_archived_idx/);
    expect(details.filter((d) => /^SCAN (?!\w+ VIRTUAL TABLE)/.test(d))).toEqual([]);
    for (const alias of ["sv", "ov", "uv"])
      expect(details).toContainEqual(
        expect.stringMatching(
          new RegExp(
            `^SEARCH ${alias} USING INDEX sqlite_autoindex_property_values_1 \\(page_id=\\?`,
          ),
        ),
      );
    expect(details).toContainEqual(
      expect.stringMatching(/^SEARCH so USING INDEX sqlite_autoindex_select_options_1 \(id=\?\)/),
    );
    expect(details).toContainEqual(
      expect.stringMatching(/^SEARCH u USING INDEX sqlite_autoindex_users_1 \(id=\?\)/),
    );
  });
});
