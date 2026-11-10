import { apiGet } from "@/lib/fetcher";

/**
 * Client half of the live sidebar. The workspace socket delivers content-free "these page
 * ids changed" messages; this folds bursts together and, once they settle, asks the normal
 * permission-checked endpoints for what changed. Titles and icons are only ever patched from
 * data this client fetched itself.
 */

export type PagesMessage = { type: "pages"; ids?: string[]; parents?: string[]; all?: boolean };

export type PagesBatch = { ids: string[]; parents: string[]; all: boolean };

export const PAGES_SIGNAL_DEBOUNCE_MS = 300;
/** A burst that keeps arriving still flushes this often. */
export const PAGES_SIGNAL_MAX_WAIT_MS = 1500;

/** Pure accumulator, so the folding rules are testable without a DOM. */
export function createSignalReducer() {
  let ids = new Set<string>();
  let parents = new Set<string>();
  let all = false;
  return {
    add(message: Pick<PagesMessage, "ids" | "parents" | "all">) {
      if (message.all) all = true;
      for (const id of message.ids ?? []) ids.add(id);
      for (const id of message.parents ?? []) parents.add(id);
    },
    get pending() {
      return all || ids.size > 0 || parents.size > 0;
    },
    take(): PagesBatch {
      const batch = { ids: [...ids], parents: [...parents], all };
      ids = new Set();
      parents = new Set();
      all = false;
      return batch;
    },
  };
}

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
  now: () => number;
};

/** Trailing debounce with a ceiling, so continuous activity cannot starve the refresh. */
export function createFlushScheduler(
  flush: () => void,
  delay = PAGES_SIGNAL_DEBOUNCE_MS,
  maxWait = PAGES_SIGNAL_MAX_WAIT_MS,
  timers: Timers = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => Date.now(),
  },
) {
  let handle: unknown = null;
  let first = 0;
  const run = () => {
    handle = null;
    first = 0;
    flush();
  };
  return {
    poke() {
      const now = timers.now();
      if (!first) first = now;
      if (handle) timers.clear(handle);
      handle = timers.set(run, Math.max(0, Math.min(delay, first + maxWait - now)));
    },
    cancel() {
      if (handle) timers.clear(handle);
      handle = null;
      first = 0;
    },
  };
}

const currentPageId = (): string | null =>
  /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname)?.[1] ?? null;

/** What a settled batch does to the page on screen: the sidebar, this page's meta, its crumbs. */
async function applyBatch(batch: PagesBatch): Promise<void> {
  window.dispatchEvent(new CustomEvent("easel:sidebar-remote", { detail: batch }));
  const pageId = currentPageId();
  if (!pageId) return;
  try {
    if (batch.all || batch.ids.includes(pageId)) {
      const page = await apiGet<{ id: string; title: string; icon: unknown; archived: boolean }>(
        `/api/pages/${pageId}?summary=1`,
      );
      if (currentPageId() === pageId)
        window.dispatchEvent(
          new CustomEvent("easel:page-meta", {
            detail: { id: page.id, title: page.title, icon: page.icon ?? null },
          }),
        );
    }
    if (batch.all || batch.ids.length) {
      const { ancestors } = await apiGet<{ ancestors: { id: string; title: string }[] }>(
        `/api/pages/${pageId}/breadcrumbs`,
      );
      if (currentPageId() === pageId)
        for (const crumb of ancestors)
          window.dispatchEvent(
            new CustomEvent("easel:page-title", { detail: { id: crumb.id, title: crumb.title } }),
          );
    }
  } catch {}
}

/** Wires one workspace socket's "pages" messages to the UI. Returns a disposer. */
export function createPagesSignalHandler(): {
  handle: (message: PagesMessage) => void;
  dispose: () => void;
} {
  const reducer = createSignalReducer();
  const scheduler = createFlushScheduler(() => {
    // A hidden tab catches up when it is shown instead of fetching in the background.
    if (document.visibilityState === "hidden") return;
    if (reducer.pending) void applyBatch(reducer.take());
  });
  const onVisible = () => {
    if (document.visibilityState === "visible" && reducer.pending) scheduler.poke();
  };
  document.addEventListener("visibilitychange", onVisible);
  return {
    handle(message) {
      reducer.add(message);
      scheduler.poke();
    },
    dispose() {
      scheduler.cancel();
      document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
