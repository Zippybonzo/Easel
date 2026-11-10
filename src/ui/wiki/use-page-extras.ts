"use client";

import type { VerificationStatus } from "@/database/properties/verification";
import { apiGet } from "@/lib/fetcher";
import { useCallback, useEffect, useRef, useState } from "react";

export const PAGE_EXTRAS_REFRESH = "easel:page-extras-refresh";
export const VERIFY_CUSTOM_DATE = "easel:verify-custom-date";
export const WIKI_CONFIRM = "easel:wiki-confirm";

export type BacklinksMode = "expanded" | "popover" | "off";

export type PageVerification = {
  status: VerificationStatus;
  verifiedBy: { id: string; name: string; avatarUrl?: string | null } | null;
  verifiedAt: string;
  expiresAt: string | null;
} | null;

export type PageExtras = {
  verification: PageVerification;
  wiki: boolean;
  backlinksMode: BacklinksMode;
  canVerify: boolean;
};

const initial: PageExtras = {
  verification: null,
  wiki: false,
  backlinksMode: "popover",
  canVerify: false,
};

export function refreshPageExtras() {
  window.dispatchEvent(new Event(PAGE_EXTRAS_REFRESH));
}

const spentSeeds = new WeakSet<object>();

/**
 * `seed` is the server-rendered value for `seed.pageId`; while it is current the first fetch
 * is skipped (and the badges and backlinks do not pop in after load). Refresh events still
 * fetch.
 */
export function usePageExtras(pageId: string, seed?: { pageId: string; extras: PageExtras }) {
  // Decided once per mount: a back/forward replay of a cached payload hands over the same
  // extras object again, possibly out of date by then, so a seed is only trusted the first time.
  const [seeded] = useState(() =>
    seed && seed.pageId === pageId && !spentSeeds.has(seed.extras) ? seed.extras : null,
  );
  const [extras, setExtras] = useState<PageExtras>(seeded ?? initial);
  const [loaded, setLoaded] = useState(!!seeded);
  const seededFor = useRef(seeded ? pageId : null);

  const load = useCallback(async () => {
    try {
      const next = await apiGet<PageExtras>(`/api/pages/${pageId}/verification`);
      setExtras(next);
    } catch {
      setExtras(initial);
    }
    setLoaded(true);
  }, [pageId]);

  useEffect(() => {
    if (seed) spentSeeds.add(seed.extras);
    if (!(seeded && seededFor.current === pageId)) {
      seededFor.current = null;
      setLoaded(false);
      setExtras(initial);
      void load();
    }
    const onRefresh = () => void load();
    window.addEventListener(PAGE_EXTRAS_REFRESH, onRefresh);
    return () => window.removeEventListener(PAGE_EXTRAS_REFRESH, onRefresh);
  }, [load]);

  return { extras, loaded, reload: load };
}
