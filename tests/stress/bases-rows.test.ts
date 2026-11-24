import { describe, expect, it } from "vitest";
import { aggregateRecords, createRecords, groupAggregate, queryRecords } from "@/server/bases/records";
import { createBaseRecord, openBase } from "@/server/bases/registry";
import { createField, createTable } from "@/server/bases/structure";
import { installTestEnv, seedUser } from "../unit/support/harness";
import { mem, time } from "./util";

const TIERS = (process.env.TIERS ?? "10000,100000,500000").split(",").map(Number);
const CHUNK = 500;

describe("base rows", () => {
  it("fills one base table tier by tier and times the queries", async () => {
    const env = installTestEnv();
    await seedUser(env, "u1", "owner");
    const base = await createBaseRecord({ workspaceId: "ws-default", name: "Big", createdBy: "u1", parentType: "workspace_private", parentId: null });
    const open = await openBase(base, "manage", "u1");
    const { tableId, primaryFieldId: nameId } = await createTable(open, { name: "Deals" });
    const amount = await createField(open, tableId, { name: "Amount", type: "number" });
    const stage = await createField(open, tableId, {
      name: "Stage",
      type: "single_select",
      config: { options: ["lead", "won", "lost", "stalled"].map((name, i) => ({ id: `s${i}`, name, color: "blue" })) },
    } as any);
    const when = await createField(open, tableId, { name: "Closed", type: "date" });
    const note = await createField(open, tableId, { name: "Note", type: "text" });
    const stageIds = stage.config.options!.map((o: any) => o.id);

    let have = 0;
    for (const tier of TIERS) {
      const t0 = performance.now();
      while (have < tier) {
        const n = Math.min(CHUNK, tier - have);
        const rows = Array.from({ length: n }, (_, i) => {
          const k = have + i;
          return {
            [nameId]: `Deal ${k} ${k % 7 === 0 ? "alpha" : "beta"}`,
            [amount.id]: k % 10000,
            [stage.id]: stageIds[k % 4],
            [when.id]: `2026-${String((k % 12) + 1).padStart(2, "0")}-${String((k % 28) + 1).padStart(2, "0")}`,
            [note.id]: `note ${k}`,
          };
        });
        await createRecords(open, tableId, rows, { actorId: "u1" });
        have += n;
      }
      const sec = (performance.now() - t0) / 1000;
      const bytes = (env.DB.sqlite.prepare("SELECT page_count*page_size AS b FROM pragma_page_count, pragma_page_size").get() as any).b;
      console.log(`\n=== ${have.toLocaleString()} base records (inserted in ${sec.toFixed(1)}s, db ${(bytes / 1048576).toFixed(0)} MB, ${mem()}) ===`);
      const q = { tableId, withTotal: true } as const;
      const r = await time("first page (grid page of 100) + total", () => queryRecords(open, { ...q, limit: 100 }));
      expect(r.total).toBe(have);
      await time("page of 500", () => queryRecords(open, { ...q, limit: 500 }));
      await time("keyset page at 50% (after id)", () => queryRecords(open, { tableId, limit: 100, after: Math.floor(have / 2) }));
      await time("offset page at 50%", () => queryRecords(open, { tableId, limit: 100, offset: Math.floor(have / 2) }));
      await time("sort by amount desc", () => queryRecords(open, { ...q, limit: 100, sorts: [{ fieldId: amount.id, dir: "desc" }] }));
      await time("filter stage is 'won' + amount gte 9000", () =>
        queryRecords(open, { ...q, limit: 100, filter: { op: "and", conditions: [{ fieldId: stage.id, operator: "is", value: stageIds[1] }, { fieldId: amount.id, operator: "gte", value: 9000 }] } }));
      await time("search 'alpha'", () => queryRecords(open, { ...q, limit: 100, search: "alpha" }));
      await time("group by stage (with groups)", () => queryRecords(open, { ...q, limit: 100, groupBy: { fieldId: stage.id, dir: "asc" }, withGroups: true }));
      await time("aggregate sum/avg amount over all", () => aggregateRecords(open, { tableId, aggregates: { [amount.id]: "sum" } as any }));
      await time("chart: sum amount by stage", () => groupAggregate(open, { tableId, groupFieldId: stage.id, fn: "sum", valueFieldId: amount.id }));
      await time("chart: count by month (time series)", () => groupAggregate(open, { tableId, groupFieldId: when.id, fn: "count", bucket: "month" as any }));
    }
  });
});
