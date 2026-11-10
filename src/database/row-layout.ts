/**
 * How a database's row pages are laid out. One layout applies to every row (and template) in the
 * database, and is stored in the database page's `page_settings_json`.
 */
export type RowLayoutSection =
  | { id: string; type: "properties"; title?: string; propertyIds: string[] }
  | { id: "content"; type: "content" }
  | { id: "discussion"; type: "discussion" };

export type RowLayoutStructure = "simple" | "tabbed";

export type RowLayout = {
  /** "tabbed" shows each section as a tab under the title instead of stacking them. */
  structure: RowLayoutStructure;
  sections: RowLayoutSection[];
  /** Properties shown in the right-hand panel, in order. */
  panel: string[];
  options: { propertyIcons: boolean; fullWidth: boolean };
};

export const sectionLabel = (section: RowLayoutSection, groupIndex = 0): string =>
  section.type === "content"
    ? "Content"
    : section.type === "discussion"
      ? "Comments"
      : section.title || (groupIndex ? `Property group ${groupIndex + 1}` : "Properties");

type PropertyLike = { id: string; type: string; hiddenByDefault?: boolean };

export const MAX_LAYOUT_SECTIONS = 12;

export function defaultRowLayout(properties: PropertyLike[]): RowLayout {
  return {
    sections: [
      {
        id: "properties",
        type: "properties",
        propertyIds: properties
          .filter((p) => p.type !== "title" && !p.hiddenByDefault)
          .map((p) => p.id),
      },
      { id: "content", type: "content" },
    ],
    structure: "simple",
    panel: [],
    options: { propertyIcons: true, fullWidth: false },
  };
}

/**
 * Makes a stored layout safe to render against the current schema: drops deleted or duplicated
 * properties, guarantees exactly one content section, and files properties added since the
 * layout was saved into the first group (unless they are hidden by default).
 */
export function normalizeRowLayout(
  stored: Partial<StoredRowLayout> | null | undefined,
  properties: PropertyLike[],
): RowLayout {
  if (!stored || !Array.isArray(stored.sections)) return defaultRowLayout(properties);
  const known = new Set(properties.filter((p) => p.type !== "title").map((p) => p.id));
  const seen = new Set<string>();
  const take = (ids: unknown): string[] =>
    (Array.isArray(ids) ? ids : []).filter((id): id is string => {
      if (typeof id !== "string" || !known.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });

  const sections: RowLayoutSection[] = [];
  let hasContent = false;
  let hasDiscussion = false;
  for (const section of stored.sections.slice(0, MAX_LAYOUT_SECTIONS)) {
    if (section?.type === "content") {
      if (hasContent) continue;
      hasContent = true;
      sections.push({ id: "content", type: "content" });
    } else if (section?.type === "discussion") {
      if (hasDiscussion) continue;
      hasDiscussion = true;
      sections.push({ id: "discussion", type: "discussion" });
    } else if (section?.type === "properties") {
      sections.push({
        id: String(section.id || `group-${sections.length}`),
        type: "properties",
        title: typeof section.title === "string" ? section.title.slice(0, 80) : undefined,
        propertyIds: take(section.propertyIds),
      });
    }
  }
  if (!hasContent) sections.push({ id: "content", type: "content" });
  const panel = take(stored.panel);

  const firstGroup = sections.find((s) => s.type === "properties");
  const added = properties.filter(
    (p) => p.type !== "title" && !p.hiddenByDefault && !seen.has(p.id) && !isHidden(stored, p.id),
  );
  if (added.length) {
    if (firstGroup && firstGroup.type === "properties")
      firstGroup.propertyIds.push(...added.map((p) => p.id));
    else
      sections.unshift({
        id: "properties",
        type: "properties",
        propertyIds: added.map((p) => p.id),
      });
  }
  return {
    structure: stored.structure === "tabbed" ? "tabbed" : "simple",
    sections,
    panel,
    options: {
      propertyIcons: stored.options?.propertyIcons !== false,
      fullWidth: stored.options?.fullWidth === true,
    },
  };
}

// A property the author deliberately hid is simply absent from the stored layout, so only
// properties created after the layout was saved count as new. `knownIds` records the schema at
// save time to tell the two apart.
function isHidden(stored: Partial<StoredRowLayout>, id: string): boolean {
  return !stored.knownIds || stored.knownIds.includes(id);
}

export type StoredRowLayout = RowLayout & { knownIds?: string[] };

/** Stamp the schema the author saw so later-added properties can be told from hidden ones. */
export function withKnownProperties(
  layout: RowLayout,
  properties: PropertyLike[],
): StoredRowLayout {
  return { ...layout, knownIds: properties.filter((p) => p.type !== "title").map((p) => p.id) };
}
