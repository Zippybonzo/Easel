import { Skeleton } from "@/ui/skeleton";

const BARS = [46, 72, 58, 88, 64, 40, 76, 52];

/**
 * A chart view while it loads: the settings bar and a plot as tall as the chart will be, so
 * nothing below moves when the bars arrive. Light enough for the database surface to import.
 */
export function ChartViewSkeleton({
  height,
  toolbar = true,
}: {
  height: number;
  toolbar?: boolean;
}) {
  return (
    <div className="flex flex-col" aria-hidden>
      {toolbar ? (
        <div className="mb-3 flex h-7 items-center gap-2 px-2">
          <Skeleton className="h-[13px] w-[112px]" />
          <Skeleton className="ml-auto h-[12px] w-[64px]" />
        </div>
      ) : null}
      <div style={{ height }} className="flex flex-col pb-[30px] pl-[60px] pr-3 pt-2">
        <div className="easel-skeleton-frame flex min-h-0 flex-1 items-end gap-3 border-b border-[var(--border)] px-4">
          {BARS.map((bar, i) => (
            <Skeleton
              key={`${bar}-${i}`}
              className="flex-1"
              radius="4px 4px 0 0"
              style={{ height: `${bar}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
