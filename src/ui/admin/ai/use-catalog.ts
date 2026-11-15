"use client";

import type { AiCatalog } from "@/ai/types";
import { ApiError, api } from "@/lib/fetcher";
import { useCallback, useEffect, useState } from "react";

/**
 * The model catalog, loaded once per page view and kept for the next time the browser opens.
 * Everything after the first load (search, filters, sorting) happens in memory.
 */

let held: AiCatalog | null = null;
let inflight: Promise<AiCatalog> | null = null;

const CATALOG_URL = "/api/admin/ai/catalog";

function load(): Promise<AiCatalog> {
  inflight ??= api<AiCatalog>(CATALOG_URL)
    .then((catalog) => {
      held = catalog;
      return catalog;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export type CatalogState = {
  catalog: AiCatalog | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  reload: () => void;
  /** Asks OpenRouter for a fresh list. Resolves to an error message, or null on success. */
  refresh: () => Promise<string | null>;
};

export function useCatalog(): CatalogState {
  const [catalog, setCatalog] = useState<AiCatalog | null>(held);
  const [loading, setLoading] = useState(!held);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    load()
      .then(setCatalog)
      .catch((e) =>
        setError(e instanceof ApiError ? e.message : "Could not load the model catalog."),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!held) reload();
  }, [reload]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await api<AiCatalog>(CATALOG_URL, { method: "POST" });
      held = fresh;
      setCatalog(fresh);
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.message : "Could not refresh the catalog.";
    } finally {
      setRefreshing(false);
    }
  }, []);

  return { catalog, loading, refreshing, error, reload, refresh };
}
