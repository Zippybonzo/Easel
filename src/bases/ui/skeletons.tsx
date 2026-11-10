import { Skeleton } from "@/ui/skeleton";
import { FOOTER_H, GUTTER, HEADER_H } from "./grid/layout";

const WIDTHS = ["64%", "42%", "78%", "35%", "58%", "70%", "46%"];
const COLS = [240, 180, 150, 180, 130, 180];

/** The grid's wireframe: same gutter, header, row and footer heights as the real grid. */
export function GridSkeleton({ rowHeight = 33, rows = 14 }: { rowHeight?: number; rows?: number }) {
  return (
    <div className="flex h-full flex-col overflow-hidden" aria-hidden>
      <div className="flex shrink-0 border-b border-[var(--border)]" style={{ height: HEADER_H }}>
        <div className="shrink-0 border-r border-[var(--border)]" style={{ width: GUTTER }} />
        {COLS.map((w, i) => (
          <div
            key={i}
            className="flex shrink-0 items-center gap-1.5 border-r border-[var(--border)] px-2"
            style={{ width: w }}
          >
            <Skeleton className="h-[13px] w-[13px]" />
            <Skeleton className="h-[11px]" style={{ width: i ? "48%" : "36%" }} />
          </div>
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="flex shrink-0 border-b border-[var(--border)]"
          style={{ height: rowHeight }}
        >
          <div
            className="flex shrink-0 items-center border-r border-[var(--border)] pl-3"
            style={{ width: GUTTER }}
          >
            <Skeleton className="h-[10px] w-[14px]" />
          </div>
          {COLS.map((w, c) => (
            <div
              key={c}
              className="flex shrink-0 items-center border-r border-[var(--border)] px-2"
              style={{ width: w }}
            >
              <Skeleton
                className="h-[12px]"
                style={{ width: WIDTHS[(r * 3 + c * 5) % WIDTHS.length] }}
              />
            </div>
          ))}
        </div>
      ))}
      <div className="flex-1" />
      <div className="shrink-0 border-t border-[var(--border)]" style={{ height: FOOTER_H }} />
    </div>
  );
}

export function BoardSkeleton() {
  return (
    <div className="flex h-full gap-3 overflow-hidden p-4" aria-hidden>
      {[3, 2, 4, 1].map((n, i) => (
        <div key={i} className="flex w-[264px] shrink-0 flex-col gap-2">
          <Skeleton className="h-[20px] w-[90px]" />
          {Array.from({ length: n }).map((_, j) => (
            <Skeleton key={j} className="h-[92px] w-full" radius={10} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardsSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3 p-4" aria-hidden>
      {Array.from({ length: 8 }).map((_, i) => (
        <Skeleton key={i} className="h-[220px] w-full" radius={12} />
      ))}
    </div>
  );
}

export function CalendarGridSkeleton() {
  return (
    <div className="flex h-full flex-col p-4" aria-hidden>
      <Skeleton className="mb-3 h-[22px] w-[160px]" />
      <div className="grid flex-1 grid-cols-7 gap-px">
        {Array.from({ length: 35 }).map((_, i) => (
          <Skeleton key={i} className="h-full min-h-[90px] w-full" radius={4} />
        ))}
      </div>
    </div>
  );
}

/** The whole base before its schema arrives: header, tab bar, table tabs, toolbar, grid. */
export function BaseSkeleton({ name }: { name?: string | null }) {
  return (
    <div className="flex h-full flex-col" aria-hidden>
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--border)] px-4">
        <Skeleton className="h-[22px] w-[22px]" radius={6} />
        {name ? (
          <span className="text-[15px] font-semibold">{name}</span>
        ) : (
          <Skeleton className="h-[16px] w-[140px]" />
        )}
        <div className="ml-6 flex gap-4">
          {[44, 84, 72, 48].map((w, i) => (
            <Skeleton key={i} className="h-[13px]" style={{ width: w }} />
          ))}
        </div>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-4 border-b border-[var(--border)] px-4">
        {[80, 64, 96].map((w, i) => (
          <Skeleton key={i} className="h-[13px]" style={{ width: w }} />
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[220px] shrink-0 flex-col gap-2 border-r border-[var(--border)] p-3 md:flex">
          <Skeleton className="h-[26px] w-full" radius={8} />
          <Skeleton className="h-[14px] w-[70%]" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center gap-3 border-b border-[var(--border)] px-4">
            {[86, 54, 52, 44, 56].map((w, i) => (
              <Skeleton key={i} className="h-[13px]" style={{ width: w }} />
            ))}
          </div>
          <div className="min-h-0 flex-1">
            <GridSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a base page shows while it loads, with the name of the base already in place. */
export function BasePendingSkeleton({ title }: { title: string | null }) {
  return (
    <div
      className="easel-skeleton-chain"
      style={{ height: "calc(100dvh - var(--easel-banner-height, 0px) - var(--topbar-height))" }}
      aria-busy="true"
    >
      <span className="sr-only" role="status">
        Loading base
      </span>
      <BaseSkeleton name={title} />
    </div>
  );
}
