import { cn } from "@/lib/cn";
import { useId } from "react";
import { stillPath, strokeFor } from "./geometry";

/**
 * The AI squiggle: one hand-drawn looping stroke, Easel's icon for AI wherever it appears
 * (menus, toolbars, AI blocks, entry points).
 *
 *   tone="color"    purple, for the entry points people look for
 *   tone="grey"     the quiet grey of a mark at rest
 *   tone="current"  follows the text colour, for menus and dense rows
 *   working         while AI works, the line goes grey and purple runs along it from its start
 *                   to its tip, with grey following behind, again and again (CSS only, so it
 *                   needs no script and stops with the rest of the app's motion; without motion
 *                   it shows purple all along)
 */

export type SquiggleProps = {
  /** A square frame, in px. */
  size?: number;
  tone?: "color" | "grey" | "current";
  /** Purple runs along the line while true. */
  working?: boolean;
  className?: string;
  title?: string;
};

export function Squiggle({
  size = 16,
  tone = "color",
  working = false,
  className,
  title,
}: SquiggleProps) {
  const gradient = useId();
  const frame = { width: size, height: size };
  const d = stillPath(frame);
  const strokeWidth = strokeFor(frame);
  const purple = `url(#${gradient})`;
  // Working: a grey line for the purple to travel along (or the text colour in dense rows).
  const base = working
    ? tone === "current"
      ? "currentColor"
      : "var(--ai-squiggle-rest)"
    : tone === "color"
      ? purple
      : tone === "grey"
        ? "var(--ai-squiggle-rest)"
        : "currentColor";
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("squiggle", working && "squiggle--working", className)}
    >
      {tone === "color" || working ? (
        <defs>
          <linearGradient
            id={gradient}
            x1="0"
            y1={size}
            x2={size}
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" style={{ stopColor: "var(--ai-squiggle-from)" }} />
            <stop offset="1" style={{ stopColor: "var(--ai-squiggle-to)" }} />
          </linearGradient>
        </defs>
      ) : null}
      <path
        d={d}
        stroke={base}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {working ? (
        <path
          className="squiggle__run"
          d={d}
          pathLength={1}
          stroke={purple}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}
