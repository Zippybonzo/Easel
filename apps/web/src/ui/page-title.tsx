import { cn } from "@/lib/cn";
import { pageTitle, pageTitleText } from "@/lib/page-title";

/**
 * A page's name wherever pages are listed. An untitled page with content shows its first line,
 * muted, so it reads as a stand-in rather than a title someone typed; with nothing at all it
 * says "Untitled", muted the same way. See `pageTitle` in `@/lib/page-title`.
 */
export function PageTitle({
  title,
  firstLine,
  max,
  className,
  mutedClassName,
}: {
  title: string | null | undefined;
  firstLine?: string | null;
  max?: number;
  className?: string;
  /** Overrides the muted colour, for surfaces whose text is already secondary. */
  mutedClassName?: string;
}) {
  const shown = pageTitle(title, firstLine, max);
  // Hover shows the whole name, even when `max` cut the first line short or CSS truncates it.
  const fullText = pageTitleText(title, firstLine, Number.POSITIVE_INFINITY);
  return (
    <span
      title={fullText}
      className={cn(className, shown.fallback && (mutedClassName ?? "text-[var(--text-tertiary)]"))}
      data-title-fallback={
        shown.fallback ? (shown.untitled ? "untitled" : "first-line") : undefined
      }
    >
      {shown.text}
    </span>
  );
}
