import { cn } from "@/lib/cn";
import { Squiggle } from "./squiggle/squiggle";

/**
 * Easel's AI mark: Easel Agent's squiggle, held still. It is the only AI icon in the app, so
 * wherever it appears (a menu entry, a toolbar button, a block) it reads as the agent's hand.
 *
 *   tone="color"    purple all along, for the entry points people look for
 *   tone="violet"   the same; kept for callers that ask for the flat violet
 *   tone="current"  follows the text colour, for menus and dense rows
 *   working         purple runs along the line, grey following, while AI is busy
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
  const lit = tone !== "current" && !working;
  return (
    <Squiggle
      size={size}
      still
      lit={lit}
      working={working}
      tone={tone === "current" ? "current" : "grey"}
      className={cn("ai-mark", className)}
      title={title}
    />
  );
}
