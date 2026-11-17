"use client";

import { cn } from "@/lib/cn";
import { PageContextMenu } from "@/ui/app/page-actions";
import { useEffect, useMemo, useRef, useState } from "react";
import { EventBar, chipStyle } from "./event-bar";
import {
  type CalendarEventDTO,
  type Grid,
  HOUR_HEIGHT,
  type Placed,
  addDays,
  dayIndex,
  formatTime,
  layoutBars,
  layoutDay,
  snapMinutes,
} from "./model";
import { readDrop, startDrag } from "./month-grid";

const LANE_HEIGHT = 24;
const MAX_LANES = 4;
const GUTTER = 52;
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Drag = { id: string; startX: number; startY: number; dx: number; dy: number; moved: boolean };

export function WeekGrid({
  grid,
  today,
  placed,
  onOpen,
  onMove,
}: {
  grid: Grid;
  today: string;
  placed: Placed[];
  onOpen: (event: CalendarEventDTO) => void;
  onMove: (id: string, days: number, minutes: number) => void;
}) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(grid.start, i)), [grid]);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR_HEIGHT * 7.5;
  }, [grid.start]);

  const lane = placed.filter((p) => p.event.allDay || p.startKey !== p.endKey);
  const timed = placed.filter((p) => !p.event.allDay && p.startKey === p.endKey);
  const bars = layoutBars(days, lane);
  const laneCount = Math.min(MAX_LANES, Math.max(1, ...bars.map((b) => b.lane + 1)));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const onPointerDown = (e: React.PointerEvent, event: CalendarEventDTO) => {
    if (!event.canEdit || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: event.id, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, moved: false });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    setDrag((d) => {
      if (!d) return d;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      return { ...d, dx, dy, moved: d.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4 };
    });
  };
  const onPointerUp = (e: React.PointerEvent, event: CalendarEventDTO) => {
    const current = drag;
    setDrag(null);
    if (!current || current.id !== event.id) return;
    if (!current.moved) return onOpen(event);
    const width = (columns.current?.getBoundingClientRect().width ?? 0) / 7;
    const deltaDays = width ? Math.round(current.dx / width) : 0;
    const deltaMinutes = snapMinutes(current.dy);
    if (deltaDays || deltaMinutes) onMove(event.id, deltaDays, deltaMinutes);
  };

  return (
    <div className="easel-scroll easel-touch-scroll -mx-1 overflow-x-auto px-1">
      <div
        className="overflow-hidden rounded-[8px] border border-[var(--border)]"
        style={{ minWidth: GUTTER + 7 * 72 }}
      >
        <div className="flex border-b border-[var(--border)] bg-[var(--bg-sidebar)]">
          <div style={{ width: GUTTER }} className="shrink-0" />
          <div className="grid flex-1 grid-cols-7">
            {days.map((day) => {
              const isToday = day === today;
              return (
                <div
                  key={day}
                  className={cn(
                    "flex items-center justify-center gap-1 border-l border-[var(--border)] py-1 text-[12px] font-medium",
                    isToday ? "text-[var(--accent)]" : "text-[var(--text-secondary)]",
                  )}
                  aria-current={isToday ? "date" : undefined}
                >
                  {DAY_LABELS[new Date(`${day}T00:00:00Z`).getUTCDay()]}
                  <span
                    className={cn(
                      "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[12px] tabular-nums",
                      isToday && "bg-[var(--accent-fill)] font-semibold text-white",
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex border-b border-[var(--border)]">
          <div
            style={{ width: GUTTER }}
            className="shrink-0 pr-2 pt-[7px] text-right text-[11px] leading-[16px] text-[var(--text-tertiary)]"
          >
            All day
          </div>
          <div className="relative flex-1" style={{ minHeight: laneCount * LANE_HEIGHT + 8 }}>
            <div className="absolute inset-0 grid grid-cols-7">
              {days.map((day) => (
                <div
                  key={day}
                  className={cn(
                    "border-l border-[var(--border)]",
                    day === today && "bg-[var(--accent-bg)]",
                  )}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const drop = readDrop(e);
                    if (drop) onMove(drop.id, dayIndex(day) - dayIndex(drop.grabbed), 0);
                  }}
                />
              ))}
            </div>
            <div className="pointer-events-none relative">
              {bars
                .filter((b) => b.lane < MAX_LANES)
                .map((b) => (
                  <div
                    key={b.event.id}
                    className="pointer-events-auto absolute flex"
                    style={{
                      top: 4 + b.lane * LANE_HEIGHT,
                      left: `calc(${(b.colStart / 7) * 100}% + ${b.continuesBefore ? 0 : 3}px)`,
                      width: `calc(${(b.colSpan / 7) * 100}% - ${
                        (b.continuesBefore ? 0 : 3) + (b.continuesAfter ? 0 : 3)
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
        </div>

        <div
          ref={scroller}
          className="easel-scroll easel-touch-scroll relative overflow-y-auto"
          style={{ height: "min(64vh, 640px)" }}
        >
          <div className="relative flex" style={{ height: HOUR_HEIGHT * 24 }}>
            <div style={{ width: GUTTER }} className="shrink-0">
              {Array.from({ length: 24 }, (_, hour) => (
                <div
                  key={hour}
                  className="relative pr-2 text-right text-[11px] tabular-nums text-[var(--text-tertiary)]"
                  style={{ height: HOUR_HEIGHT }}
                >
                  {hour === 0 ? null : (
                    <span className="absolute -top-2 right-2">
                      {new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric" })}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div ref={columns} className="relative grid flex-1 grid-cols-7">
              {days.map((day) => {
                const blocks = layoutDay(
                  day,
                  timed.filter((p) => p.startKey === day).map((p) => p.event),
                );
                return (
                  <div
                    key={day}
                    className={cn(
                      "relative border-l border-[var(--border)]",
                      day === today && "bg-[var(--accent-bg)]",
                    )}
                    style={{
                      backgroundImage:
                        "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                      backgroundSize: `100% ${HOUR_HEIGHT}px`,
                    }}
                  >
                    {blocks.map((block) => {
                      const active = drag?.id === block.event.id && drag.moved;
                      return (
                        <PageContextMenu
                          key={block.event.id}
                          page={{
                            id: block.event.id,
                            title: block.event.title,
                            icon: block.event.icon,
                          }}
                          linksOnly
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => onPointerDown(e, block.event)}
                            onPointerMove={onPointerMove}
                            onPointerUp={(e) => onPointerUp(e, block.event)}
                            onPointerCancel={() => setDrag(null)}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== " ") return;
                              e.preventDefault();
                              onOpen(block.event);
                            }}
                            onClick={() => {
                              if (!block.event.canEdit) onOpen(block.event);
                            }}
                            className={cn(
                              "absolute overflow-hidden transition-[filter] duration-[var(--dur-hover)] ease-[var(--ease-out)] rounded-[4px] px-1.5 py-0.5 text-[12px] leading-[15px] text-[var(--text-primary)] hover:brightness-95",
                              block.event.canEdit
                                ? "cursor-grab touch-none active:cursor-grabbing"
                                : "cursor-pointer",
                              active && "z-20 opacity-80 shadow-[var(--shadow-popover)]",
                            )}
                            style={{
                              ...chipStyle(block.event.databaseId),
                              top: block.top,
                              height: Math.max(block.height - 1, 18),
                              left: `calc(${(block.column / block.columns) * 100}% + 1px)`,
                              width: `calc(${100 / block.columns}% - 3px)`,
                              transform: active
                                ? `translate(${drag.dx}px, ${drag.dy}px)`
                                : undefined,
                            }}
                          >
                            <div className="truncate font-medium">
                              {block.event.title || "Untitled"}
                            </div>
                            {block.height >= 34 ? (
                              <div className="truncate tabular-nums text-[var(--text-secondary)]">
                                {formatTime(block.event.start)}
                              </div>
                            ) : null}
                          </div>
                        </PageContextMenu>
                      );
                    })}
                    {day === today ? (
                      <div
                        className="pointer-events-none absolute left-0 right-0 z-10 h-px bg-[var(--danger)]"
                        style={{ top: (nowMinutes / 60) * HOUR_HEIGHT }}
                      >
                        <span className="absolute -left-1 -top-[3px] h-[7px] w-[7px] rounded-full bg-[var(--danger)]" />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
