"use client";

import { useWorkspace } from "@/ui/app/providers";
import { ErrorNotice } from "@/ui/error-boundary";
import { Lock } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { type DatabaseStore, useDatabaseData } from "../../store";
import type { DashboardWidget, RowDTO } from "../../types";
import { DatabaseContext, type DatabaseContextValue, useDatabase } from "../../ui/context";
import { RowPeek } from "../../ui/row-peek";
import { useRowRefs } from "./row-refs";
import { applyViewPatch, virtualViewOf } from "./virtual-view";

const loading = () => <Skeleton className="h-[160px] w-full rounded-[6px]" />;
const TableView = dynamic(() => import("../table").then((m) => m.TableView), {
  ssr: false,
  loading,
});
const ListView = dynamic(() => import("../list").then((m) => m.ListView), { ssr: false, loading });
const BoardView = dynamic(() => import("../board").then((m) => m.BoardView), {
  ssr: false,
  loading,
});
const GalleryView = dynamic(() => import("../gallery").then((m) => m.GalleryView), {
  ssr: false,
  loading,
});
const CalendarView = dynamic(() => import("../calendar").then((m) => m.CalendarView), {
  ssr: false,
  loading,
});

/**
 * A table, list, board, gallery or calendar of one data source, living inside a dashboard
 * widget. It runs the ordinary view machinery against a view that exists only in the
 * widget's settings, so every edit works as it does in a full view.
 */
export function MiniView({
  widget,
  parent,
  readOnly,
  expanded,
  onChange,
  onMutate,
  onExpand,
}: {
  widget: DashboardWidget;
  parent: DatabaseStore;
  readOnly: boolean;
  expanded?: boolean;
  onChange: (update: (widget: DashboardWidget) => DashboardWidget) => void;
  onMutate: (sourceId: string) => void;
  onExpand?: () => void;
}) {
  const container = parent.container!;
  const host = useDatabase();
  const router = useRouter();
  const { user } = useWorkspace();
  const [peek, setPeek] = useState<{ pageId: string; mode: "side" | "center" } | null>(null);

  const widgetKey = JSON.stringify(widget);
  const virtualView = useMemo(
    () => virtualViewOf(widget, container.pageId, expanded),
    [widgetKey, container.pageId, expanded],
  );
  const virtualContainer = useMemo(
    () => ({ ...container, views: [virtualView] }),
    [container.sources, container.properties, container.title, container.locked, virtualView],
  );

  const changed = useRef(onChange);
  changed.current = onChange;
  const parentRef = useRef(parent);
  parentRef.current = parent;
  const store = useDatabaseData(container.pageId, {
    initialViewId: widget.id,
    readOnly,
    virtual: {
      container: virtualContainer,
      members: host.members,
      onChange: (patch) => changed.current((current) => applyViewPatch(current, patch)),
      onRefresh: () => parentRef.current.refresh(),
    },
  });

  const live = useRef(store);
  live.current = store;
  const mutated = useRef(onMutate);
  mutated.current = onMutate;
  const sourceId = widget.sourceId;
  const touch = useCallback(() => mutated.current(sourceId), [sourceId]);

  const actions = useMemo(
    () => ({
      updateValue: (pageId: string, propertyId: string, value: unknown) =>
        live.current.updateValue(pageId, propertyId, value).finally(touch),
      updateValues: (pageId: string, values: Record<string, unknown>) =>
        live.current.updateValues(pageId, values).finally(touch),
      writeCells: (...args: Parameters<DatabaseStore["writeCells"]>) =>
        live.current.writeCells(...args).finally(touch),
      // The row is drawn before the server has it: the dashboard hears once it exists.
      createRow: (...args: Parameters<DatabaseStore["createRow"]>) =>
        live.current.createRow(...args).then((row) => {
          if (row) void live.current.whenCreated(row.id).finally(touch);
          else touch();
          return row;
        }),
      moveCard: (...args: Parameters<DatabaseStore["moveCard"]>) =>
        live.current.moveCard(...args).finally(touch),
      reloadRows: () => live.current.reloadRows().finally(touch),
    }),
    [touch],
  );
  // A widget shows the first rows only; the rest are one click away in the full view,
  // so the views' load-on-scroll is switched off here.
  const capped = !expanded && store.view?.layout !== "calendar";
  const cappedGroups = useMemo(
    () => store.groups?.map((g) => ({ ...g, nextCursor: null })) ?? null,
    [store.groups],
  );
  const wrapped: DatabaseStore = capped
    ? {
        ...store,
        ...actions,
        groups: cappedGroups,
        hasMore: false,
        loadMore: async () => true,
        loadMoreGroup: async () => true,
      }
    : { ...store, ...actions };
  const hidden = capped ? Math.max(0, store.total - store.rows.length) : 0;

  const { pageRefs, fileRefs, registerPageRefs } = useRowRefs(store.database, store.rows);
  const rowIndex = useMemo(() => {
    const index = new Map<string, RowDTO>();
    for (const row of store.result?.rows ?? []) index.set(row.id, row);
    for (const group of store.result?.groups ?? [])
      for (const row of group.rows ?? []) index.set(row.id, row);
    return index;
  }, [store.result]);
  const rowsRef = useRef(rowIndex);
  rowsRef.current = rowIndex;
  const rowById = useCallback((id: string) => rowsRef.current.get(id), []);
  const writeCells = useCallback(
    (updates: { pageId: string; values: Record<string, unknown> }[]) => actions.writeCells(updates),
    [actions],
  );

  const openAs = virtualView.options.openAs;
  const openRow = useCallback(
    (pageId: string, mode?: "side" | "center" | "full") => {
      if (live.current.isCreating(pageId)) {
        void live.current.whenCreated(pageId).then((ok) => ok && openRow(pageId, mode));
        return;
      }
      const as = mode ?? openAs ?? "side";
      if (as === "full") router.push(`/${pageId}`);
      else setPeek({ pageId, mode: expanded ? "center" : as });
    },
    [router, openAs, expanded],
  );

  const context = useMemo<DatabaseContextValue | null>(
    () =>
      store.database
        ? {
            database: store.database,
            members: store.members,
            pageRefs,
            fileRefs,
            currentUserId: host.currentUserId,
            readOnly,
            updateValue: actions.updateValue,
            openRow,
            refresh: () => void live.current.refresh(),
            reloadRows: actions.reloadRows,
            rowById,
            writeCells,
            registerPageRefs,
            ownerPageId: host.ownerPageId,
          }
        : null,
    [
      store.database,
      store.members,
      pageRefs,
      fileRefs,
      host.currentUserId,
      host.ownerPageId,
      readOnly,
      actions,
      openRow,
      rowById,
      writeCells,
      registerPageRefs,
    ],
  );

  if (!store.sourceAccessible)
    return (
      <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-4 text-[13px] text-[var(--text-secondary)]">
        <Lock size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        You don’t have access to this widget’s data source.
      </div>
    );
  if (!context || !store.view) return loading();

  const layout = store.view.layout;
  return (
    <DatabaseContext.Provider value={context}>
      {store.queryError || store.error ? (
        <ErrorNotice
          title="This view couldn’t be loaded"
          detail={store.queryError ?? store.error ?? undefined}
          onRetry={() => void store.retry()}
        />
      ) : store.loading && !store.result && layout !== "calendar" ? (
        loading()
      ) : layout === "table" ? (
        <TableView store={wrapped} hang={false} />
      ) : layout === "list" ? (
        <ListView store={wrapped} />
      ) : layout === "board" ? (
        <BoardView store={wrapped} />
      ) : layout === "gallery" ? (
        <GalleryView store={wrapped} />
      ) : (
        <CalendarView store={wrapped} />
      )}
      {hidden && onExpand ? (
        <button
          type="button"
          onClick={onExpand}
          className="easel-hover mt-1 flex h-7 items-center rounded-[6px] px-2 text-[13px] tabular-nums text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {hidden.toLocaleString("en-GB")} more {hidden === 1 ? "row" : "rows"} · Open as full view
        </button>
      ) : null}
      {peek ? (
        <RowPeek
          store={wrapped}
          pageId={peek.pageId}
          mode={peek.mode}
          onNavigate={(id) => setPeek((prev) => (prev ? { ...prev, pageId: id } : prev))}
          onClose={() => setPeek(null)}
          currentUser={{
            id: user.id,
            name: user.name,
            color: user.color,
            avatarUrl: user.avatarUrl,
          }}
        />
      ) : null}
    </DatabaseContext.Provider>
  );
}
