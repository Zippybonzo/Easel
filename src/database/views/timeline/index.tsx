"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useRef, useState } from "react";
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

const BAR_HEIGHT = 24;

export function TimelineView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, updateView } = store;
  const { openRow, updateValue, readOnly } = useDatabase();
  const [origin, setOrigin] = useState(() => new Date(Date.now() - 7 * 86400000));
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const dateProperty = useMemo(
    () =>
      database?.properties.find((p) => p.id === view?.options.dateProperty) ??
      database?.properties.find((p) => p.type === "date"),
    [database, view?.options.dateProperty],
  );
  const endProperty = database?.properties.find((p) => p.id === view?.options.endDateProperty);

  if (!database || !view) return null;
  if (!dateProperty)
    return (
      <p className="py-16 text-center text-[14px] text-[var(--text-secondary)]">
        Add a date property to use the timeline.
      </p>
    );

  const zoom = ZOOMS[view.options.zoom ?? "week"];
  const columns = 90;
  const totalWidth = columns * zoom.width;
  const showTable = view.options.showTable;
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
      <div className="mb-2 flex items-center gap-1">
        <Button
          size="icon"
          variant="subtle"
          aria-label="Earlier"
          onClick={() => setOrigin((o) => new Date(o.getTime() - 14 * 86400000))}
        >
          <ChevronLeft size={16} />
        </Button>
        <Button
          size="sm"
          variant="subtle"
          onClick={() => setOrigin(new Date(Date.now() - 7 * 86400000))}
        >
          Today
        </Button>
        <Button
          size="icon"
          variant="subtle"
          aria-label="Later"
          onClick={() => setOrigin((o) => new Date(o.getTime() + 14 * 86400000))}
        >
          <ChevronRight size={16} />
        </Button>
        <Menu>
          <MenuTrigger asChild>
            <Button size="sm" variant="subtle" className="ml-auto">
              {zoom.label}
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>Zoom</MenuLabel>
            {Object.entries(ZOOMS).map(([key, value]) => (
              <MenuItem key={key} onSelect={() => updateView({ options: { zoom: key as any } })}>
                {value.label}
              </MenuItem>
            ))}
            <MenuItem onSelect={() => updateView({ options: { showTable: !showTable } })}>
              {showTable ? "Hide table" : "Show table"}
            </MenuItem>
            <MenuLabel>Date property</MenuLabel>
            {database.properties
              .filter((p) => p.type === "date")
              .map((p) => (
                <MenuItem
                  key={p.id}
                  onSelect={() => updateView({ options: { dateProperty: p.id } })}
                >
                  {p.name}
                </MenuItem>
              ))}
          </MenuContent>
        </Menu>
      </div>

      <div className="flex overflow-hidden rounded-[6px] border border-[var(--border)]">
        {showTable ? (
          <div className="w-[320px] shrink-0 border-r border-[var(--border)]">
            <div className="h-[32px] border-b border-[var(--border)] px-2 text-[12px] leading-[32px] text-[var(--text-tertiary)]">
              Name
            </div>
            {rows.map((row) => (
              <button
                type="button"
                key={row.id}
                onClick={() => openRow(row.id)}
                className="flex w-full items-center gap-1.5 border-b border-[var(--border)] px-2 text-left"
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

        <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto easel-scroll">
          <div style={{ width: totalWidth, position: "relative" }}>
            <div className="flex h-[32px] border-b border-[var(--border)]">
              {Array.from({ length: columns }).map((_, i) => {
                const date = new Date(origin.getTime() + i * zoom.unitMs);
                const isMonthStart = date.getUTCDate() === 1;
                return (
                  <div
                    key={i}
                    className={cn(
                      "shrink-0 border-r border-[var(--border)] text-[11px] leading-[32px] text-[var(--text-tertiary)]",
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
  readOnly: boolean;
  onOpen: () => void;
  onMove: (deltaDays: number, resize: boolean) => Promise<void>;
}) {
  const dragRef = useRef<{ startX: number; resize: boolean } | null>(null);
  const [offset, setOffset] = useState(0);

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
      className="absolute flex cursor-grab items-center gap-1 rounded-[4px] bg-[var(--accent)] px-2 text-[12px] text-white"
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
    >
      <span className="truncate">{row.title || "Untitled"}</span>
      {!readOnly ? (
        <span
          className="absolute right-0 top-0 h-full w-2 cursor-col-resize"
          onMouseDown={(e) => start(e, true)}
        />
      ) : null}
    </div>
  );
}
