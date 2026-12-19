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
import { warmEditor, warmRowPage } from "@/ui/app/warm";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ErrorBoundary, ErrorNotice } from "@/ui/error-boundary";
import { AlertTriangle, ListFilter, Loader2, Lock, Search } from "@/ui/icons";
import { RevealOnReady, SkeletonChain } from "@/ui/reveal";
import { DatabaseSkeleton, DatabaseViewSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { provideLayoutLoader } from "./layout-intent";
import { type DatabaseStore, type SuggestWrites, useDatabaseData } from "./store";
import type { RowDTO, ViewDTO } from "./types";
import { useAiExpiry, useAiLive } from "./ui/ai-live";
import {
  DatabaseContext,
  type DatabaseContextValue,
  type FileRefLite,
  type PageRefLite,
} from "./ui/context";
import { DatabaseTitle } from "./ui/database-title";
import { RowPeek } from "./ui/row-peek";
import { SearchHighlightStyle, useSearchHighlight } from "./ui/search-highlight";
import { allRowsLoaded } from "./ui/suggest";
import { useDatabaseSuggestions } from "./ui/suggestions";
import { DatabaseToolbar } from "./ui/toolbar";
import { urlWithView, viewIdFromLocation } from "./view-url";
import type { ChartEmbed } from "./views/chart";
import { CHART_HEIGHTS } from "./views/chart/chart-types";
import { ChartViewSkeleton } from "./views/chart/skeleton";
import { describeFilter } from "./views/dashboard/format";
import { DashboardSkeleton } from "./views/dashboard/skeleton";
import { MapViewSkeleton } from "./views/map/skeleton";
import { TableView } from "./views/table";

/** Mirrors the table view's row heights so its wireframe lines up with the rows it covers. */
const TABLE_ROW_HEIGHTS = { small: 33, medium: 44, large: 60 } as const;

/**
 * The wireframe a view shows while it loads, the same size as what replaces it. The insight
 * layouts draw their own (the map's box, the dashboard's saved widgets, the chart's plot); the
 * rest use the shared ones.
 */
function ViewSkeleton({
  view,
  rows,
  embedded,
}: {
  view: ViewDTO;
  rows: number;
  embedded?: boolean;
}) {
  switch (view.layout) {
    case "map":
      return <MapViewSkeleton />;
    case "dashboard":
      return <DashboardSkeleton dashboard={view.options.dashboard} />;
    case "chart":
      return (
        <ChartViewSkeleton
          height={CHART_HEIGHTS[view.options.height ?? "medium"]}
          toolbar={!embedded}
        />
      );
  }
  return (
    <DatabaseViewSkeleton
      layout={view.layout}
      rows={rows}
      rowHeight={TABLE_ROW_HEIGHTS[view.options.rowHeight ?? "small"]}
    />
  );
}

/** Layouts that list rows, where a filter can leave nothing to show. */
const FILTERABLE_LAYOUTS = new Set(["table", "list", "gallery", "board", "feed", "map"]);
/** Of those, the ones whose own empty state says nothing useful about a filter. */
const REPLACED_WHEN_FILTERED = new Set(["feed", "map"]);

const countConditions = (filter: { conditions?: unknown[] } | null | undefined): number =>
  (filter?.conditions ?? []).reduce<number>(
    (n, c) =>
      n +
      (c && typeof c === "object" && "conditions" in c
        ? countConditions(c as { conditions?: unknown[] })
        : 1),
    0,
  );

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

/*
 * Layouts whose code is large: the form builder carries the whole editor and the chart and
 * dashboard carry the charting library. They load when they are the open view, or when their
 * tab is pointed at or focused (see ./layout-intent), not with every database.
 */
const HEAVY_LAYOUTS = new Set(["form", "chart", "dashboard"]);

provideLayoutLoader((layout) => void loadLayout(layout));

/*
 * A row opens in a peek that holds the editor, the largest chunk in the app. It loads once a
 * pointer or focus reaches the database, while the browser is idle, rather than with every
 * screen.
 */
let rowPeekWarmed = false;
function warmRowPeek() {
  if (rowPeekWarmed) return;
  rowPeekWarmed = true;
  // Opening a row needs the editor and the row's properties; fetch both while idle.
  const warm = () => {
    warmEditor();
    warmRowPage();
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(warm, { timeout: 2000 });
  else setTimeout(warm, 200);
}

/** A host screen's own rendering of a layout (Mail draws its table as a mailbox list). */
export type LayoutOverrides = Partial<Record<ViewDTO["layout"], LayoutComponent>>;

/** What a host screen's own row peek is handed in place of the standard one. */
export type PeekRenderProps = {
  store: DatabaseStore;
  pageId: string;
  closing: boolean;
  onClose: () => void;
  onNavigate: (pageId: string) => void;
};

function LayoutView({
  view,
  store,
  inline,
  chartEmbed,
  overrides,
}: LayoutProps & { overrides?: LayoutOverrides }) {
  const Layout = overrides?.[view.layout] ?? loadedLayouts.get(view.layout);
  if (!Layout) return layoutLoaders[view.layout] ? <ViewSkeleton view={view} rows={4} /> : null;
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
  storeRef,
  onStore,
  rowNoun,
  toolbar,
  layouts: layoutOverrides,
  renderPeek,
  hideCount,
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
  /** A host screen that drives the database from outside (Mail's rail) gets the store here. */
  storeRef?: { current: DatabaseStore | null };
  /** Told when what a host screen shows about the database changes (views, the open view…). */
  onStore?: (store: DatabaseStore) => void;
  /** What the row count calls a row ("email", "emails"). */
  rowNoun?: { one: string; many: string };
  /** Replaces the view tabs and toolbar: a host screen draws its own (inside the context). */
  toolbar?: (store: DatabaseStore) => React.ReactNode;
  /** Replaces how some layouts are drawn; the data, filters, sorts and groups stay the same. */
  layouts?: LayoutOverrides;
  /** Replaces the row peek. */
  renderPeek?: (props: PeekRenderProps) => React.ReactNode;
  /** Leaves out the row count under a table. */
  hideCount?: boolean;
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
  // Suggesting mode turns the store's writes into suggestions (./ui/suggestions). The hook needs
  // the store and the store needs its writes, so they meet through a ref.
  const suggestWrites = useRef<SuggestWrites | null>(null);
  const suggestProxy = useMemo<SuggestWrites>(
    () => ({
      active: () => !!suggestWrites.current?.active(),
      values: (rowId, values) => suggestWrites.current!.values(rowId, values),
      create: (values) => suggestWrites.current!.create(values),
    }),
    [],
  );
  const store = useDatabaseData(databaseId, {
    suggest: suggestProxy,
    ownerBlockId,
    initialViewId: urlViewId ?? initialViewId,
    readOnly: !!forcedReadOnly,
    onError: (message) => toastRef.current(message, { tone: "error" }),
    room,
    onLiveChange: (changes, actor, delta) => {
      // AI's writes have their own entrance (./ai-activity); a collaborator's flash would
      // paint them in the colour of whoever asked.
      if ((delta.meta as { ai?: string } | undefined)?.ai) return;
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
  if (storeRef) storeRef.current = store;
  const onStoreRef = useRef(onStore);
  onStoreRef.current = onStore;
  useEffect(() => {
    onStoreRef.current?.(store);
  }, [store.container, store.viewId, store.localState, store.total, store.loading]);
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
  const suggest = useDatabaseSuggestions({
    databaseId,
    sourceId: store.database?.pageId ?? databaseId,
    canEdit: !forcedReadOnly,
    room,
    rowById,
    titlePropertyId: store.database?.titlePropertyId ?? null,
    reloadRows,
    disabled: !!chartOnly,
  });
  suggestWrites.current = suggest.writes;
  // AI writing into this database (autofill, described rows) arrives as live updates; these
  // turn them into motion and tell the person who asked how it went.
  useAiLive({
    room,
    me: user.id,
    order: (rowId) => {
      const index = [...rowsRef.current.keys()].indexOf(rowId);
      return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    },
    reloadRows,
  });
  useAiExpiry(store.database?.pageId, reloadRows);
  const loadedRows = useCallback(() => [...rowsRef.current.values()], []);
  const completeRef = useRef(false);
  completeRef.current = allRowsLoaded({
    layout: view?.layout,
    filter: store.localState.filter ?? view?.filter,
    search: store.localState.search,
    result: store.result,
  });
  const rowsComplete = useCallback(() => completeRef.current, []);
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
    // The other light layouts load once the browser is idle, so their tabs open at once.
    const timer = setTimeout(() => {
      for (const layout of layouts.split(","))
        if (layout && !HEAVY_LAYOUTS.has(layout) && !layoutReady(layout))
          void loadLayout(layout).then(() => setLayoutsLoaded((n) => n + 1));
    }, 800);
    return () => clearTimeout(timer);
  }, [layouts, view?.layout]);
  const awaitingRows =
    !!view &&
    !store.queryError &&
    store.sourceAccessible &&
    (store.resultViewId !== view.id ||
      (!layoutOverrides?.[view.layout] && !layoutReady(view.layout)));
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

  const whenCreated = store.whenCreated;
  const isCreating = store.isCreating;
  const openRow = useCallback(
    (pageId: string, mode?: "side" | "center" | "full") => {
      // A row added a moment ago opens once the server has it, so its page loads.
      if (isCreating(pageId)) {
        void whenCreated(pageId).then((ok) => ok && openRow(pageId, mode));
        return;
      }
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
    [router, view?.options.openAs, whenCreated, isCreating],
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
  const readOnly = !!forcedReadOnly || !!view?.locked || suggest.mode === "viewing";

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
            suggesting: suggest.suggesting,
            suggestions: suggest.value,
            updateValue,
            openRow,
            refresh,
            reloadRows,
            rowById,
            loadedRows,
            rowsComplete,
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
      suggest.suggesting,
      suggest.value,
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
        className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]"
      >
        {store.accessDenied ? (
          <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
        ) : (
          <AlertTriangle size={15} className="shrink-0 text-[var(--text-tertiary)]" />
        )}
        <span className="min-w-0 flex-1 [text-wrap:pretty]">
          {error}
          {store.accessDenied ? ". Ask someone with access to share it with you." : null}
        </span>
        {store.accessDenied ? null : (
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={() => void store.retry()}
          >
            Try again
          </Button>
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

  // Filtered down to nothing: say which filter did it and offer the way back out.
  const activeFilter = store.localState.filter ?? view.filter;
  const filterCount = countConditions(activeFilter);
  // A host's own layout draws its own empty state (Mail: "Nothing sent yet").
  const filteredOut =
    !layoutOverrides?.[view.layout] &&
    filterCount > 0 &&
    !searchQuery &&
    FILTERABLE_LAYOUTS.has(view.layout) &&
    !!store.result &&
    store.resultViewId === view.id &&
    store.total === 0 &&
    store.rows.length === 0 &&
    !(store.groups ?? []).some((group) => group.count > 0) &&
    !store.hasMore &&
    !store.queryError;
  const filterWords = describeFilter(activeFilter, database.properties);
  const filteredMessage =
    filterCount === 1 && filterWords
      ? `No rows match “${filterWords}”.`
      : `No rows match ${filterCount === 1 ? "this filter" : `these ${filterCount} filters`}.`;
  const clearLabel = filterCount === 1 ? "Clear filter" : "Clear filters";
  const clearFilters = () => {
    const before = { view: view.filter ?? null, local: store.localState.filter };
    const viewId = view.id;
    if (before.local) store.setLocalState((s) => ({ ...s, filter: undefined }));
    if (before.view) void store.updateView({ filter: null });
    toast(filterCount === 1 ? "Filter cleared" : "Filters cleared", {
      action: {
        label: "Undo",
        onClick: () => {
          if (before.local) store.setLocalState((s) => ({ ...s, filter: before.local }));
          if (before.view) void store.updateView({ filter: before.view }, viewId);
        },
      },
    });
  };
  const filterNotice =
    filteredOut && !readOnly && !REPLACED_WHEN_FILTERED.has(view.layout) ? (
      <div
        role="status"
        className="mb-2 flex min-h-8 items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] py-1 pl-3 pr-1 text-[13px] text-[var(--text-secondary)]"
      >
        <ListFilter size={14} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 [text-wrap:pretty]">{filteredMessage}</span>
        <Button size="xs" variant="subtle" className="shrink-0" onClick={clearFilters}>
          {clearLabel}
        </Button>
      </div>
    ) : null;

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
    <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]">
      <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
      <span className="min-w-0 flex-1 [text-wrap:pretty]">
        You do not have access to this view’s data source. Ask someone with access to share it with
        you.
      </span>
    </div>
  ) : store.queryError && !store.result ? null : filteredOut &&
    (readOnly || REPLACED_WHEN_FILTERED.has(view.layout)) ? (
    <EmptyState
      compact
      icon={<ListFilter size={16} />}
      title={filteredMessage}
      description={
        readOnly
          ? "Rows hidden by this view’s filters don’t show here."
          : `Clear the ${filterCount === 1 ? "filter" : "filters"} to see every row again.`
      }
      action={
        readOnly ? undefined : (
          <Button size="sm" variant="outline" onClick={clearFilters}>
            {clearLabel}
          </Button>
        )
      }
    />
  ) : searchQuery && store.result && store.total === 0 && view.layout !== "form" ? (
    <div data-search-ignore>
      <EmptyState
        compact
        icon={<Search size={16} />}
        title={`No results for “${searchQuery}”`}
        description="Nothing in this view matches. Try another word, or clear the search to see everything."
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => store.setLocalState((s) => ({ ...s, search: "" }))}
          >
            Clear search
          </Button>
        }
      />
    </div>
  ) : (
    <ErrorBoundary resetKey={`${view.id}:${view.layout}:${view.databaseId}`} label="This view">
      {filterNotice}
      <LayoutView
        view={view}
        store={store}
        inline={inline}
        chartEmbed={chartOnly ? chartEmbed : undefined}
        overrides={layoutOverrides}
      />
    </ErrorBoundary>
  );

  return (
    <DatabaseContext.Provider value={contextValue}>
      <div
        className="easel-db-surface flex w-full flex-col"
        data-database-surface=""
        data-database-page={ownerBlockId == null ? databaseId : undefined}
        onPointerOver={warmRowPeek}
        onFocus={warmRowPeek}
      >
        {inline && !chartOnly && view.options.showTitle !== false && store.container ? (
          <DatabaseTitle
            databaseId={linked ? database.pageId : store.container.pageId}
            title={linked ? database.title : store.container.title}
            icon={linked ? database.icon : store.container.icon}
            linked={linked}
            readOnly={!!forcedReadOnly || store.container.locked}
          />
        ) : null}
        {toolbar ? (
          toolbar(store)
        ) : !chartOnly ? (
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
              <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" />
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
                <LayoutView
                  view={previous.view}
                  store={previous.store}
                  inline={inline}
                  overrides={layoutOverrides}
                />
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
              // While the rows are on their way a view has nothing true to show of its own (a
              // table would claim to be empty), so on a slow connection the wireframe stays up.
              // A layout whose code won't load still gives way after a few seconds.
              maxCoverMs={layoutReady(view.layout) ? 30_000 : 4000}
              skeleton={<ViewSkeleton view={view} rows={inline ? 4 : 8} embedded={chartOnly} />}
            >
              {body}
            </RevealOnReady>
          </div>
        </div>

        {!inline && !hideCount && view.layout === "table" ? (
          <div
            className="mt-2 px-1 text-[12px] tabular-nums text-[var(--text-tertiary)]"
            style={{ visibility: awaitingRows ? "hidden" : undefined }}
          >
            {store.total.toLocaleString()}{" "}
            {store.total === 1 ? (rowNoun?.one ?? "row") : (rowNoun?.many ?? "rows")}
          </div>
        ) : null}
      </div>

      {peek && renderPeek ? (
        renderPeek({
          store,
          pageId: peek.pageId,
          closing: !!peek.closing,
          onClose: closePeek,
          onNavigate: (id) => setPeek((prev) => (prev ? { ...prev, pageId: id } : prev)),
        })
      ) : peek ? (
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
