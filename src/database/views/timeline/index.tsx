"use client";

import { cn } from "@/lib/cn";
import { useIsMobile } from "@/lib/use-media-query";
import { Button, iconButtonClass } from "@/ui/button";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import { EmptyState } from "@/ui/empty-state";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";

const ZOOMS = {
  hours: { unitMs: 3_600_000, width: 40, label: "Hours" },
  day: { unitMs: 86_400_000, width: 60, label: "Day" },
  week: { unitMs: 86_400_000, width: 28, label: "Week" },
  biweek: { unitMs: 86_400_000, width: 18, label: "Bi-week" },
  month: { unitMs: 86_400_000, width: 10, label: "Month" },
  quarter: { unitMs: 86_400_000 * 7, width: 24, label: "Quarter" },
  year: { unitMs: 86_400_000 * 30, width: 40, label: "Year" },
} as const;

const ZOOM_ORDER = ["hours", "day", "week", "biweek", "month", "quarter", "year"] as const;
type ZoomKey = (typeof ZOOM_ORDER)[number];

const BAR_HEIGHT = 24;

export function TimelineView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, updateView, setDateWindow } = store;
  const { openRow, updateValue, readOnly } = useDatabase();
  const isMobile = useIsMobile();
  const [origin, setOrigin] = useState(() => new Date(Date.now() - 7 * 86400000));
  const [scrollLeft, setScrollLeft] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [jumpMonth, setJumpMonth] = useCalendarMonth(origin.toISOString());

  const dateProperty = useMemo(
    () =>
      database?.properties.find((p) => p.id === view?.options.dateProperty) ??
      database?.properties.find((p) => p.type === "date"),
    [database, view?.options.dateProperty],
  );
  const endProperty = database?.properties.find((p) => p.id === view?.options.endDateProperty);

  const windowZoom = ZOOMS[(view?.options.zoom ?? "week") as ZoomKey];
  const windowFrom = origin.getTime();
  useEffect(() => {
    if (!view || !dateProperty) return;
    setDateWindow({
      viewId: view.id,
      propertyId: dateProperty.id,
      endPropertyId: endProperty?.id ?? null,
      from: new Date(windowFrom).toISOString(),
      to: new Date(windowFrom + 90 * windowZoom.unitMs).toISOString(),
    });
  }, [view?.id, dateProperty?.id, endProperty?.id, windowFrom, windowZoom.unitMs, setDateWindow]);

  if (!database || !view) return null;
  if (!dateProperty)
    return (
      <EmptyState
        icon={<GanttChart size={18} />}
        title="No date property"
        description="Add a date property to this database to lay its pages out on a timeline."
      />
    );

  const zoomKey = (view.options.zoom ?? "week") as ZoomKey;
  const zoom = ZOOMS[zoomKey];
  const zoomIndex = ZOOM_ORDER.indexOf(zoomKey);
  const setZoom = (next: ZoomKey) => updateView({ options: { zoom: next } });
  const columns = 90;
  const totalWidth = columns * zoom.width;
  // The 320px name column leaves no room for the bars on a phone, so it is
  // suppressed there regardless of the saved view preference.
  const showTable = view.options.showTable !== false && !isMobile;
  const tableProps = (view.options.tablePropertyIds ?? [])
    .map((id) => database.properties.find((p) => p.id === id))
    .filter(Boolean) as PropertyDTO[];

  const dateOf = (row: RowDTO): { start: Date; end: Date } | null => {
    const value = row.values[dateProperty.id] as { start?: string; end?: string } | null;
    if (!value?.start) return null;
    const start = new Date(value.start);
    const endValue = endProperty
      ? ((row.values[endProperty.id] as any)?.start ?? null)
      : (value.end ?? null);
    const end = endValue ? new Date(endValue) : new Date(start.getTime() + 86400000);
    return { start, end };
  };

  const offsetFor = (date: Date) =>
    Math.round(((date.getTime() - origin.getTime()) / zoom.unitMs) * zoom.width);

  const dependencyProperty = view.options.dependencies?.relationPropertyId
    ? database.properties.find((p) => p.id === view.options.dependencies!.relationPropertyId)
    : null;

  const positions = new Map<string, { x: number; width: number; y: number }>();
  rows.forEach((row, index) => {
    const range = dateOf(row);
    if (!range) return;
    const x = offsetFor(range.start);
    const width = Math.max(zoom.width / 2, offsetFor(range.end) - x);
    positions.set(row.id, { x, width, y: index * (BAR_HEIGHT + 8) + 4 });
  });

  const todayX = offsetFor(new Date());

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex items-center gap-0.5">
        <Button
          size="icon"
          variant="subtle"
          className={iconButtonClass}
          aria-label="Earlier"
          onClick={() => setOrigin((o) => new Date(o.getTime() - 14 * 86400000))}
        >
          <ChevronLeft size={16} />
        </Button>
        <button
          type="button"
          className="easel-hover h-7 rounded-[6px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={() => setOrigin(new Date(Date.now() - 7 * 86400000))}
        >
          Today
        </button>
        <Button
          size="icon"
          variant="subtle"
          className={iconButtonClass}
          aria-label="Later"
          onClick={() => setOrigin((o) => new Date(o.getTime() + 14 * 86400000))}
        >
          <ChevronRight size={16} />
        </Button>

        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="easel-hover ml-1 flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <CalendarDays size={14} />
              {origin.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[264px] p-3">
            <Calendar
              month={jumpMonth}
              onMonthChange={setJumpMonth}
              selected={origin.toISOString()}
              onSelect={(parts) => setOrigin(new Date(Date.UTC(parts.y, parts.m - 1, parts.d)))}
            />
          </PopoverContent>
        </Popover>

        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <Tooltip label="Zoom out">
            <button
              type="button"
              className={iconButtonClass}
              aria-label="Zoom out"
              disabled={zoomIndex >= ZOOM_ORDER.length - 1}
              onClick={() => setZoom(ZOOM_ORDER[Math.min(ZOOM_ORDER.length - 1, zoomIndex + 1)]!)}
            >
              <ZoomOut size={16} />
            </button>
          </Tooltip>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover flex h-7 min-w-[72px] items-center justify-center gap-1 rounded-[6px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {zoom.label}
                <ChevronDown size={13} />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[200px]">
              <MenuLabel>Zoom</MenuLabel>
              {ZOOM_ORDER.map((key) => (
                <MenuItem key={key} onSelect={() => setZoom(key)}>
                  {ZOOMS[key].label}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuCheckboxItem
                checked={showTable}
                onCheckedChange={(v) => updateView({ options: { showTable: v } })}
              >
                Show name column
              </MenuCheckboxItem>
              <MenuSeparator />
              <MenuLabel>Date property</MenuLabel>
              {database.properties
                .filter((p) => p.type === "date")
                .map((p) => (
                  <MenuItem
                    key={p.id}
                    onSelect={() => updateView({ options: { dateProperty: p.id } })}
                  >
                    {p.name}
                    {p.id === dateProperty.id ? " ✓" : ""}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
          <Tooltip label="Zoom in">
            <button
              type="button"
              className={iconButtonClass}
              aria-label="Zoom in"
              disabled={zoomIndex <= 0}
              onClick={() => setZoom(ZOOM_ORDER[Math.max(0, zoomIndex - 1)]!)}
            >
              <ZoomIn size={16} />
            </button>
          </Tooltip>
        </span>
      </div>

      <div className="flex overflow-hidden rounded-[8px] border border-[var(--border)]">
        {showTable ? (
          <div className="w-[180px] shrink-0 border-r border-[var(--border)] lg:w-[320px]">
            <div className="h-[32px] border-b border-[var(--border)] bg-[var(--bg-sidebar)] px-2 text-[12px] font-medium leading-[32px] text-[var(--text-tertiary)]">
              Name
            </div>
            {rows.map((row) => (
              <button
                type="button"
                key={row.id}
                onClick={() => openRow(row.id)}
                className="easel-hover flex w-full items-center gap-1.5 border-b border-[var(--border)] px-2 text-left hover:bg-[var(--bg-hover)]"
                style={{ height: BAR_HEIGHT + 8 }}
              >
                <PageIcon icon={row.icon} size={14} fallback={false} />
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  {row.title || "Untitled"}
                </span>
                {tableProps.map((p) => (
                  <span key={p.id} className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                    <PropertyCell
                      property={p}
                      row={row}
                      value={row.values[p.id]}
                      readOnly
                      variant="card"
                      onChange={() => {}}
                    />
                  </span>
                ))}
              </button>
            ))}
          </div>
        ) : null}

        <div
          ref={scrollRef}
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          className="easel-scroll easel-touch-scroll min-w-0 flex-1 overflow-x-auto"
        >
          <div style={{ width: totalWidth, position: "relative" }}>
            <div className="flex h-[32px] border-b border-[var(--border)] bg-[var(--bg-sidebar)]">
              {Array.from({ length: columns }).map((_, i) => {
                const date = new Date(origin.getTime() + i * zoom.unitMs);
                const isMonthStart = date.getUTCDate() === 1;
                return (
                  <div
                    key={i}
                    className={cn(
                      "shrink-0 border-r border-[var(--border)] text-[11px] font-medium leading-[32px] text-[var(--text-tertiary)]",
                      isMonthStart && "font-medium text-[var(--text-secondary)]",
                    )}
                    style={{ width: zoom.width }}
                  >
                    {zoom.width >= 24
                      ? date.toLocaleDateString("en-GB", { day: "numeric" })
                      : isMonthStart
                        ? date.toLocaleDateString("en-GB", { month: "short" })
                        : ""}
                  </div>
                );
              })}
            </div>

            <div className="relative" style={{ height: rows.length * (BAR_HEIGHT + 8) + 16 }}>
              {todayX >= 0 && todayX <= totalWidth ? (
                <div
                  className="absolute top-0 h-full w-px bg-[var(--danger)]"
                  style={{ left: todayX }}
                />
              ) : null}

              <svg className="pointer-events-none absolute inset-0 h-full w-full">
                {dependencyProperty
                  ? rows.flatMap((row) => {
                      const from = positions.get(row.id);
                      if (!from) return [];
                      const deps = (row.values[dependencyProperty.id] as string[]) ?? [];
                      return deps.map((depId) => {
                        const to = positions.get(depId);
                        if (!to) return null;
                        const x1 = from.x + from.width;
                        const y1 = from.y + BAR_HEIGHT / 2;
                        const x2 = to.x;
                        const y2 = to.y + BAR_HEIGHT / 2;
                        return (
                          <path
                            key={`${row.id}-${depId}`}
                            d={`M${x1},${y1} C${x1 + 20},${y1} ${x2 - 20},${y2} ${x2},${y2}`}
                            fill="none"
                            stroke="var(--text-quaternary)"
                            strokeWidth={1.5}
                          />
                        );
                      });
                    })
                  : null}
              </svg>

              {rows.map((row) => {
                const pos = positions.get(row.id);
                if (!pos) return null;
                return (
                  <TimelineBar
                    key={row.id}
                    row={row}
                    x={pos.x}
                    y={pos.y}
                    width={pos.width}
                    unitWidth={zoom.width}
                    unitMs={zoom.unitMs}
                    scrollLeft={scrollLeft}
                    readOnly={readOnly}
                    onOpen={() => openRow(row.id)}
                    onMove={async (deltaDays, resize) => {
                      const value = row.values[dateProperty.id] as any;
                      if (!value?.start) return;
                      const start = new Date(value.start);
                      const end = value.end ? new Date(value.end) : null;
                      if (resize) {
                        await updateValue(row.id, dateProperty.id, {
                          ...value,
                          end: new Date(
                            (end ?? new Date(start.getTime() + 86400000)).getTime() +
                              deltaDays * 86400000,
                          ).toISOString(),
                        });
                      } else {
                        await updateValue(row.id, dateProperty.id, {
                          ...value,
                          start: new Date(start.getTime() + deltaDays * 86400000).toISOString(),
                          end: end
                            ? new Date(end.getTime() + deltaDays * 86400000).toISOString()
                            : undefined,
                        });
                      }
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TimelineBar({
  row,
  x,
  y,
  width,
  unitWidth,
  unitMs,
  scrollLeft,
  readOnly,
  onOpen,
  onMove,
}: {
  row: RowDTO;
  x: number;
  y: number;
  width: number;
  unitWidth: number;
  unitMs: number;
  scrollLeft: number;
  readOnly: boolean;
  onOpen: () => void;
  onMove: (deltaDays: number, resize: boolean) => Promise<void>;
}) {
  const dragRef = useRef<{ startX: number; resize: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const barWidth = Math.max(24, width);
  const labelShift = Math.max(0, Math.min(scrollLeft - (x + offset), barWidth - 56));

  const start = (e: React.MouseEvent, resize: boolean) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { startX: e.clientX, resize };
    const move = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      setOffset(ev.clientX - dragRef.current.startX);
    };
    const up = async (ev: MouseEvent) => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      if (!dragRef.current) return;
      const delta = ev.clientX - dragRef.current.startX;
      const days = Math.round((delta / unitWidth) * (unitMs / 86400000));
      const resizing = dragRef.current.resize;
      dragRef.current = null;
      setOffset(0);
      if (days !== 0) await onMove(days, resizing);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  return (
    <div
      className="easel-hover absolute flex cursor-grab items-center gap-1 overflow-hidden rounded-[4px] bg-[var(--accent)] text-[12px] font-medium text-white shadow-[var(--shadow-card)] hover:bg-[var(--accent-hover)] active:cursor-grabbing"
      style={{
        left: x + offset,
        top: y,
        width: Math.max(24, width),
        height: BAR_HEIGHT,
      }}
      onMouseDown={(e) => start(e, false)}
      onDoubleClick={onOpen}
      role="button"
      tabIndex={0}
      title={row.title || "Untitled"}
    >
      <span
        className="truncate transition-[padding] duration-75"
        style={{ paddingLeft: 8 + labelShift, paddingRight: 8 }}
      >
        {row.title || "Untitled"}
      </span>
      {!readOnly ? (
        <span
          className="absolute right-0 top-0 h-full w-2 cursor-col-resize"
          onMouseDown={(e) => start(e, true)}
        />
      ) : null}
    </div>
  );
}
