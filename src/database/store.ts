"use client";

import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DatabaseDTO,
  FilterGroup,
  GroupResult,
  GroupSpec,
  QueryResult,
  RowDTO,
  SortSpec,
  ViewDTO,
  ViewOptions,
} from "./types";

export type QueryState = {
  filter: FilterGroup | null;
  sorts: SortSpec[];
  groupBy: GroupSpec | null;
  subGroupBy: GroupSpec | null;
  search: string;
  limit: number;
};

export function useDatabaseData(
  databaseId: string,
  options: { ownerBlockId?: string | null; initialViewId?: string } = {},
) {
  const [database, setDatabase] = useState<DatabaseDTO | null>(null);
  const [viewId, setViewId] = useState<string | undefined>(options.initialViewId);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localState, setLocalState] = useState<Partial<QueryState>>({});
  const [members, setMembers] = useState<{ id: string; name: string; avatarUrl: string | null }[]>(
    [],
  );
  const requestId = useRef(0);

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

  const loadRows = useCallback(
    async (targetView: ViewDTO | null, overrides: Partial<QueryState> = {}) => {
      if (!targetView) return;
      const id = ++requestId.current;
      setLoading(true);
      try {
        const body = {
          viewId: targetView.id,
          filter: overrides.filter ?? localState.filter ?? targetView.filter ?? undefined,
          sorts: overrides.sorts ?? localState.sorts ?? targetView.sorts,
          groupBy: overrides.groupBy ?? localState.groupBy ?? targetView.group ?? undefined,
          subGroupBy:
            overrides.subGroupBy ?? localState.subGroupBy ?? targetView.subGroup ?? undefined,
          search: overrides.search ?? localState.search ?? "",
          limit: overrides.limit ?? localState.limit ?? targetView.options.loadLimit ?? 50,
          includeAggregations: true,
        };
        const res = await apiPost<QueryResult>(`/api/databases/${databaseId}/query`, body);
        if (id === requestId.current) {
          setResult(res);
          setError(null);
        }
      } catch (e) {
        if (id === requestId.current) setError((e as Error).message);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [databaseId, localState],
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

  useEffect(() => {
    if (view) void loadRows(view);
  }, [
    view?.id,
    JSON.stringify(view?.filter),
    JSON.stringify(view?.sorts),
    JSON.stringify(view?.group),
    JSON.stringify(localState),
  ]);

  const refresh = useCallback(async () => {
    const schema = await loadSchema();
    const target = schema.views.find((v) => v.id === viewId) ?? schema.views[0] ?? null;
    await loadRows(target);
  }, [loadSchema, loadRows, viewId]);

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
      await apiPatch(`/api/views/${view.id}`, patch);
      await refresh();
    },
    [view, refresh],
  );

  const updateValue = useCallback(
    async (pageId: string, propertyId: string, value: unknown) => {
      setResult((prev) =>
        prev
          ? {
              ...prev,
              rows: prev.rows.map((r) =>
                r.id === pageId ? { ...r, values: { ...r.values, [propertyId]: value } } : r,
              ),
              groups: prev.groups?.map((g) => ({
                ...g,
                rows: g.rows?.map((r) =>
                  r.id === pageId ? { ...r, values: { ...r.values, [propertyId]: value } } : r,
                ),
              })),
            }
          : prev,
      );
      await apiPatch(`/api/rows/${pageId}/values`, { values: { [propertyId]: value } });
      if (view) await loadRows(view);
    },
    [view, loadRows],
  );

  const createRow = useCallback(
    async (values: Record<string, unknown> = {}, index?: number, templateId?: string) => {
      const created = await apiPost<{ row: RowDTO }>(`/api/databases/${databaseId}/rows`, {
        values,
        index,
        templateId,
      });
      if (view) await loadRows(view);
      return created.row;
    },
    [databaseId, view, loadRows],
  );

  return {
    database,
    view,
    viewId: view?.id,
    setViewId,
    result,
    rows: result?.rows ?? [],
    groups: result?.groups ?? null,
    aggregations: result?.aggregations ?? {},
    total: result?.total ?? 0,
    loading,
    error,
    members,
    refresh,
    updateView,
    updateValue,
    createRow,
    localState,
    setLocalState,
    reloadRows: () => (view ? loadRows(view) : Promise.resolve()),
  };
}

export type DatabaseStore = ReturnType<typeof useDatabaseData>;
export type { GroupResult };
