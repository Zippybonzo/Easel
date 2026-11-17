import { apiGet } from "@/lib/fetcher";

/**
 * A page's comments, fetched the moment a link to it is followed rather than once its editor
 * mounts: the editor can't open before it knows the page's threads (BlockNote marks a comment
 * whose thread it doesn't know as orphaned, which changes the document), so this takes that
 * request off the path to a page you can type in. Kept small so links can import it without
 * pulling in the editor.
 */

type Raw = { comments: any[] };

const FRESH_MS = 15_000;
const prefetched = new Map<string, { at: number; promise: Promise<Raw> }>();

export function prefetchComments(pageId: string): void {
  const hit = prefetched.get(pageId);
  if (hit && Date.now() - hit.at < FRESH_MS) return;
  const promise = apiGet<Raw>(`/api/pages/${pageId}/comments`);
  promise.catch(() => prefetched.delete(pageId));
  prefetched.set(pageId, { at: Date.now(), promise });
  if (prefetched.size > 20) prefetched.delete(prefetched.keys().next().value as string);
}

/** The prefetched comments for a page, if fetched in the last few seconds; used once. */
export function takeComments(pageId: string): Promise<Raw> | null {
  const hit = prefetched.get(pageId);
  prefetched.delete(pageId);
  return hit && Date.now() - hit.at < FRESH_MS ? hit.promise : null;
}
