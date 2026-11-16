import { Squiggle } from "./squiggle/squiggle";

/**
 * Easel's AI mark: the squiggle. It is the only AI icon in the app, so wherever it appears (a
 * menu entry, a toolbar button, a block) it means the same thing.
 *
 *   tone="color"    purple, for the entry points people look for
 *   tone="violet"   the same; kept for callers that ask for the flat violet
 *   tone="current"  follows the text colour, for menus and dense rows
 *
 * `working` is accepted for the callers that pass it and changes nothing: the mark is an icon,
 * and AI at work shows on the prompt's border (PromptOrbit) and in its "Thinking…" words.
 */
export function AiMark({
  size = 16,
  tone = "color",
  className,
  title,
}: {
  size?: number;
  tone?: "color" | "current" | "violet";
  working?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <Squiggle
      size={size}
      tone={tone === "current" ? "current" : "color"}
      className={["ai-mark", className].filter(Boolean).join(" ")}
      title={title}
    />
  );
}
