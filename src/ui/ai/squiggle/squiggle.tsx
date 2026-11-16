import { cn } from "@/lib/cn";
import { useId } from "react";
import { stillPath, strokeFor } from "./geometry";

/**
 * The AI squiggle: one hand-drawn looping stroke, Easel's icon for AI wherever it appears
 * (menus, toolbars, AI blocks, entry points). It is an icon and nothing more: it doesn't move.
 * When AI is working, the prompt's border says so (see PromptOrbit), not this.
 *
 *   tone="color"    purple, for the entry points people look for
 *   tone="grey"     the quiet grey of a mark at rest
 *   tone="current"  follows the text colour, for menus and dense rows
 */

export type SquiggleProps = {
  /** A square frame, in px. */
  size?: number;
  tone?: "color" | "grey" | "current";
  className?: string;
  title?: string;
};

export function Squiggle({ size = 16, tone = "color", className, title }: SquiggleProps) {
  const gradient = useId();
  const frame = { width: size, height: size };
  const stroke =
    tone === "color"
      ? `url(#${gradient})`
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
      className={cn("squiggle", className)}
    >
      {tone === "color" ? (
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
        d={stillPath(frame)}
        stroke={stroke}
        strokeWidth={strokeFor(frame)}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
