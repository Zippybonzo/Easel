import { formatMicros } from "@/ai/models";
import { cn } from "@/lib/cn";

/** How far through a monthly budget a workspace is. No budget means no meter, just the spend. */
export function SpendMeter({
  spendMicros,
  budgetMicros,
  className,
  compact,
}: {
  spendMicros: number;
  budgetMicros: number | null;
  className?: string;
  compact?: boolean;
}) {
  if (budgetMicros === null)
    return (
      <span className={cn("text-[13px] tabular-nums text-[var(--text-secondary)]", className)}>
        {formatMicros(spendMicros)}
        <span className="text-[var(--text-tertiary)]"> · no limit</span>
      </span>
    );
  // A budget of nothing blocks AI from the first call (the server pauses at spend >= budget), so
  // it reads as used up even before anything has been spent.
  const ratio = budgetMicros > 0 ? spendMicros / budgetMicros : 1;
  const pct = Math.min(100, Math.round(ratio * 100));
  const state = ratio >= 1 ? "over" : ratio >= 0.8 ? "near" : "ok";
  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-baseline justify-between gap-2 text-[13px] tabular-nums">
        <span>
          {formatMicros(spendMicros)}
          <span className="text-[var(--text-tertiary)]"> of {formatMicros(budgetMicros)}</span>
        </span>
        {compact ? null : (
          <span
            className={cn(
              "text-[12px]",
              state === "ok" && "text-[var(--text-tertiary)]",
              state === "near" && "text-[var(--color-text-orange)]",
              state === "over" && "text-[var(--danger-text)]",
            )}
          >
            {budgetMicros === 0 ? "AI paused" : state === "over" ? "Budget used up" : `${pct}%`}
          </span>
        )}
      </div>
      <div
        role="meter"
        aria-label="Spent this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-active)]"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-200 ease-out",
            state === "ok" && "bg-[var(--accent)]",
            state === "near" && "bg-[var(--color-text-orange)]",
            state === "over" && "bg-[var(--danger-fill)]",
          )}
          style={{ width: `${Math.max(spendMicros > 0 ? 2 : 0, pct)}%` }}
        />
      </div>
    </div>
  );
}
