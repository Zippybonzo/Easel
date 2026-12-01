"use client";

import { apiGet } from "@/lib/fetcher";
import type { MessageDTO, ThreadQuery, ThreadRow } from "@/lib/mail/types";
import { queryString } from "@/lib/mail/ui";
import { useCallback, useEffect, useRef, useState } from "react";

type Page = { threads: ThreadRow[]; nextCursor: string | null };

/**
 * One list of threads for one query: the first page, then more on demand. Changing the query
 * starts over (and a newer answer always wins over an older one). `rows` can be edited in place
 * for optimistic changes; a reload replaces them with what the server says.
 */
export function useThreads(query: ThreadQuery, enabled: boolean) {
  const key = queryString(query);
  const [rows, setRows] = useState<ThreadRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const cursorRef = useRef<string | null>(null);
  const moreInflight = useRef(false);
  cursorRef.current = cursor;

  const fetchFirst = useCallback(
    async (silent: boolean) => {
      const mine = ++seq.current;
      if (!silent) {
        setLoading(true);
        setRows([]);
        setCursor(null);
      }
      setFailed(false);
      try {
        const page = await apiGet<Page>(`/api/mail/threads?${key}`);
        if (mine !== seq.current) return;
        setRows(page.threads);
        setCursor(page.nextCursor);
      } catch {
        if (mine === seq.current) setFailed(true);
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [key],
  );

  useEffect(() => {
    if (!enabled) return;
    void fetchFirst(false);
    return () => {
      seq.current++;
    };
  }, [enabled, fetchFirst]);

  const loadMore = useCallback(async () => {
    const at = cursorRef.current;
    if (!at || moreInflight.current) return;
    moreInflight.current = true;
    setLoadingMore(true);
    const mine = seq.current;
    try {
      const page = await apiGet<Page>(`/api/mail/threads?${key}&cursor=${encodeURIComponent(at)}`);
      if (mine !== seq.current) return;
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...page.threads.filter((r) => !seen.has(r.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      // The next scroll tries again.
    } finally {
      moreInflight.current = false;
      setLoadingMore(false);
    }
  }, [key]);

  return {
    rows,
    setRows,
    loading,
    loadingMore,
    failed,
    hasMore: cursor !== null,
    loadMore,
    reload: useCallback(() => fetchFirst(true), [fetchFirst]),
    retry: useCallback(() => fetchFirst(false), [fetchFirst]),
  };
}

// ---------------------------------------------------------------------------------------------
// Opened threads are kept for the session, so going back to one is instant, and a hover can
// fetch one before the click.

export type ThreadDetail = { thread: ThreadRow; messages: MessageDTO[] };
const details = new Map<string, ThreadDetail>();
const pending = new Map<string, Promise<ThreadDetail>>();
const MAX_CACHED = 40;

export function cachedThread(id: string): ThreadDetail | null {
  return details.get(id) ?? null;
}

export function forgetThread(id: string): void {
  details.delete(id);
}

export function fetchThread(id: string, force = false): Promise<ThreadDetail> {
  if (!force) {
    const hit = details.get(id);
    if (hit) return Promise.resolve(hit);
    const inflight = pending.get(id);
    if (inflight) return inflight;
  }
  const request = apiGet<ThreadDetail>(`/api/mail/threads/${id}`)
    .then((detail) => {
      details.delete(id);
      details.set(id, detail);
      if (details.size > MAX_CACHED) details.delete(details.keys().next().value as string);
      return detail;
    })
    .finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

/** Hovering a row fetches it a moment ahead of the click. Fetching also marks it read. */
export function prefetchThread(row: ThreadRow): void {
  // Not for unread mail: opening is what marks it read, and a hover is not opening.
  if (row.unread || details.has(row.id) || pending.has(row.id)) return;
  void fetchThread(row.id).catch(() => undefined);
}
