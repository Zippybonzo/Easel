import {
  type MoveDestination,
  offeredDestinations,
  parseMoveRecents,
  withDestination,
  withoutDestination,
} from "@/ui/app/move-recents";
import { type MadeMove, sameParent, touchedParents, undoMoves } from "@/ui/app/move-undo";
import { describe, expect, it, vi } from "vitest";

const calls: { url: string; body: unknown }[] = [];
vi.mock("@/lib/fetcher", () => ({
  apiPost: async (url: string, body: unknown) => {
    calls.push({ url, body });
    return {};
  },
}));

const ts = (id: string): MoveDestination => ({ kind: "teamspace", id, title: id, icon: null });
const pg = (id: string): MoveDestination => ({ kind: "page", id, title: id, icon: null, path: "" });
const priv: MoveDestination = { kind: "private", id: null, title: "Private pages", icon: null };

describe("move to: remembered destinations", () => {
  it("puts the newest first, without repeats, three at most", () => {
    let list: MoveDestination[] = [];
    for (const d of [ts("A"), pg("B"), priv, pg("C"), pg("B")]) list = withDestination(list, d);
    expect(list.map((d) => d.id)).toEqual(["B", "C", null]);
    expect(withoutDestination(list, { kind: "page", id: "C" }).map((d) => d.id)).toEqual([
      "B",
      null,
    ]);
  });

  it("reads stored lists defensively", () => {
    expect(parseMoveRecents(null)).toEqual([]);
    expect(parseMoveRecents("nope")).toEqual([]);
    expect(
      parseMoveRecents(
        JSON.stringify([
          { kind: "page", id: "B", title: "B", icon: null },
          { kind: "teamspace", id: "", title: "x" },
          { kind: "private", id: null, title: "Private pages", icon: null },
          { kind: "bogus", id: "Z", title: "Z" },
        ]),
      ),
    ).toEqual([
      { kind: "page", id: "B", title: "B", icon: null, path: "" },
      { kind: "private", id: null, title: "Private pages", icon: null },
    ]);
  });

  it("leaves out where the page already is and the pages being moved", () => {
    const list = [pg("P"), ts("T"), priv, pg("SELF")];
    const offered = (parentType: string, parentId: string | null) =>
      offeredDestinations(list, { parentType, parentId }, ["SELF"]).map((d) => d.id);
    expect(offered("page", "P")).toEqual(["T", null]);
    expect(offered("teamspace", "T")).toEqual(["P", null]);
    expect(offered("workspace_private", null)).toEqual(["P", "T"]);
    expect(offeredDestinations(list, null, []).length).toBe(4);
  });
});

describe("move undo", () => {
  it("compares parents and lists the ones a move touches", () => {
    expect(
      sameParent({ parentType: "page", parentId: "A" }, { parentType: "page", parentId: "A" }),
    ).toBe(true);
    expect(
      sameParent({ parentType: "page", parentId: "A" }, { parentType: "database", parentId: "A" }),
    ).toBe(false);
    const moves: MadeMove[] = [
      {
        id: "x",
        from: { parentType: "page", parentId: "A", index: 2 },
        to: { parentType: "workspace_private", parentId: null },
      },
      {
        id: "y",
        from: { parentType: "page", parentId: "A", index: 4 },
        to: { parentType: "teamspace", parentId: "T" },
      },
    ];
    expect(touchedParents(moves)).toEqual(["A", "T"]);
  });

  it("undoes the newest move first, back to each page's old place", async () => {
    calls.length = 0;
    await undoMoves([
      {
        id: "x",
        from: { parentType: "database", parentId: "D", index: 2 },
        to: { parentType: "page", parentId: "P" },
      },
      {
        id: "y",
        from: { parentType: "database", parentId: "D", index: 4 },
        to: { parentType: "page", parentId: "P" },
      },
    ]);
    expect(calls).toEqual([
      { url: "/api/pages/y/move", body: { parentType: "database", parentId: "D", index: 4 } },
      { url: "/api/pages/x/move", body: { parentType: "database", parentId: "D", index: 2 } },
    ]);
  });
});
