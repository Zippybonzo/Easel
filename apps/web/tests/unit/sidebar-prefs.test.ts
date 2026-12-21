import {
  CHAT_ITEMS,
  CHAT_PRESET_ID,
  DEFAULT_PRESET_ID,
  MAX_PRESETS,
  SIDEBAR_ITEMS,
  SIDEBAR_ITEM_IDS,
  addItem,
  defaultSidebarPrefs,
  itemKind,
  mergeSidebarPrefs,
  moveId,
  moveItem,
  newerPrefs,
  normalizeItems,
  normalizeSidebarPrefs,
  orderTeamspaces,
  removeItem,
  visibleItems,
} from "@/lib/sidebar-prefs";
import { describe, expect, it } from "vitest";

describe("normalizeSidebarPrefs", () => {
  it("falls back to defaults for junk", () => {
    for (const junk of [null, undefined, 3, "x", [], { presets: "nope" }]) {
      const prefs = normalizeSidebarPrefs(junk);
      expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, CHAT_PRESET_ID]);
      expect(prefs.activePresetId).toBe(DEFAULT_PRESET_ID);
      expect(prefs.presets[0]!.items.map((i) => i.id)).toEqual(SIDEBAR_ITEM_IDS);
    }
  });

  it("hides settings and the Home row by default and shows everything else", () => {
    const items = defaultSidebarPrefs().presets[0]!.items;
    expect(items.filter((i) => !i.visible).map((i) => i.id)).toEqual([
      "home",
      "new-page",
      "new-chat",
      "new-database",
      "channels",
      "direct-messages",
      "settings",
    ]);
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
    // Saves from before Easel Chat gain its layout once, after the ones they had.
    expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, "work", CHAT_PRESET_ID]);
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
    expect(prefs.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, "ok", CHAT_PRESET_ID]);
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

describe("floating", () => {
  it("is off unless it was saved on", () => {
    expect(defaultSidebarPrefs().floating).toBe(false);
    expect(normalizeSidebarPrefs({ floating: "yes" }).floating).toBe(false);
    expect(normalizeSidebarPrefs({ floating: true }).floating).toBe(true);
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

describe("the Chat layout", () => {
  it("comes with every workspace and shows chat's rows first", () => {
    const chat = defaultSidebarPrefs().presets.find((p) => p.id === CHAT_PRESET_ID)!;
    expect(chat.icon).toBe("chat");
    const shown = chat.items.filter((i) => i.visible).map((i) => i.id);
    expect(shown).toEqual(CHAT_ITEMS);
    expect(chat.items.map((i) => i.id).sort()).toEqual([...SIDEBAR_ITEM_IDS].sort());
  });

  it("is added once to older saves, and stays deleted once the layout is current", () => {
    const older = normalizeSidebarPrefs({ layout: 3, presets: [{ id: DEFAULT_PRESET_ID }] });
    expect(older.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID, CHAT_PRESET_ID]);
    const removed = normalizeSidebarPrefs({ ...older, presets: [older.presets[0]!] });
    expect(removed.presets.map((p) => p.id)).toEqual([DEFAULT_PRESET_ID]);
  });

  it("isn't added when there's no room for another layout", () => {
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => ({
      id: i ? `p${i}` : DEFAULT_PRESET_ID,
    }));
    const prefs = normalizeSidebarPrefs({ layout: 3, presets: full });
    expect(prefs.presets.map((p) => p.id)).not.toContain(CHAT_PRESET_ID);
  });
});

describe("layouts", () => {
  const ids = (items: { id: string; visible: boolean }[]) =>
    items.filter((i) => i.visible).map((i) => i.id);
  const T = "01M7GTD51PJ8XPDYZNZ0DW5KHD";
  const P = "01M7GTD51R7T4965PY4VBMAFPG";

  it("starts with shortcuts, then sections, then the quieter rows, and no Bases", () => {
    const shown = ids(defaultSidebarPrefs().presets[0]!.items);
    expect(shown.slice(0, 6)).toEqual(["search", "chat", "calendar", "mail", "messages", "inbox"]);
    expect(shown.slice(-3)).toEqual(["updates", "templates", "trash"]);
    expect(shown).not.toContain("new-page");
    expect(Object.keys(SIDEBAR_ITEMS)).not.toContain("bases");
    expect(itemKind("agents")).toBe("section");
    expect(itemKind(`teamspace:${T}`)).toBe("section");
    expect(itemKind(`page:${P}`)).toBe("nav");
    expect(itemKind(`row:${P}`)).toBe("nav");
  });

  it("brings older saves forward once: top items in order, the quiet rows at the foot", () => {
    const old = normalizeSidebarPrefs({
      presets: [
        {
          id: DEFAULT_PRESET_ID,
          items: [
            "inbox",
            "updates",
            "private",
            "bases",
            "calendar",
            "home",
            "trash",
            "search",
          ].map((id) => ({ id, visible: id !== "calendar" })),
        },
      ],
    });
    const all = old.presets[0]!.items.map((i) => i.id);
    expect(all).not.toContain("bases");
    expect(all.indexOf("search")).toBeLessThan(all.indexOf("inbox"));
    expect(all.indexOf("private")).toBeLessThan(all.indexOf("updates"));
    expect(all.indexOf("updates")).toBeLessThan(all.indexOf("trash"));
    expect(old.presets[0]!.items.find((i) => i.id === "calendar")!.visible).toBe(false);
    expect(old.presets[0]!.items.find((i) => i.id === "home")!.visible).toBe(false);
    expect(old.layout).toBe(5);
    // A current save keeps its order as it is.
    const mine = normalizeSidebarPrefs({
      ...old,
      presets: [{ ...old.presets[0]!, items: [{ id: "trash" }, ...old.presets[0]!.items] }],
    });
    expect(mine.presets[0]!.items[0]!.id).toBe("trash");
  });

  it("keeps a Home row someone added back after it was put away", () => {
    const base = defaultSidebarPrefs();
    const items = addItem(base.presets[0]!.items, "home");
    const saved = normalizeSidebarPrefs({ ...base, presets: [{ ...base.presets[0]!, items }] });
    expect(ids(saved.presets[0]!.items)).toContain("home");
  });

  it("adds a shortcut after the other shortcuts and a section after the other sections", () => {
    const base = defaultSidebarPrefs().presets[0]!.items;
    const withPage = addItem(base, `page:${P}`);
    const shown = ids(withPage);
    expect(shown[shown.indexOf(`page:${P}`) - 1]).toBe("inbox");
    const withTs = addItem(withPage, `teamspace:${T}`);
    const after = ids(withTs);
    expect(after[after.indexOf(`teamspace:${T}`) - 1]).toBe("private");
    expect(after[after.indexOf(`teamspace:${T}`) + 1]).toBe("updates");
    // A hidden built-in is shown again where shortcuts go.
    const withNew = addItem(base, "new-page");
    expect(ids(withNew).indexOf("new-page")).toBe(ids(withNew).indexOf("inbox") + 1);
  });

  it("hides a built-in, drops an added page, and moves items by drag", () => {
    const base = addItem(defaultSidebarPrefs().presets[0]!.items, `page:${P}`);
    expect(ids(removeItem(base, "home"))).not.toContain("home");
    expect(removeItem(base, "home").some((i) => i.id === "home")).toBe(true);
    expect(removeItem(base, `page:${P}`).some((i) => i.id === `page:${P}`)).toBe(false);
    const moved = moveItem(base, "trash", "search");
    expect(moved[0]!.id).toBe("trash");
  });

  it("keeps added pages and teamspaces through a save, and drops bad or removed ones", () => {
    const prefs = normalizeSidebarPrefs({
      layout: 3,
      presets: [
        {
          id: DEFAULT_PRESET_ID,
          items: [
            { id: `page:${P}`, visible: true },
            { id: `teamspace:${T}`, visible: true },
            { id: "page:not-an-id", visible: true },
            { id: `page:${T}`, visible: false },
            { id: `row:${P}`, visible: true },
            { id: "row:nope", visible: true },
          ],
        },
      ],
    });
    const all = prefs.presets[0]!.items.map((i) => i.id);
    expect(all).toContain(`page:${P}`);
    expect(all).toContain(`teamspace:${T}`);
    expect(all).not.toContain("page:not-an-id");
    expect(all).not.toContain(`page:${T}`);
    expect(all).toContain(`row:${P}`);
    expect(all).not.toContain("row:nope");
  });

  it("adds a new-row shortcut with the other shortcuts, at the top", () => {
    const next = addItem(defaultSidebarPrefs().presets[0]!.items, `row:${P}`);
    const shown = next.filter((i) => i.visible).map((i) => i.id);
    expect(shown[shown.indexOf(`row:${P}`) - 1]).toBe("inbox");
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
