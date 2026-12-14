/**
 * Profiles: statuses, colours and the limits around them. Shared by the server (which checks
 * what it is sent) and the screens that draw and edit them, so both agree on what is allowed.
 */

export const STATUS_TEXT_MAX = 80;
export const BIO_MAX = 190;
export const PRONOUNS_MAX = 24;
/** A picture that moves can be heavy: these keep a profile from costing a workspace its storage. */
export const AVATAR_MAX_BYTES = 4 * 1024 * 1024;
export const BANNER_MAX_BYTES = 8 * 1024 * 1024;
export const PROFILE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

/** `auto` follows whether you are online; `busy` and `away` are chosen, and show instead. */
export const AVAILABILITIES = ["auto", "busy", "away"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  auto: "Automatic",
  busy: "Busy",
  away: "Away",
};

export type PersonStatus = {
  emoji: string | null;
  text: string | null;
  /** When it clears itself (ISO), or null to stay until changed. */
  until: string | null;
  mode: Availability;
};

/** What a profile card shows beyond the little a message needs. */
export type ProfileCard = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  color: string;
  status: PersonStatus | null;
  accent: string | null;
  accent2: string | null;
  bannerUrl: string | null;
  bio: string | null;
  pronouns: string | null;
  role: string;
  memberSince: string | null;
};

/** One layer of someone's profile as they edit it (the default, or one workspace's). */
export type ProfileLayer = {
  bio: string | null;
  pronouns: string | null;
  accent: string | null;
  accent2: string | null;
  avatarFileId: string | null;
  bannerFileId: string | null;
};

export type MyProfile = {
  status: PersonStatus | null;
  /** Shown everywhere unless a workspace says otherwise. */
  base: ProfileLayer;
  /** Only this workspace. A null field inherits from `base`. */
  workspace: ProfileLayer;
  /** What others see here: the two merged. */
  card: ProfileCard;
  /** Whether the name and picture belong to Discord (so only the extras are editable). */
  fromDiscord: boolean;
};

export const EMPTY_LAYER: ProfileLayer = {
  bio: null,
  pronouns: null,
  accent: null,
  accent2: null,
  avatarFileId: null,
  bannerFileId: null,
};

const EMOJI =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]️?⃣)(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*$/u;

export const isStatusEmoji = (value: string): boolean => value.length <= 24 && EMOJI.test(value);

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#abc` or `abcdef` as `#aabbcc`; null if it isn't a colour. */
export function normaliseHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = HEX.exec(value.trim());
  if (!match) return null;
  const digits = match[1]!.toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits}`;
}

export function rgbOf(hex: string): [number, number, number] {
  const h = normaliseHex(hex) ?? "#000000";
  return [
    Number.parseInt(h.slice(1, 3), 16),
    Number.parseInt(h.slice(3, 5), 16),
    Number.parseInt(h.slice(5, 7), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** White or near-black, whichever reads better on this colour. */
export function readableOn(hex: string): "#ffffff" | "#16161a" {
  return luminance(hex) > 0.4 ? "#16161a" : "#ffffff";
}

/** Contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export type ProfileTheme = { id: string; name: string; accent: string; accent2: string };

/** Ready-made colour pairs; anyone can still pick their own two. */
export const PROFILE_THEMES: ProfileTheme[] = [
  { id: "ember", name: "Ember", accent: "#ff6a3d", accent2: "#ffb347" },
  { id: "sunset", name: "Sunset", accent: "#f43f5e", accent2: "#f59e0b" },
  { id: "blossom", name: "Blossom", accent: "#ec4899", accent2: "#f9a8d4" },
  { id: "orchid", name: "Orchid", accent: "#8b5cf6", accent2: "#d946ef" },
  { id: "twilight", name: "Twilight", accent: "#4f46e5", accent2: "#8b5cf6" },
  { id: "ocean", name: "Ocean", accent: "#0ea5e9", accent2: "#14b8a6" },
  { id: "lagoon", name: "Lagoon", accent: "#06b6d4", accent2: "#3b82f6" },
  { id: "meadow", name: "Meadow", accent: "#22c55e", accent2: "#a3e635" },
  { id: "forest", name: "Forest", accent: "#15803d", accent2: "#65a30d" },
  { id: "gold", name: "Gold", accent: "#d97706", accent2: "#fbbf24" },
  { id: "graphite", name: "Graphite", accent: "#475569", accent2: "#94a3b8" },
  { id: "midnight", name: "Midnight", accent: "#1e1b4b", accent2: "#6366f1" },
];

export function themeIdOf(accent: string | null, accent2: string | null): string | null {
  if (!accent || !accent2) return null;
  return PROFILE_THEMES.find((t) => t.accent === accent && t.accent2 === accent2)?.id ?? null;
}

/** The gradient behind a banner that has no picture. */
export const accentGradient = (accent: string | null, accent2: string | null): string | null =>
  accent ? `linear-gradient(135deg, ${accent}, ${accent2 ?? accent})` : null;

/** A colour that stays readable as text on both light and dark pages. */
export function accentText(accent: string | null): string | undefined {
  return accent ? `color-mix(in srgb, ${accent} 70%, var(--text-primary))` : undefined;
}

export const STATUS_PRESETS: { emoji: string; text: string; clear: StatusClear }[] = [
  { emoji: "📅", text: "In a meeting", clear: "1h" },
  { emoji: "🎯", text: "Focusing", clear: "2h" },
  { emoji: "🍽️", text: "Out for lunch", clear: "1h" },
  { emoji: "🚌", text: "Commuting", clear: "30m" },
  { emoji: "🤒", text: "Out sick", clear: "today" },
  { emoji: "🌴", text: "On holiday", clear: "week" },
];

export type StatusClear = "never" | "30m" | "1h" | "2h" | "4h" | "today" | "week";

export const STATUS_CLEAR_LABEL: Record<StatusClear, string> = {
  never: "Don’t clear",
  "30m": "30 minutes",
  "1h": "1 hour",
  "2h": "2 hours",
  "4h": "4 hours",
  today: "Today",
  week: "This week",
};

/** When a status set `from` now clears, in the viewer's own calendar. */
export function clearAt(option: StatusClear, from: Date = new Date()): string | null {
  const minutes = { "30m": 30, "1h": 60, "2h": 120, "4h": 240 } as const;
  if (option === "never") return null;
  if (option === "today" || option === "week") {
    const end = new Date(from);
    end.setHours(23, 59, 59, 999);
    if (option === "week") end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
    // Sunday's "this week" would be tonight; that is what was asked.
    return end.toISOString();
  }
  return new Date(from.getTime() + minutes[option] * 60_000).toISOString();
}

/** The status as of `now`: one that has run out reads as no status at all. */
export function liveStatus(
  row: {
    emoji: string | null;
    text: string | null;
    until: string | null;
    mode: string | null;
  },
  now: number = Date.now(),
): PersonStatus | null {
  if (row.until && Date.parse(row.until) <= now) return null;
  const mode = (AVAILABILITIES as readonly string[]).includes(row.mode ?? "")
    ? (row.mode as Availability)
    : "auto";
  if (!row.emoji && !row.text && mode === "auto") return null;
  return { emoji: row.emoji, text: row.text, until: row.until, mode };
}

/** "Clears in 2 hours" for the status editor and the profile card. */
export function untilLabel(until: string | null, now: number = Date.now()): string | null {
  if (!until) return null;
  const ms = Date.parse(until) - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `Clears in ${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Clears in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return `Clears in ${days} ${days === 1 ? "day" : "days"}`;
}

/** Trimmed text of at most `max` characters, or null if nothing is left. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // Control characters and runs of blank lines have no place in a status or a bio.
  const text = value
    // biome-ignore lint/suspicious/noControlCharactersInRegex: this is what is being removed
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? [...text].slice(0, max).join("") : null;
}
