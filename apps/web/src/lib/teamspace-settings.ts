export const TEAMSPACE_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;
export type TeamspaceColor = (typeof TEAMSPACE_COLORS)[number];

export const TEAMSPACE_SORTS = ["manual", "alphabetical", "edited"] as const;
export type TeamspaceSort = (typeof TEAMSPACE_SORTS)[number];

export type TeamspaceInvite = "owners" | "members";

export type TeamspaceSettings = {
  color: TeamspaceColor | null;
  cover: string | null;
  landingPageId: string | null;
  pinnedPageIds: string[];
  sort: TeamspaceSort;
  showNested: boolean;
  invite: TeamspaceInvite;
};

export const MAX_PINNED = 12;

export const defaultTeamspaceSettings = (): TeamspaceSettings => ({
  color: null,
  cover: null,
  landingPageId: null,
  pinnedPageIds: [],
  sort: "manual",
  showNested: true,
  invite: "owners",
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const ID = /^[0-9A-Za-z_-]{1,64}$/;

export function normalizeTeamspaceSettings(value: unknown): TeamspaceSettings {
  const base = defaultTeamspaceSettings();
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return base;
    }
  }
  if (!isRecord(raw)) return base;
  return {
    color: (TEAMSPACE_COLORS as readonly unknown[]).includes(raw.color)
      ? (raw.color as TeamspaceColor)
      : null,
    cover: typeof raw.cover === "string" && ID.test(raw.cover) ? raw.cover : null,
    landingPageId:
      typeof raw.landingPageId === "string" && ID.test(raw.landingPageId)
        ? raw.landingPageId
        : null,
    pinnedPageIds: Array.isArray(raw.pinnedPageIds)
      ? [
          ...new Set(
            raw.pinnedPageIds.filter((id): id is string => typeof id === "string" && ID.test(id)),
          ),
        ].slice(0, MAX_PINNED)
      : [],
    sort: (TEAMSPACE_SORTS as readonly unknown[]).includes(raw.sort)
      ? (raw.sort as TeamspaceSort)
      : base.sort,
    showNested: typeof raw.showNested === "boolean" ? raw.showNested : base.showNested,
    invite: raw.invite === "members" ? "members" : "owners",
  };
}

export function mergeTeamspaceSettings(
  base: TeamspaceSettings,
  patch: Partial<TeamspaceSettings>,
): TeamspaceSettings {
  return normalizeTeamspaceSettings({ ...base, ...patch });
}
