import type { PropertyDTO, RowDTO } from "@/database/types";
import { nestRows, parentPropertyOf } from "@/database/views/table/sub-items";
import { describe, expect, it } from "vitest";

const SUB = "sub";
const PARENT = "parent";
const row = (id: string, subs: string[] = [], parents: string[] = []): RowDTO =>
  ({ id, title: id, values: { [SUB]: subs, [PARENT]: parents } }) as any;
const settings = { relationPropertyId: SUB };
const none = new Set<string>();
const ids = (n: { rows: RowDTO[] }) => n.rows.map((r) => r.id);

describe("sub-items", () => {
  it("finds the parent property from the sub-item relation's mirror", () => {
    const props = [
      { id: SUB, type: "relation", config: { syncedPropertyId: PARENT } },
      { id: PARENT, type: "relation", config: {} },
    ] as unknown as PropertyDTO[];
    expect(parentPropertyOf(props, settings)?.id).toBe(PARENT);
    expect(parentPropertyOf([], settings)).toBeNull();
  });

  it("hides sub-items under a collapsed parent and shows them once expanded", () => {
    const rows = [row("a", ["b", "c"]), row("b", [], ["a"]), row("c", [], ["a"]), row("d")];
    const collapsed = nestRows(rows, settings, PARENT, none);
    expect(ids(collapsed)).toEqual(["a", "d"]);
    expect(collapsed.meta.get("a")).toMatchObject({ depth: 0, children: 2, expanded: false });

    const open = nestRows(rows, settings, PARENT, new Set(["a"]));
    expect(ids(open)).toEqual(["a", "b", "c", "d"]);
    expect(open.meta.get("b")?.depth).toBe(1);
    // "New sub-item" goes after the last row nested under the parent.
    expect(open.after.get("c")).toEqual([{ parentId: "a", depth: 1 }]);
  });

  it("nests more than one level", () => {
    const rows = [row("a", ["b"]), row("b", ["c"], ["a"]), row("c", [], ["b"])];
    const open = nestRows(rows, settings, PARENT, new Set(["a", "b"]));
    expect(ids(open)).toEqual(["a", "b", "c"]);
    expect(open.meta.get("c")?.depth).toBe(2);
    expect(open.after.get("c")).toEqual([
      { parentId: "b", depth: 2 },
      { parentId: "a", depth: 1 },
    ]);
  });

  it("offers a new sub-item right after an expanded row with none yet", () => {
    const open = nestRows([row("a")], settings, PARENT, new Set(["a"]));
    expect(ids(open)).toEqual(["a"]);
    expect(open.after.get("a")).toEqual([{ parentId: "a", depth: 1 }]);
  });

  it("keeps a sub-item whose parent is filtered out at the top, unless only parents show", () => {
    const rows = [row("b", [], ["gone"]), row("d")];
    expect(ids(nestRows(rows, { ...settings, filterMode: "all" }, PARENT, none))).toEqual([
      "b",
      "d",
    ]);
    expect(ids(nestRows(rows, { ...settings, filterMode: "parents" }, PARENT, none))).toEqual([
      "d",
    ]);
  });

  it("leaves rows alone when flattened", () => {
    const rows = [row("a", ["b"]), row("b", [], ["a"])];
    const flat = nestRows(rows, { ...settings, mode: "flat" }, PARENT, none);
    expect(flat.rows).toBe(rows);
  });

  it("does not loop or lose rows that point at each other", () => {
    const rows = [row("a", ["b"], ["b"]), row("b", ["a"], ["a"])];
    const nested = nestRows(rows, settings, PARENT, new Set(["a", "b"]));
    expect(new Set(ids(nested))).toEqual(new Set(["a", "b"]));
    expect(ids(nested)).toHaveLength(2);
  });
});
