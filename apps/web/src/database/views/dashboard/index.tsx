"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { dragDropAnimation } from "@/lib/motion";
import { Button } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { LayoutDashboard, Plus, X } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Fragment,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { sourceDatabase, sourceTitle } from "../../sources";
import type { DatabaseStore } from "../../store";
import type { DashboardOptions, DashboardRow, ViewDTO } from "../../types";
import { useDatabase } from "../../ui/context";
import { newRowClass } from "../shared";
import {
  DASHBOARD_UNITS,
  MAX_WIDGETS_PER_ROW,
  compactDashboard,
  createWidget,
  dashboardOf,
  duplicateWidget,
  findWidget,
  insertWidget,
  locateWidget,
  moveWidget,
  presetOf,
  removeWidget,
  resizeAt,
  stableJson,
  starterDashboard,
  starterWidgets,
  trustDashboard,
  updateWidget,
  widgetDisplayTitle,
} from "./config";
import { type DashboardApi, DashboardContext, useDashboard } from "./context";
import { invalidateWidgets } from "./data";
import { MiniView } from "./mini-view";
import { presetMeta } from "./presets";
import { useNarrow } from "./use-in-view";
import { WidgetCard, WidgetGhost } from "./widget";
import { AddWidget } from "./widget-picker";

const REFRESH_MS = { open: 0, minute: 60_000, five_minutes: 300_000 } as const;
const FOCUS_STALE_MS = 30_000;
const MUTATION_SETTLE_MS = 450;

export function DashboardView({ store }: { store: DatabaseStore; inline?: boolean }) {
  const { container, view, updateView, sources } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const stored = view?.options.dashboard;
  const saved = useMemo(() => dashboardOf(view?.options), [stored]);
  const [draft, setDraft] = useState<DashboardOptions | null>(null);
  const config = draft ?? saved;
  const latest = useRef(saved);
  if (!draft) latest.current = saved;
  const [editing, setEditing] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const containerId = container?.pageId ?? "";

  const commit = useCallback(
    (next: DashboardOptions) => {
      const clean = trustDashboard(compactDashboard(next));
      latest.current = clean;
      void updateView({ options: { dashboard: clean } });
    },
    [updateView],
  );

  const update = useCallback(
    (change: (dashboard: DashboardOptions) => DashboardOptions) => {
      if (readOnly) return;
      const next = change(latest.current);
      if (next !== latest.current) commit(next);
    },
    [commit, readOnly],
  );

  const touchTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const touch = useCallback(
    (sourceId: string) => {
      const timers = touchTimers.current;
      const pending = timers.get(sourceId);
      if (pending) clearTimeout(pending);
      timers.set(
        sourceId,
        setTimeout(() => {
          timers.delete(sourceId);
          invalidateWidgets({ containerId, sourceId });
        }, MUTATION_SETTLE_MS),
      );
    },
    [containerId],
  );

  useEffect(() => {
    const timers = touchTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!containerId) return;
    const onFocus = () => {
      if (document.visibilityState === "visible")
        invalidateWidgets({ containerId, olderThan: FOCUS_STALE_MS });
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const every = REFRESH_MS[config.refresh ?? "open"];
    const interval = every
      ? setInterval(() => {
          if (document.visibilityState === "visible")
            invalidateWidgets({ containerId, olderThan: every - 1000 });
        }, every)
      : null;
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      if (interval) clearInterval(interval);
    };
  }, [containerId, config.refresh]);

  const schemaKey = useMemo(
    () =>
      stableJson(
        sources.map((s) => [
          s.id,
          s.accessible,
          s.properties.map((p) => [p.id, p.type, p.config, p.options?.map((o) => [o.id, o.name])]),
        ]),
      ),
    [sources],
  );
  const firstSchema = useRef(schemaKey);
  useEffect(() => {
    if (firstSchema.current === schemaKey) return;
    firstSchema.current = schemaKey;
    invalidateWidgets({ containerId });
  }, [schemaKey, containerId]);

  const defaultSourceId = view?.databaseId ?? containerId;

  const api = useMemo<DashboardApi | null>(() => {
    if (!container) return null;
    return {
      store,
      container,
      readOnly,
      config,
      sources,
      defaultSourceId,
      update,
      updateWidget: (id, change) => update((d) => updateWidget(d, id, change)),
      addWidget: (preset, target, sourceId) => {
        const schema = sourceDatabase(container, sourceId ?? defaultSourceId);
        const widget = createWidget(preset, {
          id: schema.pageId,
          title: schema.title,
          properties: schema.properties,
        });
        const next = insertWidget(latest.current, widget, target);
        if (next === latest.current) {
          toast("This dashboard is full. Remove a widget to add another.", { tone: "error" });
          return;
        }
        commit(next);
        setEditing(widget.id);
      },
      duplicate: (id) => {
        const result = duplicateWidget(latest.current, id);
        if (!result.id) {
          toast("This dashboard is full. Remove a widget to add another.", { tone: "error" });
          return;
        }
        commit(result.dashboard);
      },
      remove: (id) => {
        const at = locateWidget(latest.current, id);
        const widget = findWidget(latest.current, id);
        if (!at || !widget) return;
        const row = latest.current.rows[at.rowIndex]!;
        const alone = row.widgets.length === 1;
        commit(removeWidget(latest.current, id));
        if (editing === id) setEditing(null);
        toast("Widget deleted", {
          action: {
            label: "Undo",
            onClick: () =>
              update((d) =>
                insertWidget(
                  d,
                  widget,
                  alone || !d.rows.some((r) => r.id === row.id)
                    ? { newRowAt: at.rowIndex }
                    : { rowId: row.id, index: at.index },
                ),
              ),
          },
        });
      },
      editing,
      setEditing,
      expand: setExpanded,
      touch,
    };
  }, [
    store,
    container,
    readOnly,
    config,
    sources,
    defaultSourceId,
    update,
    commit,
    editing,
    touch,
    toast,
  ]);

  if (!api || !view) return null;

  return (
    <DashboardContext.Provider value={api}>
      {config.rows.length ? (
        <DashboardGrid setDraft={setDraft} commit={commit} />
      ) : (
        <DashboardEmpty onStart={(next) => commit(next)} sourceId={defaultSourceId} />
      )}
      {expanded ? (
        <ExpandedWidget
          widgetId={expanded}
          viewOwner={view.ownerBlockId ?? null}
          onClose={() => setExpanded(null)}
        />
      ) : null}
    </DashboardContext.Provider>
  );
}

const announcer = (title: (id: string) => string): Announcements => ({
  onDragStart: ({ active }) => `Picked up ${title(String(active.id))}.`,
  onDragOver: ({ active, over }) =>
    over
      ? `${title(String(active.id))} is over ${describeTarget(String(over.id), title)}.`
      : undefined,
  onDragEnd: ({ active, over }) =>
    over
      ? `Dropped ${title(String(active.id))} at ${describeTarget(String(over.id), title)}.`
      : `Dropped ${title(String(active.id))}.`,
  onDragCancel: ({ active }) => `Stopped moving ${title(String(active.id))}.`,
});

const describeTarget = (id: string, title: (id: string) => string) =>
  id.startsWith("gap:")
    ? "a new row"
    : id.startsWith("row:")
      ? "the end of a row"
      : `the place of ${title(id)}`;

const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const gap = within.find((c) => String(c.id).startsWith("gap:"));
  if (gap) return [gap];
  const widgets = within.filter(
    (c) => args.droppableContainers.find((d) => d.id === c.id)?.data.current?.type === "widget",
  );
  if (widgets.length) return widgets;
  const row = within.find((c) => String(c.id).startsWith("row:"));
  if (row) {
    const rowId = String(row.id).slice(4);
    const inRow = args.droppableContainers.filter(
      (d) => d.data.current?.type === "widget" && d.data.current?.rowId === rowId,
    );
    return inRow.length ? closestCenter({ ...args, droppableContainers: inRow }) : [row];
  }
  return closestCenter(args);
};

function DashboardGrid({
  setDraft,
  commit,
}: {
  setDraft: (draft: DashboardOptions | null) => void;
  commit: (next: DashboardOptions) => void;
}) {
  const api = useDashboard();
  const { config, readOnly } = api;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overGap, setOverGap] = useState<number | null>(null);
  const working = useRef<DashboardOptions | null>(null);
  const before = useRef<DashboardOptions | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const narrow = useNarrow(root);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const titleOf = (id: string) => {
    const widget = findWidget(working.current ?? config, id);
    return widget
      ? widgetDisplayTitle(widget, sourceDatabase(api.container, widget.sourceId))
      : "widget";
  };

  const finish = () => {
    working.current = null;
    before.current = null;
    setActiveId(null);
    setOverGap(null);
    setDraft(null);
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    working.current = config;
    before.current = config;
    setActiveId(String(active.id));
    setDraft(config);
    api.setEditing(null);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const current = working.current;
    if (!current || !over) return setOverGap(null);
    const data = over.data.current;
    if (data?.type === "gap") return setOverGap(data.index as number);
    setOverGap(null);
    const from = locateWidget(current, String(active.id));
    if (!from) return;
    let rowIndex: number;
    let index: number;
    if (data?.type === "widget") {
      const at = locateWidget(current, String(over.id));
      if (!at) return;
      rowIndex = at.rowIndex;
      const translated = active.rect.current.translated;
      const after = translated
        ? translated.left + translated.width / 2 > over.rect.left + over.rect.width / 2
        : false;
      index = at.index + (after ? 1 : 0);
    } else if (data?.type === "row") {
      rowIndex = current.rows.findIndex((r) => r.id === data.rowId);
      if (rowIndex < 0) return;
      index = current.rows[rowIndex]!.widgets.length;
    } else return;
    if (rowIndex === from.rowIndex) return;
    const target = current.rows[rowIndex]!;
    if (target.widgets.length >= MAX_WIDGETS_PER_ROW) return;
    const next = moveWidget(current, String(active.id), { rowId: target.id, index }, undefined, {
      keepEmptyRows: true,
    });
    if (next === current) return;
    working.current = next;
    setDraft(next);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    let next = working.current ?? config;
    const id = String(active.id);
    const data = over?.data.current;
    if (data?.type === "gap") next = moveWidget(next, id, { newRowAt: data.index as number });
    else if (data?.type === "widget" && over) {
      const from = locateWidget(next, id);
      const to = locateWidget(next, String(over.id));
      if (from && to && from.rowIndex === to.rowIndex && from.index !== to.index)
        next = moveWidget(next, id, { rowId: next.rows[to.rowIndex]!.id, index: to.index });
    }
    const start = before.current ?? config;
    const changed = stableJson(compactDashboard(next)) !== stableJson(compactDashboard(start));
    finish();
    if (changed) commit(next);
  };

  const active = activeId ? findWidget(config, activeId) : null;
  const dragging = !!activeId;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={finish}
      accessibility={{
        announcements: announcer(titleOf),
        screenReaderInstructions: {
          draggable:
            "To move a widget, press space or enter. Use the arrow keys to move it, then press space or enter again to drop it, or escape to cancel.",
        },
      }}
    >
      <div
        ref={root}
        className="easel-dashboard flex flex-col pb-2 pt-1"
        data-dragging={dragging || undefined}
        data-narrow={narrow || undefined}
      >
        <RowGap index={0} first over={overGap === 0} dragging={dragging} />
        {config.rows.map((row, i) => (
          <Fragment key={row.id}>
            <RowView row={row} narrow={narrow} setDraft={setDraft} commit={commit} />
            <RowGap
              index={i + 1}
              last={i === config.rows.length - 1}
              over={overGap === i + 1}
              dragging={dragging}
            />
          </Fragment>
        ))}
        {readOnly ? null : (
          <div className="flex">
            <AddWidget target={{ newRowAt: config.rows.length }}>
              <button
                type="button"
                className={cn(
                  newRowClass,
                  "h-8 data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)] disabled:pointer-events-none disabled:opacity-40",
                )}
              >
                <Plus size={14} aria-hidden /> Add a widget
              </button>
            </AddWidget>
          </div>
        )}
      </div>
      <DragOverlay dropAnimation={dragDropAnimation()}>
        {active ? <WidgetGhost widget={active} /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function RowGap({
  index,
  first,
  last,
  over,
  dragging,
}: {
  index: number;
  first?: boolean;
  last?: boolean;
  over: boolean;
  dragging: boolean;
}) {
  const api = useDashboard();
  const { setNodeRef } = useDroppable({ id: `gap:${index}`, data: { type: "gap", index } });
  const canAdd = !api.readOnly && !first && !last && !dragging;
  return (
    <div
      ref={setNodeRef}
      className={cn("group/gap relative flex items-center", first ? "h-2" : "h-4")}
      aria-hidden={!canAdd}
    >
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[var(--accent)] transition-opacity duration-[var(--dur-hover)]",
          over ? "opacity-100" : "opacity-0",
        )}
      />
      {canAdd ? (
        <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center justify-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/gap:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          <div className="absolute inset-x-0 top-1/2 h-px bg-[var(--border-strong)]" />
          <AddWidget target={{ newRowAt: index }} align="center">
            <button
              type="button"
              aria-label="Add a widget here"
              className="easel-hover relative flex h-5 items-center gap-0.5 rounded-full bg-[var(--bg-primary)] pl-1 pr-2 text-[12px] text-[var(--text-secondary)] shadow-[0_0_0_1px_var(--border-strong)] hover:text-[var(--text-primary)] data-[state=open]:text-[var(--text-primary)]"
            >
              <Plus size={14} aria-hidden /> Add a widget
            </button>
          </AddWidget>
        </div>
      ) : null}
    </div>
  );
}

function RowView({
  row,
  narrow,
  setDraft,
  commit,
}: {
  row: DashboardRow;
  narrow: boolean;
  setDraft: (draft: DashboardOptions | null) => void;
  commit: (next: DashboardOptions) => void;
}) {
  const api = useDashboard();
  const { setNodeRef, isOver } = useDroppable({
    id: `row:${row.id}`,
    data: { type: "row", rowId: row.id },
  });
  const element = useRef<HTMLDivElement | null>(null);
  const room = row.widgets.length < MAX_WIDGETS_PER_ROW && !api.readOnly;

  return (
    <div
      ref={(node) => {
        element.current = node;
        setNodeRef(node);
      }}
      className="group/row relative"
      data-row={row.id}
    >
      <SortableContext
        items={row.widgets.map((w) => w.id)}
        strategy={narrow ? verticalListSortingStrategy : horizontalListSortingStrategy}
      >
        <div className={narrow ? "flex flex-col gap-3" : "flex flex-row"}>
          {row.widgets.map((widget, i) => (
            <Fragment key={widget.id}>
              {i > 0 && !narrow ? (
                <ResizeHandle
                  row={row}
                  leftIndex={i - 1}
                  rowElement={element}
                  setDraft={setDraft}
                  commit={commit}
                />
              ) : null}
              <WidgetCard widget={widget} rowId={row.id} narrow={narrow} />
            </Fragment>
          ))}
          {row.widgets.length === 0 ? (
            <div
              className={cn(
                "flex h-[96px] flex-1 items-center justify-center rounded-[8px] border border-dashed text-[13px] text-[var(--text-secondary)] transition-colors",
                isOver
                  ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                  : "border-[var(--border-strong)]",
              )}
            >
              Drop a widget here
            </div>
          ) : null}
        </div>
      </SortableContext>
      {room && row.widgets.length && !narrow ? (
        <div className="absolute -right-8 top-0 flex h-full items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          <AddWidget
            target={{ rowId: row.id, index: row.widgets.length }}
            align="start"
            side="right"
          >
            <button
              type="button"
              aria-label="Add a widget to this row"
              className="easel-hover easel-press flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]"
            >
              <Plus size={14} />
            </button>
          </AddWidget>
        </div>
      ) : null}
    </div>
  );
}

function ResizeHandle({
  row,
  leftIndex,
  rowElement,
  setDraft,
  commit,
}: {
  row: DashboardRow;
  leftIndex: number;
  rowElement: React.RefObject<HTMLDivElement | null>;
  setDraft: (draft: DashboardOptions | null) => void;
  commit: (next: DashboardOptions) => void;
}) {
  const api = useDashboard();
  const [active, setActive] = useState(false);
  const start = useRef<{
    x: number;
    unit: number;
    base: DashboardOptions;
    row: DashboardRow;
  } | null>(null);
  const left = row.widgets[leftIndex]!;
  const withRow = (base: DashboardOptions, next: DashboardRow): DashboardOptions => ({
    ...base,
    rows: base.rows.map((r) => (r.id === next.id ? next : r)),
  });

  if (api.readOnly) return <div className="w-3 shrink-0" />;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const width = rowElement.current?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, unit: width / DASHBOARD_UNITS, base: api.config, row };
    setActive(true);
    document.body.style.cursor = "col-resize";
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    const delta = Math.round((e.clientX - s.x) / s.unit);
    setDraft(withRow(s.base, resizeAt(s.row, leftIndex, delta)));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    start.current = null;
    setActive(false);
    document.body.style.cursor = "";
    const delta = Math.round((e.clientX - s.x) / s.unit);
    setDraft(null);
    if (delta) commit(withRow(s.base, resizeAt(s.row, leftIndex, delta)));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize widgets"
      aria-valuemin={2}
      aria-valuemax={DASHBOARD_UNITS - 2}
      aria-valuenow={left.width ?? 6}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        e.preventDefault();
        // Resize the row as it is now, not as it was when this handle last rendered.
        api.update((d) => {
          const current = d.rows.find((r) => r.id === row.id);
          return current ? withRow(d, resizeAt(current, leftIndex, step)) : d;
        });
      }}
      className="group/handle relative flex w-3 shrink-0 cursor-col-resize touch-none justify-center outline-none"
    >
      <span
        className={cn(
          // Touch screens have no hover, so the handle stays faintly visible there.
          "my-3 w-[3px] rounded-full bg-[var(--accent)] opacity-0 transition-opacity group-hover/handle:opacity-60 group-focus-visible/handle:opacity-100 [@media(pointer:coarse)]:opacity-30",
          active && "opacity-100",
        )}
      />
    </div>
  );
}

function DashboardEmpty({
  onStart,
  sourceId,
}: {
  onStart: (next: DashboardOptions) => void;
  sourceId: string;
}) {
  const api = useDashboard();
  const schema = sourceDatabase(api.container, sourceId);
  const source = { id: schema.pageId, title: schema.title, properties: schema.properties };
  const suggestions = useMemo(
    () => starterWidgets(source).flat(),
    [schema.pageId, schema.properties],
  );

  if (api.readOnly)
    return (
      <EmptyState
        compact
        icon={<LayoutDashboard size={16} />}
        title="This dashboard has no widgets yet"
        description="Charts, key numbers and compact views show up here once someone adds them."
        className="rounded-[8px] border border-dashed border-[var(--border-strong)]"
      />
    );

  return (
    <div className="w-full">
      <div className="flex flex-col items-center rounded-[8px] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center sm:px-8">
        <span className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-tertiary)]">
          <LayoutDashboard size={18} />
        </span>
        <h3 className="mt-3 text-[16px] font-semibold text-[var(--text-primary)] [text-wrap:balance]">
          Build your dashboard
        </h3>
        <p className="mt-1 max-w-[440px] text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
          Put charts, key numbers and compact views of {schema.title || "this database"} side by
          side. Start from a suggestion, or add your own widgets.
        </p>
        {suggestions.length ? (
          <div className="mt-5 grid w-full max-w-[680px] grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2 text-left">
            {suggestions.map((s) => (
              <button
                key={s.key}
                type="button"
                data-suggestion={s.key}
                onClick={() => onStart(insertWidget({ rows: [] }, s.widget, { newRowAt: 0 }))}
                className="easel-hover flex min-w-0 items-start gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2.5 text-left hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                  {presetMeta[presetOf(s.widget)].icon(15)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium leading-[20px]">
                    {widgetDisplayTitle(s.widget, schema)}
                  </span>
                  <span className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    {s.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {suggestions.length ? (
            <Button size="sm" variant="primary" onClick={() => onStart(starterDashboard(source))}>
              Add suggested widgets
            </Button>
          ) : null}
          <AddWidget target={{ newRowAt: 0 }} align="center">
            <Button size="sm" variant="outline">
              <Plus size={14} aria-hidden /> Add a widget
            </Button>
          </AddWidget>
        </div>
      </div>
    </div>
  );
}

function ExpandedWidget({
  widgetId,
  viewOwner,
  onClose,
}: {
  widgetId: string;
  viewOwner: string | null;
  onClose: () => void;
}) {
  const api = useDashboard();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const widget = findWidget(api.config, widgetId);
  if (!widget?.view) return null;
  const schema = sourceDatabase(api.container, widget.sourceId);
  const source = api.sources.find((s) => s.id === widget.sourceId);
  const title = widgetDisplayTitle(widget, schema);

  const saveAsView = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const containerId = api.container.pageId;
      const created = await apiPost<{ view: ViewDTO }>(`/api/databases/${containerId}/views`, {
        layout: widget.view!.layout,
        name: title.slice(0, 120),
        sourceId: widget.sourceId === containerId ? null : widget.sourceId,
        ownerBlockId: viewOwner,
      });
      await apiPatch(`/api/views/${created.view.id}`, {
        filter: widget.filter ?? null,
        sorts: widget.sorts ?? [],
        group: widget.group ?? null,
        ...(widget.view!.visibleProperties
          ? { visibleProperties: widget.view!.visibleProperties }
          : {}),
        options: widget.view!.options ?? {},
      });
      await api.store.refresh();
      onClose();
      api.store.setViewId(created.view.id);
      toast(`Saved “${title}” as a view`);
    } catch (e) {
      toast((e as Error).message || "Could not save this view", { tone: "error" });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        maxWidth={1180}
        fullScreenOnMobile
        hideClose
        className="flex h-[85vh] flex-col"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] py-2.5 pl-5 pr-3">
          <span className="shrink-0 text-[var(--text-secondary)]">
            {presetMeta[presetOf(widget)].icon(16)}
          </span>
          <DialogPrimitive.Title className="min-w-0 truncate text-[16px] font-semibold">
            {title}
          </DialogPrimitive.Title>
          {source ? (
            <span className="flex min-w-0 items-center gap-1 text-[13px] text-[var(--text-secondary)]">
              <PageIcon icon={source.icon} size={14} kind="database" />
              <span className="truncate">{sourceTitle(source)}</span>
            </span>
          ) : null}
          <DialogPrimitive.Description className="sr-only">
            The full view behind this dashboard widget.
          </DialogPrimitive.Description>
          {api.readOnly ? null : (
            <Button
              size="sm"
              variant="subtle"
              className="ml-auto shrink-0"
              loading={saving}
              onClick={() => void saveAsView()}
            >
              Save as a view
            </Button>
          )}
          <DialogPrimitive.Close
            aria-label="Close"
            className={cn(
              "easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]",
              api.readOnly && "ml-auto",
            )}
          >
            <X size={16} />
          </DialogPrimitive.Close>
        </div>
        <div className="easel-scroll min-h-0 flex-1 overflow-auto px-5 py-4">
          <MiniView
            expanded
            widget={widget}
            parent={api.store}
            readOnly={api.readOnly}
            onChange={(change) => api.updateWidget(widget.id, change)}
            onMutate={api.touch}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
