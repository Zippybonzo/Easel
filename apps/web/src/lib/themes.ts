/**
 * App-wide themes beyond light, dark and AMOLED: the limited-time Christmas theme and themes
 * people make themselves. Pure functions only, so the server, the browser and the tests share
 * them.
 *
 * Every theme still resolves to `data-theme="light" | "dark" | "amoled"` on <html>, which is what
 * the rest of the app, the editor and the desktop title bar branch on. A theme that is more than
 * that adds `data-skin` (`christmas` or `custom`) and overrides tokens on top of its base.
 */

/** The Christmas theme and its notification stop at the start of 6 January 2027 (UTC). */
export const CHRISTMAS_ENDS_MS = Date.UTC(2027, 0, 6);
export const CHRISTMAS_ENDS_ISO = new Date(CHRISTMAS_ENDS_MS).toISOString();

export const christmasActive = (now: number = Date.now()): boolean => now < CHRISTMAS_ENDS_MS;

/** The experiment that decides who is told about the Christmas theme, and its conversion event. */
export const CHRISTMAS_EXPERIMENT = "christmas-theme-promo";
export const CHRISTMAS_GOAL = "christmas_theme_applied";

export const MAX_CUSTOM_THEMES = 8;
export const CUSTOM_PREFIX = "custom:";

export type CustomTheme = {
  id: string;
  name: string;
  /** Which family it builds on: what the editor, scrollbars and form controls follow. */
  base: "light" | "dark";
  bg: string;
  sidebar: string;
  text: string;
  accent: string;
};

const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[a-z0-9]{4,24}$/;

export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb | null {
  if (!HEX.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((n) => clamp(n).toString(16).padStart(2, "0")).join("")}`;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const rgba = (c: Rgb, alpha: number) =>
  `rgba(${clamp(c[0])}, ${clamp(c[1])}, ${clamp(c[2])}, ${alpha})`;
const rgb = (c: Rgb) => `rgb(${clamp(c[0])}, ${clamp(c[1])}, ${clamp(c[2])})`;

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Moves `c` toward `target` in small steps until it clears `min` against `against`. */
function reach(c: Rgb, target: Rgb, against: Rgb, min: number): Rgb {
  let out = c;
  for (let i = 0; i <= 20 && contrast(out, against) < min; i++) out = mix(c, target, i / 20);
  return out;
}

export type ThemeIssue = { field: string; message: string };

/** The smallest contrast body text may have against the page and the sidebar. */
export const MIN_TEXT_CONTRAST = 4.5;

/**
 * What stops a theme being saved: malformed values, or words that cannot be read. Returns an
 * empty list for a usable theme.
 */
export function themeIssues(t: CustomTheme): ThemeIssue[] {
  const issues: ThemeIssue[] = [];
  if (!t.name.trim()) issues.push({ field: "name", message: "Give the theme a name" });
  for (const field of ["bg", "sidebar", "text", "accent"] as const)
    if (!parseHex(t[field])) issues.push({ field, message: "Use a colour like #1a1b26" });
  if (issues.length) return issues;
  const text = parseHex(t.text) as Rgb;
  for (const [field, label] of [
    ["bg", "page"],
    ["sidebar", "sidebar"],
  ] as const)
    if (contrast(text, parseHex(t[field]) as Rgb) < MIN_TEXT_CONTRAST)
      issues.push({
        field: "text",
        message: `Text is hard to read on the ${label}. Pick a lighter or darker text colour.`,
      });
  return issues;
}

/** A theme from storage or the network, or null if it is not a valid one. */
export function sanitizeCustomTheme(value: unknown): CustomTheme | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !ID.test(v.id)) return null;
  if (typeof v.name !== "string") return null;
  if (v.base !== "light" && v.base !== "dark") return null;
  const colours = ["bg", "sidebar", "text", "accent"] as const;
  for (const c of colours) if (typeof v[c] !== "string" || !HEX.test(v[c] as string)) return null;
  return {
    id: v.id,
    name: v.name.trim().slice(0, 30) || "My theme",
    base: v.base,
    bg: (v.bg as string).toLowerCase(),
    sidebar: (v.sidebar as string).toLowerCase(),
    text: (v.text as string).toLowerCase(),
    accent: (v.accent as string).toLowerCase(),
  };
}

export function parseCustomThemes(raw: string | null): CustomTheme[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const out: CustomTheme[] = [];
    for (const item of list) {
      const t = sanitizeCustomTheme(item);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
      if (out.length >= MAX_CUSTOM_THEMES) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function newThemeId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `t${[...bytes].map((b) => b.toString(36).padStart(2, "0")).join("")}`.slice(0, 13);
}

/**
 * The tokens a custom theme sets, derived from its four colours. Everything not listed (colour
 * names, the AI purple, shadows) is inherited from the base family, so a theme only has to make
 * four choices to look finished and keep every other surface readable.
 */
export function customThemeVars(t: CustomTheme): Record<string, string> {
  const dark = t.base === "dark";
  const bg = parseHex(t.bg) ?? BLACK;
  const sidebar = parseHex(t.sidebar) ?? bg;
  const text = parseHex(t.text) ?? WHITE;
  const accent = parseHex(t.accent) ?? [35, 131, 226];

  // Filled accent buttons carry white text, so the fill must hold 4.5:1 against white.
  const fill = reach(accent, BLACK, WHITE, 4.5);
  const fillHover = mix(fill, BLACK, 0.14);
  // Accent-coloured words sit on the page and on a tint of the accent.
  const tint = mix(bg, accent, dark ? 0.2 : 0.1);
  const accentText = reach(accent, text, tint, 4.5);

  return {
    "--text-primary": rgb(text),
    "--text-secondary": rgba(text, dark ? 0.62 : 0.72),
    "--text-tertiary": rgba(text, dark ? 0.45 : 0.5),
    "--text-quaternary": rgba(text, dark ? 0.2 : 0.25),
    "--emoji-ink": rgb(text),
    "--sidebar-text": rgba(text, dark ? 0.66 : 0.7),
    "--bg-primary": rgb(bg),
    "--bg-sidebar": rgb(sidebar),
    "--bg-secondary": rgb(mix(bg, text, 0.05)),
    "--bg-hover": rgba(text, 0.08),
    "--bg-active": rgba(text, 0.13),
    "--sidebar-hover": rgba(text, 0.06),
    "--sidebar-active": rgba(text, 0.1),
    "--border": rgba(text, 0.11),
    "--border-strong": rgba(text, 0.2),
    "--bg-input": rgba(text, 0.06),
    "--bg-tooltip": dark ? rgb(mix(bg, text, 0.16)) : "rgb(15, 15, 15)",
    "--accent": rgb(accent),
    "--accent-fill": rgb(fill),
    "--accent-fill-hover": rgb(fillHover),
    "--accent-text": rgb(accentText),
    "--accent-bg": rgba(accent, dark ? 0.2 : 0.1),
    "--accent-bg-hover": rgba(accent, dark ? 0.26 : 0.16),
    "--accent-ring": rgba(accent, dark ? 0.45 : 0.35),
    "--selection": rgba(accent, dark ? 0.35 : 0.28),
    "--shadow-focus": `${rgb(accent)} 0 0 0 1px inset, ${rgba(accent, 0.35)} 0 0 0 2px`,
  };
}

/** The browser chrome colour (`<meta name="theme-color">`) for a custom theme. */
export const customThemeColor = (t: CustomTheme): string =>
  toHex(parseHex(t.bg) ?? (t.base === "dark" ? [25, 25, 25] : WHITE));

/** What the page script needs to paint a custom theme before React loads. */
export type StoredThemeVars = {
  base: "light" | "dark";
  color: string;
  vars: Record<string, string>;
};

export function sanitizeStoredVars(value: unknown): StoredThemeVars | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.base !== "light" && v.base !== "dark") return null;
  if (typeof v.color !== "string" || !HEX.test(v.color)) return null;
  if (!v.vars || typeof v.vars !== "object") return null;
  const vars: Record<string, string> = {};
  for (const [k, val] of Object.entries(v.vars)) {
    // Only the tokens this file writes, and only colour-like values, ever reach the page.
    if (!/^--[a-z-]+$/.test(k) || typeof val !== "string" || !/^[a-z0-9#(),.% -]+$/i.test(val))
      return null;
    vars[k] = val;
  }
  return { base: v.base, color: v.color, vars };
}

/** Starting points in the editor. */
export const THEME_PRESETS: Omit<CustomTheme, "id">[] = [
  {
    name: "Midnight",
    base: "dark",
    bg: "#0f1420",
    sidebar: "#141a2a",
    text: "#e6eaf5",
    accent: "#6c8cff",
  },
  {
    name: "Forest",
    base: "dark",
    bg: "#121a16",
    sidebar: "#17221c",
    text: "#e3efe6",
    accent: "#4cc38a",
  },
  {
    name: "Rosé",
    base: "dark",
    bg: "#1d1519",
    sidebar: "#251b20",
    text: "#f6e9ee",
    accent: "#ff7aa8",
  },
  {
    name: "Sepia",
    base: "light",
    bg: "#f6efe2",
    sidebar: "#efe5d2",
    text: "#3b3226",
    accent: "#b0561d",
  },
  {
    name: "Mint",
    base: "light",
    bg: "#f3fbf7",
    sidebar: "#e7f5ee",
    text: "#1d2b25",
    accent: "#13986a",
  },
  {
    name: "Lavender",
    base: "light",
    bg: "#f7f5ff",
    sidebar: "#eeeaff",
    text: "#26233a",
    accent: "#6b4fd8",
  },
];
