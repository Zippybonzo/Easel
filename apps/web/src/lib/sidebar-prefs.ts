/**
 * A sidebar layout is a list of items in the order they are drawn: shortcuts (a row that goes
 * somewhere or makes something) and sections (a collapsible group of pages). The built-in items
 * are below, in their default order; a layout can also hold a shortcut to any page
 * (`page:<id>`), a shortcut that adds a new row to a database (`row:<databaseId>`), a section
 * for one teamspace (`teamspace:<id>`) and a section of the person's own (`section:<id>`, see
 * `customSections`). Built-ins are always in the
 * list, shown or hidden; added pages and teamspaces are there only while added. Layouts are
 * picked from the tabs along the top of the sidebar, and edited in place ("Edit layout").
 */
export const SIDEBAR_ITEMS = {
  search: { label: "Search", kind: "nav" },
  home: { label: "Home", kind: "nav" },
  chat: { label: "Chat", kind: "nav" },
  calendar: { label: "Calendar", kind: "nav" },
  mail: { label: "Mail", kind: "nav" },
  messages: { label: "Easel Chat", kind: "nav" },
  inbox: { label: "Inbox", kind: "nav" },
  "new-page": { label: "New page", kind: "nav" },
  "new-chat": { label: "New chat", kind: "nav" },
  "new-database": { label: "New database", kind: "nav" },
  recents: { label: "Recents", kind: "section" },
  favorites: { label: "Favourites", kind: "section" },
  agents: { label: "Agents", kind: "section" },
  channels: { label: "Channels", kind: "section" },
  "direct-messages": { label: "Direct messages", kind: "section" },
  teamspaces: { label: "Teamspaces", kind: "section" },
  shared: { label: "Shared", kind: "section" },
  private: { label: "Private", kind: "section" },
  updates: { label: "Updates", kind: "nav" },
  templates: { label: "Templates", kind: "nav" },
  trash: { label: "Trash", kind: "nav" },
  settings: { label: "Settings", kind: "nav" },
} as const;

export type SidebarBuiltInId = keyof typeof SIDEBAR_ITEMS;
export type SidebarItemId =
  | SidebarBuiltInId
  | `page:${string}`
  | `row:${string}`
  | `teamspace:${string}`
  | `section:${string}`;
export type SidebarSectionId =
  | "recents"
  | "favorites"
  | "agents"
  | "channels"
  | "direct-messages"
  | "teamspaces"
  | "shared"
  | "private";

export const SIDEBAR_ITEM_IDS = Object.keys(SIDEBAR_ITEMS) as SidebarBuiltInId[];
export const SIDEBAR_SECTION_IDS: SidebarSectionId[] = [
  "recents",
  "favorites",
  "agents",
  "channels",
  "direct-messages",
  "teamspaces",
  "shared",
  "private",
];

const HIDDEN_BY_DEFAULT = new Set<SidebarBuiltInId>([
  // The Home tab goes home, so a row saying the same thing is only there if someone adds it.
  "home",
  // Easel Chat's rooms live in the Chat layout; Home keeps just the way in.
  "channels",
  "direct-messages",
  "settings",
  "new-page",
  "new-chat",
  "new-database",
]);
/** The quieter rows that sit at the foot of the sidebar. */
export const FOOT_IDS: SidebarBuiltInId[] = ["updates", "templates", "trash", "settings"];
/** What the tab row once held (layout 2), in the order it showed them. */
const TOP_IDS: SidebarBuiltInId[] = ["search", "home", "chat", "calendar", "inbox"];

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
  /** Keep the floating look (inset, rounded, shadowed) when the sidebar is pinned open too. */
  floating: boolean;
  indentGuides: boolean;
  recentsLimit: number;
  collapsedByDefault: SidebarSectionId[];
  hiddenTeamspaces: string[];
  teamspaceOrder: string[];
  /**
   * Where a fresh load of the workspace opens: "home", "last" (the page you were last on), one of
   * the screens (`START_SCREENS`), or `page:<id>`. Kept with the layout because both belong to
   * one person in one workspace.
   */
  startPage: string;
  /**
   * Which of the foot rows (`FOOT_IDS`) live in the "⋯" menu at the bottom instead of as rows
   * in the sidebar. A row a layout hides stays hidden either way.
   */
  footMenu: SidebarBuiltInId[];
  /**
   * Sections of the person's own ("Launch", "Clients"), shared by every layout; a layout shows
   * one when it holds `section:<id>`. They hold conversations and page shortcuts.
   */
  customSections: CustomSection[];
  /**
   * What the person put where, by section (`section:<id>`, `teamspace:<id>`, `favorites`,
   * `channels`, `direct-messages`), in order: conversations (`chat:<roomId>`) and, in a
   * custom section, pages (`page:<id>`). A conversation lives in one place: put somewhere,
   * it leaves its usual section (see `placedSection`).
   */
  placements: Record<string, PlacedEntry[]>;
  updatedAt: number;
};

export type CustomSection = { id: string; name: string };
export type PlacedEntry = `chat:${string}` | `page:${string}`;
/** Sections a conversation can be put in, besides custom sections and teamspaces. */
export const PLACE_BUILT_INS = ["favorites", "channels", "direct-messages"] as const;
export const MAX_CUSTOM_SECTIONS = 20;
const MAX_PLACED = 300;
const MAX_PER_SECTION = 100;

export const START_SCREENS = ["chat", "calendar", "inbox", "updates", "templates"] as const;
const START_PAGE = /^page:[0-9A-HJKMNP-TV-Z]{26}$/;

/** A start page this version knows how to open; anything else falls back to Home. */
export const validStartPage = (value: unknown): string =>
  typeof value === "string" &&
  (value === "last" ||
    (START_SCREENS as readonly string[]).includes(value) ||
    START_PAGE.test(value))
    ? value
    : "home";

export const DEFAULT_PRESET_ID = "home";
/** The layout Easel Chat brings: its rooms, and the sidebar switches to it on chat screens. */
export const CHAT_PRESET_ID = "chat";
export const CHAT_ITEMS: SidebarBuiltInId[] = [
  "search",
  "messages",
  "inbox",
  "channels",
  "direct-messages",
];
/**
 * How saved layouts are arranged. Older saves are brought forward once, keeping whatever the
 * person moved: before 2, the top items (Search, Home, Chat, Calendar, Inbox) go back in their
 * default order; before 3, Updates, Templates, Trash and Settings move to the foot; before 4,
 * the Chat layout is added (if there is room for it); before 5, the Home row is put away, as the
 * Home tab does its job.
 */
export const LAYOUT = 5;
export const MAX_PRESETS = 6;
/** Pages and teamspaces one layout can hold besides the built-ins. */
export const MAX_ADDED = 30;
export const RECENTS_LIMITS = [3, 5, 8, 10] as const;
export const MAX_RECENTS = 10;
const NAME_MAX = 40;
const ID_LIST_MAX = 200;
const ADDED_ID = /^(page|row|teamspace|section):[0-9A-HJKMNP-TV-Z]{26}$/;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const PLACED_ENTRY = /^(chat|page):[0-9A-HJKMNP-TV-Z]{26}$/;

export const defaultItems = (): SidebarItem[] =>
  SIDEBAR_ITEM_IDS.map((id) => ({ id, visible: !HIDDEN_BY_DEFAULT.has(id) }));

export const defaultPreset = (): SidebarPreset => ({
  id: DEFAULT_PRESET_ID,
  name: "Home",
  icon: "home",
  items: defaultItems(),
});

/** Easel Chat's layout: the way in, Inbox, then channels and conversations. */
export const chatPreset = (): SidebarPreset => {
  const rest = defaultItems()
    .filter((item) => !CHAT_ITEMS.includes(item.id as SidebarBuiltInId))
    .map((item) => ({ ...item, visible: false }));
  return {
    id: CHAT_PRESET_ID,
    name: "Chat",
    icon: "chat",
    items: [...CHAT_ITEMS.map((id) => ({ id, visible: true })), ...rest],
  };
};

export const defaultSidebarPrefs = (): SidebarPrefs => ({
  layout: LAYOUT,
  presets: [defaultPreset(), chatPreset()],
  activePresetId: DEFAULT_PRESET_ID,
  density: "comfortable",
  showCounts: false,
  peekOnHover: true,
  floating: false,
  indentGuides: false,
  recentsLimit: 5,
  collapsedByDefault: [],
  hiddenTeamspaces: [],
  teamspaceOrder: [],
  startPage: "home",
  footMenu: [...FOOT_IDS],
  customSections: [],
  placements: {},
  updatedAt: 0,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export const isBuiltIn = (value: unknown): value is SidebarBuiltInId =>
  typeof value === "string" && Object.hasOwn(SIDEBAR_ITEMS, value);

const isAdded = (value: unknown): value is Exclude<SidebarItemId, SidebarBuiltInId> =>
  typeof value === "string" && ADDED_ID.test(value);

const isSectionId = (value: unknown): value is SidebarSectionId =>
  typeof value === "string" && (SIDEBAR_SECTION_IDS as string[]).includes(value);

/** A shortcut (a row) or a section (a group of pages). */
export const itemKind = (id: SidebarItemId): "nav" | "section" =>
  isBuiltIn(id)
    ? SIDEBAR_ITEMS[id].kind
    : id.startsWith("teamspace:") || id.startsWith("section:")
      ? "section"
      : "nav";

/** The page, database or teamspace an added item points at. */
export const addedTarget = (id: SidebarItemId): string | null =>
  isBuiltIn(id) ? null : id.slice(id.indexOf(":") + 1);

const idList = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === "string" && v.length <= 64))].slice(
        0,
        ID_LIST_MAX,
      )
    : [];

/**
 * Keeps the stored order, drops unknown or repeated ids (and added pages or teamspaces that were
 * removed), and slots built-ins added in a later release in after the item that precedes them in
 * the default order.
 */
export function normalizeItems(
  value: unknown,
  /** The custom sections that exist; a `section:<id>` for any other is dropped. */
  sections?: ReadonlySet<string>,
): SidebarItem[] {
  const seen = new Set<SidebarItemId>();
  const items: SidebarItem[] = [];
  let added = 0;
  if (Array.isArray(value)) {
    for (const raw of value) {
      const id = isRecord(raw) ? raw.id : raw;
      if (seen.has(id as SidebarItemId)) continue;
      const visible = isRecord(raw) && typeof raw.visible === "boolean" ? raw.visible : true;
      if (isBuiltIn(id)) {
        seen.add(id);
        items.push({ id, visible });
      } else if (
        isAdded(id) &&
        visible &&
        added < MAX_ADDED &&
        (!id.startsWith("section:") || !!sections?.has(id.slice(8)))
      ) {
        seen.add(id);
        added++;
        items.push({ id, visible: true });
      }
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

/** The old tab row's items back in their default order, in the slots they already hold. */
export function reorderTabs(items: SidebarItem[]): SidebarItem[] {
  const isTop = (item: SidebarItem) => (TOP_IDS as string[]).includes(item.id);
  const tabs = items
    .filter(isTop)
    .sort(
      (a, b) =>
        TOP_IDS.indexOf(a.id as SidebarBuiltInId) - TOP_IDS.indexOf(b.id as SidebarBuiltInId),
    );
  let next = 0;
  return items.map((item) => (isTop(item) ? tabs[next++]! : item));
}

/** Updates, Templates, Trash and Settings moved to the foot, in the order they had. */
export function footLast(items: SidebarItem[]): SidebarItem[] {
  const foot = (item: SidebarItem) => (FOOT_IDS as string[]).includes(item.id);
  return [...items.filter((item) => !foot(item)), ...items.filter(foot)];
}

/**
 * Adds an item to a layout where Notion would: a shortcut joins the shortcuts at the top (after
 * the last one before the first section), a section goes after the last section. A built-in is
 * shown in its new place; a page or teamspace is added once.
 */
export function addItem(items: SidebarItem[], id: SidebarItemId): SidebarItem[] {
  const rest = items.filter((item) => item.id !== id);
  const shown = rest.filter((item) => item.visible);
  const firstSection = shown.findIndex((item) => itemKind(item.id) === "section");
  let after: SidebarItem | undefined;
  if (itemKind(id) === "nav")
    after = (firstSection === -1 ? shown : shown.slice(0, firstSection)).at(-1);
  else
    after =
      [...shown].reverse().find((item) => itemKind(item.id) === "section") ??
      shown.filter((item) => !(FOOT_IDS as string[]).includes(item.id)).at(-1);
  const at = after ? rest.indexOf(after) + 1 : 0;
  return [...rest.slice(0, at), { id, visible: true }, ...rest.slice(at)];
}

/** Takes an item out of a layout: a built-in is hidden, an added page or teamspace removed. */
export function removeItem(items: SidebarItem[], id: SidebarItemId): SidebarItem[] {
  return isBuiltIn(id)
    ? items.map((item) => (item.id === id ? { ...item, visible: false } : item))
    : items.filter((item) => item.id !== id);
}

/** Moves one item to where another is (dragging in the sidebar while editing). */
export function moveItem(
  items: SidebarItem[],
  id: SidebarItemId,
  to: SidebarItemId,
): SidebarItem[] {
  const from = items.findIndex((item) => item.id === id);
  const target = items.findIndex((item) => item.id === to);
  if (from === -1 || target === -1 || from === target) return items;
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved!);
  return next;
}

const cleanName = (value: unknown, fallback: string) => {
  const name = typeof value === "string" ? value.trim().slice(0, NAME_MAX) : "";
  return name || fallback;
};

function normalizePresets(
  value: unknown,
  layout: number,
  sections: ReadonlySet<string>,
): SidebarPreset[] {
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
        items: bringForward(normalizeItems(raw.items, sections), layout),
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

function bringForward(items: SidebarItem[], layout: number): SidebarItem[] {
  let next = items;
  if (layout < 2) next = reorderTabs(next);
  if (layout < 3) next = footLast(next);
  if (layout < 5) next = next.map((i) => (i.id === "home" ? { ...i, visible: false } : i));
  return next;
}

export function normalizeSidebarPrefs(value: unknown): SidebarPrefs {
  const base = defaultSidebarPrefs();
  if (!isRecord(value)) return base;
  const savedLayout = typeof value.layout === "number" ? value.layout : 1;
  const customSections = normalizeCustomSections(value.customSections);
  const sectionIds = new Set(customSections.map((s) => s.id));
  const presets = normalizePresets(value.presets, savedLayout, sectionIds);
  // Saved before Easel Chat: its layout joins the tabs once (a later delete sticks).
  if (
    savedLayout < 4 &&
    presets.length < MAX_PRESETS &&
    !presets.some((p) => p.id === CHAT_PRESET_ID)
  )
    presets.push(chatPreset());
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
    floating: typeof value.floating === "boolean" ? value.floating : base.floating,
    indentGuides: typeof value.indentGuides === "boolean" ? value.indentGuides : base.indentGuides,
    recentsLimit: Number.isFinite(limit)
      ? Math.min(MAX_RECENTS, Math.max(1, Math.round(limit)))
      : base.recentsLimit,
    collapsedByDefault: Array.isArray(value.collapsedByDefault)
      ? [...new Set(value.collapsedByDefault.filter(isSectionId))]
      : [],
    hiddenTeamspaces: idList(value.hiddenTeamspaces),
    teamspaceOrder: idList(value.teamspaceOrder),
    startPage: validStartPage(value.startPage),
    footMenu: Array.isArray(value.footMenu)
      ? FOOT_IDS.filter((id) => (value.footMenu as unknown[]).includes(id))
      : base.footMenu,
    customSections,
    placements: normalizePlacements(value.placements, sectionIds),
    updatedAt:
      typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
  };
}

function normalizeCustomSections(value: unknown): CustomSection[] {
  const out: CustomSection[] = [];
  if (!Array.isArray(value)) return out;
  for (const raw of value) {
    if (!isRecord(raw) || out.length >= MAX_CUSTOM_SECTIONS) continue;
    const id = typeof raw.id === "string" && ULID.test(raw.id) ? raw.id : null;
    if (!id || out.some((s) => s.id === id)) continue;
    out.push({ id, name: cleanName(raw.name, "Untitled section") });
  }
  return out;
}

/** A section a conversation or page can be put in. */
export function isPlaceTarget(key: unknown, sections: ReadonlySet<string>): key is string {
  if (typeof key !== "string") return false;
  if ((PLACE_BUILT_INS as readonly string[]).includes(key)) return true;
  if (key.startsWith("teamspace:")) return ULID.test(key.slice(10));
  if (key.startsWith("section:")) return sections.has(key.slice(8));
  return false;
}

/**
 * Keeps sections that exist, entries that are well formed, a conversation in one place only
 * (the first wins), pages only in custom sections, and everything within a size budget.
 */
function normalizePlacements(
  value: unknown,
  sections: ReadonlySet<string>,
): Record<string, PlacedEntry[]> {
  const out: Record<string, PlacedEntry[]> = {};
  if (!isRecord(value)) return out;
  const seen = new Set<string>();
  let total = 0;
  for (const [key, raw] of Object.entries(value)) {
    if (!isPlaceTarget(key, sections) || !Array.isArray(raw)) continue;
    const list: PlacedEntry[] = [];
    for (const entry of raw) {
      if (typeof entry !== "string" || !PLACED_ENTRY.test(entry)) continue;
      if (entry.startsWith("page:") && !key.startsWith("section:")) continue;
      const unique = entry.startsWith("chat:") ? entry : `${key}|${entry}`;
      if (seen.has(unique) || total >= MAX_PLACED || list.length >= MAX_PER_SECTION) continue;
      seen.add(unique);
      list.push(entry as PlacedEntry);
      total++;
    }
    if (list.length) out[key] = list;
  }
  return out;
}

/** Where a conversation or page was put, if anywhere. */
export function placedSection(prefs: Pick<SidebarPrefs, "placements">, entry: PlacedEntry) {
  for (const [key, list] of Object.entries(prefs.placements)) if (list.includes(entry)) return key;
  return null;
}

/**
 * Puts an entry in a section (`to`), before another entry there or at the end; `to = null`
 * sends a conversation back to its usual section. A conversation leaves wherever it was; a page
 * only leaves the section it is moved out of (`from`).
 */
export function placeEntry(
  placements: Record<string, PlacedEntry[]>,
  entry: PlacedEntry,
  to: string | null,
  options: { before?: PlacedEntry | null; from?: string | null } = {},
): Record<string, PlacedEntry[]> {
  const next: Record<string, PlacedEntry[]> = {};
  const chat = entry.startsWith("chat:");
  for (const [key, list] of Object.entries(placements)) {
    const kept =
      chat || key === options.from || key === to ? list.filter((e) => e !== entry) : list;
    if (kept.length) next[key] = kept;
  }
  if (to) {
    const list = next[to]?.slice() ?? [];
    const at = options.before ? list.indexOf(options.before) : -1;
    list.splice(at === -1 ? list.length : at, 0, entry);
    next[to] = list;
  }
  return next;
}

/** A new custom section, added to the given layout after its last section. */
export function addCustomSection(
  prefs: SidebarPrefs,
  id: string,
  name: string,
  presetId = prefs.activePresetId,
): Pick<SidebarPrefs, "customSections" | "presets"> {
  return {
    customSections: [...prefs.customSections, { id, name: cleanName(name, "Untitled section") }],
    presets: prefs.presets.map((p) =>
      p.id === presetId ? { ...p, items: addItem(p.items, `section:${id}`) } : p,
    ),
  };
}

/** Deletes a custom section from every layout; its conversations go back to their usual places. */
export function removeCustomSection(
  prefs: SidebarPrefs,
  id: string,
): Pick<SidebarPrefs, "customSections" | "presets" | "placements"> {
  const key = `section:${id}`;
  const { [key]: _gone, ...placements } = prefs.placements;
  return {
    customSections: prefs.customSections.filter((s) => s.id !== id),
    presets: prefs.presets.map((p) => ({ ...p, items: p.items.filter((i) => i.id !== key) })),
    placements,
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
