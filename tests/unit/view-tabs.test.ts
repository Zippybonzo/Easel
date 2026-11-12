import { breadcrumbOf } from "@/database/ui/source-picker";
import {
  fitTabs,
  moveView,
  orderViews,
  searchRanges,
  sortIndexBetween,
  viewLinkFromUrl,
  viewLinkPath,
} from "@/database/view-tabs";
import { urlWithView, viewIdFromUrl } from "@/database/view-url";
import { describe, expect, it } from "vitest";

const views = (...indexes: number[]) => indexes.map((sortIndex, i) => ({ id: `v${i}`, sortIndex }));

describe("tab order", () => {
  it("sorts by sort index, then id", () => {
    expect(
      orderViews([
        { id: "b", sortIndex: 2 },
        { id: "c", sortIndex: 1 },
        { id: "a", sortIndex: 2 },
      ]).map((v) => v.id),
    ).toEqual(["c", "a", "b"]);
  });

  it("puts a new sort index between neighbours, or a step beyond the ends", () => {
    expect(sortIndexBetween(1024, 2048)).toBe(1536);
    expect(sortIndexBetween(undefined, 1024)).toBe(0);
    expect(sortIndexBetween(2048, undefined)).toBe(3072);
    expect(sortIndexBetween(undefined, undefined)).toBe(1024);
  });

  it("moves a tab forwards and backwards with a single new sort index", () => {
    const list = views(1024, 2048, 3072, 4096);
    const forward = moveView(list, "v0", "v2")!;
    expect(forward.order.map((v) => v.id)).toEqual(["v1", "v2", "v0", "v3"]);
    expect(forward.sortIndex).toBe(3584);
    const back = moveView(list, "v3", "v0")!;
    expect(back.order.map((v) => v.id)).toEqual(["v3", "v0", "v1", "v2"]);
    expect(back.sortIndex).toBe(0);
    expect(orderViews(back.order).map((v) => v.id)).toEqual(["v3", "v0", "v1", "v2"]);
    expect(moveView(list, "v1", "v1")).toBeNull();
    expect(moveView(list, "nope", "v1")).toBeNull();
  });
});

describe("fitting tabs into the row", () => {
  it("shows every tab when they fit", () => {
    expect(fitTabs([100, 100, 100], 308, { gap: 4, moreWidth: 60 })).toEqual({
      visible: [0, 1, 2],
      hidden: [],
    });
  });

  it("keeps room for the more button when some do not fit", () => {
    expect(fitTabs([100, 100, 100, 100], 300, { gap: 4, moreWidth: 60 })).toEqual({
      visible: [0, 1],
      hidden: [2, 3],
    });
  });

  it("always shows the active tab, in its own place", () => {
    expect(fitTabs([100, 100, 100, 100], 300, { gap: 4, moreWidth: 60, activeIndex: 3 })).toEqual({
      visible: [0, 3],
      hidden: [1, 2],
    });
    expect(fitTabs([100, 300, 100], 200, { gap: 4, moreWidth: 60, activeIndex: 1 })).toEqual({
      visible: [1],
      hidden: [0, 2],
    });
  });

  it("never leaves the row empty", () => {
    expect(fitTabs([500], 100)).toEqual({ visible: [0], hidden: [] });
    expect(fitTabs([500, 500], 100, { moreWidth: 60 }).visible).toEqual([0]);
    expect(fitTabs([], 100)).toEqual({ visible: [], hidden: [] });
  });
});

describe("view links", () => {
  it("links database views the way the address bar shows them and block views to their block", () => {
    expect(viewLinkPath({ id: "V", ownerBlockId: null }, "D")).toBe("/D?v=V");
    expect(viewLinkPath({ id: "V", ownerBlockId: "b1" }, "D", "P")).toBe("/P#block-b1");
    expect(viewLinkPath({ id: "V", ownerBlockId: "b1" }, "D", null)).toBe("/D?v=V");
  });

  it("reads database and view ids back out of pasted links", () => {
    const db = "01M3XZ82SNBGR9NH87M50T0J1S";
    const view = "01M3XZ82SNQHBPWNBHZQC796CK";
    const origin = "https://easel.test";
    expect(viewLinkFromUrl(`${origin}/${db}/v/${view}`, origin)).toEqual({
      databaseId: db,
      viewId: view,
    });
    expect(viewLinkFromUrl(`${origin}/${db}`, origin)).toEqual({ databaseId: db, viewId: null });
    expect(viewLinkFromUrl(`${origin}/${db}?v=${view}`, origin)).toEqual({
      databaseId: db,
      viewId: view,
    });
    expect(viewLinkFromUrl(`${origin}/w/easel/${db}`, origin)).toEqual({
      databaseId: db,
      viewId: null,
    });
    expect(viewLinkFromUrl(`https://elsewhere.test/${db}`, origin)).toBeNull();
    expect(viewLinkFromUrl(`${origin}/${db}/edit`, origin)).toBeNull();
    expect(viewLinkFromUrl(`${origin}/settings`, origin)).toBeNull();
  });
});

describe("search ranges", () => {
  it("finds every case-insensitive occurrence of the whole query", () => {
    expect(searchRanges("Mural, mural and MURAL", "mural")).toEqual([
      [0, 5],
      [7, 12],
      [17, 22],
    ]);
    expect(searchRanges("Paint the mural", "  the mu ")).toEqual([[6, 12]]);
  });

  it("treats the query literally and ignores empty input", () => {
    expect(searchRanges("100% (done)", "(done)")).toEqual([[5, 11]]);
    expect(searchRanges("a.b", ".")).toEqual([[1, 2]]);
    expect(searchRanges("anything", "   ")).toEqual([]);
    expect(searchRanges("", "x")).toEqual([]);
  });

  it("keeps offsets right around characters that change length when lowercased", () => {
    const text = "İstanbul trip";
    const [range] = searchRanges(text, "trip");
    expect(text.slice(range![0], range![1])).toBe("trip");
  });
});

describe("data source breadcrumbs", () => {
  it("joins the teamspace and parent pages", () => {
    expect(breadcrumbOf({ root: "Studio", path: [{ id: "a", title: "Projects" }] })).toBe(
      "Studio / Projects",
    );
    expect(breadcrumbOf({ root: null, path: [] })).toBe("");
  });
});

describe("view icons", () => {
  it("reads bare icon names from templates as icons, not emoji", async () => {
    const { viewIconValue } = await import("@/database/ui/view-icon");
    expect(viewIconValue("Star")).toEqual({ type: "lucide", name: "Star", color: "default" });
    expect(viewIconValue("circle-arrow-right")).toMatchObject({
      type: "lucide",
      name: "circle-arrow-right",
    });
    expect(viewIconValue("lucide:User:blue")).toEqual({
      type: "lucide",
      name: "User",
      color: "blue",
    });
    expect(viewIconValue("⭐")).toEqual({ type: "emoji", emoji: "⭐" });
    expect(viewIconValue(null)).toBeNull();
  });
});

describe("view in the URL", () => {
  const db = "01M3XZ82SNBGR9NH87M50T0J1S";
  const a = "01M3XZ82SNQHBPWNBHZQC796CK";
  const b = "01M3XZ82SNQHBPWNBHZQC796CM";
  const origin = "https://easel.test";

  it("reads the view from either link form", () => {
    expect(viewIdFromUrl(`${origin}/${db}?v=${a}`, origin)).toBe(a);
    expect(viewIdFromUrl(`${origin}/${db}/v/${a}`, origin)).toBe(a);
    expect(viewIdFromUrl(`${origin}/${db}`, origin)).toBeNull();
    expect(viewIdFromUrl(`${origin}/${db}?v=nope`, origin)).toBeNull();
  });

  it("sets ?v= on a plain database URL and keeps other parameters and the hash", () => {
    expect(urlWithView(`${origin}/${db}`, a)).toBe(`${origin}/${db}?v=${a}`);
    expect(urlWithView(`${origin}/${db}?v=${a}&p=ROW#x`, b)).toBe(`${origin}/${db}?v=${b}&p=ROW#x`);
  });

  it("swaps the view segment of a /v/ URL instead of adding ?v=", () => {
    expect(urlWithView(`${origin}/${db}/v/${a}`, b)).toBe(`${origin}/${db}/v/${b}`);
    expect(urlWithView(`${origin}/${db}/v/${a}?v=${a}&p=ROW`, b)).toBe(
      `${origin}/${db}/v/${b}?p=ROW`,
    );
  });
});
