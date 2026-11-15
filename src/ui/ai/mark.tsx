import { cn } from "@/lib/cn";
import { useId } from "react";

/**
 * Easel's AI mark: a four-point spark with a smaller one off its shoulder. Original artwork.
 * It is the only AI icon in the app, so wherever it appears it means the same thing.
 *
 *   tone="color"    the violet-to-amber gradient, for the entry points people look for
 *   tone="current"  inherits the text colour, for menus and dense rows
 *   working         the big spark turns and the small one pulses while AI is busy
 */
export function AiMark({
  size = 16,
  tone = "color",
  working = false,
  className,
  title,
}: {
  size?: number;
  tone?: "color" | "current" | "violet";
  working?: boolean;
  className?: string;
  title?: string;
}) {
  const id = useId();
  const fill = tone === "color" ? `url(#${id})` : "currentColor";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn("ai-mark", working && "ai-mark--working", className)}
      style={tone === "current" ? { color: "currentColor" } : undefined}
    >
      {tone === "color" ? (
        <defs>
          <linearGradient id={id} x1="2" y1="21" x2="22" y2="3" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#7c5cf0" />
            <stop offset="0.5" stopColor="#b05ce6" />
            <stop offset="0.82" stopColor="#e0688f" />
            <stop offset="1" stopColor="#f0995a" />
          </linearGradient>
        </defs>
      ) : null}
      <path
        className="ai-mark__big"
        fill={fill}
        d="M9.5 3.5c.42 0 .78.28.9.68l1.13 3.8a4.4 4.4 0 0 0 2.97 2.97l3.8 1.13a.94.94 0 0 1 0 1.8l-3.8 1.13a4.4 4.4 0 0 0-2.97 2.97l-1.13 3.8a.94.94 0 0 1-1.8 0l-1.13-3.8a4.4 4.4 0 0 0-2.97-2.97l-3.8-1.13a.94.94 0 0 1 0-1.8l3.8-1.13A4.4 4.4 0 0 0 7.47 7.98l1.13-3.8c.12-.4.48-.68.9-.68Z"
      />
      <path
        className="ai-mark__small"
        fill={fill}
        d="M18.5 1.75c.3 0 .57.2.66.5l.42 1.42c.2.66.72 1.18 1.38 1.38l1.42.42a.69.69 0 0 1 0 1.32l-1.42.42c-.66.2-1.18.72-1.38 1.38l-.42 1.42a.69.69 0 0 1-1.32 0l-.42-1.42a2.06 2.06 0 0 0-1.38-1.38l-1.42-.42a.69.69 0 0 1 0-1.32l1.42-.42c.66-.2 1.18-.72 1.38-1.38l.42-1.42c.09-.3.36-.5.66-.5Z"
      />
    </svg>
  );
}
