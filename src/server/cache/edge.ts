/**
 * Cache API tier (colo-local, free, unmetered).
 *
 * The right home for anything that is a cache of an external HTTP fetch: link
 * previews, geocoding results, and so on. Previously these lived in KV, where every
 * miss cost a write against the daily write budget for data we can happily refetch.
 */

import { env } from "../cf";

/** `caches.default` is a Workers extension the DOM CacheStorage type does not know about. */
const defaultCache = (): Cache => (caches as unknown as { default: Cache }).default;

function cacheUrl(key: string): string {
  const base = (() => {
    try {
      return new URL(env().APP_URL).origin;
    } catch {
      return "https://easel.invalid";
    }
  })();
  return `${base}/__edge-cache/${encodeURIComponent(key)}`;
}

export async function edgeGetJson<T>(key: string): Promise<T | null> {
  try {
    const hit = await defaultCache().match(new Request(cacheUrl(key)));
    if (!hit) return null;
    return (await hit.json()) as T;
  } catch {
    return null;
  }
}

export async function edgePutJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  try {
    await defaultCache().put(
      new Request(cacheUrl(key)),
      new Response(JSON.stringify(value), {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${Math.max(60, Math.floor(ttlSeconds))}`,
        },
      }),
    );
  } catch {
    // A cache put is never load-bearing.
  }
}

export async function edgeDelete(key: string): Promise<void> {
  try {
    await defaultCache().delete(new Request(cacheUrl(key)));
  } catch {}
}

export async function edgeCachedJson<T>(
  key: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<T> {
  const hit = await edgeGetJson<T>(key);
  if (hit !== null) return hit;
  const value = await fn();
  await edgePutJson(key, value, ttlSeconds);
  return value;
}
