"use client";

import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DatabaseDTO,
  DateWindow,
  FilterGroup,
  GroupResult,
  GroupSpec,
  QueryResult,
  RowDTO,
  SortSpec,
  ViewDTO,
  ViewOptions,
} from "./types";
import { chunkBulk, flattenCells } from "./views/table/paste";

export type QueryState = {
  filter: FilterGroup | null;
  sorts: SortSpec[];
  groupBy: GroupSpec | null;
  subGroupBy: GroupSpec | null;
  search: string;
  limit: number;
};

export type ViewWindow = DateWindow & { viewId: string };

const QUERY_DEBOUNCE_MS = 220;
const VIEW_SAVE_DEBOUNCE_MS = 350;
const WINDOWED_LAYOUTS = new Set(["calendar", "timeline"]);
const WINDOW_LIMIT = 1000;

const queryKeyOf = (group: GroupSpec | null | undefined) =>
  group ? { ...group, collapsed: undefined } : null;

const patchRow = (row: RowDTO, id: string, next: (row: RowDTO) => RowDTO) =>
  row.id === id ? next(row) : row;

function mapRows(result: QueryResult, id: string, next: (row: RowDTO) => RowDTO): QueryResult {
  return {
    ...result,
    rows: result.rows.map((r) => patchRow(r, id, next)),
    groups: result.groups?.map((g) => ({
      ...g,
      rows: g.rows?.map((r) => patchRow(r, id, next)),
    })),
  };
}

const mergeRows = (existing: RowDTO[], incoming: RowDTO[]) => {
  const seen = new Set(existing.map((r) => r.id));
  return [...existing, ...incoming.filter((r) => !seen.has(r.id))];
};

export function useDatabaseData(
  databaseId: string,
  options: { ownerBlockId?: string | null; initialViewId?: string } = {},
) {
  const [database, setDatabase] = useState<DatabaseDTO | null>(null);
  const [viewId, setViewId] = useState<string | undefined>(options.initialViewId);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localState, setLocalState] = useState<Partial<QueryState>>({});
  const [dateWindow, setDateWindowState] = useState<ViewWindow | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string; avatarUrl: string | null }[]>(
    [],
  );
  const requestId = useRef(0);
  const resultRef = useRef<QueryResult | null>(null);
  resultRef.current = result;
  const pendingView = useRef<{ viewId: string; patch: Record<string, unknown> } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflightEdits = useRef(new Map<string, number>());
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousViewId = useRef<string | undefined>(undefined);

  const view = useMemo(
    () => database?.views.find((v) => v.id === viewId) ?? database?.views[0] ?? null,
    [database, viewId],
  );

  const loadSchema = useCallback(async () => {
    const res = await apiGet<DatabaseDTO>(
      `/api/databases/${databaseId}${options.ownerBlockId ? `?ownerBlockId=${options.ownerBlockId}` : ""}`,
    );
    setDatabase(res);
    setViewId((current) => current ?? res.views.find((v) => v.isDefault)?.id ?? res.views[0]?.id);
    return res;
  }, [databaseId, options.ownerBlockId]);

  const flushViewSave = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingView.current;
    if (!pending) return;
    pendingView.current = null;
    await apiPatch(`/api/views/${pending.viewId}`, pending.patch);
  }, []);

  const queryBody = useCallback(
    (targetView: ViewDTO, overrides: Partial<QueryState> = {}) => {
      const windowed = WINDOWED_LAYOUTS.has(targetView.layout);
      const activeWindow = windowed && dateWindow?.viewId === targetView.id ? dateWindow : null;
      const filter = overrides.filter ?? localState.filter ?? targetView.filter ?? undefined;
      return {
        viewId: targetView.id,
        filter,
        sorts: overrides.sorts ?? localState.sorts ?? targetView.sorts,
        groupBy: overrides.groupBy ?? localState.groupBy ?? targetView.group ?? undefined,
        subGroupBy:
          overrides.subGroupBy ?? localState.subGroupBy ?? targetView.subGroup ?? undefined,
        search: overrides.search ?? localState.search ?? "",
        limit:
          overrides.limit ??
          localState.limit ??
          (activeWindow ? WINDOW_LIMIT : (targetView.options.loadLimit ?? 50)),
        includeAggregations: true,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        dateWindow: activeWindow
          ? {
              propertyId: activeWindow.propertyId,
              endPropertyId: activeWindow.endPropertyId,
              from: activeWindow.from,
              to: activeWindow.to,
            }
          : undefined,
      };
    },
    [localState, dateWindow],
  );

  const loadRows = useCallback(
    async (
      targetView: ViewDTO | null,
      overrides: Partial<QueryState> = {},
      mode: "replace" | "quiet" = "replace",
    ) => {
      if (!targetView) return;
      if (WINDOWED_LAYOUTS.has(targetView.layout) && dateWindow?.viewId !== targetView.id) return;
      const id = ++requestId.current;
      if (mode === "replace") setLoading(true);
      try {
        await flushViewSave();
        const res = await apiPost<QueryResult>(
          `/api/databases/${databaseId}/query`,
          queryBody(targetView, overrides),
        );
        if (id === requestId.current) {
          setResult(res);
          setError(null);
        }
      } catch (e) {
        if (id === requestId.current && mode === "replace") setError((e as Error).message);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [databaseId, queryBody, flushViewSave, dateWindow],
  );

  useEffect(() => {
    loadSchema().catch((e) => {
      const status = (e as { status?: number }).status;
      setError(
        status === 401 || status === 403 || status === 404
          ? "You do not have access to this database"
          : ((e as Error).message ?? "This database could not be loaded"),
      );
    });
    apiGet<{ users: { id: string; name: string; avatarUrl: string | null }[] }>("/api/members")
      .then((r) => setMembers(r.users))
      .catch(() => {});
  }, [loadSchema]);

  const querySignature = JSON.stringify([
    view?.id,
    view?.filter,
    view?.sorts,
    queryKeyOf(view?.group),
    queryKeyOf(view?.subGroup),
    view?.options.loadLimit,
    view?.options.aggregations,
    view?.layout,
    localState,
    dateWindow,
  ]);

  useEffect(() => {
    if (!view) return;
    const switched = previousViewId.current !== view.id;
    previousViewId.current = view.id;
    const timer = setTimeout(() => void loadRows(view), switched ? 0 : QUERY_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [querySignature]);

  const refresh = useCallback(async () => {
    await flushViewSave().catch(() => {});
    const schema = await loadSchema();
    const target = schema.views.find((v) => v.id === viewId) ?? schema.views[0] ?? null;
    await loadRows(target);
  }, [loadSchema, loadRows, viewId, flushViewSave]);

  const updateView = useCallback(
    async (patch: Partial<ViewDTO> & { options?: ViewOptions }) => {
      if (!view) return;
      setDatabase((db) =>
        db
          ? {
              ...db,
              views: db.views.map((v) =>
                v.id === view.id
                  ? { ...v, ...patch, options: { ...v.options, ...(patch.options ?? {}) } }
                  : v,
              ),
            }
          : db,
      );
      const queued = pendingView.current?.viewId === view.id ? pendingView.current.patch : {};
      pendingView.current = {
        viewId: view.id,
        patch: {
          ...queued,
          ...patch,
          ...(patch.options
            ? { options: { ...((queued as any).options ?? {}), ...patch.options } }
            : {}),
        },
      };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        flushViewSave().catch(() => {
          void loadSchema();
        });
      }, VIEW_SAVE_DEBOUNCE_MS);
    },
    [view, flushViewSave, loadSchema],
  );

  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        void flushViewSave().catch(() => {});
      }
      if (quietTimer.current) clearTimeout(quietTimer.current);
    },
    [flushViewSave],
  );

  const scheduleQuietReload = useCallback(() => {
    if (quietTimer.current) clearTimeout(quietTimer.current);
    quietTimer.current = setTimeout(() => {
      if (!view) return;
      const current = resultRef.current;
      const loaded = current?.groups
        ? Math.max(0, ...current.groups.map((g) => g.rows?.length ?? 0))
        : (current?.rows.length ?? 0);
      const base = localState.limit ?? view.options.loadLimit ?? 50;
      void loadRows(view, { limit: Math.min(10000, Math.max(base, loaded)) }, "quiet");
    }, 900);
  }, [view, loadRows, localState.limit]);

  const updateValues = useCallback(
    async (pageId: string, values: Record<string, unknown>) => {
      setResult((prev) =>
        prev ? mapRows(prev, pageId, (r) => ({ ...r, values: { ...r.values, ...values } })) : prev,
      );
      inflightEdits.current.set(pageId, (inflightEdits.current.get(pageId) ?? 0) + 1);
      try {
        const res = await apiPatch<{ row: RowDTO | null }>(`/api/rows/${pageId}/values`, {
          values,
        });
        const remaining = (inflightEdits.current.get(pageId) ?? 1) - 1;
        if (res.row && remaining === 0)
          setResult((prev) =>
            prev ? mapRows(prev, pageId, (r) => ({ ...r, ...res.row! })) : prev,
          );
        const titleIsReferenced = !!database?.properties.some((p) =>
          ["relation", "rollup", "formula"].includes(p.type),
        );
        const affectsQuery = Object.keys(values).some((propertyId) => {
          const property = database?.properties.find((p) => p.id === propertyId);
          return (
            !!view &&
            (view.group?.propertyId === propertyId ||
              view.sorts.some((s) => s.property === propertyId) ||
              JSON.stringify(view.filter ?? {}).includes(propertyId) ||
              (view.options.aggregations && propertyId in view.options.aggregations) ||
              property?.type === "relation" ||
              (property?.type === "title" && titleIsReferenced))
          );
        });
        if (affectsQuery) scheduleQuietReload();
      } catch (e) {
        scheduleQuietReload();
        throw e;
      } finally {
        const left = (inflightEdits.current.get(pageId) ?? 1) - 1;
        if (left <= 0) inflightEdits.current.delete(pageId);
        else inflightEdits.current.set(pageId, left);
      }
    },
    [view, database, scheduleQuietReload],
  );

  const updateValue = useCallback(
    (pageId: string, propertyId: string, value: unknown) =>
      updateValues(pageId, { [propertyId]: value }),
    [updateValues],
  );

  const writeCells = useCallback(
    async (
      updates: { pageId: string; values: Record<string, unknown> }[],
      creates: Record<string, unknown>[] = [],
    ): Promise<{ created: RowDTO[] }> => {
      if (!updates.length && !creates.length) return { created: [] };
      const patches = new Map(updates.map((u) => [u.pageId, u.values]));
      const patchAll = (list: RowDTO[] | undefined, next: Map<string, Partial<RowDTO>>) =>
        list?.map((r) => {
          const p = next.get(r.id);
          return p ? { ...r, ...p } : r;
        });
      const apply = (next: Map<string, Partial<RowDTO>>) =>
        setResult((prev) =>
          prev
            ? {
                ...prev,
                rows: patchAll(prev.rows, next)!,
                groups: prev.groups?.map((g) => ({ ...g, rows: patchAll(g.rows, next) })),
              }
            : prev,
        );
      const current = resultRef.current;
      const optimistic = new Map<string, Partial<RowDTO>>();
      for (const row of current?.groups
        ? current.groups.flatMap((g) => g.rows ?? [])
        : (current?.rows ?? [])) {
        const values = patches.get(row.id);
        if (values) optimistic.set(row.id, { values: { ...row.values, ...values } });
      }
      apply(optimistic);
      for (const id of patches.keys())
        inflightEdits.current.set(id, (inflightEdits.current.get(id) ?? 0) + 1);
      const created: RowDTO[] = [];
      const touched = new Set(updates.flatMap((u) => Object.keys(u.values)));
      for (const values of creates) for (const key of Object.keys(values)) touched.add(key);
      try {
        for (const chunk of chunkBulk(flattenCells(updates), creates)) {
          const res = await apiPost<{ rows: RowDTO[]; created: string[] }>(
            `/api/databases/${databaseId}/rows/bulk`,
            chunk,
          );
          const fresh = new Set(res.created);
          const server = new Map<string, Partial<RowDTO>>();
          for (const row of res.rows) {
            if (fresh.has(row.id)) created.push(row);
            else if ((inflightEdits.current.get(row.id) ?? 1) <= 1) server.set(row.id, row);
          }
          if (server.size) apply(server);
        }
      } catch (e) {
        scheduleQuietReload();
        throw e;
      } finally {
        for (const id of patches.keys()) {
          const left = (inflightEdits.current.get(id) ?? 1) - 1;
          if (left <= 0) inflightEdits.current.delete(id);
          else inflightEdits.current.set(id, left);
        }
      }
      const createsOptions = [...updates.map((u) => u.values), ...creates].some((values) =>
        Object.values(values).some((v) =>
          Array.isArray(v)
            ? v.some((x) => typeof x === "string" && x.startsWith("new:"))
            : typeof v === "string" && v.startsWith("new:"),
        ),
      );
      if (createsOptions) void loadSchema();
      const latest = resultRef.current;
      const sorted = !!(view?.sorts.length || localState.sorts?.length);
      if (created.length && latest && !latest.groups && !sorted && !latest.nextCursor)
        setResult({
          ...latest,
          rows: [...latest.rows, ...created],
          total: latest.total + created.length,
        });
      else if (created.length && view) {
        const loaded = latest?.groups
          ? Math.max(0, ...latest.groups.map((g) => g.rows?.length ?? 0))
          : (latest?.rows.length ?? 0);
        void loadRows(view, { limit: Math.min(10000, loaded + created.length) }, "quiet");
      }
      const affectsQuery = [...touched].some((propertyId) => {
        const property = database?.properties.find((p) => p.id === propertyId);
        return (
          !!view &&
          (view.group?.propertyId === propertyId ||
            view.sorts.some((s) => s.property === propertyId) ||
            JSON.stringify(view.filter ?? {}).includes(propertyId) ||
            (view.options.aggregations && propertyId in view.options.aggregations) ||
            property?.type === "relation")
        );
      });
      if (affectsQuery && !created.length) scheduleQuietReload();
      return { created };
    },
    [databaseId, view, database, localState.sorts, loadRows, loadSchema, scheduleQuietReload],
  );

  const createRow = useCallback(
    async (values: Record<string, unknown> = {}, index?: number, templateId?: string) => {
      const created = await apiPost<{ row: RowDTO }>(`/api/databases/${databaseId}/rows`, {
        values,
        index,
        templateId,
      });
      const current = resultRef.current;
      if (current && !current.groups && !(view?.sorts.length || localState.sorts?.length)) {
        const rows = [...current.rows];
        const at = index === undefined ? rows.length : Math.min(index, rows.length);
        if (index === undefined && current.nextCursor) {
          setResult({ ...current, total: current.total + 1 });
        } else {
          rows.splice(at, 0, created.row);
          setResult({ ...current, rows, total: current.total + 1 });
        }
      } else if (view) {
        await loadRows(view, {}, "quiet");
      }
      return created.row;
    },
    [databaseId, view, loadRows, localState.sorts],
  );

  const loadMore = useCallback(async () => {
    const current = resultRef.current;
    if (!view || !current?.nextCursor || loadingMore || current.groups) return;
    setLoadingMore(true);
    try {
      const res = await apiPost<QueryResult>(`/api/databases/${databaseId}/query`, {
        ...queryBody(view),
        cursor: current.nextCursor,
      });
      setResult((prev) =>
        prev
          ? {
              ...prev,
              rows: mergeRows(prev.rows, res.rows),
              nextCursor: res.nextCursor ?? null,
              total: res.total,
              aggregations: prev.aggregations,
            }
          : res,
      );
    } finally {
      setLoadingMore(false);
    }
  }, [view, databaseId, queryBody, loadingMore]);

  const loadMoreGroup = useCallback(
    async (groupKey: string) => {
      const current = resultRef.current;
      const group = current?.groups?.find((g) => g.key === groupKey);
      if (!view || !group?.nextCursor || loadingMore) return;
      setLoadingMore(true);
      try {
        const res = await apiPost<QueryResult>(`/api/databases/${databaseId}/query`, {
          ...queryBody(view),
          groupKey,
          cursor: group.nextCursor,
        });
        const incoming = res.groups?.[0];
        setResult((prev) => {
          if (!prev?.groups) return prev;
          const groups = prev.groups.map((g) =>
            g.key === groupKey
              ? {
                  ...g,
                  rows: mergeRows(g.rows ?? [], incoming?.rows ?? []),
                  nextCursor: incoming?.nextCursor ?? null,
                  subGroups: incoming?.subGroups ?? g.subGroups,
                }
              : g,
          );
          return { ...prev, groups, rows: groups.flatMap((g) => g.rows ?? []) };
        });
      } finally {
        setLoadingMore(false);
      }
    },
    [view, databaseId, queryBody, loadingMore],
  );

  const setDateWindow = useCallback((next: ViewWindow | null) => {
    setDateWindowState((prev) =>
      prev && next && JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
    );
  }, []);

  return {
    database,
    view,
    viewId: view?.id,
    setViewId,
    result,
    rows: result?.rows ?? [],
    groups: result?.groups ?? null,
    hiddenGroups: result?.hiddenGroups ?? [],
    aggregations: result?.aggregations ?? {},
    total: result?.total ?? 0,
    hasMore: !!result?.nextCursor,
    loading,
    loadingMore,
    error,
    members,
    refresh,
    updateView,
    updateValue,
    updateValues,
    writeCells,
    createRow,
    loadMore,
    loadMoreGroup,
    setDateWindow,
    localState,
    setLocalState,
    reloadRows: () => (view ? loadRows(view, {}, "quiet") : Promise.resolve()),
  };
}

export type DatabaseStore = ReturnType<typeof useDatabaseData>;
export type { GroupResult };
