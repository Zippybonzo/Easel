"use client";

import { apiPost } from "@/lib/fetcher";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { FilterGroup, QueryResult, RowDTO } from "../../types";

const PAGE = 50;

export function useUndatedRows(store: DatabaseStore, datePropertyId: string | null) {
  const { database, view, localState } = store;
  const [rows, setRows] = useState<RowDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const requestId = useRef(0);

  const baseFilter = (localState.filter ?? view?.filter ?? null) as FilterGroup | null;
  const sorts = localState.sorts ?? view?.sorts ?? [];
  const search = localState.search ?? "";

  const body = useCallback(
    (after: string | null) => {
      if (!datePropertyId) return null;
      const empty = { property: datePropertyId, operator: "is_empty" };
      const filter: FilterGroup = baseFilter?.conditions?.length
        ? { op: "and", conditions: [baseFilter, empty] }
        : { op: "and", conditions: [empty] };
      return {
        filter,
        sorts,
        search,
        limit: PAGE,
        includeAggregations: false,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(after ? { cursor: after } : {}),
      };
    },
    [datePropertyId, JSON.stringify(baseFilter), JSON.stringify(sorts), search],
  );

  useEffect(() => {
    const payload = body(null);
    if (!database || !payload) {
      setRows([]);
      setCursor(null);
      return;
    }
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      apiPost<QueryResult>(`/api/databases/${database.pageId}/query`, payload)
        .then((res) => {
          if (id !== requestId.current) return;
          setRows(res.rows);
          setCursor(res.nextCursor ?? null);
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [database?.pageId, body, version]);

  const loadMore = useCallback(async () => {
    const payload = body(cursor);
    if (!database || !payload || !cursor || loading) return true;
    const id = requestId.current;
    setLoading(true);
    try {
      const res = await apiPost<QueryResult>(`/api/databases/${database.pageId}/query`, payload);
      if (id !== requestId.current) return true;
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...res.rows.filter((r) => !seen.has(r.id))];
      });
      setCursor(res.nextCursor ?? null);
      return true;
    } catch {
      return id !== requestId.current;
    } finally {
      setLoading(false);
    }
  }, [database, body, cursor, loading]);

  const remove = useCallback((id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  return { rows, hasMore: !!cursor, loading, loadMore, remove, reload };
}
