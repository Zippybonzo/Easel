"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { EmptyState } from "@/ui/empty-state";
import { ErrorBoundary, ErrorNotice } from "@/ui/error-boundary";
import { AlertTriangle, Loader2, Lock, Search } from "@/ui/icons";
import { RevealOnReady, SkeletonChain } from "@/ui/reveal";
import { DatabaseSkeleton, DatabaseViewSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type DatabaseStore, useDatabaseData } from "./store";
import type { QueryResult, RowDTO, ViewDTO } from "./types";
import {
  DatabaseContext,
  type DatabaseContextValue,
  type FileRefLite,
  type PageRefLite,
} from "./ui/context";
import { DatabaseTitle } from "./ui/database-title";
import { RowPeek } from "./ui/row-peek";
import { SearchHighlightStyle, useSearchHighlight } from "./ui/search-highlight";
import { DatabaseToolbar } from "./ui/toolbar";
import { TableView } from "./views/table";

/** Mirrors the table view's row heights so its wireframe lines up with the rows it covers. */
const TABLE_ROW_HEIGHTS = { small: 33, medium: 44, large: 60 } as const;

// Normally hidden under the view's RevealOnReady wireframe; shaped the same in case it is not.
const viewSkeleton = (layout: string) => () => <DatabaseViewSkeleton layout={layout} rows={4} />;

const BoardView = dynamic(() => import("./views/board").then((m) => m.BoardView), {
  ssr: false,
  loading: viewSkeleton("board"),
});
const GalleryView = dynamic(() => import("./views/gallery").then((m) => m.GalleryView), {
  ssr: false,
  loading: viewSkeleton("gallery"),
});
const ListView = dynamic(() => import("./views/list").then((m) => m.ListView), {
  ssr: false,
  loading: viewSkeleton("list"),
});
const CalendarView = dynamic(() => import("./views/calendar").then((m) => m.CalendarView), {
  ssr: false,
  loading: viewSkeleton("calendar"),
});
const TimelineView = dynamic(() => import("./views/timeline").then((m) => m.TimelineView), {
  ssr: false,
  loading: viewSkeleton("timeline"),
});
const ChartView = dynamic(() => import("./views/chart").then((m) => m.ChartView), {
  ssr: false,
  loading: viewSkeleton("chart"),
});
const MapView = dynamic(() => import("./views/map").then((m) => m.MapView), {
  ssr: false,
  loading: viewSkeleton("map"),
});
const FeedView = dynamic(() => import("./views/feed").then((m) => m.FeedView), {
  ssr: false,
  loading: viewSkeleton("feed"),
});
const FormBuilder = dynamic(() => import("@/forms/builder").then((m) => m.FormBuilder), {
  ssr: false,
  loading: viewSkeleton("form"),
});
const DashboardView = dynamic(() => import("./views/dashboard").then((m) => m.DashboardView), {
  ssr: false,
  loading: viewSkeleton("dashboard"),
});

function LayoutView({
  view,
  store,
  inline,
}: {
  view: ViewDTO;
  store: DatabaseStore;
  inline?: boolean;
}) {
  switch (view.layout) {
    case "table":
      return <TableView store={store} hang={!inline} />;
    case "board":
      return <BoardView store={store} />;
    case "gallery":
      return <GalleryView store={store} />;
    case "list":
      return <ListView store={store} />;
    case "calendar":
      return <CalendarView store={store} />;
    case "timeline":
      return <TimelineView store={store} />;
    case "chart":
      return <ChartView store={store} />;
    case "map":
      return <MapView store={store} />;
    case "feed":
      return <FeedView store={store} />;
    case "form":
      return <FormBuilder viewId={view.id} store={store} />;
    case "dashboard":
      return <DashboardView store={store} inline={inline} />;
  }
  return null;
}

export function DatabaseSurface({
  databaseId,
  initialViewId,
  inline,
  linked,
  chartOnly,
  ownerBlockId,
  ownerPageId,
  readOnly: forcedReadOnly,
  onViewChange,
}: {
  databaseId: string;
  initialViewId?: string;
  inline?: boolean;
  linked?: boolean;
  chartOnly?: boolean;
  ownerBlockId?: string | null;
  ownerPageId?: string | null;
  readOnly?: boolean;
  onViewChange?: (viewId: string) => void;
}) {
  const router = useRouter();
  const { user } = useWorkspace();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const store = useDatabaseData(databaseId, {
    ownerBlockId,
    initialViewId,
    readOnly: !!forcedReadOnly,
    onError: (message) => toastRef.current(message, { tone: "error" }),
  });
  const [peek, setPeek] = useState<{
    pageId: string;
    mode: "side" | "center";
    closing?: boolean;
  } | null>(null);
  const [settledView, setSettledView] = useState<string | null>(null);
  const [pageRefs, setPageRefs] = useState<Map<string, PageRefLite>>(new Map());
  const [fileRefs, setFileRefs] = useState(new Map<string, FileRefLite>());
  const requestedPages = useRef(new Set<string>());
  const requestedFiles = useRef(new Set<string>());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const searchQuery = (store.localState.search ?? "").trim();
  useSearchHighlight(contentRef, searchQuery);

  const { database, view, loading, error, members, updateValue, refresh } = store;
  const deepLinked = useRef(false);
  const viewChanged = useRef(onViewChange);
  viewChanged.current = onViewChange;
  const reload = useRef(store.reloadRows);
  reload.current = store.reloadRows;
  const reloadRows = useCallback(() => reload.current(), []);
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
  const write = useRef(store.writeCells);
  write.current = store.writeCells;
  const writeCells = useCallback(
    (updates: { pageId: string; values: Record<string, unknown> }[]) => write.current(updates),
    [],
  );

  useEffect(() => {
    if (view?.id) viewChanged.current?.(view.id);
  }, [view?.id]);

  // The timer starts once the closing state has rendered, so a busy frame cannot cut the exit short.
  const peekClosing = !!peek?.closing;
  useEffect(() => {
    if (!peekClosing) return;
    const timer = setTimeout(() => setPeek((prev) => (prev?.closing ? null : prev)), 100);
    return () => clearTimeout(timer);
  }, [peekClosing]);

  // Which view the current result belongs to. Until a view's first result arrives (on first
  // load or after switching views) its rows sit under a wireframe shaped like the view.
  const [rowsFor, setRowsFor] = useState<{ result: QueryResult | null; viewId: string | null }>({
    result: null,
    viewId: null,
  });
  if (store.result !== rowsFor.result)
    setRowsFor({ result: store.result, viewId: view?.id ?? null });
  const awaitingRows =
    !!view &&
    !store.queryError &&
    store.sourceAccessible &&
    (store.result ? rowsFor.viewId !== view.id : loading);

  // Rows added once a view has settled fade in; the first paint of a view does not.
  useEffect(() => {
    const timer = setTimeout(() => setSettledView(view?.id ?? null), 400);
    return () => clearTimeout(timer);
  }, [view?.id]);

  const registerPageRefs = useCallback((ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => id && !requestedPages.current.has(id));
    if (!missing.length) return;
    for (const id of missing) requestedPages.current.add(id);
    apiGet<{ pages: PageRefLite[] }>(`/api/pages/lookup?ids=${missing.join(",")}`)
      .then((r) => {
        if (!r.pages.length) return;
        setPageRefs((prev) => {
          const next = new Map(prev);
          for (const p of r.pages) next.set(p.id, p);
          return next;
        });
      })
      .catch(() => {
        for (const id of missing) requestedPages.current.delete(id);
      });
  }, []);

  useEffect(() => {
    if (!database) return;
    const types = new Map(database.properties.map((p) => [p.id, p.type]));
    const ids = new Set<string>();
    const fileIds = new Set<string>();
    for (const row of store.rows)
      for (const [propId, value] of Object.entries(row.values)) {
        if (!Array.isArray(value)) continue;
        const type = types.get(propId);
        if (type === "relation") for (const v of value) ids.add(String(v));
        if (type === "files")
          for (const v of value) if (!requestedFiles.current.has(String(v))) fileIds.add(String(v));
      }
    if (ids.size) registerPageRefs([...ids]);
    if (!fileIds.size) return;
    const missing = [...fileIds];
    for (const id of missing) requestedFiles.current.add(id);
    apiGet<{ files: FileRefLite[] }>(`/api/files/lookup?ids=${missing.join(",")}`)
      .then((r) => {
        if (!r.files.length) return;
        setFileRefs((prev) => {
          const next = new Map(prev);
          for (const f of r.files) next.set(f.id, f);
          return next;
        });
      })
      .catch(() => {
        for (const id of missing) requestedFiles.current.delete(id);
      });
  }, [store.rows, database?.properties]);

  const openRow = useCallback(
    (pageId: string, mode?: "side" | "center" | "full") => {
      const openAs = mode ?? view?.options.openAs ?? "side";
      if (openAs === "full") {
        router.push(`/${pageId}`);
        return;
      }
      setPeek({ pageId, mode: openAs });
      const url = new URL(location.href);
      url.searchParams.set("p", pageId);
      history.replaceState(null, "", url.toString());
    },
    [router, view?.options.openAs],
  );

  useEffect(() => {
    if (deepLinked.current || !database || !view) return;
    deepLinked.current = true;
    const rowId = new URLSearchParams(location.search).get("p");
    if (!rowId) return;
    apiGet<{ databaseId: string }>(`/api/rows/${rowId}`)
      .then((r) => {
        if (r.databaseId !== view.databaseId) {
          const host = store.container?.views.find((v) => v.databaseId === r.databaseId);
          if (!host) return;
          store.setViewId(host.id);
        }
        const openAs = view.options.openAs === "center" ? "center" : "side";
        setPeek({ pageId: rowId, mode: openAs });
      })
      .catch(() => {});
  }, [database, view, databaseId]);

  // The peek stays mounted for its exit animation; opening a row meanwhile replaces it.
  const closePeek = useCallback(() => {
    setPeek((prev) => (prev ? { ...prev, closing: true } : prev));
    const url = new URL(location.href);
    url.searchParams.delete("p");
    history.replaceState(null, "", url.toString());
  }, []);

  const schema = useMemo(
    () => database,
    [
      database?.pageId,
      database?.title,
      database?.icon,
      database?.cover,
      database?.description,
      database?.isInline,
      database?.titlePropertyId,
      database?.locked,
      database?.properties,
    ],
  );
  const readOnly = !!forcedReadOnly || !!view?.locked;

  const contextValue = useMemo<DatabaseContextValue | null>(
    () =>
      schema
        ? {
            database: schema,
            members,
            pageRefs,
            fileRefs,
            currentUserId: user.id,
            readOnly,
            updateValue,
            openRow,
            refresh,
            reloadRows,
            rowById,
            writeCells,
            registerPageRefs,
            ownerPageId: linked ? (ownerPageId ?? null) : null,
          }
        : null,
    [
      schema,
      members,
      pageRefs,
      fileRefs,
      user.id,
      readOnly,
      updateValue,
      openRow,
      refresh,
      reloadRows,
      rowById,
      writeCells,
      registerPageRefs,
      linked,
      ownerPageId,
    ],
  );

  if (error)
    return (
      <div
        role="alert"
        className="flex items-center gap-2 rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-secondary)]"
      >
        {store.accessDenied ? (
          <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
        ) : (
          <AlertTriangle size={15} className="shrink-0 text-[var(--text-tertiary)]" />
        )}
        <span className="min-w-0 flex-1">{error}</span>
        {store.accessDenied ? null : (
          <button
            type="button"
            onClick={() => void store.retry()}
            className="easel-hover shrink-0 rounded-[8px] px-2 py-1 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            Try again
          </button>
        )}
      </div>
    );

  if (!database || !view || !contextValue)
    return (
      <SkeletonChain>
        <DatabaseSkeleton rows={inline ? 4 : 8} />
      </SkeletonChain>
    );

  const createView = async (layout: string, sourceId: string): Promise<string | null> => {
    try {
      const res = await apiPost<{ view: ViewDTO }>(`/api/databases/${databaseId}/views`, {
        layout,
        sourceId: sourceId === databaseId ? null : sourceId,
        ownerBlockId: linked ? ownerBlockId : null,
        ownerPageId: linked && ownerBlockId ? ownerPageId : null,
      });
      await refresh();
      return res.view.id;
    } catch (e) {
      toastRef.current((e as Error).message || "Could not add the view", { tone: "error" });
      return null;
    }
  };

  const queryNotice = store.queryError ? (
    <div className="mb-2">
      <ErrorNotice
        title="This view couldn’t be loaded"
        detail={store.queryError}
        onRetry={() => void store.retry()}
      />
    </div>
  ) : null;

  return (
    <DatabaseContext.Provider value={contextValue}>
      <div className="easel-db-surface flex w-full flex-col" data-database-surface="">
        {inline && !chartOnly && view.options.showTitle !== false && store.container ? (
          <DatabaseTitle
            databaseId={linked ? database.pageId : store.container.pageId}
            title={linked ? database.title : store.container.title}
            icon={linked ? database.icon : store.container.icon}
            linked={linked}
            readOnly={!!forcedReadOnly || store.container.locked}
          />
        ) : null}
        {!chartOnly ? (
          <DatabaseToolbar
            store={store}
            inline={inline}
            linked={linked}
            ownerPageId={linked ? ownerPageId : null}
            onCreateView={createView}
            onOpenFullPage={() => router.push(`/${databaseId}`)}
          />
        ) : null}

        <div
          ref={contentRef}
          key={view.id}
          data-settled={settledView === view.id}
          className="easel-view-enter relative mt-2 min-h-[80px] transition-opacity"
          style={{
            opacity: loading && !awaitingRows ? 0.55 : 1,
            transitionDuration: "var(--dur-fade)",
            transitionDelay: loading ? "150ms" : "0ms",
          }}
        >
          {searchQuery ? <SearchHighlightStyle /> : null}
          {loading && !awaitingRows ? (
            <div className="absolute right-2 top-0 z-10">
              <Loader2 size={14} className="animate-spin text-[var(--text-tertiary)]" />
            </div>
          ) : null}
          {queryNotice}
          <RevealOnReady
            ready={!awaitingRows}
            maxCoverMs={4000}
            skeleton={
              <DatabaseViewSkeleton
                layout={view.layout}
                rows={inline ? 4 : 8}
                rowHeight={TABLE_ROW_HEIGHTS[view.options.rowHeight ?? "small"]}
              />
            }
          >
            {!store.sourceAccessible ? (
              <div className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-secondary)]">
                <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1">
                  You do not have access to this view’s data source. Ask someone with access to
                  share it with you.
                </span>
              </div>
            ) : store.queryError && !store.result ? null : searchQuery &&
              store.result &&
              store.total === 0 &&
              view.layout !== "form" ? (
              <div data-search-ignore>
                <EmptyState
                  compact
                  icon={<Search size={18} />}
                  title={`No results for “${searchQuery}”`}
                  description="Nothing in this view matches. Try another word, or clear the search to see everything."
                  action={
                    <button
                      type="button"
                      onClick={() => store.setLocalState((s) => ({ ...s, search: "" }))}
                      className="easel-hover rounded-[8px] px-2.5 py-1 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-bg)]"
                    >
                      Clear search
                    </button>
                  }
                />
              </div>
            ) : (
              <ErrorBoundary
                resetKey={`${view.id}:${view.layout}:${view.databaseId}`}
                label="This view"
              >
                <LayoutView view={view} store={store} inline={inline} />
              </ErrorBoundary>
            )}
          </RevealOnReady>
        </div>

        {!inline && view.layout === "table" ? (
          <div className="mt-2 px-1 text-[12px] text-[var(--text-tertiary)]">
            {store.total.toLocaleString("en-GB")} {store.total === 1 ? "row" : "rows"}
          </div>
        ) : null}
      </div>

      {peek ? (
        <RowPeek
          store={store}
          pageId={peek.pageId}
          mode={peek.mode}
          closing={peek.closing}
          onNavigate={(id) => setPeek((prev) => (prev ? { ...prev, pageId: id } : prev))}
          onClose={closePeek}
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
