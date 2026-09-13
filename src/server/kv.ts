/**
 * KV helpers.
 *
 * KV is now reserved for the one thing it is uniquely good at here: small values
 * that must be readable from any colo and survive isolate recycling — i.e. sessions
 * and the notification digest. Everything else moved to a cheaper tier:
 *   - per-request caches of D1-derived data -> `cache/local`
 *   - caches of external HTTP fetches       -> `cache/edge` (Cache API)
 *   - counters                              -> `rate-limit`
 */

export { rateLimit } from "./rate-limit";
export { edgeCachedJson as cached } from "./cache/edge";

export async function kvGetJson<T>(ns: KVNamespace, key: string): Promise<T | null> {
  return (await ns.get(key, "json")) as T | null;
}

export async function kvPutJson(
  ns: KVNamespace,
  key: string,
  value: unknown,
  ttlSeconds?: number,
): Promise<void> {
  await ns.put(
    key,
    JSON.stringify(value),
    ttlSeconds ? { expirationTtl: Math.max(60, ttlSeconds) } : undefined,
  );
}
