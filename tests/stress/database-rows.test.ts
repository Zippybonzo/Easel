import { describe, expect, it, vi } from "vitest";
import { installTestEnv, seedTeamspace, seedUser } from "../unit/support/harness";
import { mem, time } from "./util";

vi.mock("next/headers", () => import("../unit/support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { bulkWriteRows } = await import("@/server/db/queries/row-bulk");
const { queryRows } = await import("@/server/db/queries/rows");
const { propertyMap } = await import("@/server/db/queries/database");

const TIERS = (process.env.TIERS ?? "10000,50000,99000").split(",").map(Number);
const CHUNK = 100;

describe("database rows", () => {
  it("fills one database tier by tier and times the queries", async () => {
    const env = installTestEnv();
    await seedUser(env, "alice");
    await seedTeamspace(env, "ts");
    const { databaseId } = await createDatabase({
      parentType: "teamspace",
      parentId: "ts",
      title: "Big",
      actorId: "alice",
    });
    const num = await createProperty({ databaseId, name: "Effort", type: "number", actorId: "alice" });
    const date = await createProperty({ databaseId, name: "Due", type: "date", actorId: "alice" });
    const sel = await createProperty({
      databaseId,
      name: "Size",
      type: "select",
      actorId: "alice",
      options: ["XS", "S", "M", "L", "XL"].map((name) => ({ name })),
    });
    const props = await propertyMap(databaseId);
    const title = [...props.values()].find((p) => p.type === "title")!;
    const status = [...props.values()].find((p) => p.type === "status")!;
    const sizeOpts = [...(await propertyMap(databaseId)).get(sel.id)!.options!];

    let have = 0;
    for (const tier of TIERS) {
      const t0 = performance.now();
      while (have < tier) {
        const n = Math.min(CHUNK, tier - have);
        const creates = Array.from({ length: n }, (_, i) => {
          const k = have + i;
          return {
            [title.id]: [{ type: "text", text: `Task ${k} ${k % 7 === 0 ? "alpha" : "beta"}` }],
            [num.id]: k % 1000,
            [date.id]: { start: `2026-${String((k % 12) + 1).padStart(2, "0")}-${String((k % 28) + 1).padStart(2, "0")}` },
            [sel.id]: sizeOpts[k % 5]!.id,
          };
        });
        await bulkWriteRows({ databaseId, cells: [], creates, actorId: "alice" });
        have += n;
      }
      const sec = (performance.now() - t0) / 1000;
      const dbBytes = (env.DB.sqlite.prepare("SELECT page_count*page_size AS b FROM pragma_page_count, pragma_page_size").get() as any).b;
      console.log(`\n=== ${have.toLocaleString()} rows (inserted in ${sec.toFixed(1)}s, db ${(dbBytes / 1048576).toFixed(0)} MB, ${mem()}) ===`);
      const base = { databaseId, viewer: null as any };
      const first = await time("first page, no filter/sort (limit 50)", () => queryRows({ databaseId, limit: 50 }));
      expect(first.total).toBe(have);
      await time("limit 500", () => queryRows({ databaseId, limit: 500 }));
      await time("sort by number desc (limit 50)", () => queryRows({ databaseId, limit: 50, sorts: [{ property: num.id, direction: "desc" }] }));
      await time("sort by select (limit 50)", () => queryRows({ databaseId, limit: 50, sorts: [{ property: sel.id, direction: "asc" }] }));
      await time("filter number > 900 (limit 50)", () => queryRows({ databaseId, limit: 50, filter: { op: "and", conditions: [{ property: num.id, operator: "greater_than", value: 900 }] } }));
      await time("filter select = M + number < 100", () =>
        queryRows({ databaseId, limit: 50, filter: { op: "and", conditions: [{ property: sel.id, operator: "equals", value: sizeOpts[2]!.id }, { property: num.id, operator: "less_than", value: 100 }] } }));
      await time("search 'alpha'", () => queryRows({ databaseId, limit: 50, search: "alpha" }));
      await time("group by select (limit 50/group)", () => queryRows({ databaseId, limit: 50, groupBy: { propertyId: sel.id } }));
      await time("aggregations (sum/avg effort)", () =>
        queryRows({ databaseId, limit: 1, includeAggregations: true, aggregations: { [num.id]: "sum" } }));
      const mid = btoa(String(Math.floor(have / 2)));
      await time("deep cursor at 50% (limit 50)", () => queryRows({ databaseId, limit: 50, cursor: mid }));
      await time("deep cursor at 50% + sort", () => queryRows({ databaseId, limit: 50, cursor: mid, sorts: [{ property: num.id, direction: "asc" }] }));
      await time("load-limit 10000 (the max view option)", () => queryRows({ databaseId, limit: 10000 }), 1);
      await time("calendar window (month, limit 1000)", () =>
        queryRows({ databaseId, limit: 1000, dateWindow: { propertyId: date.id, from: "2026-03-01", to: "2026-04-01" } as any }));
    }

    console.log("\n--- quota ---");
    const rest = 100_000 - have;
    const { assertPageCapacity } = await import("@/server/db/queries/pages");
    let blocked = "none";
    try {
      await assertPageCapacity("ws-default", rest + 5 + 1);
    } catch (e: any) {
      blocked = e.message;
    }
    console.log(`  adding past 100,000 -> ${blocked}`);
  });
});
