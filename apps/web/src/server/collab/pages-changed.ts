import { env, waitUntil } from "../cf";
import { notifyWorkspacePages } from "../durable-objects/client";

/**
 * "These pages changed" signals for the workspace sidebar. The message is content-free (ids
 * only): every client refetches through the normal permission-checked endpoints, so a private
 * page's title never reaches someone who cannot see it.
 */

export const PAGES_CHANGED_WINDOW_MS = 250;
/** Beyond this many ids the signal collapses to "everything" (imports, big moves). */
export const PAGES_CHANGED_MAX_IDS = 200;

export type PagesChange = { ids: string[]; parents: string[]; all: boolean };

/** Pure accumulator: merge bursts of changes per workspace, flush them as one message each. */
export function createChangeBuffer() {
  const pending = new Map<string, { ids: Set<string>; parents: Set<string>; all: boolean }>();
  return {
    add(workspaceId: string, ids: Iterable<string>, parents: Iterable<string | null | undefined>) {
      let entry = pending.get(workspaceId);
      if (!entry) {
        entry = { ids: new Set(), parents: new Set(), all: false };
        pending.set(workspaceId, entry);
      }
      for (const id of ids) entry.ids.add(id);
      for (const parent of parents) if (parent) entry.parents.add(parent);
      if (entry.ids.size > PAGES_CHANGED_MAX_IDS || entry.parents.size > PAGES_CHANGED_MAX_IDS) {
        entry.all = true;
        entry.ids.clear();
        entry.parents.clear();
      }
    },
    drain(): Map<string, PagesChange> {
      const out = new Map<string, PagesChange>();
      for (const [workspaceId, entry] of pending)
        out.set(workspaceId, { ids: [...entry.ids], parents: [...entry.parents], all: entry.all });
      pending.clear();
      return out;
    },
    get size() {
      return pending.size;
    },
  };
}

const buffer = createChangeBuffer();
let scheduled = false;

/**
 * Record that pages changed in a workspace. Coalesced over ~250ms inside the isolate, so a
 * burst (a rename plus an icon, a drag that renumbers siblings) costs one Durable Object call.
 * Never throws and never blocks the request.
 */
export function notifyPagesChanged(
  workspaceId: string | null | undefined,
  ids: Iterable<string>,
  parents: Iterable<string | null | undefined> = [],
): void {
  if (!workspaceId) return;
  try {
    if (!env().PRESENCE) return;
    buffer.add(workspaceId, ids, parents);
    if (scheduled) return;
    scheduled = true;
    waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(async () => {
          scheduled = false;
          await Promise.all(
            [...buffer.drain()].map(([ws, change]) =>
              notifyWorkspacePages(ws, change).catch((e) =>
                console.error("pages-changed signal failed", e),
              ),
            ),
          );
          resolve();
        }, PAGES_CHANGED_WINDOW_MS);
      }),
    );
  } catch {}
}
