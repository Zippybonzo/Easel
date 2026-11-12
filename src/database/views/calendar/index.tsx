"use client";

import { cn } from "@/lib/cn";
import { useWorkspace } from "@/ui/app/providers";
import { Button, iconButtonClass, iconButtonSmClass } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import {
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useEffect, useMemo, useState } from "react";
import type { DatabaseStore } from "../../store";
import { useDatabase } from "../../ui/context";
import { RowContextMenu } from "../../ui/row-context-menu";
import { dayNumber, eventSpan, layoutWeek, shiftedDate } from "./spans";

const DAY_MS = 86400000;
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LANE_HEIGHT = 24;
const HEADER_HEIGHT = 28;
const MAX_LANES = 3;
const MIN_MONTH_LANES = 2;

const startOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export function CalendarView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, updateView, createRow, setDateWindow } = store;
  const { openRow, updateValue, readOnly } = useDatabase();
  const { workspace } = useWorkspace();
  const [cursor, setCursor] = useState(() => new Date());
  const [overflowDay, setOverflowDay] = useState<string | null>(null);

  const dateProperty = useMemo(
    () =>
      database?.properties.find((p) => p.id === view?.options.dateProperty) ??
      database?.properties.find((p) => p.type === "date"),
    [database, view?.options.dateProperty],
  );
  const endProperty = useMemo(
    () =>
      view?.options.endDateProperty
        ? (database?.properties.find((p) => p.id === view.options.endDateProperty) ?? null)
        : null,
    [database, view?.options.endDateProperty],
  );

  const startWeekOn = view?.options.startWeekOn ?? workspace.startWeekOn ?? 1;
  const mode = view?.options.mode ?? "month";
  const showWeekends = view?.options.showWeekends !== false;

  const first = mode === "month" ? startOfMonth(cursor) : cursor;
  const offset = (first.getUTCDay() - startWeekOn + 7) % 7;
  const gridStart = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate() - offset),
  );
  const dayCount = mode === "month" ? 42 : 7;
  const gridStartKey = dayKey(gridStart);

  useEffect(() => {
    if (!view || !dateProperty) return;
    const from = new Date(`${gridStartKey}T00:00:00.000Z`);
    setDateWindow({
      viewId: view.id,
      propertyId: dateProperty.id,
      endPropertyId: endProperty?.id ?? null,
      from: addDays(from, -1).toISOString(),
      to: addDays(from, dayCount + 1).toISOString(),
    });
  }, [view?.id, dateProperty?.id, endProperty?.id, gridStartKey, dayCount, setDateWindow]);

  const spans = useMemo(() => {
    const map = new Map<string, { start: number; end: number }>();
    if (!dateProperty) return map;
    for (const row of rows) {
      const span = eventSpan(row, dateProperty, endProperty);
      if (span) map.set(row.id, span);
    }
    return map;
  }, [rows, dateProperty, endProperty]);

  if (!database || !view) return null;

  if (!dateProperty)
    return (
      <EmptyState
        icon={<CalendarDays size={18} />}
        title="No date property"
        description="Add a date property to this database to lay its pages out on a calendar."
      />
    );

  const orderedLabels = Array.from({ length: 7 }, (_, i) => (i + startWeekOn) % 7);
  const shownLabels = showWeekends
    ? orderedLabels
    : orderedLabels.filter((d) => d !== 0 && d !== 6);
  const columns = shownLabels.length;

  const weeks = Array.from({ length: dayCount / 7 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => addDays(gridStart, w * 7 + i)).filter(
      (d) => showWeekends || (d.getUTCDay() !== 0 && d.getUTCDay() !== 6),
    ),
  );

  const monthLanes = Math.max(
    MIN_MONTH_LANES,
    ...weeks.map((weekDays) =>
      Math.min(MAX_LANES, Math.max(0, ...layoutWeek(weekDays, rows, spans).map((s) => s.lane + 1))),
    ),
  );
  const today = dayKey(new Date());
  const eventsOn = (day: Date) => {
    const n = dayNumber(day.toISOString());
    return rows.filter((r) => {
      const span = spans.get(r.id);
      return span && span.start <= n && span.end >= n;
    });
  };

  const moveEvent = async (rowId: string, fromDay: number, toDay: number) => {
    const row = rows.find((r) => r.id === rowId);
    const delta = toDay - fromDay;
    if (!row || !delta) return;
    await updateValue(rowId, dateProperty.id, shiftedDate(row.values[dateProperty.id], delta));
    if (endProperty && endProperty.id !== dateProperty.id) {
      const endValue = row.values[endProperty.id];
      if (endValue) await updateValue(rowId, endProperty.id, shiftedDate(endValue, delta));
    }
  };

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[16px] font-semibold">
          {cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <Button
            size="icon"
            variant="subtle"
            className={iconButtonClass}
            aria-label="Previous"
            onClick={() =>
              setCursor((c) =>
                mode === "month"
                  ? new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() - 1, 1))
                  : addDays(c, -7),
              )
            }
          >
            <ChevronLeft size={16} />
          </Button>
          <button
            type="button"
            className="easel-hover h-7 rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            onClick={() => setCursor(new Date())}
          >
            Today
          </button>
          <Button
            size="icon"
            variant="subtle"
            className={iconButtonClass}
            aria-label="Next"
            onClick={() =>
              setCursor((c) =>
                mode === "month"
                  ? new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 1))
                  : addDays(c, 7),
              )
            }
          >
            <ChevronRight size={16} />
          </Button>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover ml-1 flex h-7 items-center gap-1 rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {mode === "month" ? "Month" : "Week"}
                <ChevronDown size={13} />
              </button>
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem onSelect={() => updateView({ options: { mode: "month" } })}>Month</MenuItem>
              <MenuItem onSelect={() => updateView({ options: { mode: "week" } })}>Week</MenuItem>
              <MenuItem onSelect={() => updateView({ options: { showWeekends: !showWeekends } })}>
                {showWeekends ? "Hide weekends" : "Show weekends"}
              </MenuItem>
              <MenuLabel>Date property</MenuLabel>
              {database.properties
                .filter((p) => ["date", "created_time", "last_edited_time"].includes(p.type))
                .map((p) => (
                  <MenuItem
                    key={p.id}
                    onSelect={() => updateView({ options: { dateProperty: p.id } })}
                  >
                    {p.name}
                  </MenuItem>
                ))}
              <MenuLabel>End date property</MenuLabel>
              <MenuItem onSelect={() => updateView({ options: { endDateProperty: null } })}>
                None
              </MenuItem>
              {database.properties
                .filter((p) => p.type === "date" && p.id !== dateProperty.id)
                .map((p) => (
                  <MenuItem
                    key={p.id}
                    onSelect={() => updateView({ options: { endDateProperty: p.id } })}
                  >
                    {p.name}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
        </div>
      </div>

      <div className="easel-scroll easel-touch-scroll -mx-1 overflow-x-auto px-1">
        <div
          className="min-w-[var(--calendar-min)] max-sm:min-w-0"
          style={{ "--calendar-min": `${columns * 96}px` } as React.CSSProperties}
        >
          <div
            className="grid"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {shownLabels.map((d) => (
              <div
                key={d}
                className="px-2 pb-1.5 text-right text-[12px] text-[var(--text-tertiary)]"
              >
                {DAY_LABELS[d]}
              </div>
            ))}
          </div>
          <div className="border-t border-[var(--border)]" />
          {weeks.map((weekDays) => {
            const segments = layoutWeek(weekDays, rows, spans);
            // Every week of the month shares one height, as in Notion, so rows never jump.
            const laneCount =
              mode === "month"
                ? monthLanes
                : Math.min(MAX_LANES, Math.max(0, ...segments.map((s) => s.lane + 1)));
            const weekKey = dayKey(weekDays[0]!);
            return (
              <div
                key={weekKey}
                className="relative"
                style={{ minHeight: HEADER_HEIGHT + laneCount * LANE_HEIGHT + 28 }}
              >
                <div
                  className="grid h-full"
                  style={{
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    minHeight: HEADER_HEIGHT + laneCount * LANE_HEIGHT + 28,
                  }}
                >
                  {weekDays.map((day) => {
                    const key = dayKey(day);
                    const inMonth = mode === "week" || day.getUTCMonth() === first.getUTCMonth();
                    const dayEvents = eventsOn(day);
                    const columnIndex = weekDays.indexOf(day);
                    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
                    const hiddenCount = segments.filter(
                      (s) =>
                        s.lane >= MAX_LANES &&
                        columnIndex >= s.colStart &&
                        columnIndex < s.colStart + s.colSpan,
                    ).length;
                    const dayLabel = day.toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    });
                    return (
                      <EntriesContextMenu
                        key={key}
                        entries={[
                          !readOnly && {
                            type: "item",
                            label: `New page on ${dayLabel}`,
                            icon: <CalendarPlus size={15} />,
                            onSelect: () =>
                              createRow({ [dateProperty.id]: { start: `${key}T00:00:00.000Z` } }),
                          },
                          { type: "separator" },
                          {
                            type: "item",
                            label: "Go to today",
                            icon: <CalendarDays size={15} />,
                            onSelect: () => setCursor(new Date()),
                          },
                        ]}
                      >
                        <div
                          className={cn(
                            "group border-b border-r border-[var(--border)] p-1 last:border-r-0",
                            weekend && "bg-[color-mix(in_srgb,var(--bg-sidebar)_50%,transparent)]",
                          )}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={async (e) => {
                            e.preventDefault();
                            const payload = e.dataTransfer.getData("text/easel-row");
                            if (!payload) return;
                            const [rowId, grabbed] = payload.split("|");
                            await moveEvent(rowId!, Number(grabbed), dayNumber(day.toISOString()));
                          }}
                        >
                          <div className="flex items-center justify-between px-1">
                            {!readOnly ? (
                              <button
                                type="button"
                                className={cn(
                                  iconButtonSmClass,
                                  "opacity-0 group-hover:opacity-100",
                                )}
                                onClick={() =>
                                  createRow({
                                    [dateProperty.id]: { start: `${key}T00:00:00.000Z` },
                                  })
                                }
                                aria-label="Add on this day"
                              >
                                <Plus size={13} />
                              </button>
                            ) : null}
                            <span
                              className={cn(
                                "ml-auto flex h-5 min-w-5 items-center justify-center rounded-full text-[13px]",
                                key === today
                                  ? "bg-[var(--danger)] px-1 font-medium text-white"
                                  : inMonth
                                    ? "text-[var(--text-secondary)]"
                                    : "text-[var(--text-tertiary)]",
                              )}
                            >
                              {day.getUTCDate()}
                            </span>
                          </div>
                          {hiddenCount > 0 ? (
                            <Popover
                              open={overflowDay === key}
                              onOpenChange={(open) => setOverflowDay(open ? key : null)}
                            >
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className="easel-hover absolute rounded-[4px] px-1.5 py-0.5 text-left text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                                  style={{
                                    top: HEADER_HEIGHT + MAX_LANES * LANE_HEIGHT,
                                    left: `calc(${(columnIndex / columns) * 100}% + 4px)`,
                                  }}
                                >
                                  +{hiddenCount} more
                                </button>
                              </PopoverTrigger>
                              <PopoverContent className="w-[240px] p-2">
                                {dayEvents.map((row) => (
                                  <RowContextMenu key={row.id} rowId={row.id}>
                                    <button
                                      type="button"
                                      onClick={() => openRow(row.id)}
                                      className="easel-hover flex h-7 w-full items-center gap-1.5 rounded-[4px] px-1.5 text-left text-[13px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
                                    >
                                      <PageIcon icon={row.icon} size={14} fallback={false} />
                                      <span className="truncate">{row.title || "Untitled"}</span>
                                    </button>
                                  </RowContextMenu>
                                ))}
                              </PopoverContent>
                            </Popover>
                          ) : null}
                        </div>
                      </EntriesContextMenu>
                    );
                  })}
                </div>
                <div className="pointer-events-none absolute inset-0">
                  {segments
                    .filter((s) => s.lane < MAX_LANES)
                    .map((s) => (
                      <RowContextMenu key={`${s.row.id}:${weekKey}`} rowId={s.row.id}>
                        <button
                          type="button"
                          draggable={!readOnly}
                          onDragStart={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const cell = rect.width / s.colSpan;
                            const index = Math.min(
                              s.colSpan - 1,
                              Math.max(0, Math.floor((e.clientX - rect.left) / cell)),
                            );
                            const grabbed = dayNumber(weekDays[s.colStart + index]!.toISOString());
                            e.dataTransfer.setData("text/easel-row", `${s.row.id}|${grabbed}`);
                          }}
                          onClick={() => openRow(s.row.id)}
                          className={cn(
                            "pointer-events-auto absolute flex h-[22px] cursor-grab items-center gap-1 bg-[var(--bg-primary)] px-1.5 text-left text-[13px] text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-shadow duration-[var(--dur-fade)] hover:shadow-[var(--shadow-card-hover)] active:cursor-grabbing data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]",
                            s.continuesBefore ? "rounded-l-none" : "rounded-l-[4px]",
                            s.continuesAfter ? "rounded-r-none" : "rounded-r-[4px]",
                          )}
                          style={{
                            top: HEADER_HEIGHT + s.lane * LANE_HEIGHT,
                            left: `calc(${(s.colStart / columns) * 100}% + ${s.continuesBefore ? 0 : 4}px)`,
                            width: `calc(${(s.colSpan / columns) * 100}% - ${
                              (s.continuesBefore ? 0 : 4) + (s.continuesAfter ? 0 : 4)
                            }px)`,
                          }}
                        >
                          <PageIcon icon={s.row.icon} size={12} fallback={false} />
                          <span className="truncate">{s.row.title || "Untitled"}</span>
                        </button>
                      </RowContextMenu>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
