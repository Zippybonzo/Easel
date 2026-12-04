import {
  addCustomSection,
  defaultSidebarPrefs,
  isPlaceTarget,
  normalizeSidebarPrefs,
  placeEntry,
  placedSection,
  removeCustomSection,
} from "@/lib/sidebar-prefs";
import { describe, expect, it } from "vitest";

const A = "01HZZZZZZZZZZZZZZZZZZZZZZA";
const B = "01HZZZZZZZZZZZZZZZZZZZZZZB";
const TS = "01HZZZZZZZZZZZZZZZZZZZZZZT";
const R1 = "01HZZZZZZZZZZZZZZZZZZZZZR1";
const R2 = "01HZZZZZZZZZZZZZZZZZZZZZR2";
const P1 = "01HZZZZZZZZZZZZZZZZZZZZZP1";

describe("custom sections", () => {
  it("keeps well-formed sections once each and drops the rest", () => {
    const prefs = normalizeSidebarPrefs({
      customSections: [
        { id: A, name: "  Launch  " },
        { id: A, name: "Again" },
        { id: "nope", name: "Bad id" },
        { id: B, name: "" },
        "junk",
      ],
    });
    expect(prefs.customSections).toEqual([
      { id: A, name: "Launch" },
      { id: B, name: "Untitled section" },
    ]);
  });

  it("adds a section to the chosen layout and removes it from every layout", () => {
    let prefs = defaultSidebarPrefs();
    const layout = prefs.presets[1]!.id;
    prefs = normalizeSidebarPrefs({ ...prefs, ...addCustomSection(prefs, A, "Launch", layout) });
    expect(prefs.customSections).toEqual([{ id: A, name: "Launch" }]);
    expect(prefs.presets[1]!.items.some((i) => i.id === `section:${A}`)).toBe(true);
    expect(prefs.presets[0]!.items.some((i) => i.id === `section:${A}`)).toBe(false);

    prefs = normalizeSidebarPrefs({
      ...prefs,
      placements: { [`section:${A}`]: [`chat:${R1}`] },
    });
    expect(prefs.placements[`section:${A}`]).toEqual([`chat:${R1}`]);
    prefs = normalizeSidebarPrefs({ ...prefs, ...removeCustomSection(prefs, A) });
    expect(prefs.customSections).toEqual([]);
    expect(prefs.placements).toEqual({});
    expect(prefs.presets.flatMap((p) => p.items).some((i) => i.id === `section:${A}`)).toBe(false);
  });

  it("drops a layout item for a section that no longer exists", () => {
    const base = defaultSidebarPrefs();
    const prefs = normalizeSidebarPrefs({
      ...base,
      presets: base.presets.map((p, i) =>
        i === 0 ? { ...p, items: [...p.items, { id: `section:${B}`, visible: true }] } : p,
      ),
    });
    expect(prefs.presets[0]!.items.some((i) => i.id === `section:${B}`)).toBe(false);
  });
});

describe("placements", () => {
  const sections = new Set([A]);

  it("knows which sections can hold things", () => {
    expect(isPlaceTarget("favorites", sections)).toBe(true);
    expect(isPlaceTarget("channels", sections)).toBe(true);
    expect(isPlaceTarget(`teamspace:${TS}`, sections)).toBe(true);
    expect(isPlaceTarget(`section:${A}`, sections)).toBe(true);
    expect(isPlaceTarget(`section:${B}`, sections)).toBe(false);
    expect(isPlaceTarget("teamspace:nope", sections)).toBe(false);
    expect(isPlaceTarget("recents", sections)).toBe(false);
    expect(isPlaceTarget(3, sections)).toBe(false);
  });

  it("keeps a conversation in one place and pages only in custom sections", () => {
    const prefs = normalizeSidebarPrefs({
      customSections: [{ id: A, name: "Launch" }],
      placements: {
        [`section:${A}`]: [`chat:${R1}`, `page:${P1}`, `chat:${R1}`, "junk"],
        [`teamspace:${TS}`]: [`chat:${R1}`, `chat:${R2}`, `page:${P1}`],
        [`section:${B}`]: [`chat:${R2}`],
        recents: [`chat:${R2}`],
      },
    });
    expect(prefs.placements).toEqual({
      [`section:${A}`]: [`chat:${R1}`, `page:${P1}`],
      [`teamspace:${TS}`]: [`chat:${R2}`],
    });
    expect(placedSection(prefs, `chat:${R2}`)).toBe(`teamspace:${TS}`);
    expect(placedSection(prefs, `chat:${B}`)).toBeNull();
  });

  it("moves a conversation between sections, in order, and back home", () => {
    let placements = placeEntry({}, `chat:${R1}`, `section:${A}`);
    placements = placeEntry(placements, `chat:${R2}`, `section:${A}`, { before: `chat:${R1}` });
    expect(placements).toEqual({ [`section:${A}`]: [`chat:${R2}`, `chat:${R1}`] });

    placements = placeEntry(placements, `chat:${R1}`, "favorites");
    expect(placements).toEqual({
      [`section:${A}`]: [`chat:${R2}`],
      favorites: [`chat:${R1}`],
    });

    placements = placeEntry(placements, `chat:${R2}`, null);
    expect(placements).toEqual({ favorites: [`chat:${R1}`] });
  });

  it("lets a page sit in several sections, leaving only the one it moves out of", () => {
    let placements = placeEntry({}, `page:${P1}`, `section:${A}`);
    placements = placeEntry(placements, `page:${P1}`, `section:${B}`);
    expect(placements).toEqual({
      [`section:${A}`]: [`page:${P1}`],
      [`section:${B}`]: [`page:${P1}`],
    });
    placements = placeEntry(placements, `page:${P1}`, null, { from: `section:${B}` });
    expect(placements).toEqual({ [`section:${A}`]: [`page:${P1}`] });
  });
});
