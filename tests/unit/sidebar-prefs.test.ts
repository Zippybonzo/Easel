import {
  DEFAULT_PRESET_ID,
  MAX_PRESETS,
  SIDEBAR_ITEMS,
  SIDEBAR_ITEM_IDS,
  defaultSidebarPrefs,
  itemsIn,
  mergeSidebarPrefs,
  moveId,
  newerPrefs,
  normalizeItems,
  normalizeSidebarPrefs,
  orderTeamspaces,
  visibleItems,
} from "@/lib/sidebar-prefs";
import { describe, expect, it } from "vitest";

describe("normalizeSidebarPrefs", () => {
  it("falls back to defaults for junk", () => {
    for (const junk of [null, undefined, 3, "x", [], { presets: "nope" }]) {
      const prefs = normalizeSidebarPrefs(junk);
      expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID]);
      expect(prefs.activePresetId).toBe(DEFAULT_PRESET_ID);
      expect(prefs.presets[0]!.items.map((i) => i.id)).toEqual(SIDEBAR_ITEM_IDS);
    }
  });

  it("hides settings by default and shows everything else", () => {
    const items = defaultSidebarPrefs().presets[0]!.items;
    expect(items.filter((i) => !i.visible).map((i) => i.id)).toEqual(["settings"]);
  });

  it("clamps numbers and enums", () => {
    const prefs = normalizeSidebarPrefs({
      density: "tiny",
      recentsLimit: 400,
      showCounts: "yes",
      collapsedByDefault: ["private", "bogus", "private"],
    });
    expect(prefs.density).toBe("comfortable");
    expect(prefs.recentsLimit).toBe(10);
    expect(prefs.showCounts).toBe(false);
    expect(prefs.collapsedByDefault).toEqual(["private"]);
    expect(normalizeSidebarPrefs({ recentsLimit: -2 }).recentsLimit).toBe(1);
  });

  it("keeps the default preset first and points a dangling active id at it", () => {
    const prefs = normalizeSidebarPrefs({
      presets: [
        { id: "work", name: "Work", items: [] },
        { id: DEFAULT_PRESET_ID, name: "Mine", items: [] },
      ],
      activePresetId: "gone",
    });
    expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, "work"]);
    expect(prefs.presets[0]!.name).toBe("Mine");
    expect(prefs.activePresetId).toBe(DEFAULT_PRESET_ID);
  });

  it("adds a default preset when it is missing, drops duplicates and caps the count", () => {
    const presets = Array.from({ length: 10 }, (_, i) => ({ id: `p${i % 8}`, name: `P${i}` }));
    const prefs = normalizeSidebarPrefs({ presets });
    expect(prefs.presets[0]!.id).toBe(DEFAULT_PRESET_ID);
    expect(prefs.presets.length).toBe(MAX_PRESETS);
    expect(new Set(prefs.presets.map((p) => p.id)).size).toBe(prefs.presets.length);
  });

  it("rejects unsafe preset ids and long names", () => {
    const prefs = normalizeSidebarPrefs({
      presets: [
        { id: "../x", name: "Bad" },
        { id: "ok", name: "x".repeat(100) },
      ],
    });
    expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, "ok"]);
    expect(prefs.presets[1]!.name.length).toBe(40);
  });

  it("dedupes and bounds id lists", () => {
    const ids = Array.from({ length: 300 }, (_, i) => `t${i}`);
    const prefs = normalizeSidebarPrefs({
      hiddenTeamspaces: ["a", "a", 4, "b"],
      teamspaceOrder: ids,
    });
    expect(prefs.hiddenTeamspaces).toEqual(["a", "b"]);
    expect(prefs.teamspaceOrder.length).toBe(200);
  });
});

describe("normalizeItems", () => {
  it("keeps the stored order and visibility, dropping unknown and repeated ids", () => {
    const items = normalizeItems([
      { id: "private", visible: false },
      { id: "nope", visible: true },
      { id: "search", visible: true },
      { id: "private", visible: true },
    ]);
    const ids = items.map((i) => i.id);
    expect(items[0]).toEqual({ id: "private", visible: false });
    expect(ids.indexOf("private")).toBeLessThan(ids.indexOf("search"));
    expect(items.find((i) => i.id === "search")!.visible).toBe(true);
    expect(items.map((i) => i.id).sort()).toEqual([...SIDEBAR_ITEM_IDS].sort());
  });

  it("slots items missing from an older save in after their default neighbour", () => {
    const stored = SIDEBAR_ITEM_IDS.filter((id) => id !== "calendar").map((id) => ({
      id,
      visible: true,
    }));
    const ids = normalizeItems(stored).map((i) => i.id);
    expect(ids.indexOf("calendar")).toBe(ids.indexOf("chat") + 1);
  });

  it("puts a missing first item at the top", () => {
    const stored = SIDEBAR_ITEM_IDS.filter((id) => id !== "search").map((id) => ({ id }));
    expect(normalizeItems(stored)[0]!.id).toBe("search");
  });
});

describe("merging", () => {
  it("merges a patch and re-normalises it", () => {
    const base = defaultSidebarPrefs();
    const next = mergeSidebarPrefs(base, { density: "compact", recentsLimit: 99 });
    expect(next.density).toBe("compact");
    expect(next.recentsLimit).toBe(10);
    expect(next.presets).toEqual(base.presets);
  });

  it("prefers the newer copy", () => {
    const old = { ...defaultSidebarPrefs(), updatedAt: 5 };
    const fresh = { ...defaultSidebarPrefs(), density: "compact" as const, updatedAt: 9 };
    expect(newerPrefs(old, fresh)).toBe(fresh);
    expect(newerPrefs(fresh, old)).toBe(fresh);
  });

  it("lists the visible items of the active preset in order", () => {
    const prefs = normalizeSidebarPrefs({
      presets: [
        { id: DEFAULT_PRESET_ID, items: [] },
        { id: "focus", items: [{ id: "private" }, { id: "search", visible: true }] },
      ],
      activePresetId: "focus",
    });
    const visible = visibleItems(prefs);
    expect(visible[0]).toBe("private");
    expect(visible.indexOf("private")).toBeLessThan(visible.indexOf("search"));
    expect(visible).not.toContain("settings");
  });
});

describe("tab row", () => {
  const tabsOf = (prefs: ReturnType<typeof normalizeSidebarPrefs>) =>
    itemsIn(
      prefs.presets[0]!.items.map((i) => i.id),
      "tab",
    );

  it("puts Home, Chat, Calendar and Inbox in the tabs, and no Bases anywhere", () => {
    expect(tabsOf(defaultSidebarPrefs())).toEqual(["search", "home", "chat", "calendar", "inbox"]);
    expect(Object.keys(SIDEBAR_ITEMS)).not.toContain("bases");
    expect(itemsIn(SIDEBAR_ITEM_IDS, "bottom")).toEqual([
      "updates",
      "templates",
      "trash",
      "settings",
    ]);
  });

  it("drops Bases from an older save and puts its tabs back in the default order once", () => {
    const old = normalizeSidebarPrefs({
      presets: [
        {
          id: DEFAULT_PRESET_ID,
          items: ["inbox", "private", "bases", "calendar", "home", "search", "recents"].map(
            (id) => ({
              id,
              visible: id !== "calendar",
            }),
          ),
        },
      ],
    });
    const ids = old.presets[0]!.items.map((i) => i.id);
    expect(ids).not.toContain("bases");
    expect(tabsOf(old)).toEqual(["search", "home", "chat", "calendar", "inbox"]);
    // Non-tab items keep their places, and visibility travels with each item.
    expect(ids.indexOf("private")).toBeLessThan(ids.indexOf("recents"));
    expect(old.presets[0]!.items.find((i) => i.id === "calendar")!.visible).toBe(false);
    expect(old.layout).toBe(2);
  });

  it("makes Agents a section of its own, after Favourites in older saves", () => {
    const old = normalizeSidebarPrefs({
      layout: 2,
      presets: [
        {
          id: DEFAULT_PRESET_ID,
          items: ["recents", "favorites", "teamspaces", "private"].map((id) => ({ id })),
        },
      ],
    });
    const sections = itemsIn(
      old.presets[0]!.items.map((i) => i.id),
      "section",
    );
    expect(sections.slice(0, 4)).toEqual(["recents", "favorites", "agents", "teamspaces"]);
    expect(old.presets[0]!.items.find((i) => i.id === "agents")!.visible).toBe(true);
    expect(normalizeSidebarPrefs({ collapsedByDefault: ["agents"] }).collapsedByDefault).toEqual([
      "agents",
    ]);
  });

  it("keeps an order chosen after the tab row arrived", () => {
    const mine = normalizeSidebarPrefs({
      layout: 2,
      presets: [
        {
          id: DEFAULT_PRESET_ID,
          items: ["inbox", "home", "chat", "calendar", "search"].map((id) => ({ id })),
        },
      ],
    });
    expect(tabsOf(mine)).toEqual(["inbox", "home", "chat", "calendar", "search"]);
  });
});

describe("teamspace order", () => {
  const spaces = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];

  it("applies the personal order and keeps unplaced teamspaces in shared order", () => {
    expect(orderTeamspaces(spaces, ["c", "a"]).map((t) => t.id)).toEqual(["c", "a", "b", "d"]);
    expect(orderTeamspaces(spaces, []).map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
    expect(orderTeamspaces(spaces, ["zz", "d"]).map((t) => t.id)).toEqual(["d", "a", "b", "c"]);
  });

  it("moves an id to a position", () => {
    expect(moveId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });
});
