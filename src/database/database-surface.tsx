"use client";

import type { GridCursor } from "@/collab/cursor";
import { PeerDrags } from "@/collab/peer-drags";
import { type Flash, PeerSelections, useLocalSelection } from "@/collab/peer-selections";
import { PointerCursors } from "@/collab/pointer-cursors";
import { PresenceAvatars } from "@/collab/presence-avatars";
import { useRoom } from "@/collab/room";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { EmptyState } from "@/ui/empty-state";
import { ErrorBoundary, ErrorNotice } from "@/ui/error-boundary";
import { AlertTriangle, Loader2, Lock, Search } from "@/ui/icons";
import { RevealOnReady, SkeletonChain } from "@/ui/reveal";
import { DatabaseSkeleton, DatabaseViewSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type DatabaseStore, useDatabaseData } from "./store";
import type { RowDTO, ViewDTO } from "./types";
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
import { urlWithView, viewIdFromLocation } from "./view-url";
import type { ChartEmbed } from "./views/chart";
import { TableView } from "./views/table";

/** Mirrors the table view's row heights so its wireframe lines up with the rows it covers. */
const TABLE_ROW_HEIGHTS = { small: 33, medium: 44, large: 60 } as const;

type LayoutProps = {
  view: ViewDTO;
  store: DatabaseStore;
  inline?: boolean;
  chartEmbed?: ChartEmbed;
};
type LayoutComponent = (props: LayoutProps) => React.ReactNode;

/*
 * Each layout's code loads on demand. Once loaded it renders synchronously, so a view switch
 * can wait for both the rows and the code with the previous view still on screen, instead of
 * flashing a suspense fallback.
 */
const layoutLoaders: Record<string, () => Promise<LayoutComponent>> = {
  board: () =>
    import("./views/board").then((m) => ({ store }: LayoutProps) => <m.BoardView store={store} />),
  gallery: () =>
    import("./views/gallery").then((m) => ({ store }: LayoutProps) => (
      <m.GalleryView store={store} />
    )),
  list: () =>
    import("./views/list").then((m) => ({ store }: LayoutProps) => <m.ListView store={store} />),
  calendar: () =>
    import("./views/calendar").then((m) => ({ store }: LayoutProps) => (
      <m.CalendarView store={store} />
    )),
  timeline: () =>
    import("./views/timeline").then((m) => ({ store }: LayoutProps) => (
      <m.TimelineView store={store} />
    )),
  chart: () =>
    import("./views/chart").then((m) => ({ store, chartEmbed }: LayoutProps) => (
      <m.ChartView store={store} embed={chartEmbed} />
    )),
  map: () =>
    import("./views/map").then((m) => ({ store }: LayoutProps) => <m.MapView store={store} />),
  feed: () =>
    import("./views/feed").then((m) => ({ store }: LayoutProps) => <m.FeedView store={store} />),
  form: () =>
    import("@/forms/builder").then((m) => ({ view, store }: LayoutProps) => (
      <m.FormBuilder viewId={view.id} store={store} />
    )),
  dashboard: () =>
    import("./views/dashboard").then((m) => ({ store, inline }: LayoutProps) => (
      <m.DashboardView store={store} inline={inline} />
    )),
};

const loadedLayouts = new Map<string, LayoutComponent>([
  ["table", ({ store, inline }) => <TableView store={store} hang={!inline} />],
]);
const loadingLayouts = new Map<string, Promise<void>>();

function loadLayout(layout: string): Promise<void> {
  if (loadedLayouts.has(layout)) return Promise.resolve();
  const loader = layoutLoaders[layout];
  if (!loader) return Promise.resolve();
  let pending = loadingLayouts.get(layout);
  if (!pending) {
    pending = loader().then(
      (component) => {
        loadedLayouts.set(layout, component);
      },
      () => {
        loadingLayouts.delete(layout);
      },
    );
    loadingLayouts.set(layout, pending);
  }
  return pending;
}

const layoutReady = (layout: string) => loadedLayouts.has(layout) || !layoutLoaders[layout];

function LayoutView({ view, store, inline, chartEmbed }: LayoutProps) {
  const Layout = loadedLayouts.get(view.layout);
  if (!Layout)
    return layoutLoaders[view.layout] ? (
      <DatabaseViewSkeleton layout={view.layout} rows={4} />
    ) : null;
  return <Layout view={view} store={store} inline={inline} chartEmbed={chartEmbed} />;
}

export function DatabaseSurface({
  databaseId,
  initialViewId,
  inline,
  linked,
  chartOnly,
  chartEmbed,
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
  /** With `chartOnly`: the title and controls of a chart embedded in a page. */
  chartEmbed?: ChartEmbed;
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
  // A full-page database keeps its open view in the address bar (`?v=`); inline and linked
  // databases leave the host page's URL alone.
  const syncUrl = !inline && !linked && !chartOnly && !ownerBlockId;
  const [urlViewId] = useState(() => (syncUrl ? viewIdFromLocation() : null));
  // Everyone looking at this database shares a room: avatars, pointers, selections and the
  // changes the server publishes after each write (applied in place by the store).
  const room = useRoom<GridCursor>(chartOnly ? null : `db:${databaseId}`);
  const [flashes, setFlashes] = useState<Flash[]>([]);
  const roomRef = useRef(room);
  roomRef.current = room;
  const flashSeq = useRef(0);
  const store = useDatabaseData(databaseId, {
    ownerBlockId,
    initialViewId: urlViewId ?? initialViewId,
    readOnly: !!forcedReadOnly,
    onError: (message) => toastRef.current(message, { tone: "error" }),
    room,
    onLiveChange: (changes, actor) => {
      const color =
        roomRef.current.peers.find(
          (p) => p.user.id === actor?.userId || p.clientId === actor?.clientId,
        )?.user.color ?? "var(--accent)";
      const made: Flash[] = changes.flatMap((change) =>
        (change.fieldIds.length ? change.fieldIds : [undefined]).map((fieldId) => ({
          id: String(++flashSeq.current),
          rowId: change.rowId,
          fieldId: fieldId?.startsWith("@") ? undefined : fieldId,
          color,
        })),
      );
      setFlashes((prev) => [...prev.slice(-60), ...made]);
      setTimeout(() => setFlashes((prev) => prev.filter((f) => !made.includes(f))), 1500);
    },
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
  useLocalSelection(room, contentRef, peek?.pageId ? [peek.pageId] : [], store.view?.id);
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

  const fromHistory = useRef(false);
  const shownInUrl = useRef(urlViewId);
  useEffect(() => {
    if (!syncUrl || !view) return;
    const current = viewIdFromLocation();
    if (fromHistory.current || current === view.id) {
      fromHistory.current = false;
      shownInUrl.current = view.id;
      return;
    }
    // The default view on a plain database link stays off the URL until the user picks one.
    if (!current && shownInUrl.current === null) {
      shownInUrl.current = view.id;
      return;
    }
    shownInUrl.current = view.id;
    history.pushState(history.state, "", urlWithView(location.href, view.id));
  }, [syncUrl, view?.id]);

  const setViewId = store.setViewId;
  const views = store.container?.views;
  useEffect(() => {
    if (!syncUrl) return;
    const onPop = () => {
      const id = viewIdFromLocation();
      const target = id && views?.some((v) => v.id === id) ? id : undefined;
      fromHistory.current = true;
      setViewId(target ?? views?.find((v) => v.isDefault)?.id ?? views?.[0]?.id);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [syncUrl, views, setViewId]);

  // The timer starts once the closing state has rendered, so a busy frame cannot cut the exit short.
  const peekClosing = !!peek?.closing;
  useEffect(() => {
    if (!peekClosing) return;
    const timer = setTimeout(() => setPeek((prev) => (prev?.closing ? null : prev)), 100);
    return () => clearTimeout(timer);
  }, [peekClosing]);

  // Until a view's rows arrive it is not shown. A switch between views keeps the previous view
  // on screen meanwhile; only a cold first load shows a wireframe (after the skeleton grace).
  const [, setLayoutsLoaded] = useState(0);
  const layouts = [...new Set((store.container?.views ?? []).map((v) => v.layout))].join();
  useEffect(() => {
    const current = view?.layout;
    if (current && !layoutReady(current))
      void loadLayout(current).then(() => setLayoutsLoaded((n) => n + 1));
    // The other layouts load once the browser is idle, so their tabs open at once.
    const timer = setTimeout(() => {
      for (const layout of layouts.split(","))
        if (layout && !layoutReady(layout))
          void loadLayout(layout).then(() => setLayoutsLoaded((n) => n + 1));
    }, 800);
    return () => clearTimeout(timer);
  }, [layouts, view?.layout]);
  const awaitingRows =
    !!view &&
    !store.queryError &&
    store.sourceAccessible &&
    (store.resultViewId !== view.id || !layoutReady(view.layout));
  const lastShown = useRef<{ view: ViewDTO; store: DatabaseStore } | null>(null);
  if (view && !awaitingRows) lastShown.current = { view, store };
  const previous =
    awaitingRows &&
    lastShown.current &&
    lastShown.current.view.id !== view?.id &&
    lastShown.current.view.databaseId === view?.databaseId
      ? lastShown.current
      : null;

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

  const body = !store.sourceAccessible ? (
    <div className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-secondary)]">
      <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
      <span className="min-w-0 flex-1">
        You do not have access to this view’s data source. Ask someone with access to share it with
        you.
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
    <ErrorBoundary resetKey={`${view.id}:${view.layout}:${view.databaseId}`} label="This view">
      <LayoutView
        view={view}
        store={store}
        inline={inline}
        chartEmbed={chartOnly ? chartEmbed : undefined}
      />
    </ErrorBoundary>
  );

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
            presence={
              <PresenceAvatars
                room={room}
                places={store.container?.views ?? database.views}
                currentPlace={view.id}
                onGoTo={store.setViewId}
              />
            }
          />
        ) : null}

        <div
          ref={contentRef}
          data-settled={settledView === view.id}
          className="easel-db-stack relative mt-2 min-h-[80px]"
        >
          {searchQuery ? <SearchHighlightStyle /> : null}
          <PeerSelections room={room} containerRef={contentRef} flashes={flashes} />
          <PointerCursors room={room} containerRef={contentRef} viewId={view.id} />
          <PeerDrags room={room} containerRef={contentRef} viewId={view.id} />
          {loading && !awaitingRows ? (
            <div className="easel-db-busy absolute right-2 top-0 z-10">
              <Loader2 size={14} className="animate-spin text-[var(--text-tertiary)]" />
            </div>
          ) : null}
          {previous ? (
            <div
              key={previous.view.id}
              className="easel-db-leaving pointer-events-none"
              aria-hidden
              inert
            >
              <ErrorBoundary resetKey={previous.view.id} label="This view">
                <LayoutView view={previous.view} store={previous.store} inline={inline} />
              </ErrorBoundary>
            </div>
          ) : null}
          <div
            key={view.id}
            className={cn(
              previous ? "easel-db-pending" : "easel-db-view",
              loading && !awaitingRows && "easel-db-stale",
            )}
            aria-hidden={previous ? true : undefined}
          >
            {queryNotice}
            <RevealOnReady
              ready={!awaitingRows || !!previous}
              maxCoverMs={4000}
              skeleton={
                <DatabaseViewSkeleton
                  layout={view.layout}
                  rows={inline ? 4 : 8}
                  rowHeight={TABLE_ROW_HEIGHTS[view.options.rowHeight ?? "small"]}
                />
              }
            >
              {body}
            </RevealOnReady>
          </div>
        </div>

        {!inline && view.layout === "table" ? (
          <div
            className="mt-2 px-1 text-[12px] text-[var(--text-tertiary)]"
            style={{ visibility: awaitingRows ? "hidden" : undefined }}
          >
            {store.total.toLocaleString()} {store.total === 1 ? "row" : "rows"}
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
