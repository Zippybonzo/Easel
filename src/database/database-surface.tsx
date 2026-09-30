"use client";

import { FormBuilder } from "@/forms/builder";
import { apiGet, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { TableSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Loader2, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDatabaseData } from "./store";
import { DatabaseContext, type DatabaseContextValue, type PageRefLite } from "./ui/context";
import { RowPeek } from "./ui/row-peek";
import { DatabaseToolbar } from "./ui/toolbar";
import { BoardView } from "./views/board";
import { CalendarView } from "./views/calendar";
import { ChartView } from "./views/chart";
import { FeedView } from "./views/feed";
import { GalleryView } from "./views/gallery";
import { ListView } from "./views/list";
import { MapView } from "./views/map";
import { TableView } from "./views/table";
import { TimelineView } from "./views/timeline";

export function DatabaseSurface({
  databaseId,
  initialViewId,
  inline,
  linked,
  chartOnly,
  ownerBlockId,
  readOnly: forcedReadOnly,
  onViewChange,
}: {
  databaseId: string;
  initialViewId?: string;
  inline?: boolean;
  linked?: boolean;
  chartOnly?: boolean;
  ownerBlockId?: string | null;
  readOnly?: boolean;
  onViewChange?: (viewId: string) => void;
}) {
  const router = useRouter();
  const { user } = useWorkspace();
  const { toast } = useToast();
  const store = useDatabaseData(databaseId, { ownerBlockId, initialViewId });
  const [peek, setPeek] = useState<{ pageId: string; mode: "side" | "center" } | null>(null);
  const [pageRefs, setPageRefs] = useState<Map<string, PageRefLite>>(new Map());
  const [fileRefs, setFileRefs] = useState(
    new Map<string, { id: string; name: string; mime: string }>(),
  );

  const { database, view, loading, error, members, updateValue, refresh } = store;
  const deepLinked = useRef(false);
  const viewChanged = useRef(onViewChange);
  viewChanged.current = onViewChange;
  const reload = useRef(store.reloadRows);
  reload.current = store.reloadRows;
  const reloadRows = useCallback(() => reload.current(), []);

  useEffect(() => {
    if (view?.id) viewChanged.current?.(view.id);
  }, [view?.id]);

  const registerPageRefs = useCallback(
    (ids: string[]) => {
      const missing = ids.filter((id) => id && !pageRefs.has(id));
      if (!missing.length) return;
      apiGet<{ pages: PageRefLite[] }>(`/api/pages/lookup?ids=${missing.join(",")}`)
        .then((r) =>
          setPageRefs((prev) => {
            const next = new Map(prev);
            for (const p of r.pages) next.set(p.id, p);
            return next;
          }),
        )
        .catch(() => {});
    },
    [pageRefs],
  );

  useEffect(() => {
    const ids = new Set<string>();
    const fileIds = new Set<string>();
    for (const row of store.rows)
      for (const [propId, value] of Object.entries(row.values)) {
        const property = database?.properties.find((p) => p.id === propId);
        if (!property || !Array.isArray(value)) continue;
        if (property.type === "relation") for (const v of value) ids.add(String(v));
        if (property.type === "files") for (const v of value) fileIds.add(String(v));
      }
    if (ids.size) registerPageRefs([...ids]);
    if (fileIds.size)
      apiGet<{ files: { id: string; name: string; mime: string }[] }>(
        `/api/files/lookup?ids=${[...fileIds].join(",")}`,
      )
        .then((r) =>
          setFileRefs((prev) => {
            const next = new Map(prev);
            for (const f of r.files) next.set(f.id, f);
            return next;
          }),
        )
        .catch(() => {});
  }, [store.rows, database]);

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
        if (r.databaseId !== databaseId) return;
        const openAs = view.options.openAs === "center" ? "center" : "side";
        setPeek({ pageId: rowId, mode: openAs });
      })
      .catch(() => {});
  }, [database, view, databaseId]);

  const closePeek = useCallback(() => {
    setPeek(null);
    const url = new URL(location.href);
    url.searchParams.delete("p");
    history.replaceState(null, "", url.toString());
  }, []);

  const contextValue = useMemo<DatabaseContextValue | null>(
    () =>
      database
        ? {
            database,
            members,
            pageRefs,
            fileRefs,
            currentUserId: user.id,
            readOnly: !!forcedReadOnly || !!view?.locked,
            updateValue,
            openRow,
            refresh,
            reloadRows,
            registerPageRefs,
          }
        : null,
    [
      database,
      members,
      pageRefs,
      fileRefs,
      user.id,
      forcedReadOnly,
      view?.locked,
      updateValue,
      openRow,
      refresh,
      reloadRows,
      registerPageRefs,
    ],
  );

  if (error)
    return (
      <div className="flex items-center gap-2 rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-secondary)]">
        <Lock size={15} className="shrink-0 text-[var(--text-tertiary)]" />
        <span>{error}</span>
      </div>
    );

  if (!database || !view || !contextValue) return <TableSkeleton rows={inline ? 4 : 8} />;

  const createView = async (layout: string) => {
    await apiPost(`/api/databases/${databaseId}/views`, {
      layout,
      ownerBlockId: linked ? ownerBlockId : null,
    });
    refresh();
  };

  return (
    <DatabaseContext.Provider value={contextValue}>
      <div className="flex w-full flex-col">
        {!chartOnly ? (
          <DatabaseToolbar
            store={store}
            inline={inline}
            linked={linked}
            onCreateView={createView}
            onOpenFullPage={() => router.push(`/${databaseId}`)}
          />
        ) : null}

        <div className="relative mt-2 min-h-[80px]">
          {loading ? (
            <div className="absolute right-2 top-0 z-10">
              <Loader2 size={14} className="animate-spin text-[var(--text-tertiary)]" />
            </div>
          ) : null}
          {view.layout === "table" ? <TableView store={store} /> : null}
          {view.layout === "board" ? <BoardView store={store} /> : null}
          {view.layout === "gallery" ? <GalleryView store={store} /> : null}
          {view.layout === "list" ? <ListView store={store} /> : null}
          {view.layout === "calendar" ? <CalendarView store={store} /> : null}
          {view.layout === "timeline" ? <TimelineView store={store} /> : null}
          {view.layout === "chart" ? <ChartView store={store} /> : null}
          {view.layout === "map" ? <MapView store={store} /> : null}
          {view.layout === "feed" ? <FeedView store={store} /> : null}
          {view.layout === "form" ? <FormBuilder viewId={view.id} store={store} /> : null}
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
