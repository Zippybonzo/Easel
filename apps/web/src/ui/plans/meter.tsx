import { usageRatio } from "@/server/plans/catalog";

/** A usage bar that warms up near the limit and turns red at it. */
export function Meter({
  label,
  used,
  limit,
  format,
}: {
  label: string;
  used: number;
  limit: number;
  format: (n: number) => string;
}) {
  const ratio = usageRatio(used, limit);
  const pct = Math.min(100, Math.round((ratio ?? (used > 0 ? 1 : 0)) * 100));
  const level =
    ratio !== null && ratio >= 1 ? "full" : ratio !== null && ratio >= 0.8 ? "warn" : "ok";
  return (
    <div className="py-2.5" data-settings-row>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="text-[var(--text-secondary)]">{label}</span>
        <span className="tabular-nums">
          <span className="font-medium">{format(used)}</span>
          <span className="text-[var(--text-tertiary)]"> of {format(limit)}</span>
        </span>
      </div>
      <div
        className="easel-meter mt-1.5"
        data-level={level}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
