import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/time";
import { ScreenHeader, ScreenSection } from "@/ui/app/screen";
import { Chip } from "@/ui/chip";
import Link from "next/link";
import type { ReactNode } from "react";

/** The admin console's title block: the same proportions as every workspace screen. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return <ScreenHeader title={title} description={description} actions={actions} />;
}

export function Section({
  title,
  children,
  actions,
}: { title: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <ScreenSection title={title} action={actions}>
      {children}
    </ScreenSection>
  );
}

/** The one-line explanation under a section heading. */
export function SectionNote({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 max-w-[60ch] px-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
      {children}
    </p>
  );
}

const STATUS_COLORS: Record<string, string> = {
  active: "green",
  approved: "green",
  suspended: "orange",
  pending: "yellow",
  deleted: "red",
  rejected: "red",
  banned: "red",
  withdrawn: "gray",
  running: "green",
  on: "green",
  paused: "yellow",
  concluded: "gray",
  draft: "gray",
  off: "gray",
  archived: "gray",
};

/** A state pill (active, suspended, banned…) drawn with the shared status chip colours. */
export function Badge({ children, tone }: { children: ReactNode; tone?: string }) {
  const key = (tone ?? String(children)).toLowerCase();
  return (
    <Chip variant="status" color={STATUS_COLORS[key] ?? "gray"} className="shrink-0 capitalize">
      {children}
    </Chip>
  );
}

/** A small label beside a name, such as "You". */
export function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[18px] shrink-0 items-center rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
      {children}
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
  href,
}: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="truncate text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1 truncate text-[20px] font-semibold leading-7 tabular-nums">{value}</div>
      {hint ? (
        <div className="truncate text-[12px] tabular-nums text-[var(--text-tertiary)]">{hint}</div>
      ) : null}
    </>
  );
  const className =
    "block min-w-0 rounded-[8px] bg-[var(--bg-primary)] px-3.5 py-3 shadow-[var(--shadow-card)]";
  return href ? (
    <Link
      href={href}
      className={cn(
        className,
        "outline-none transition-shadow hover:shadow-[var(--shadow-card-hover)] focus-visible:shadow-[var(--shadow-focus)]",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Two to four mutually exclusive filters over one list, as links so the filter lives in the URL. */
export function FilterTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { label: string; href: string; active: boolean; count?: number }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-0.5">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={cn(
            "easel-hover flex h-7 items-center rounded-[6px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
            tab.active
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
          )}
        >
          {tab.label}
          {tab.count ? (
            <span className="ml-1.5 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
              {tab.count.toLocaleString("en-US")}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

/** A list's address: `base` with whichever of `params` have a value. */
export function listHref(
  base: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

/** The `page` query parameter: a whole number from 1. */
export const parsePage = (raw: string | undefined): number => {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100_000) : 1;
};

/**
 * A sortable list's state from its query. No `sort` means the list's own order (`active` is
 * undefined); `dir` defaults to descending, which is what most columns want first.
 */
export function parseSort<K extends string>(
  sort: string | undefined,
  dir: string | undefined,
  allowed: readonly K[],
): { active: K | undefined; dir: "asc" | "desc" } {
  const active = allowed.find((k) => k === sort);
  return { active, dir: dir === "asc" ? "asc" : "desc" };
}

/** Where a column header goes: its own sort, or the other direction if it already is. */
export function sortLink<K extends string>(
  state: { active: K | undefined; dir: "asc" | "desc" },
  key: K,
  firstDir: "asc" | "desc",
): { sort: K; dir: "asc" | "desc"; direction: "asc" | "desc" | undefined } {
  const current = state.active === key;
  return {
    sort: key,
    dir: current ? (state.dir === "asc" ? "desc" : "asc") : firstDir,
    direction: current ? state.dir : undefined,
  };
}

/** Shown in a cell or tile that has no value. */
export const EMPTY = "—";

export const formatBytes = (bytes: number | null | undefined): string => {
  if (bytes === null || bytes === undefined) return EMPTY;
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
  n === null || n === undefined ? EMPTY : n.toLocaleString("en-US");

export function When({ at }: { at: string | null | undefined }) {
  if (!at) return <span className="text-[var(--text-tertiary)]">{EMPTY}</span>;
  return (
    <time
      dateTime={at}
      title={at.replace("T", " ").slice(0, 19)}
      className="tabular-nums"
      suppressHydrationWarning
    >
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
    return (
      <div className="flex h-12 items-center text-[13px] text-[var(--text-tertiary)]">
        No usage recorded yet
      </div>
    );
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
