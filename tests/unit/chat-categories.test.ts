import type { ChatCategory } from "@/lib/chat/types";
import { groupByCategory } from "@/ui/chat/store";
import { describe, expect, it } from "vitest";

const cat = (id: string, name: string, position: number): ChatCategory => ({ id, name, position });
const room = (name: string, categoryId: string | null = null) => ({ name, categoryId });

describe("groupByCategory", () => {
  it("puts loose channels first, then categories in their order, channels by name", () => {
    const groups = groupByCategory(
      [room("zeta", "b"), room("alpha"), room("beta", "a"), room("gamma", "b"), room("lost", "x")],
      [cat("b", "Projects", 1), cat("a", "Teams", 0)],
    );
    expect(groups.map((g) => [g.category?.name ?? null, g.rooms.map((r) => r.name)])).toEqual([
      [null, ["alpha", "lost"]],
      ["Teams", ["beta"]],
      ["Projects", ["gamma", "zeta"]],
    ]);
  });

  it("keeps empty categories so they can be dropped into", () => {
    const groups = groupByCategory([], [cat("a", "Empty", 0)]);
    expect(groups).toEqual([
      { category: null, rooms: [] },
      { category: cat("a", "Empty", 0), rooms: [] },
    ]);
  });
});
