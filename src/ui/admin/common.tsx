import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/time";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-8">{title}</h1>
        {description ? (
          <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Section({
  title,
  children,
  actions,
}: { title: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="mb-8">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

const tones: Record<string, string> = {
  active: "bg-[var(--color-bg-green)] text-[var(--color-text-green)]",
  approved: "bg-[var(--color-bg-green)] text-[var(--color-text-green)]",
  suspended: "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]",
  pending: "bg-[var(--color-bg-yellow)] text-[var(--color-text-yellow)]",
  deleted: "bg-[var(--color-bg-red)] text-[var(--color-text-red)]",
  rejected: "bg-[var(--color-bg-red)] text-[var(--color-text-red)]",
  banned: "bg-[var(--color-bg-red)] text-[var(--color-text-red)]",
  withdrawn: "bg-[var(--color-bg-gray)] text-[var(--color-text-gray)]",
};

export function Badge({ children, tone }: { children: ReactNode; tone?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-[4px] px-1.5 text-[12px] font-medium capitalize",
        tones[tone ?? String(children)] ??
          "bg-[var(--color-bg-gray)] text-[var(--color-text-gray)]",
      )}
    >
      {children}
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
}: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-[12px] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="text-[12px] text-[var(--text-secondary)]">{label}</div>
      <div className="mt-0.5 text-[20px] font-semibold tabular-nums leading-7">{value}</div>
      {hint ? <div className="text-[12px] text-[var(--text-tertiary)]">{hint}</div> : null}
    </div>
  );
}

export const formatBytes = (bytes: number | null | undefined): string => {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
};

export const formatNumber = (n: number | null | undefined): string =>
  n === null || n === undefined ? "-" : n.toLocaleString("en-US");

export function When({ at }: { at: string | null | undefined }) {
  if (!at) return <span className="text-[var(--text-tertiary)]">-</span>;
  return (
    <time dateTime={at} title={at.replace("T", " ").slice(0, 19)} suppressHydrationWarning>
      {relativeTime(at)}
    </time>
  );
}

export function userLabel(user: { username: string; global_name: string | null }): string {
  return user.global_name ? `${user.global_name} (${user.username})` : user.username;
}

export function Sparkline({
  values,
  label,
  className,
}: { values: number[]; label: string; className?: string }) {
  const width = 240;
  const height = 48;
  if (values.length < 2)
    return <div className="text-[13px] text-[var(--text-tertiary)]">No usage recorded yet</div>;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const points = values.map(
    (v, i) =>
      `${(i * step).toFixed(1)},${(height - 4 - ((v - min) / span) * (height - 8)).toFixed(1)}`,
  );
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className={cn("h-12 w-full max-w-[240px] text-[var(--accent)]", className)}
      preserveAspectRatio="none"
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
