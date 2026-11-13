import { matchesTrashFilters, trashFilterOptions } from "@/ui/app/trash-filter";
import { describe, expect, it } from "vitest";

const row = (by: string | null, name: string | null, ts: string | null, tsName: string | null) => ({
  archived_by: by,
  archived_by_name: name,
  teamspace_id: ts,
  teamspace_name: tsName,
});

describe("trash filters", () => {
  const rows = [
    row("a", "You", "t1", "General"),
    row("b", "Kit", null, null),
    row("b", "Kit", "t1", "General"),
    row("a", "You", "t2", "Design"),
  ];

  it("offers a filter only when it would tell pages apart", () => {
    const options = trashFilterOptions(rows);
    expect(options.by.map((o) => o.label)).toEqual(["You", "Kit"]);
    expect(options.place.map((o) => o.label)).toEqual(["Design", "General", "Private and shared"]);
    expect(trashFilterOptions([rows[0]!, rows[0]!])).toEqual({ by: [], place: [] });
  });

  it("filters by person and place together", () => {
    expect(rows.filter((r) => matchesTrashFilters(r, { by: "b", place: "" }))).toHaveLength(2);
    expect(rows.filter((r) => matchesTrashFilters(r, { by: "b", place: "private" }))).toHaveLength(
      1,
    );
    expect(rows.filter((r) => matchesTrashFilters(r, { by: "", place: "" }))).toHaveLength(4);
  });
});
