"use client";

import { cn } from "@/lib/cn";
import { useWorkspace } from "@/ui/app/providers";
import { iconButtonClass, iconButtonSmClass } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import {
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "@/ui/icons";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useId, useMemo, useState } from "react";
import { viewerTimezone } from "../../properties/date";
import type { DatabaseStore } from "../../store";
import { useDatabase } from "../../ui/context";
import { RowContextMenu } from "../../ui/row-context-menu";
import { toolbarButtonClass } from "../shared";
import { wallParts } from "../timeline/dates";
import { dayNumber, eventSpan, layoutWeek, shiftedDate } from "./spans";

const DAY_MS = 86400000;
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LANE_HEIGHT = 24;
const HEADER_HEIGHT = 28;
const MAX_LANES = 3;
const MIN_MONTH_LANES = 2;
const NO_END = "__none";
// Arrow keys on a focused event move it, as dragging does: a day sideways, a week up or down.
const KEY_DAYS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

const startOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
// Days are UTC midnights (how all-day dates are stored), so today is the viewer's own date
// written that way, not the UTC date, which is a day off for part of every day. It is read in the
// timezone events are placed in, so the highlight agrees with them; without one, the device's date.
const localToday = (tz?: string | null) => {
  if (tz) {
    const p = wallParts(Date.now(), tz);
    return new Date(Date.UTC(p.y, p.m, p.d));
  }
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export function CalendarView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, updateView, createRow, setDateWindow } = store;
  const { openRow, writeCells, readOnly } = useDatabase();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const tz = useMemo(() => viewerTimezone(), []);
  const [cursor, setCursor] = useState(() => localToday(tz));
  const [overflowDay, setOverflowDay] = useState<string | null>(null);
  const hintId = useId();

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
      const span = eventSpan(row, dateProperty, endProperty, tz);
      if (span) map.set(row.id, span);
    }
    return map;
  }, [rows, dateProperty, endProperty, tz]);

  if (!database || !view) return null;

  if (!dateProperty)
    return (
      <EmptyState
        compact
        icon={<CalendarDays size={16} />}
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
  const today = dayKey(localToday(tz));
  // A page made on a day opens at once, so it can be named straight away.
  const newOn = async (key: string) => {
    const row = await createRow({ [dateProperty.id]: { start: `${key}T00:00:00.000Z` } });
    if (row) openRow(row.id);
  };
  const eventsOn = (day: Date) => {
    const n = dayNumber(day.toISOString());
    return rows.filter((r) => {
      const span = spans.get(r.id);
      return span && span.start <= n && span.end >= n;
    });
  };

  // Created and edited times can be shown on a calendar but not moved.
  const movable = !readOnly && dateProperty.type === "date";
  const moveEvent = async (rowId: string, fromDay: number, toDay: number) => {
    const row = rows.find((r) => r.id === rowId);
    const delta = toDay - fromDay;
    if (!row || !delta) return;
    // Start and end go in one write, so a failure cannot move one and not the other.
    const values: Record<string, unknown> = {
      [dateProperty.id]: shiftedDate(row.values[dateProperty.id], delta),
    };
    if (endProperty && endProperty.id !== dateProperty.id) {
      const endValue = row.values[endProperty.id];
      if (endValue) values[endProperty.id] = shiftedDate(endValue, delta);
    }
    try {
      await writeCells([{ pageId: rowId, values }]);
    } catch {
      toast("That event could not be moved", { tone: "error" });
    }
  };

  return (
    <div className="flex flex-col">
      <span id={hintId} hidden>
        {movable
          ? "Press Enter to open it. The left and right arrows move it by a day, up and down by a week."
          : "Press Enter to open it."}
      </span>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate text-[16px] font-semibold">
          {cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <Tooltip label={mode === "month" ? "Previous month" : "Previous week"}>
            <button
              type="button"
              className={iconButtonClass}
              aria-label={mode === "month" ? "Previous month" : "Previous week"}
              onClick={() =>
                setCursor((c) =>
                  mode === "month"
                    ? new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() - 1, 1))
                    : addDays(c, -7),
                )
              }
            >
              <ChevronLeft size={16} />
            </button>
          </Tooltip>
          <button
            type="button"
            className={toolbarButtonClass}
            onClick={() => setCursor(localToday(tz))}
          >
            Today
          </button>
          <Tooltip label={mode === "month" ? "Next month" : "Next week"}>
            <button
              type="button"
              className={iconButtonClass}
              aria-label={mode === "month" ? "Next month" : "Next week"}
              onClick={() =>
                setCursor((c) =>
                  mode === "month"
                    ? new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 1))
                    : addDays(c, 7),
                )
              }
            >
              <ChevronRight size={16} />
            </button>
          </Tooltip>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className={cn(toolbarButtonClass, "ml-1 gap-1")}
                aria-label="Calendar options"
              >
                {mode === "month" ? "Month" : "Week"}
                <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[220px]">
              <MenuRadioGroup
                value={mode}
                onValueChange={(next) =>
                  updateView({ options: { mode: next === "week" ? "week" : "month" } })
                }
              >
                <MenuRadioItem value="month">Month</MenuRadioItem>
                <MenuRadioItem value="week">Week</MenuRadioItem>
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuCheckboxItem
                checked={showWeekends}
                onCheckedChange={(on) => updateView({ options: { showWeekends: on } })}
              >
                Show weekends
              </MenuCheckboxItem>
              <MenuSeparator />
              <MenuLabel>Date property</MenuLabel>
              <MenuRadioGroup
                value={dateProperty.id}
                onValueChange={(id) => updateView({ options: { dateProperty: id } })}
              >
                {database.properties
                  .filter((p) => ["date", "created_time", "last_edited_time"].includes(p.type))
                  .map((p) => (
                    <MenuRadioItem key={p.id} value={p.id}>
                      {p.name}
                    </MenuRadioItem>
                  ))}
              </MenuRadioGroup>
              <MenuLabel>End date property</MenuLabel>
              <MenuRadioGroup
                value={endProperty?.id ?? NO_END}
                onValueChange={(id) =>
                  updateView({ options: { endDateProperty: id === NO_END ? null : id } })
                }
              >
                <MenuRadioItem value={NO_END}>None</MenuRadioItem>
                {database.properties
                  .filter((p) => p.type === "date" && p.id !== dateProperty.id)
                  .map((p) => (
                    <MenuRadioItem key={p.id} value={p.id}>
                      {p.name}
                    </MenuRadioItem>
                  ))}
              </MenuRadioGroup>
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
                className="px-2 pb-1.5 text-right text-[12px] text-[var(--text-secondary)]"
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
                            onSelect: () => void newOn(key),
                          },
                          { type: "separator" },
                          {
                            type: "item",
                            label: "Go to today",
                            icon: <CalendarDays size={15} />,
                            onSelect: () => setCursor(localToday(tz)),
                          },
                        ]}
                      >
                        <div
                          className={cn(
                            // A container, so its “+” can step aside when the day is too narrow for it.
                            "group @container border-b border-r border-[var(--border)] p-1 last:border-r-0",
                            weekend && "bg-[color-mix(in_srgb,var(--bg-sidebar)_50%,transparent)]",
                          )}
                          // Double-clicking an empty part of a day makes a page on it (the “+” does too).
                          onDoubleClick={(e) => {
                            if (readOnly || (e.target as HTMLElement).closest("button")) return;
                            void newOn(key);
                          }}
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
                                  "easel-hover-reveal text-[var(--text-tertiary)] @max-[44px]:hidden",
                                )}
                                onClick={() => void newOn(key)}
                                aria-label={`New page on ${dayLabel}`}
                              >
                                <Plus size={14} />
                              </button>
                            ) : null}
                            <span
                              aria-current={key === today ? "date" : undefined}
                              className={cn(
                                "ml-auto flex h-5 min-w-5 items-center justify-center rounded-full text-[13px] tabular-nums",
                                key === today
                                  ? "bg-[var(--danger-fill)] px-1 font-medium text-white"
                                  : inMonth
                                    ? "text-[var(--text-primary)]"
                                    : "text-[var(--text-secondary)]",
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
                                  aria-label={`+${hiddenCount} more on ${dayLabel}`}
                                  className="easel-hover absolute rounded-[4px] px-1.5 py-0.5 text-left text-[12px] font-medium tabular-nums text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
                                  style={{
                                    top: HEADER_HEIGHT + MAX_LANES * LANE_HEIGHT,
                                    left: `calc(${(columnIndex / columns) * 100}% + 4px)`,
                                  }}
                                >
                                  +{hiddenCount} more
                                </button>
                              </PopoverTrigger>
                              <PopoverContent className="w-[240px] p-1">
                                <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                                  {dayLabel}
                                </div>
                                {dayEvents.map((row) => (
                                  <RowContextMenu key={row.id} rowId={row.id}>
                                    <button
                                      type="button"
                                      onClick={() => openRow(row.id)}
                                      className="easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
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
                          data-event={s.row.id}
                          draggable={movable}
                          aria-describedby={hintId}
                          onKeyDown={(e) => {
                            const delta = KEY_DAYS[e.key];
                            if (!movable || !delta || e.altKey || e.metaKey || e.ctrlKey) return;
                            const span = spans.get(s.row.id);
                            if (!span) return;
                            e.preventDefault();
                            void moveEvent(s.row.id, span.start, span.start + delta);
                            // Into another week it is another element: keep the focus on the event.
                            const id = s.row.id;
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLElement>(`[data-event="${CSS.escape(id)}"]`)
                                ?.focus(),
                            );
                          }}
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
                            "pointer-events-auto absolute flex h-[22px] items-center gap-1 bg-[var(--bg-primary)] px-1.5 text-left text-[13px] text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)] data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]",
                            movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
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
                          <PageIcon icon={s.row.icon} size={14} fallback={false} />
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
