import { EASEL_CANVAS, EASEL_EYES, EASEL_LEGS, EASEL_SMILE, easelStroke } from "@/lib/brand";
import { cn } from "@/lib/cn";
import type { CSSProperties } from "react";

/**
 * Easel's logo (see src/lib/brand.ts): the outlined easel, in the current text colour, with no
 * background. Decorative unless given a `title`. Also the "Easel" icon in the icon picker, where
 * `tight` crops the grid's margin so it sits the same size and weight as Lucide's icons.
 */
export function EaselLogo({
  size = 32,
  className,
  style,
  title,
  tight = false,
}: {
  size?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
  tight?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={tight ? "6 8.7 36 36" : "0 0 48 48"}
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("shrink-0", className)}
      style={style}
    >
      <g
        stroke="currentColor"
        strokeWidth={easelStroke(size)}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={EASEL_LEGS} />
        <path d={EASEL_CANVAS} />
        <path d={EASEL_SMILE} />
      </g>
      <g fill="currentColor">
        {EASEL_EYES.map(([cx, cy]) => (
          <ellipse key={cx} cx={cx} cy={cy} rx={1.9} ry={2.3} />
        ))}
      </g>
    </svg>
  );
}
