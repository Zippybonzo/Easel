import type { DashboardOptions, DashboardWidget } from "@/database/types";
import { Skeleton } from "@/ui/skeleton";

/** Plot heights inside a chart widget; here so the wireframe can match them. */
export const WIDGET_CHART_HEIGHTS = { small: 168, medium: 232, large: 340 };

const TYPICAL: DashboardWidget[][] = [
  [
    { id: "a", kind: "number", sourceId: "", width: 6 },
    { id: "b", kind: "number", sourceId: "", width: 6 },
  ],
  [
    { id: "c", kind: "chart", sourceId: "", width: 6 },
    { id: "d", kind: "chart", sourceId: "", width: 6 },
  ],
];

function bodyHeight(widget: DashboardWidget): number {
  if (widget.kind === "chart") return WIDGET_CHART_HEIGHTS[widget.chart?.height ?? "medium"];
  if (widget.kind === "number") return 64;
  return 160;
}

/**
 * A dashboard while its view loads, drawn from the saved layout: one card per widget at its
 * width and height, so the widgets land where the wireframe was. With no layout yet it draws a
 * typical one (two figures over two charts).
 */
export function DashboardSkeleton({ dashboard }: { dashboard?: DashboardOptions | null }) {
  // A saved dashboard with no widgets opens on its "Build your dashboard" card.
  if (dashboard && !dashboard.rows?.length)
    return (
      <div
        className="easel-skeleton-frame flex h-[392px] flex-col items-center gap-3 rounded-[12px] border border-dashed border-[var(--border-strong)] pt-10"
        aria-hidden
      >
        <Skeleton className="h-10 w-10" radius={12} />
        <Skeleton className="h-[14px] w-[160px]" />
        <Skeleton className="h-[12px] w-[300px] max-w-[80%]" />
      </div>
    );
  const rows: DashboardWidget[][] = dashboard?.rows?.length
    ? dashboard.rows.map((row) => row.widgets)
    : TYPICAL;
  return (
    <div className="flex flex-col gap-4 pb-2 pt-3" aria-hidden>
      {rows.map((widgets, r) => (
        <div
          key={widgets.map((w) => w.id).join() || r}
          className="flex flex-row gap-3 max-[600px]:flex-col"
        >
          {widgets.map((widget) => (
            <div
              key={widget.id}
              className="easel-skeleton-frame flex min-w-0 flex-col rounded-[12px] shadow-[var(--shadow-card)]"
              style={{ flex: `${widget.width ?? 12 / widgets.length} 1 0%` }}
            >
              <div className="flex h-[38px] items-center pl-3.5 pt-1">
                <Skeleton className="h-[13px] w-[40%]" />
              </div>
              <div className="px-3.5 pb-3.5 pt-1">
                {widget.kind === "number" ? (
                  <div className="flex flex-col justify-center gap-2" style={{ height: 64 }}>
                    <Skeleton className="h-[34px] w-[45%]" radius={8} />
                    <Skeleton className="h-[11px] w-[60%]" />
                  </div>
                ) : (
                  <Skeleton className="w-full" radius={8} style={{ height: bodyHeight(widget) }} />
                )}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
