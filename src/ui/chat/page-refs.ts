"use client";

import { apiGet } from "@/lib/fetcher";
import type { PageIconValue } from "@/ui/page-icon";
import { useEffect, useState } from "react";

/**
 * Titles for `<@page:id>` chips, looked up as the person reading (so a page they can't open
 * shows as a private page, never its name). Ids asked for in the same tick go in one request,
 * and answers are kept for the tab's lifetime, refreshed after a few minutes.
 */

export type PageChip = {
  id: string;
  title: string;
  icon: PageIconValue;
  noAccess?: boolean;
  archived?: boolean;
};

const FRESH_MS = 5 * 60_000;
const known = new Map<string, { at: number; page: PageChip }>();
const waiting = new Map<string, Set<(page: PageChip) => void>>();
let queued: Set<string> | null = null;

function flush() {
  const ids = [...(queued ?? [])];
  queued = null;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    apiGet<{ pages: PageChip[] }>(`/api/pages/lookup?ids=${batch.join(",")}`)
      .then(
        (res) => res.pages,
        () => [] as PageChip[],
      )
      .then((pages) => {
        const found = new Map(pages.map((p) => [p.id, p]));
        for (const id of batch) {
          const page = found.get(id) ?? { id, title: "Page", icon: null, noAccess: true };
          known.set(id, { at: Date.now(), page });
          for (const done of waiting.get(id) ?? []) done(page);
          waiting.delete(id);
        }
      });
  }
}

function request(id: string, done: (page: PageChip) => void) {
  let list = waiting.get(id);
  if (!list) {
    list = new Set();
    waiting.set(id, list);
    if (!queued) {
      queued = new Set();
      queueMicrotask(flush);
    }
    queued.add(id);
  }
  list.add(done);
  return () => {
    list.delete(done);
  };
}

/** Something the composer just picked from search: shown at once, without asking again. */
export function rememberPage(page: PageChip) {
  known.set(page.id, { at: Date.now(), page });
}

/** The title shown for a page, if this tab has looked it up (for editing a message). */
export const knownPageTitle = (id: string): string | undefined => {
  const page = known.get(id)?.page;
  return page && !page.noAccess ? page.title : undefined;
};

export function usePageChip(id: string): PageChip | null {
  const [page, setPage] = useState<PageChip | null>(() => known.get(id)?.page ?? null);
  useEffect(() => {
    const hit = known.get(id);
    if (hit) setPage(hit.page);
    if (hit && Date.now() - hit.at < FRESH_MS) return;
    return request(id, setPage);
  }, [id]);
  return page;
}
