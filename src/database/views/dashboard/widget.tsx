"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ErrorNotice } from "@/ui/error-boundary";
import {
  BarChart3,
  Copy,
  GripVertical,
  Loader2,
  Lock,
  Maximize2,
  Settings2,
  Trash2,
} from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useLatch } from "@/ui/use-latch";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { sourceDatabase, sourceTitle } from "../../sources";
import { type DashboardWidget, type DatabaseDTO, aggregationLabels } from "../../types";
import { ChartCanvas, formatPercent, hasChartData } from "../chart/chart-canvas";
import { DASHBOARD_UNITS, presetOf, widgetDisplayTitle, widgetQuery } from "./config";
import { useDashboard } from "./context";
import { useWidgetData } from "./data";
import { describeFilter, formatFigure, shareOf } from "./format";
import { MiniView } from "./mini-view";
import { presetMeta } from "./presets";
import { WIDGET_CHART_HEIGHTS } from "./skeleton";
import { useInView } from "./use-in-view";
import { type SettingsPanel, WidgetSettings, panelWidth } from "./widget-settings";

// The toolbar is tight, so the focus ring sits inside each button rather than over its neighbours.
const toolButton =
  "easel-hover flex h-6 w-6 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px] hover:text-[var(--text-secondary)] focus-visible:bg-[var(--bg-hover)] focus-visible:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

export function WidgetCard({
  widget,
  rowId,
  narrow,
}: {
  widget: DashboardWidget;
  rowId: string;
  narrow?: boolean;
}) {
  const api = useDashboard();
  const { readOnly } = api;
  const ref = useRef<HTMLElement | null>(null);
  const inView = useInView(ref);
  const [panel, setPanel] = useState<SettingsPanel>("main");
  const editing = api.editing === widget.id;
  const schema = sourceDatabase(api.container, widget.sourceId);
  const source = api.sources.find((s) => s.id === widget.sourceId) ?? null;
  const title = widgetDisplayTitle(widget, source?.accessible ? schema : null);
  const showSource = api.sources.length > 1 && source;

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: widget.id, data: { type: "widget", rowId }, disabled: readOnly });

  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: [transition, "flex-grow var(--dur-panel) var(--ease-out)"]
      .filter(Boolean)
      .join(", "),
    flex: narrow ? undefined : `${widget.width ?? DASHBOARD_UNITS} 1 0%`,
  };

  const body =
    !source || !source.accessible ? (
      <Locked missing={!source} />
    ) : widget.kind === "chart" ? (
      <ChartBody widget={widget} database={schema} active={inView} />
    ) : widget.kind === "number" ? (
      <NumberBody widget={widget} database={schema} active={inView} />
    ) : (
      <ViewBody widget={widget} active={inView} />
    );

  return (
    <section
      ref={(node) => {
        ref.current = node;
        setNodeRef(node);
      }}
      style={style}
      aria-label={title}
      data-widget={widget.id}
      data-kind={widget.kind}
      className={cn(
        "group/widget relative flex min-w-0 flex-col rounded-[12px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)]",
        isDragging && "z-[1] opacity-40",
      )}
    >
      <header className="flex h-[38px] shrink-0 items-center gap-1.5 pl-3.5 pr-2 pt-1">
        <h3
          className="min-w-0 truncate text-[14px] font-medium leading-[20px] text-[var(--text-primary)]"
          title={title}
        >
          {title}
        </h3>
        {showSource ? (
          <span
            className="min-w-0 shrink-[2] truncate text-[12px] text-[var(--text-secondary)]"
            title={sourceTitle(source)}
          >
            {sourceTitle(source)}
          </span>
        ) : null}
      </header>

      <div
        role="toolbar"
        aria-label={`${title} actions`}
        className={cn(
          // 10px outside, 8px buttons, 2px between them: the nested radius.
          "absolute right-2 top-[7px] z-[2] flex items-center gap-px rounded-[10px] bg-[var(--bg-primary)] p-0.5 opacity-0 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] transition-opacity",
          "focus-within:opacity-100 group-hover/widget:opacity-100 group-focus-within/widget:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-100",
          editing && "opacity-100",
        )}
      >
        {readOnly ? null : (
          <Tooltip label="Drag to move" description="Or press space, then use the arrow keys">
            <button
              type="button"
              ref={setActivatorNodeRef}
              className={cn(toolButton, "cursor-grab active:cursor-grabbing")}
              aria-label={`Move ${title}`}
              {...attributes}
              {...listeners}
            >
              <GripVertical size={14} />
            </button>
          </Tooltip>
        )}
        {widget.kind === "view" ? (
          <Tooltip label="Open as full view">
            <button
              type="button"
              className={toolButton}
              aria-label="Open as full view"
              onClick={() => api.expand(widget.id)}
            >
              <Maximize2 size={14} />
            </button>
          </Tooltip>
        ) : null}
        <Popover
          open={editing}
          onOpenChange={(open) => {
            api.setEditing(open ? widget.id : null);
            if (!open) setPanel("main");
          }}
        >
          <Tooltip label={readOnly ? "Widget settings" : "Edit widget"}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={toolButton}
                aria-label={readOnly ? "Widget settings" : "Edit widget"}
              >
                <Settings2 size={14} />
              </button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent
            align="end"
            className={cn(panelWidth(panel), "p-1")}
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <WidgetSettings
              widget={widget}
              panel={panel}
              narrow={narrow}
              onPanel={setPanel}
              onClose={() => {
                api.setEditing(null);
                setPanel("main");
              }}
            />
          </PopoverContent>
        </Popover>
        {readOnly ? null : (
          <>
            <Tooltip label="Duplicate">
              <button
                type="button"
                className={toolButton}
                aria-label="Duplicate widget"
                onClick={() => api.duplicate(widget.id)}
              >
                <Copy size={14} />
              </button>
            </Tooltip>
            <Tooltip label="Delete">
              <button
                type="button"
                className={cn(toolButton, "hover:text-[var(--danger)]")}
                aria-label="Delete widget"
                onClick={() => api.remove(widget.id)}
              >
                <Trash2 size={14} />
              </button>
            </Tooltip>
          </>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col px-3.5 pb-3.5 pt-1">{body}</div>
    </section>
  );
}

/** What a dragged widget looks like under the pointer: light enough to move smoothly. */
export function WidgetGhost({ widget }: { widget: DashboardWidget }) {
  const api = useDashboard();
  const schema = sourceDatabase(api.container, widget.sourceId);
  const meta = presetMeta[presetOf(widget)];
  return (
    <div
      className="flex h-[76px] w-[260px] cursor-grabbing items-center gap-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3.5"
      style={{ boxShadow: "var(--shadow-popover)", rotate: "1.2deg" }}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
        {meta.icon(16)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium">
          {widgetDisplayTitle(widget, schema)}
        </span>
        <span className="block truncate text-[12px] text-[var(--text-secondary)]">
          {meta.label}
        </span>
      </span>
    </div>
  );
}

function Locked({ missing }: { missing: boolean }) {
  return (
    <div className="flex flex-1 items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-3 text-[13px] text-[var(--text-secondary)]">
      <Lock size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      {missing
        ? "This widget’s data source was removed from the database."
        : "You don’t have access to this widget’s data source."}
    </div>
  );
}

function Prompt({ children, height }: { children: ReactNode; height?: number }) {
  return (
    <div
      className="flex flex-1 items-center justify-center px-4 text-center text-[13px] text-[var(--text-secondary)] [text-wrap:balance]"
      style={{ minHeight: height }}
    >
      {children}
    </div>
  );
}

function Refreshing({ show }: { show: boolean }) {
  return (
    <span
      aria-hidden={!show}
      className={cn(
        "pointer-events-none absolute bottom-2.5 right-3 text-[var(--text-tertiary)] transition-opacity",
        show ? "opacity-100" : "opacity-0",
      )}
    >
      <Loader2 size={14} className="easel-spin" />
    </span>
  );
}

function ChartBody({
  widget,
  database,
  active,
}: {
  widget: DashboardWidget;
  database: DatabaseDTO;
  active: boolean;
}) {
  const api = useDashboard();
  const chart = widget.chart!;
  const height = WIDGET_CHART_HEIGHTS[chart.height ?? "medium"];
  const xProperty = database.properties.find((p) => p.id === chart.xAxis.propertyId);
  const query = xProperty ? widgetQuery(widget) : null;
  const entry = useWidgetData(api.container.pageId, query, active);
  const aggregation = chart.yAxis.aggregation ?? "count_all";
  const measureLabel = aggregation === "count_all" ? "Count" : aggregationLabels[aggregation];

  if (!xProperty)
    return (
      <Prompt height={height}>
        {database.properties.length
          ? "Choose a property to chart in the widget’s settings."
          : "Nothing to chart yet."}
      </Prompt>
    );
  if (entry.loading) return <Skeleton className="w-full rounded-[8px]" style={{ height }} />;
  if (entry.error)
    return (
      <div className="flex flex-1 items-center" style={{ minHeight: height }}>
        <ErrorNotice compact title={entry.error} onRetry={entry.retry} />
      </div>
    );
  const data = entry.data?.kind === "chart" ? entry.data.chart : null;
  if (!hasChartData(data)) {
    const filter = describeFilter(widget.filter, database.properties);
    return (
      <div className="flex flex-1 items-center justify-center" style={{ minHeight: height }}>
        <EmptyState
          compact
          className="py-4"
          icon={<BarChart3 size={16} />}
          title="Nothing to chart yet"
          description={
            filter
              ? `No rows match this widget’s filter (${filter}).`
              : `Rows added to ${database.title || "this database"} show up here.`
          }
          action={filter && !api.readOnly ? <ClearWidgetFilter widget={widget} /> : undefined}
        />
      </div>
    );
  }
  return (
    <div
      className={cn(
        "transition-opacity duration-[var(--dur-fade)]",
        entry.refreshing && "opacity-70",
      )}
    >
      <ChartCanvas
        compact
        data={data}
        options={chart}
        height={height}
        measureLabel={measureLabel}
        xLabel={xProperty.name}
      />
      <Refreshing show={entry.refreshing} />
    </div>
  );
}

/** Drops a widget's filter, with an Undo that puts it back. */
function ClearWidgetFilter({ widget }: { widget: DashboardWidget }) {
  const api = useDashboard();
  const { toast } = useToast();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        const previous = widget.filter ?? null;
        api.updateWidget(widget.id, (w) => ({ ...w, filter: null }));
        toast("Filter cleared", {
          action: {
            label: "Undo",
            onClick: () => api.updateWidget(widget.id, (w) => ({ ...w, filter: previous })),
          },
        });
      }}
    >
      Clear filter
    </Button>
  );
}

function NumberBody({
  widget,
  database,
  active,
}: {
  widget: DashboardWidget;
  database: DatabaseDTO;
  active: boolean;
}) {
  const api = useDashboard();
  const number = widget.number!;
  const property = database.properties.find((p) => p.id === number.propertyId);
  const missing = number.aggregation !== "count_all" && !property;
  const query = missing ? null : widgetQuery(widget);
  const entry = useWidgetData(api.container.pageId, query, active);

  if (missing) return <Prompt height={88}>Choose a property in the widget’s settings.</Prompt>;
  if (entry.loading)
    return (
      <div className="flex flex-1 flex-col justify-center gap-2 py-1">
        <Skeleton className="h-[40px] w-[45%] rounded-[8px]" />
        <Skeleton className="h-[12px] w-[70%] rounded-[4px]" />
      </div>
    );
  if (entry.error) return <ErrorNotice compact title={entry.error} onRetry={entry.retry} />;
  const data = entry.data?.kind === "number" ? entry.data.number : null;
  const figure = formatFigure(number.aggregation, data?.value, property);
  const share = number.compare === "total" ? shareOf(data?.value, data?.base?.value) : null;
  const filter = describeFilter(widget.filter, database.properties);
  const measure =
    number.aggregation === "count_all"
      ? data?.rows === 1
        ? "row"
        : "rows"
      : `${aggregationLabels[number.aggregation].toLowerCase()} of ${property?.name ?? ""}`;

  return (
    <div
      className={cn(
        "flex flex-1 flex-col justify-center py-0.5 transition-opacity duration-[var(--dur-fade)]",
        entry.refreshing && "opacity-70",
      )}
    >
      <div
        className="truncate text-[32px] font-semibold leading-[40px] tracking-[-0.02em] tabular-nums text-[var(--text-primary)]"
        title={figure}
      >
        {figure}
      </div>
      {share !== null && data?.base ? (
        <div className="mt-1.5 flex items-center gap-2.5">
          <div className="h-1.5 min-w-[48px] flex-1 overflow-hidden rounded-full bg-[var(--accent-bg)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-[var(--dur-panel)]"
              style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }}
            />
          </div>
          <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
            {formatPercent(share)} of {formatFigure(number.aggregation, data.base.value, property)}
          </span>
        </div>
      ) : null}
      <div className="mt-1 truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
        {filter ? `${capitalise(measure)} where ${filter}` : capitalise(measure)}
      </div>
      <Refreshing show={entry.refreshing} />
    </div>
  );
}

const capitalise = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function ViewBody({ widget, active }: { widget: DashboardWidget; active: boolean }) {
  const api = useDashboard();
  const mounted = useLatch(active);
  if (!mounted) return <Skeleton className="h-[160px] w-full rounded-[8px]" />;
  return (
    <div className="easel-dashboard-view -mx-1 min-w-0">
      <MiniView
        widget={widget}
        parent={api.store}
        readOnly={api.readOnly}
        onChange={(update) => api.updateWidget(widget.id, update)}
        onMutate={api.touch}
        onExpand={() => api.expand(widget.id)}
      />
    </div>
  );
}
