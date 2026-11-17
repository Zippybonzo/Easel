/**
 * What the sidebar can show, in its default order. `place` says where each sits: in the row of
 * icon tabs at the top (`tab`), in the scrolling list of sections, or with the quieter rows
 * at the foot of the list (`bottom`). A person can hide any of them and reorder them within
 * their place in Settings > Sidebar.
 */
export const SIDEBAR_ITEMS = {
  search: { label: "Search", kind: "nav", place: "tab" },
  home: { label: "Home", kind: "nav", place: "tab" },
  chat: { label: "Chat", kind: "nav", place: "tab" },
  calendar: { label: "Calendar", kind: "nav", place: "tab" },
  inbox: { label: "Inbox", kind: "nav", place: "tab" },
  recents: { label: "Recents", kind: "section", place: "section" },
  favorites: { label: "Favourites", kind: "section", place: "section" },
  agents: { label: "Agents", kind: "section", place: "section" },
  teamspaces: { label: "Teamspaces", kind: "section", place: "section" },
  shared: { label: "Shared", kind: "section", place: "section" },
  private: { label: "Private", kind: "section", place: "section" },
  updates: { label: "Updates", kind: "nav", place: "bottom" },
  templates: { label: "Templates", kind: "nav", place: "bottom" },
  trash: { label: "Trash", kind: "nav", place: "bottom" },
  settings: { label: "Settings", kind: "nav", place: "bottom" },
} as const;

export type SidebarPlace = "tab" | "section" | "bottom";

export type SidebarItemId = keyof typeof SIDEBAR_ITEMS;
export type SidebarSectionId =
  | "recents"
  | "favorites"
  | "agents"
  | "teamspaces"
  | "shared"
  | "private";

export const SIDEBAR_ITEM_IDS = Object.keys(SIDEBAR_ITEMS) as SidebarItemId[];
export const SIDEBAR_SECTION_IDS: SidebarSectionId[] = [
  "recents",
  "favorites",
  "agents",
  "teamspaces",
  "shared",
  "private",
];

const HIDDEN_BY_DEFAULT = new Set<SidebarItemId>(["settings"]);

export type SidebarItem = { id: SidebarItemId; visible: boolean };

export type SidebarPreset = {
  id: string;
  name: string;
  icon: string | null;
  items: SidebarItem[];
};

export type SidebarDensity = "comfortable" | "compact";

export type SidebarPrefs = {
  /** Which arrangement the items were saved under (see `LAYOUT`). */
  layout: number;
  presets: SidebarPreset[];
  activePresetId: string;
  density: SidebarDensity;
  showCounts: boolean;
  peekOnHover: boolean;
  indentGuides: boolean;
  recentsLimit: number;
  collapsedByDefault: SidebarSectionId[];
  hiddenTeamspaces: string[];
  teamspaceOrder: string[];
  updatedAt: number;
};

export const DEFAULT_PRESET_ID = "home";
/**
 * The arrangement the sidebar is drawn in. 2 is the row of tabs at the top: saves from before
 * it had the top-row items in an order picked for a list, so they are put back in the default
 * order once (Home, Chat, Calendar, Inbox), keeping whatever else was moved where it was.
 */
export const LAYOUT = 2;
export const MAX_PRESETS = 6;
export const RECENTS_LIMITS = [3, 5, 8, 10] as const;
export const MAX_RECENTS = 10;
const NAME_MAX = 40;
const ID_LIST_MAX = 200;

export const defaultItems = (): SidebarItem[] =>
  SIDEBAR_ITEM_IDS.map((id) => ({ id, visible: !HIDDEN_BY_DEFAULT.has(id) }));

export const defaultPreset = (): SidebarPreset => ({
  id: DEFAULT_PRESET_ID,
  name: "Home",
  icon: "home",
  items: defaultItems(),
});

export const defaultSidebarPrefs = (): SidebarPrefs => ({
  layout: LAYOUT,
  presets: [defaultPreset()],
  activePresetId: DEFAULT_PRESET_ID,
  density: "comfortable",
  showCounts: false,
  peekOnHover: true,
  indentGuides: false,
  recentsLimit: 5,
  collapsedByDefault: [],
  hiddenTeamspaces: [],
  teamspaceOrder: [],
  updatedAt: 0,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isItemId = (value: unknown): value is SidebarItemId =>
  typeof value === "string" && Object.hasOwn(SIDEBAR_ITEMS, value);

const isSectionId = (value: unknown): value is SidebarSectionId =>
  typeof value === "string" && (SIDEBAR_SECTION_IDS as string[]).includes(value);

const idList = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === "string" && v.length <= 64))].slice(
        0,
        ID_LIST_MAX,
      )
    : [];

/**
 * Keeps the stored order, drops unknown or repeated ids, and slots items added in a later
 * release in after the item that precedes them in the default order.
 */
export function normalizeItems(value: unknown): SidebarItem[] {
  const seen = new Set<SidebarItemId>();
  const items: SidebarItem[] = [];
  if (Array.isArray(value)) {
    for (const raw of value) {
      const id = isRecord(raw) ? raw.id : raw;
      if (!isItemId(id) || seen.has(id)) continue;
      seen.add(id);
      const visible = isRecord(raw) && typeof raw.visible === "boolean" ? raw.visible : true;
      items.push({ id, visible });
    }
  }
  SIDEBAR_ITEM_IDS.forEach((id, index) => {
    if (seen.has(id)) return;
    const before = SIDEBAR_ITEM_IDS.slice(0, index).reverse();
    const anchor = before.find((prev) => seen.has(prev));
    const at = anchor ? items.findIndex((item) => item.id === anchor) + 1 : 0;
    items.splice(at, 0, { id, visible: !HIDDEN_BY_DEFAULT.has(id) });
    seen.add(id);
  });
  return items;
}

/** The top-row items back in their default order, in the slots they already hold. */
export function reorderTabs(items: SidebarItem[]): SidebarItem[] {
  const isTab = (item: SidebarItem) => SIDEBAR_ITEMS[item.id].place === "tab";
  const tabs = items
    .filter(isTab)
    .sort((a, b) => SIDEBAR_ITEM_IDS.indexOf(a.id) - SIDEBAR_ITEM_IDS.indexOf(b.id));
  let next = 0;
  return items.map((item) => (isTab(item) ? tabs[next++]! : item));
}

const cleanName = (value: unknown, fallback: string) => {
  const name = typeof value === "string" ? value.trim().slice(0, NAME_MAX) : "";
  return name || fallback;
};

function normalizePresets(value: unknown, older: boolean): SidebarPreset[] {
  const presets: SidebarPreset[] = [];
  const ids = new Set<string>();
  if (Array.isArray(value)) {
    for (const raw of value) {
      if (!isRecord(raw) || presets.length >= MAX_PRESETS) continue;
      const id = typeof raw.id === "string" && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : null;
      if (!id || ids.has(id)) continue;
      ids.add(id);
      presets.push({
        id,
        name: cleanName(raw.name, id === DEFAULT_PRESET_ID ? "Home" : "Untitled"),
        icon: typeof raw.icon === "string" && raw.icon.length <= 64 ? raw.icon : null,
        items: older ? reorderTabs(normalizeItems(raw.items)) : normalizeItems(raw.items),
      });
    }
  }
  const home = presets.findIndex((p) => p.id === DEFAULT_PRESET_ID);
  if (home === -1) {
    presets.unshift(defaultPreset());
    if (presets.length > MAX_PRESETS) presets.length = MAX_PRESETS;
  } else if (home > 0) presets.unshift(...presets.splice(home, 1));
  return presets;
}

export function normalizeSidebarPrefs(value: unknown): SidebarPrefs {
  const base = defaultSidebarPrefs();
  if (!isRecord(value)) return base;
  const presets = normalizePresets(value.presets, value.layout !== LAYOUT);
  const activePresetId =
    typeof value.activePresetId === "string" && presets.some((p) => p.id === value.activePresetId)
      ? value.activePresetId
      : DEFAULT_PRESET_ID;
  const limit = Number(value.recentsLimit);
  return {
    layout: LAYOUT,
    presets,
    activePresetId,
    density: value.density === "compact" ? "compact" : "comfortable",
    showCounts: typeof value.showCounts === "boolean" ? value.showCounts : base.showCounts,
    peekOnHover: typeof value.peekOnHover === "boolean" ? value.peekOnHover : base.peekOnHover,
    indentGuides: typeof value.indentGuides === "boolean" ? value.indentGuides : base.indentGuides,
    recentsLimit: Number.isFinite(limit)
      ? Math.min(MAX_RECENTS, Math.max(1, Math.round(limit)))
      : base.recentsLimit,
    collapsedByDefault: Array.isArray(value.collapsedByDefault)
      ? [...new Set(value.collapsedByDefault.filter(isSectionId))]
      : [],
    hiddenTeamspaces: idList(value.hiddenTeamspaces),
    teamspaceOrder: idList(value.teamspaceOrder),
    updatedAt:
      typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
  };
}

export function mergeSidebarPrefs(base: SidebarPrefs, patch: Partial<SidebarPrefs>): SidebarPrefs {
  return normalizeSidebarPrefs({ ...base, ...patch });
}

/** The newer of two stored copies (server and this browser's cache) wins. */
export const newerPrefs = (a: SidebarPrefs, b: SidebarPrefs): SidebarPrefs =>
  b.updatedAt > a.updatedAt ? b : a;

export const activePreset = (prefs: SidebarPrefs): SidebarPreset =>
  prefs.presets.find((p) => p.id === prefs.activePresetId) ?? prefs.presets[0]!;

export const visibleItems = (prefs: SidebarPrefs): SidebarItemId[] =>
  activePreset(prefs)
    .items.filter((item) => item.visible)
    .map((item) => item.id);

/** The visible items that sit in one place, in the person's order. */
export const itemsIn = (ids: SidebarItemId[], place: SidebarPlace): SidebarItemId[] =>
  ids.filter((id) => SIDEBAR_ITEMS[id].place === place);

/** Applies the user's own teamspace order; teamspaces they never placed keep the shared order. */
export function orderTeamspaces<T extends { id: string }>(teamspaces: T[], order: string[]): T[] {
  if (!order.length) return teamspaces;
  const rank = new Map(order.map((id, i) => [id, i]));
  return teamspaces
    .map((ts, i) => ({ ts, i }))
    .sort((a, b) => {
      const ra = rank.get(a.ts.id);
      const rb = rank.get(b.ts.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.i - b.i;
    })
    .map(({ ts }) => ts);
}

export function moveId(ids: string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return ids;
  const next = ids.slice();
  next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
  return next;
}

export function newPresetId(existing: SidebarPreset[]): string {
  for (let n = 1; ; n++) {
    const id = `preset-${n}`;
    if (!existing.some((p) => p.id === id)) return id;
  }
}
