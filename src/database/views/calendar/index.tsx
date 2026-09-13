"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonClass, iconButtonSmClass } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { RowDTO } from "../../types";
import { useDatabase } from "../../ui/context";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const startOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export function CalendarView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, updateView, createRow } = store;
  const { openRow, updateValue, readOnly } = useDatabase();
  const [cursor, setCursor] = useState(() => new Date());
  const [overflowDay, setOverflowDay] = useState<string | null>(null);

  const dateProperty = useMemo(
    () =>
      database?.properties.find((p) => p.id === view?.options.dateProperty) ??
      database?.properties.find((p) => p.type === "date"),
    [database, view?.options.dateProperty],
  );

  if (!database || !view) return null;

  if (!dateProperty)
    return (
      <EmptyState
        icon={<CalendarDays size={18} />}
        title="No date property"
        description="Add a date property to this database to lay its pages out on a calendar."
      />
    );

  const startWeekOn = view.options.startWeekOn ?? 1;
  const mode = view.options.mode ?? "month";
  const showWeekends = view.options.showWeekends !== false;

  const first = mode === "month" ? startOfMonth(cursor) : cursor;
  const offset = (first.getUTCDay() - startWeekOn + 7) % 7;
  const gridStart = addDays(first, -offset);
  const dayCount = mode === "month" ? 42 : 7;
  const days = Array.from({ length: dayCount }, (_, i) => addDays(gridStart, i));
  const visibleDays = showWeekends
    ? days
    : days.filter((d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6);

  const byDay = new Map<string, RowDTO[]>();
  for (const row of rows) {
    const value = row.values[dateProperty.id] as { start?: string; end?: string } | null;
    if (!value?.start) continue;
    const start = new Date(value.start);
    const end = value.end ? new Date(value.end) : start;
    for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
      const key = dayKey(d);
      byDay.set(key, [...(byDay.get(key) ?? []), row]);
    }
  }

  const today = dayKey(new Date());
  const columns = showWeekends ? 7 : 5;

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[16px] font-semibold">
          {cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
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
            className="easel-hover h-7 rounded-[6px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
                className="easel-hover ml-1 flex h-7 items-center gap-1 rounded-[6px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
            </MenuContent>
          </Menu>
        </div>
      </div>

      <div className="easel-scroll easel-touch-scroll -mx-1 overflow-x-auto px-1">
        <div
          className="grid overflow-hidden rounded-[8px] border-l border-t border-[var(--border)]"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            minWidth: `${columns * 96}px`,
          }}
        >
          {DAY_LABELS.slice(0, showWeekends ? 7 : 5).map((label) => (
            <div
              key={label}
              className="border-b border-r border-[var(--border)] bg-[var(--bg-sidebar)] px-2 py-1.5 text-[12px] font-medium text-[var(--text-tertiary)]"
            >
              {label}
            </div>
          ))}
          {visibleDays.map((day) => {
            const key = dayKey(day);
            const events = byDay.get(key) ?? [];
            const shown = events.slice(0, 3);
            const overflow = events.length - shown.length;
            const inMonth = mode === "week" || day.getUTCMonth() === first.getUTCMonth();
            return (
              <div
                key={key}
                className={cn(
                  "group min-h-[120px] border-b border-r border-[var(--border)] p-1 transition-colors duration-100",
                  !inMonth && "bg-[var(--bg-sidebar)] text-[var(--text-tertiary)]",
                  key === today && "bg-[var(--accent-bg)]",
                )}
                onDragOver={(e) => e.preventDefault()}
                onDrop={async (e) => {
                  e.preventDefault();
                  const rowId = e.dataTransfer.getData("text/easel-row");
                  if (!rowId) return;
                  const row = rows.find((r) => r.id === rowId);
                  const existing = row?.values[dateProperty.id] as any;
                  await updateValue(rowId, dateProperty.id, {
                    ...(existing ?? {}),
                    start: new Date(`${key}T09:00:00Z`).toISOString(),
                  });
                }}
              >
                <div className="flex items-center justify-between px-1">
                  <span
                    className={cn(
                      "flex h-5 w-5 items-center justify-center rounded-full text-[12px]",
                      key === today
                        ? "bg-[var(--accent)] font-semibold text-white"
                        : "text-[var(--text-secondary)]",
                    )}
                  >
                    {day.getUTCDate()}
                  </span>
                  {!readOnly ? (
                    <button
                      type="button"
                      className={cn(iconButtonSmClass, "opacity-0 group-hover:opacity-100")}
                      onClick={() =>
                        createRow({
                          [dateProperty.id]: { start: new Date(`${key}T09:00:00Z`).toISOString() },
                        })
                      }
                      aria-label="Add on this day"
                    >
                      <Plus size={13} />
                    </button>
                  ) : null}
                </div>
                <div className="mt-1 flex flex-col gap-1">
                  {shown.map((row) => (
                    <button
                      type="button"
                      key={row.id}
                      draggable={!readOnly}
                      onDragStart={(e) => e.dataTransfer.setData("text/easel-row", row.id)}
                      onClick={() => openRow(row.id)}
                      className="easel-hover flex h-[22px] cursor-grab items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-left text-[12px] hover:bg-[var(--bg-active)] active:cursor-grabbing"
                    >
                      <PageIcon icon={row.icon} size={12} fallback={false} />
                      <span className="truncate">{row.title || "Untitled"}</span>
                    </button>
                  ))}
                  {overflow > 0 ? (
                    <Popover
                      open={overflowDay === key}
                      onOpenChange={(open) => setOverflowDay(open ? key : null)}
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="easel-hover rounded-[4px] px-1.5 py-0.5 text-left text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                        >
                          +{overflow} more
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[240px] p-2">
                        {events.map((row) => (
                          <button
                            type="button"
                            key={row.id}
                            onClick={() => openRow(row.id)}
                            className="easel-hover flex h-7 w-full items-center gap-1.5 rounded-[4px] px-1.5 text-left text-[13px] hover:bg-[var(--bg-hover)]"
                          >
                            <PageIcon icon={row.icon} size={14} fallback={false} />
                            <span className="truncate">{row.title || "Untitled"}</span>
                          </button>
                        ))}
                      </PopoverContent>
                    </Popover>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
