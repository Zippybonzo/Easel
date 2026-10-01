"use client";

import { cn } from "@/lib/cn";
import type { DragEvent } from "react";
import { EventBar } from "./event-bar";
import {
  type CalendarEventDTO,
  type Grid,
  type Placed,
  addDays,
  dayIndex,
  layoutBars,
} from "./model";

const LANE_HEIGHT = 24;
const HEADER_HEIGHT = 28;
const MAX_LANES = 4;
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DRAG_TYPE = "text/easel-calendar";

export function startDrag(
  e: DragEvent<HTMLButtonElement>,
  event: CalendarEventDTO,
  days: string[],
  colStart: number,
  colSpan: number,
) {
  const rect = e.currentTarget.getBoundingClientRect();
  const cell = rect.width / colSpan;
  const index = Math.min(colSpan - 1, Math.max(0, Math.floor((e.clientX - rect.left) / cell)));
  e.dataTransfer.setData(DRAG_TYPE, `${event.id}|${days[colStart + index]}`);
  e.dataTransfer.effectAllowed = "move";
}

export function readDrop(e: DragEvent): { id: string; grabbed: string } | null {
  const payload = e.dataTransfer.getData(DRAG_TYPE);
  if (!payload) return null;
  const [id, grabbed] = payload.split("|");
  return id && grabbed ? { id, grabbed } : null;
}

export function MonthGrid({
  grid,
  cursor,
  today,
  startWeekOn,
  placed,
  onOpen,
  onMoveDays,
  onShowDay,
}: {
  grid: Grid;
  cursor: string;
  today: string;
  startWeekOn: number;
  placed: Placed[];
  onOpen: (event: CalendarEventDTO) => void;
  onMoveDays: (id: string, delta: number) => void;
  onShowDay: (day: string) => void;
}) {
  const labels = Array.from({ length: 7 }, (_, i) => DAY_LABELS[(i + startWeekOn) % 7]);
  const weeks = Array.from({ length: grid.count / 7 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => addDays(grid.start, w * 7 + i)),
  );
  const month = cursor.slice(0, 7);

  return (
    <div className="easel-scroll easel-touch-scroll -mx-1 overflow-x-auto px-1">
      <div
        className="overflow-hidden rounded-[10px] border-l border-t border-[var(--border)]"
        style={{ minWidth: 7 * 96 }}
      >
        <div className="grid grid-cols-7">
          {labels.map((label) => (
            <div
              key={label}
              className="border-b border-r border-[var(--border)] bg-[var(--bg-sidebar)] px-2 py-1.5 text-[12px] font-medium text-[var(--text-tertiary)]"
            >
              {label}
            </div>
          ))}
        </div>
        {weeks.map((days) => {
          const bars = layoutBars(days, placed);
          const lanes = Math.min(MAX_LANES, Math.max(0, ...bars.map((b) => b.lane + 1)));
          const height = HEADER_HEIGHT + lanes * LANE_HEIGHT + 24;
          return (
            <div key={days[0]} className="relative" style={{ minHeight: height }}>
              <div className="grid grid-cols-7" style={{ minHeight: height }}>
                {days.map((day, column) => {
                  const hidden = bars.filter(
                    (b) =>
                      b.lane >= MAX_LANES &&
                      column >= b.colStart &&
                      column < b.colStart + b.colSpan,
                  ).length;
                  const isToday = day === today;
                  return (
                    <div
                      key={day}
                      className={cn(
                        "border-b border-r border-[var(--border)] p-1 transition-colors duration-100",
                        day.slice(0, 7) !== month && "bg-[var(--bg-sidebar)]",
                        isToday && "bg-[var(--accent-bg)]",
                      )}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const drop = readDrop(e);
                        if (drop) onMoveDays(drop.id, dayIndex(day) - dayIndex(drop.grabbed));
                      }}
                    >
                      <div className="flex items-center px-1">
                        <span
                          className={cn(
                            "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[12px]",
                            isToday
                              ? "bg-[var(--accent)] font-semibold text-white"
                              : day.slice(0, 7) === month
                                ? "text-[var(--text-secondary)]"
                                : "text-[var(--text-tertiary)]",
                          )}
                        >
                          {Number(day.slice(8))}
                        </span>
                      </div>
                      {hidden > 0 ? (
                        <button
                          type="button"
                          onClick={() => onShowDay(day)}
                          className="easel-hover absolute rounded-[4px] px-1.5 py-0.5 text-left text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                          style={{
                            top: HEADER_HEIGHT + MAX_LANES * LANE_HEIGHT,
                            left: `calc(${(column / 7) * 100}% + 4px)`,
                          }}
                        >
                          +{hidden} more
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <div className="pointer-events-none absolute inset-0">
                {bars
                  .filter((b) => b.lane < MAX_LANES)
                  .map((b) => (
                    <div
                      key={`${b.event.id}:${days[0]}`}
                      className="pointer-events-auto absolute flex"
                      style={{
                        top: HEADER_HEIGHT + b.lane * LANE_HEIGHT,
                        left: `calc(${(b.colStart / 7) * 100}% + ${b.continuesBefore ? 0 : 4}px)`,
                        width: `calc(${(b.colSpan / 7) * 100}% - ${
                          (b.continuesBefore ? 0 : 4) + (b.continuesAfter ? 0 : 4)
                        }px)`,
                      }}
                    >
                      <EventBar
                        event={b.event}
                        showTime
                        continuesBefore={b.continuesBefore}
                        continuesAfter={b.continuesAfter}
                        onOpen={onOpen}
                        onDragStart={(e, event) => startDrag(e, event, days, b.colStart, b.colSpan)}
                        style={{ width: "100%" }}
                      />
                    </div>
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
