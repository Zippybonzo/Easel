"use client";

import { CatalogBrowser } from "./catalog-browser";
import { useCatalog } from "./use-catalog";

/** The browser as a page of its own: browse mode, no selection. */
export function ModelCatalog() {
  const state = useCatalog();
  return (
    <div className="overflow-hidden rounded-[12px] border border-[var(--border)]">
      <CatalogBrowser state={state} className="h-[calc(100dvh-250px)] min-h-[520px]" />
    </div>
  );
}
