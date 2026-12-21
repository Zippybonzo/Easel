"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { CalendarDays, ChevronLeft, ChevronRight, ListChecks } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../app/providers";
import {
  type CalendarEventDTO,
  MAX_SELECTED_SOURCES,
  addDays,
  addMonths,
  applyMove,
  checkedSources,
  fetchWindow,
  formatRangeTitle,
  gridFor,
  localKey,
  place,
  sourceKey,
} from "./model";
import { MonthGrid } from "./month-grid";
import { type CalendarPrefs, readPrefs, writePrefs } from "./prefs";
import { type SourceDatabase, SourcePanel } from "./source-panel";
import { WeekGrid } from "./week-grid";

export function CalendarScreen() {
  const { workspace, user } = useWorkspace();
  const router = useRouter();
  const { toast } = useToast();
  const startWeekOn = workspace.startWeekOn ?? 1;

  const [databases, setDatabases] = useState<SourceDatabase[] | null>(null);
  const [prefs, setPrefs] = useState<CalendarPrefs | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [events, setEvents] = useState<CalendarEventDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const key = localKey(new Date());
    setToday(key);
    setCursor(key);
    setPrefs(readPrefs(workspace.id, user.id));
    apiGet<{ databases: SourceDatabase[] }>("/api/calendar/sources")
      .then((res) => setDatabases(res.databases))
      .catch(() => {
        setDatabases([]);
        toast("Could not load your calendars", { tone: "error" });
      });
  }, [workspace.id, user.id]);

  const update = useCallback(
    (next: CalendarPrefs) => {
      setPrefs(next);
      writePrefs(workspace.id, user.id, next);
    },
    [workspace.id, user.id],
  );

  const checkedIds = useMemo(() => {
    if (!databases || !prefs) return new Set<string>();
    return new Set(checkedSources(databases, prefs.checked, prefs.optedIn));
  }, [databases, prefs]);

  const sources = useMemo(() => {
    if (!databases || !prefs) return [];
    return databases
      .filter((d) => checkedIds.has(d.id))
      .map((d) => {
        const picked = prefs.picked[d.id];
        const property = d.properties.find((p) => p.id === picked) ?? d.properties[0]!;
        return sourceKey(d.id, property.id);
      });
  }, [databases, prefs, checkedIds]);
  const sourcesParam = sources.join(",");

  const mode = prefs?.mode ?? "month";
  const grid = useMemo(
    () => (cursor ? gridFor(mode, cursor, startWeekOn) : null),
    [mode, cursor, startWeekOn],
  );

  useEffect(() => {
    if (!grid) return;
    if (!sourcesParam) {
      setEvents([]);
      setLoading(false);
      return;
    }
    const id = ++requestId.current;
    const { from, to } = fetchWindow(grid);
    setLoading(true);
    apiGet<{ events: CalendarEventDTO[] }>(
      `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&sources=${encodeURIComponent(sourcesParam)}`,
    )
      .then((res) => {
        if (id === requestId.current) setEvents(res.events);
      })
      .catch(() => {
        if (id === requestId.current) toast("Could not load events", { tone: "error" });
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [grid?.start, grid?.count, sourcesParam]);

  const placed = useMemo(() => events.map(place), [events]);

  const open = useCallback((event: CalendarEventDTO) => router.push(`/${event.id}`), [router]);

  const move = useCallback(
    async (id: string, deltaDays: number, deltaMinutes = 0) => {
      const current = events.find((e) => e.id === id);
      const result = current ? applyMove(current, deltaDays, deltaMinutes) : null;
      if (!current || !result) return;
      setEvents((list) => list.map((e) => (e.id === id ? result.moved : e)));
      try {
        await apiPatch(`/api/rows/${id}/values`, {
          values: { [current.propertyId]: result.value },
        });
      } catch (error) {
        setEvents((list) => list.map((e) => (e.id === id ? current : e)));
        toast(error instanceof ApiError ? error.message : "Could not move the event", {
          tone: "error",
        });
      }
    },
    [events, toast],
  );

  if (!today || !cursor || !grid || !prefs || !databases)
    return (
      <div className="flex flex-col gap-3 px-4 py-4 md:px-6 md:py-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-[480px] w-full" radius={8} />
      </div>
    );

  if (!databases.length)
    return (
      <EmptyState
        icon={<CalendarDays size={16} />}
        title="No calendars yet"
        description="Add a date property to a database and its pages will show up here."
      />
    );

  const step = (direction: 1 | -1) =>
    setCursor(mode === "month" ? addMonths(cursor, direction) : addDays(cursor, 7 * direction));

  const panel = (
    <SourcePanel
      databases={databases}
      checked={checkedIds}
      picked={prefs.picked}
      onToggle={(id) => {
        const next = new Set(checkedIds);
        if (next.has(id)) next.delete(id);
        else if (next.size < MAX_SELECTED_SOURCES) next.add(id);
        const optIn = new Set(databases.filter((d) => d.optIn).map((d) => d.id));
        update({
          ...prefs,
          checked: [...next].filter((x) => !optIn.has(x)),
          optedIn: [...next].filter((x) => optIn.has(x)),
        });
      }}
      onPick={(id, propertyId) =>
        update({ ...prefs, picked: { ...prefs.picked, [id]: propertyId } })
      }
    />
  );

  return (
    <div className="flex flex-col gap-4 px-4 py-4 md:flex-row md:gap-6 md:px-6 md:py-6">
      <aside className="hidden w-[220px] shrink-0 md:block">{panel}</aside>
      <section className="min-w-0 flex-1">
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <h1 className="min-w-0 truncate text-[18px] font-semibold leading-7 tabular-nums">
            {formatRangeTitle(mode, grid, cursor)}
          </h1>
          <div className="flex items-center gap-0.5 max-md:w-full md:ml-auto">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="subtle"
                  className="-ml-2 mr-auto data-[state=open]:bg-[var(--bg-hover)] md:hidden"
                >
                  <ListChecks size={14} aria-hidden /> Calendars
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[260px] p-2" align="start">
                {panel}
              </PopoverContent>
            </Popover>
            <Tooltip label={mode === "month" ? "Previous month" : "Previous week"}>
              <Button
                size="icon"
                variant="subtle"
                aria-label={mode === "month" ? "Previous month" : "Previous week"}
                onClick={() => step(-1)}
              >
                <ChevronLeft size={16} />
              </Button>
            </Tooltip>
            <Button size="sm" variant="subtle" onClick={() => setCursor(today)}>
              Today
            </Button>
            <Tooltip label={mode === "month" ? "Next month" : "Next week"}>
              <Button
                size="icon"
                variant="subtle"
                aria-label={mode === "month" ? "Next month" : "Next week"}
                onClick={() => step(1)}
              >
                <ChevronRight size={16} />
              </Button>
            </Tooltip>
            <div
              role="group"
              aria-label="Calendar view"
              className="ml-2 flex rounded-[6px] bg-[var(--bg-hover)] p-0.5"
            >
              {(["month", "week"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => update({ ...prefs, mode: m })}
                  className={cn(
                    "easel-hover h-6 rounded-[4px] px-2.5 text-[13px] font-medium",
                    mode === m
                      ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {m === "month" ? "Month" : "Week"}
                </button>
              ))}
            </div>
          </div>
        </div>
        {!sources.length ? (
          <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
            No calendars are selected. Tick one to see its dates.
          </p>
        ) : null}
        <div
          aria-busy={loading || undefined}
          className={cn(
            "transition-opacity duration-[var(--dur-fade)] ease-[var(--ease-out)]",
            loading && "opacity-70",
          )}
        >
          {/* Switching between month and week fades the new grid in; stepping stays still. */}
          <div key={mode} className="easel-fade">
            {mode === "month" ? (
              <MonthGrid
                grid={grid}
                cursor={cursor}
                today={today}
                startWeekOn={startWeekOn}
                placed={placed}
                onOpen={open}
                onMoveDays={(id, delta) => delta && move(id, delta)}
                onShowDay={(day) => {
                  setCursor(day);
                  update({ ...prefs, mode: "week" });
                }}
              />
            ) : (
              <WeekGrid grid={grid} today={today} placed={placed} onOpen={open} onMove={move} />
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
