/**
 * A person's own backdrop for a DM or group conversation (`chat_members.background_json`).
 * Everything here is drawn from the app's colour variables, so a backdrop sits well in light,
 * dark and any custom theme: presets are translucent colour over the page, a chosen colour is
 * mixed into it, and a picture gets a scrim of the page colour on top.
 */

export type ChatBackground =
  | { kind: "preset"; id: string }
  | { kind: "color"; color: string }
  | { kind: "image"; fileId: string; blur: number; dim: number };

export const BACKGROUND_MAX_BYTES = 8 * 1024 * 1024;
export const BACKGROUND_BLUR_MAX = 20;
export const BACKGROUND_DIM_MIN = 25;
export const BACKGROUND_DIM_MAX = 90;
export const BACKGROUND_DIM_DEFAULT = 55;

export type BackgroundPreset = {
  id: string;
  name: string;
  /** Layers of CSS background, from front to back, over the page's own colour. */
  css: string;
  size?: string;
  /** Drifts slowly (switched off for people who ask for less motion). */
  drift?: boolean;
};

const dot = "color-mix(in srgb, var(--text-primary) 16%, transparent)";
const line = "color-mix(in srgb, var(--text-primary) 8%, transparent)";

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  {
    id: "aurora",
    name: "Aurora",
    css: "radial-gradient(60% 55% at 12% 8%, rgba(124,92,255,.30), transparent 70%), radial-gradient(55% 50% at 92% 18%, rgba(34,211,238,.26), transparent 70%), radial-gradient(70% 60% at 55% 105%, rgba(52,211,153,.26), transparent 70%)",
    size: "160% 160%",
    drift: true,
  },
  {
    id: "sunrise",
    name: "Sunrise",
    css: "radial-gradient(70% 60% at 20% 105%, rgba(251,146,60,.34), transparent 70%), radial-gradient(60% 55% at 85% 100%, rgba(244,63,94,.26), transparent 70%), radial-gradient(60% 50% at 50% -10%, rgba(250,204,21,.20), transparent 70%)",
    size: "150% 150%",
    drift: true,
  },
  {
    id: "dusk",
    name: "Dusk",
    css: "linear-gradient(180deg, rgba(99,102,241,.26), rgba(236,72,153,.18) 70%, rgba(251,146,60,.16))",
  },
  {
    id: "ocean",
    name: "Ocean",
    css: "linear-gradient(160deg, rgba(14,165,233,.26), rgba(20,184,166,.20) 60%, rgba(34,197,94,.14))",
  },
  {
    id: "meadow",
    name: "Meadow",
    css: "radial-gradient(80% 60% at 0% 100%, rgba(132,204,22,.26), transparent 70%), radial-gradient(70% 60% at 100% 0%, rgba(34,197,94,.20), transparent 70%)",
  },
  {
    id: "orchid",
    name: "Orchid",
    css: "radial-gradient(70% 60% at 100% 100%, rgba(217,70,239,.26), transparent 70%), radial-gradient(70% 60% at 0% 0%, rgba(139,92,246,.24), transparent 70%)",
  },
  {
    id: "ember",
    name: "Ember",
    css: "radial-gradient(80% 70% at 50% 120%, rgba(239,68,68,.30), transparent 70%), radial-gradient(50% 40% at 85% 10%, rgba(251,146,60,.18), transparent 70%)",
  },
  {
    id: "mist",
    name: "Mist",
    css: "linear-gradient(180deg, color-mix(in srgb, var(--text-primary) 5%, transparent), transparent 55%)",
  },
  {
    id: "spotlight",
    name: "Spotlight",
    css: "radial-gradient(55% 45% at 50% 0%, color-mix(in srgb, var(--accent, #2383e2) 30%, transparent), transparent 75%)",
  },
  {
    id: "dots",
    name: "Dots",
    css: `radial-gradient(${dot} 1.2px, transparent 1.6px)`,
    size: "20px 20px",
  },
  {
    id: "grid",
    name: "Grid",
    css: `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`,
    size: "28px 28px",
  },
  {
    id: "stripes",
    name: "Stripes",
    css: `repeating-linear-gradient(135deg, ${line} 0 2px, transparent 2px 14px)`,
  },
  {
    id: "confetti",
    name: "Confetti",
    css: "radial-gradient(circle at 20% 30%, rgba(244,63,94,.35) 0 3px, transparent 4px), radial-gradient(circle at 70% 20%, rgba(250,204,21,.4) 0 3px, transparent 4px), radial-gradient(circle at 45% 70%, rgba(34,197,94,.35) 0 3px, transparent 4px), radial-gradient(circle at 85% 80%, rgba(56,189,248,.4) 0 3px, transparent 4px), radial-gradient(circle at 10% 85%, rgba(168,85,247,.35) 0 3px, transparent 4px)",
    size: "96px 96px",
  },
];

const PRESET_IDS = new Set(BACKGROUND_PRESETS.map((p) => p.id));

const HEX6 = /^#[0-9a-f]{6}$/;
const ID = /^[0-9A-Za-z_-]{1,40}$/;

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

/**
 * Reads what was stored or sent, keeping only what is valid. Returns null for anything else,
 * so a bad value can only ever mean "no backdrop", never a broken page.
 */
export function parseBackground(raw: unknown): ChatBackground | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.kind === "preset" && typeof v.id === "string" && PRESET_IDS.has(v.id))
    return { kind: "preset", id: v.id };
  if (v.kind === "color" && typeof v.color === "string") {
    const color = v.color.trim().toLowerCase();
    return HEX6.test(color) ? { kind: "color", color } : null;
  }
  if (v.kind === "image" && typeof v.fileId === "string" && ID.test(v.fileId))
    return {
      kind: "image",
      fileId: v.fileId,
      blur: clamp(v.blur, 0, BACKGROUND_BLUR_MAX, 0),
      dim: clamp(v.dim, BACKGROUND_DIM_MIN, BACKGROUND_DIM_MAX, BACKGROUND_DIM_DEFAULT),
    };
  return null;
}

/**
 * What a person asked for in a conversation: nothing yet (follow the room's), "no backdrop at
 * all" (even when the room has one), or one of their own. Stored in `chat_members.background_json`.
 */
export type OwnBackground = ChatBackground | { kind: "none" } | null;

export function parseOwnBackground(raw: unknown): OwnBackground {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (value && typeof value === "object" && (value as { kind?: unknown }).kind === "none")
    return { kind: "none" };
  return parseBackground(value);
}

export type BackgroundSource = "own" | "shared" | null;

/** The backdrop someone sees: their own choice if they made one, otherwise the room's. */
export function resolveBackground(
  shared: ChatBackground | null,
  own: OwnBackground,
): { background: ChatBackground | null; source: BackgroundSource } {
  if (own?.kind === "none") return { background: null, source: "own" };
  if (own) return { background: own, source: "own" };
  return { background: shared, source: shared ? "shared" : null };
}

export const sameBackground = (a: ChatBackground | null, b: ChatBackground | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export type BackgroundPaint = {
  /** Inline style for the layer behind the messages. */
  style: Record<string, string>;
  /** Moves slowly. */
  drift: boolean;
  /** For a picture: the page colour laid over it, as a percentage. */
  dim: number | null;
};

export function paintBackground(bg: ChatBackground, imageUrl?: string | null): BackgroundPaint {
  if (bg.kind === "preset") {
    const preset = BACKGROUND_PRESETS.find((p) => p.id === bg.id) ?? BACKGROUND_PRESETS[0]!;
    return {
      style: {
        backgroundImage: preset.css,
        ...(preset.size ? { backgroundSize: preset.size } : {}),
      },
      drift: !!preset.drift,
      dim: null,
    };
  }
  if (bg.kind === "color")
    return {
      style: { backgroundColor: `color-mix(in srgb, ${bg.color} 22%, var(--bg-primary))` },
      drift: false,
      dim: null,
    };
  return {
    style: {
      backgroundImage: imageUrl ? `url("${imageUrl}")` : "none",
      backgroundSize: "cover",
      backgroundPosition: "center",
      filter: bg.blur ? `blur(${bg.blur}px)` : "none",
      // Blur pulls the edges in; scaling hides the pale rim it would leave.
      transform: bg.blur ? `scale(${1 + bg.blur / 60})` : "none",
    },
    drift: false,
    dim: bg.dim,
  };
}
