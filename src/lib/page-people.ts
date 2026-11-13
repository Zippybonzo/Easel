"use client";

import { apiGet } from "./fetcher";

export type PagePeople = { involved: string[]; sharedWith: string[] };

const EMPTY: PagePeople = { involved: [], sharedWith: [] };
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<PagePeople> }>();

/**
 * Who is around a page (mentioned in it or commenting on it, and who it's shared with), for
 * ranking person pickers. Cached briefly so a picker can ask on every keystroke.
 */
export function pagePeople(pageId: string | null | undefined): Promise<PagePeople> {
  if (!pageId) return Promise.resolve(EMPTY);
  const hit = cache.get(pageId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = apiGet<PagePeople>(`/api/pages/${pageId}/mentions`)
    .then((r) => ({
      involved: Array.isArray(r?.involved) ? r.involved : [],
      sharedWith: Array.isArray(r?.sharedWith) ? r.sharedWith : [],
    }))
    .catch(() => {
      cache.delete(pageId);
      return EMPTY;
    });
  cache.set(pageId, { at: Date.now(), value });
  return value;
}
