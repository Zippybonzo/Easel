"use client";

import { api, apiGet } from "@/lib/fetcher";
import type { SearchCounts, SearchHit } from "@/server/search";
import type { HomeItem } from "@/server/search/home";
import { useCallback, useEffect, useRef, useState } from "react";
import { type SearchFilters, searchApiParams } from "../../search/search-params";

export type SearchResult = {
  /** The request these answer (see `requestKey`). */
  key: string;
  hits: SearchHit[];
  counts: SearchCounts | null;
  nextOffset: number | null;
};

const DEBOUNCE_MS = 120;
const LIMIT = 30;

/** Identifies a search: the words plus every filter and the sort. */
export const requestKey = (text: string, filters: SearchFilters): string =>
  JSON.stringify({ ...filters, q: text.trim() });

/**
 * Quick find's data: the recent pages and favourites it opens on, and the search for what is
 * typed. Searches are debounced; an older answer arriving after a newer request is dropped (and
 * its request aborted), so the list only ever shows the latest search or the one before it.
 */
export function useQuickSearch(open: boolean) {
  const [home, setHome] = useState<{ recent: HomeItem[]; favorites: HomeItem[] } | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const request = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [homeFailed, setHomeFailed] = useState(false);
  const homeRequest = useRef(0);

  const loadHome = useCallback((retry = 1) => {
    const id = ++homeRequest.current;
    setHomeFailed(false);
    apiGet<{ recent: HomeItem[]; favorites: HomeItem[] }>("/api/search/home")
      .then((data) => {
        if (id === homeRequest.current)
          setHome({ recent: data.recent ?? [], favorites: data.favorites ?? [] });
      })
      .catch(() => {
        if (id !== homeRequest.current) return;
        // One quiet retry covers a blip (a deploy, a dropped connection) before saying so.
        if (retry > 0) {
          setTimeout(() => id === homeRequest.current && loadHome(retry - 1), 1500);
          return;
        }
        setHomeFailed(true);
        setHome((current) => current ?? { recent: [], favorites: [] });
      });
  }, []);

  // The last list stays while a fresh one loads, so reopening shows it at once.
  useEffect(() => {
    if (!open) return;
    setResult(null);
    setFailedKey(null);
    setPendingKey(null);
    loadHome();
  }, [open, loadHome]);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    controller.current?.abort();
    controller.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  /** Searches for `text` with `filters`; nothing to search (no words, no filter) clears it. */
  const search = useCallback(
    (text: string, filters: SearchFilters, { immediate = false } = {}) => {
      cancel();
      const id = ++request.current;
      const key = requestKey(text, filters);
      setFailedKey(null);
      setPendingKey(key);
      const run = async () => {
        const abort = new AbortController();
        controller.current = abort;
        try {
          const params = searchApiParams({ ...filters, q: text.trim() }, new Date(), {
            limit: LIMIT,
            counts: true,
          });
          const res = await api<{
            hits: SearchHit[];
            nextOffset: number | null;
            counts?: SearchCounts;
          }>(`/api/search?${params}`, { signal: abort.signal });
          if (id !== request.current) return;
          setResult({
            key,
            hits: res.hits ?? [],
            counts: res.counts ?? null,
            nextOffset: res.nextOffset ?? null,
          });
          setPendingKey(null);
        } catch (error) {
          if (id !== request.current || (error as Error)?.name === "AbortError") return;
          setFailedKey(key);
          setPendingKey(null);
        }
      };
      if (immediate) void run();
      else timer.current = setTimeout(run, DEBOUNCE_MS);
    },
    [cancel],
  );

  const reset = useCallback(() => {
    cancel();
    request.current++;
    setPendingKey(null);
    setFailedKey(null);
  }, [cancel]);

  return { home, homeFailed, loadHome, result, pendingKey, failedKey, search, reset };
}
