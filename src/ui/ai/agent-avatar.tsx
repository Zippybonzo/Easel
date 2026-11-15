"use client";

import { cn } from "@/lib/cn";
import { Check } from "@/ui/icons";
import { useId } from "react";

/**
 * Faces for agents. Original artwork, all of it.
 *
 *   EaselAgentFace   Easel Agent itself: a little canvas on an easel, with a face and a spark.
 *   AgentAvatar      a custom agent: an ink doodle on a coloured circle, chosen by its builder.
 *   AgentAvatarPicker  choose the doodle and the colour.
 *
 * A custom agent's avatar is stored in `ai_agents.icon` as "art:<doodle>:<colour>". Anything
 * else in that column is treated as an emoji, which is what agents had before avatars existed.
 */

// ---------------------------------------------------------------------------------------------
// The doodles. Drawn on a 48 grid, in ink, with white-filled bodies so they sit on any colour.

type Stroke = { d: string; fill?: "paper" | "ink" | "none" };
type Doodle = { label: string; paths: Stroke[]; eyes?: [number, number][]; smile?: string };

const face = (cx: number, cy: number, spread = 3.2): Pick<Doodle, "eyes" | "smile"> => ({
  eyes: [
    [cx - spread, cy],
    [cx + spread, cy],
  ],
  smile: `M${cx - 2.4} ${cy + 3.4}c1.5 1.4 3.3 1.4 4.8 0`,
});

export const AGENT_ARTS = {
  spark: {
    label: "Spark",
    paths: [
      {
        d: "M24 10.500c1.300 7.400 4.300 11.500 11.800 13.500-7.500 2-10.500 6.100-11.800 13.500-1.300-7.400-4.300-11.500-11.800-13.500 7.500-2 10.500-6.100 11.800-13.500Z",
        fill: "paper",
      },
    ],
    ...face(24, 23, 2.4),
  },
  bulb: {
    label: "Bright idea",
    paths: [
      {
        d: "M24 10.500c-6.200 0-10.700 4.700-10.700 10.400 0 3.700 1.800 6.300 4.300 8.500 1.200 1 1.800 2.200 1.800 3.600h9.200c0-1.400.6-2.600 1.800-3.600 2.500-2.200 4.300-4.800 4.300-8.500 0-5.700-4.500-10.400-10.700-10.400Z",
        fill: "paper",
      },
      { d: "M20.300 36.300h7.400M21.600 39.300h4.800" },
    ],
    ...face(24, 21),
  },
  book: {
    label: "Reader",
    paths: [
      {
        d: "M24 16.200c-3.100-2.300-7-2.900-11.300-2.300v19.600c4.300-.6 8.200-.1 11.300 2.300 3.100-2.400 7-2.900 11.300-2.300V13.900c-4.300-.6-8.200 0-11.300 2.300Z",
        fill: "paper",
      },
      { d: "M24 16.200v19.600" },
    ],
    eyes: [
      [19, 22.5],
      [29, 22.5],
    ],
    smile: "M17.300 26.500c1.100 1 2.300 1 3.400 0M27.300 26.500c1.100 1 2.300 1 3.400 0",
  },
  apple: {
    label: "Teacher's pet",
    paths: [
      {
        d: "M24 17.400c-2.300-1.700-5.200-2-7.500-.4-3.100 2.100-3.700 6.600-2.300 11 1.500 4.500 4.400 8.100 7.200 8.100 1.100 0 1.700-.6 2.600-.6s1.500.6 2.600.6c2.800 0 5.700-3.600 7.200-8.100 1.400-4.400.8-8.900-2.300-11-2.300-1.600-5.200-1.300-7.500.4Z",
        fill: "paper",
      },
      { d: "M24 17.200c.2-2.300 1.200-4.200 3.100-5.400" },
      { d: "M27.300 12.200c2.100-.9 4-.5 5.200.9-1.800 1.400-4 1.300-5.200-.9Z", fill: "ink" },
    ],
    ...face(24, 24.8),
  },
  check: {
    label: "Checker",
    paths: [
      {
        d: "M15.200 13.300c5.800-.5 11.700-.5 17.600 0 1.100.1 1.900 1 1.900 2.100.4 5.700.4 11.500 0 17.200-.1 1.100-.9 2-2 2.100-5.800.5-11.600.5-17.400 0-1.100-.1-1.900-1-2-2.100-.4-5.700-.4-11.500 0-17.200 0-1.100.8-2 1.900-2.100Z",
        fill: "paper",
      },
      { d: "M18.200 24.600l4.300 4.500 7.600-10.200" },
    ],
  },
  pencil: {
    label: "Writer",
    paths: [
      { d: "M31.300 11.800l4.900 4.900-18 18-6.400 1.500 1.500-6.400Z", fill: "paper" },
      { d: "M27.900 15.200l4.900 4.900M13.300 29.800l4.900 4.900" },
    ],
  },
  search: {
    label: "Finder",
    paths: [
      { d: "M30.300 21.500a8.800 8.800 0 1 1-17.600 0 8.800 8.800 0 0 1 17.600 0Z", fill: "paper" },
      { d: "M28 28l8 8" },
    ],
    ...face(21.5, 20.3, 2.6),
  },
  mail: {
    label: "Messenger",
    paths: [
      {
        d: "M12.300 16.200c7.800-.5 15.600-.5 23.400 0 .3 5.200.3 10.400 0 15.600-7.800.5-15.600.5-23.400 0-.3-5.200-.3-10.400 0-15.600Z",
        fill: "paper",
      },
      { d: "M12.800 16.800L24 26l11.200-9.200" },
    ],
  },
  calendar: {
    label: "Planner",
    paths: [
      {
        d: "M13 16.300c7.300-.5 14.700-.5 22 0 .4 6.100.4 12.300 0 18.400-7.300.5-14.700.5-22 0-.4-6.100-.4-12.300 0-18.400Z",
        fill: "paper",
      },
      { d: "M13 21.800h22M18.500 12.500v6M29.500 12.500v6" },
    ],
    ...face(24, 26.8),
  },
  chart: {
    label: "Analyst",
    paths: [
      { d: "M13.500 12.300v22.900h22.200" },
      { d: "M19.200 30.700v-6M24.800 30.700V17.800M30.400 30.700v-9.600" },
    ],
  },
  robot: {
    label: "Robot",
    paths: [
      { d: "M24 18.800v-4.600" },
      { d: "M25.700 12.600a1.700 1.700 0 1 1-3.400 0 1.700 1.700 0 0 1 3.400 0Z", fill: "ink" },
      {
        d: "M15.400 18.800h17.200c1.600 0 2.900 1.300 2.900 2.900v10.600c0 1.600-1.300 2.900-2.900 2.900H15.400c-1.600 0-2.900-1.300-2.900-2.900V21.700c0-1.600 1.300-2.900 2.900-2.900Z",
        fill: "paper",
      },
      { d: "M20.700 31.200h6.600" },
    ],
    eyes: [
      [19.5, 25.5],
      [28.5, 25.5],
    ],
  },
  cat: {
    label: "Cat",
    paths: [
      {
        d: "M14.300 13.200l5.200 4.700c2.900-1 6.100-1 9 0l5.200-4.700v11.900c0 6.200-4.300 10.700-9.700 10.700s-9.700-4.500-9.700-10.700Z",
        fill: "paper",
      },
      { d: "M22.700 28.300c.9.800 1.700.800 2.600 0" },
    ],
    eyes: [
      [20, 24.3],
      [28, 24.3],
    ],
  },
  ghost: {
    label: "Ghost",
    paths: [
      {
        d: "M14.300 35.800V22.600c0-5.900 4.300-10.600 9.700-10.600s9.700 4.700 9.700 10.600v13.200l-3.300-2.800-3.200 2.800-3.200-2.800-3.200 2.800-3.200-2.800Z",
        fill: "paper",
      },
    ],
    ...face(24, 22.3),
  },
  planet: {
    label: "Explorer",
    paths: [
      {
        d: "M13 28.300c-2.300 1.900-3.200 3.600-2.400 4.800 1.500 2.400 9.800.3 18.400-4.700s14.300-10.900 12.700-13.300c-.7-1.100-2.500-1.300-5.100-.6",
      },
      { d: "M32.700 24a8.700 8.700 0 1 1-17.400 0 8.700 8.700 0 0 1 17.400 0Z", fill: "paper" },
    ],
    ...face(24, 22.6, 2.6),
  },
  sprout: {
    label: "Gardener",
    paths: [
      { d: "M24 36.200V23.500M16.500 36.200h15" },
      {
        d: "M24 25.300c-5.700.5-9.300-2.300-9.800-7.800 5.500-.6 9.300 2.100 9.800 7.800Z",
        fill: "paper",
      },
      {
        d: "M24 22c.3-5.200 3.400-8.300 8.800-8.800.5 5.400-2.900 8.500-8.800 8.800Z",
        fill: "paper",
      },
    ],
  },
  cup: {
    label: "Barista",
    paths: [
      {
        d: "M19.800 11.800c-1.300 1.600 1.300 2.700 0 4.300M26 11.800c-1.300 1.600 1.300 2.700 0 4.300",
      },
      { d: "M31.500 22.300h1.400a3.300 3.300 0 0 1 0 6.600h-1.700" },
      {
        d: "M14.200 19.700h17.300v8.700c0 4.100-3.600 7.200-8.650 7.200s-8.650-3.100-8.650-7.200Z",
        fill: "paper",
      },
    ],
    ...face(22.8, 25, 2.8),
  },
  bell: {
    label: "Reminder",
    paths: [
      {
        d: "M24 12.300v-1.900M21.300 33.900c.5 1.500 1.500 2.200 2.700 2.200s2.200-.7 2.700-2.200",
      },
      {
        d: "M24 12.300c-4.800 0-8.200 3.700-8.200 8.500v5.300l-2.600 4.600h21.600l-2.600-4.600v-5.300c0-4.800-3.400-8.500-8.200-8.500Z",
        fill: "paper",
      },
    ],
    ...face(24, 21.5, 2.8),
  },
  cloud: {
    label: "Daydreamer",
    paths: [
      {
        d: "M17.300 33.300c-3.400 0-6.100-2.600-6.100-5.800 0-3 2.200-5.300 5.100-5.700.8-4.100 4.300-7.100 8.500-7.100 4.100 0 7.500 2.800 8.400 6.600 2.900.5 5.100 3 5.100 5.900 0 3.400-2.800 6.100-6.100 6.100Z",
        fill: "paper",
      },
    ],
    ...face(24.2, 24.5, 2.9),
  },
  heart: {
    label: "Supporter",
    paths: [
      {
        d: "M24 35.800c-7.200-4.900-11.300-9-11.300-14 0-3.500 2.700-6 5.800-6 2.300 0 4.200 1.200 5.500 3.100 1.300-1.900 3.200-3.100 5.500-3.100 3.100 0 5.800 2.500 5.800 6 0 5-4.100 9.100-11.300 14Z",
        fill: "paper",
      },
    ],
    ...face(24, 22.8, 3),
  },
  flag: {
    label: "Pathfinder",
    paths: [
      { d: "M16 12.300v23.900" },
      {
        d: "M16 14.300c3.100-1.500 5.700-1.500 8.700 0s5.600 1.500 8.700 0v11.300c-3.100 1.500-5.700 1.500-8.700 0s-5.600-1.500-8.700 0Z",
        fill: "paper",
      },
    ],
  },
} satisfies Record<string, Doodle>;

export type AgentArt = keyof typeof AGENT_ARTS;
export const AGENT_ART_IDS = Object.keys(AGENT_ARTS) as AgentArt[];

/** The circle behind a doodle. Fixed colours: this is artwork, the same in every theme. */
export const AGENT_COLORS = {
  purple: "#b79cf2",
  coral: "#f0907f",
  yellow: "#f4cb55",
  pink: "#e896b8",
  blue: "#86b6f2",
  green: "#86d0a0",
  orange: "#f2a765",
  teal: "#74cdc9",
  sand: "#d6b995",
  gray: "#c8c6c0",
} as const;

export type AgentColor = keyof typeof AGENT_COLORS;
export const AGENT_COLOR_IDS = Object.keys(AGENT_COLORS) as AgentColor[];

const INK = "#24221d";
const PAPER = "#ffffff";

export type AgentIcon =
  | { kind: "art"; art: AgentArt; color: AgentColor }
  | { kind: "emoji"; emoji: string };

export const agentArtIcon = (art: AgentArt, color: AgentColor): string => `art:${art}:${color}`;

/** Reads what is stored in `ai_agents.icon`. Null for nothing usable. */
export function parseAgentIcon(icon: string | null | undefined): AgentIcon | null {
  if (!icon) return null;
  const match = /^art:([a-z]+):([a-z]+)$/.exec(icon);
  if (match) {
    const art = match[1] as AgentArt;
    const color = match[2] as AgentColor;
    if (art in AGENT_ARTS && color in AGENT_COLORS) return { kind: "art", art, color };
    return null;
  }
  return { kind: "emoji", emoji: icon };
}

/** A stable default for an agent with no avatar yet, so two new agents do not look alike. */
export function defaultAgentIcon(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return agentArtIcon(
    AGENT_ART_IDS[hash % AGENT_ART_IDS.length] as AgentArt,
    AGENT_COLOR_IDS[(hash >>> 5) % AGENT_COLOR_IDS.length] as AgentColor,
  );
}

function DoodleSvg({ art, color, size }: { art: AgentArt; color: AgentColor; size: number }) {
  const doodle = AGENT_ARTS[art] as Doodle;
  // Thin at large sizes, sturdier when small, so the line reads at 18px and is not clumsy at 96.
  const stroke = size <= 22 ? 2.9 : size <= 36 ? 2.4 : 2;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden className="block">
      <circle cx="24" cy="24" r="24" fill={AGENT_COLORS[color]} />
      <g stroke={INK} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
        {doodle.paths.map((path, index) => (
          <path
            key={index}
            d={path.d}
            fill={path.fill === "paper" ? PAPER : path.fill === "ink" ? INK : "none"}
          />
        ))}
        {doodle.smile ? <path d={doodle.smile} strokeWidth={stroke * 0.85} /> : null}
      </g>
      {doodle.eyes?.map(([cx, cy], index) => (
        <circle key={index} cx={cx} cy={cy} r={size <= 22 ? 1.7 : 1.35} fill={INK} />
      ))}
    </svg>
  );
}

/**
 * A custom agent's avatar. Pass what is stored in `ai_agents.icon`; an agent without one gets a
 * default chosen from `seed` (its id or name).
 */
export function AgentAvatar({
  icon,
  seed = "",
  size = 24,
  className,
  title,
}: {
  icon: string | null | undefined;
  seed?: string;
  size?: number;
  className?: string;
  title?: string;
}) {
  const parsed = parseAgentIcon(icon) ?? parseAgentIcon(defaultAgentIcon(seed || "agent"));
  return (
    <span
      className={cn("inline-flex shrink-0 select-none overflow-hidden rounded-full", className)}
      style={{ width: size, height: size }}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {parsed?.kind === "art" ? (
        <DoodleSvg art={parsed.art} color={parsed.color} size={size} />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center bg-[var(--bg-hover)] text-[var(--emoji-ink)]"
          style={{ fontSize: Math.round(size * 0.56), lineHeight: 1 }}
        >
          {parsed?.emoji}
        </span>
      )}
    </span>
  );
}

/**
 * Choose a doodle and a colour. The preview on top is the avatar as it will appear; picking
 * either half keeps the other, so the two rows can be tried in any order.
 */
export function AgentAvatarPicker({
  value,
  onChange,
  seed = "",
  className,
}: {
  value: string | null | undefined;
  onChange: (icon: string) => void;
  seed?: string;
  className?: string;
}) {
  const current = parseAgentIcon(value);
  const fallback = parseAgentIcon(defaultAgentIcon(seed || "agent")) as Extract<
    AgentIcon,
    { kind: "art" }
  >;
  const art = current?.kind === "art" ? current.art : fallback.art;
  const color = current?.kind === "art" ? current.color : fallback.color;
  const group = useId();
  return (
    <div className={cn("flex w-[292px] max-w-full flex-col gap-3 p-3", className)}>
      <div className="flex items-center gap-3">
        <AgentAvatar icon={agentArtIcon(art, color)} size={56} />
        <div className="min-w-0">
          <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">
            {(AGENT_ARTS[art] as Doodle).label}
          </div>
          <div className="text-[12px] text-[var(--text-tertiary)]">Pick a face and a colour</div>
        </div>
      </div>
      <div role="radiogroup" aria-label="Illustration" className="grid grid-cols-5 gap-1.5">
        {AGENT_ART_IDS.map((id) => {
          const selected = id === art;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={(AGENT_ARTS[id] as Doodle).label}
              title={(AGENT_ARTS[id] as Doodle).label}
              name={`${group}-art`}
              onClick={() => onChange(agentArtIcon(id, color))}
              className={cn(
                "easel-press flex aspect-square items-center justify-center rounded-[12px] outline-none transition-shadow focus-visible:shadow-[var(--shadow-focus)]",
                selected
                  ? "bg-[var(--bg-active)] shadow-[inset_0_0_0_1.5px_var(--text-primary)]"
                  : "hover:bg-[var(--bg-hover)]",
              )}
            >
              <AgentAvatar icon={agentArtIcon(id, color)} size={38} />
            </button>
          );
        })}
      </div>
      <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-1.5">
        {AGENT_COLOR_IDS.map((id) => {
          const selected = id === color;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={id}
              title={id.charAt(0).toUpperCase() + id.slice(1)}
              name={`${group}-color`}
              onClick={() => onChange(agentArtIcon(art, id))}
              className="easel-press flex h-[23px] w-[23px] items-center justify-center rounded-full outline-none transition-transform hover:scale-110 focus-visible:shadow-[var(--shadow-focus)]"
              style={{
                background: AGENT_COLORS[id],
                boxShadow: selected ? `0 0 0 2px var(--bg-primary), 0 0 0 3.5px ${INK}` : undefined,
              }}
            >
              {selected ? <Check size={12} style={{ color: INK }} /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Easel Agent's own face: a small canvas standing on an easel, looking back at you, with the AI
 * spark off its shoulder. `working` makes the eyes glance from side to side and the spark turn;
 * otherwise it blinks now and then. Ink follows the text colour, so it works on any surface.
 */
export function EaselAgentFace({
  size = 28,
  working = false,
  className,
  title,
}: {
  size?: number;
  working?: boolean;
  className?: string;
  title?: string;
}) {
  const id = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("agent-face shrink-0", working && "agent-face--working", className)}
    >
      <defs>
        <linearGradient id={id} x1="30" y1="18" x2="44" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7c5cf0" />
          <stop offset="0.5" stopColor="#b05ce6" />
          <stop offset="0.82" stopColor="#e0688f" />
          <stop offset="1" stopColor="#f0995a" />
        </linearGradient>
      </defs>
      <g
        stroke="currentColor"
        strokeWidth={size <= 24 ? 3 : 2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* The easel's legs, behind the canvas. */}
        <path d="M17 33.500l-3.500 9M31 33.500l3.500 9M24 34v6.500" />
        {/* The canvas, tipped a few degrees as if mid-thought. */}
        <path
          className="agent-face__canvas"
          d="M12.200 11.800c7.300-1.500 14.700-1.800 22.100-.9 1.300.2 2.300 1.200 2.500 2.500.8 5.800.7 11.600-.3 17.400-.2 1.300-1.300 2.300-2.600 2.500-6.900 1-13.900 1-20.800 0-1.300-.2-2.300-1.200-2.500-2.500-.9-5.500-.9-11 0-16.500.2-1.300 1.100-2.200 1.600-2.500Z"
          fill="var(--agent-face-paper, var(--bg-primary))"
        />
        <path className="agent-face__smile" d="M20.200 26.500c2.300 2.100 5.300 2.100 7.600 0" />
      </g>
      <g className="agent-face__eyes" fill="currentColor">
        <ellipse cx="19.300" cy="20.700" rx="1.900" ry="2.300" />
        <ellipse cx="28.700" cy="20.700" rx="1.900" ry="2.300" />
      </g>
      <path
        className="agent-face__spark"
        fill={`url(#${id})`}
        d="M38.500 2.500c.4 0 .8.300.9.700l.7 2.400c.4 1.300 1.400 2.300 2.700 2.700l2.400.7a.95.95 0 0 1 0 1.800l-2.400.7c-1.300.4-2.300 1.400-2.700 2.700l-.7 2.400a.95.95 0 0 1-1.800 0l-.7-2.400a4.050 4.050 0 0 0-2.700-2.700l-2.400-.7a.95.95 0 0 1 0-1.800l2.400-.7c1.300-.4 2.300-1.400 2.700-2.700l.7-2.400c.1-.4.500-.7.900-.7Z"
      />
    </svg>
  );
}
