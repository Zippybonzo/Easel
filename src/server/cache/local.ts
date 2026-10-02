/**
 * Isolate-local cache.
 *
 * Workers isolates are reused across many requests, so a module-scope Map gives us
 * a free, zero-latency cache tier in front of D1. It replaces most of what we used
 * KV for: KV writes are the scarce resource (and KV is only eventually consistent
 * anyway, so a short local TTL is no less correct than a short KV TTL).
 *
 * Entries are bounded and TTL'd so a long-lived isolate cannot grow without limit.
 */

type Entry = { value: unknown; expiresAt: number };

const MAX_ENTRIES = 2_000;
const SWEEP_INTERVAL_MS = 1_000;

/**
 * One store per isolate, not per module instance. The Worker entry (WebSocket admission,
 * queue, cron, Durable Objects) and the Next.js server bundle each carry their own copy of
 * this module, so module-scope Maps meant a socket upgrade re-ran the permission queries
 * the page render had just cached, and an invalidation in one copy never reached the other.
 */
const shared = globalThis as typeof globalThis & {
  __easelLocalCache?: { store: Map<string, Entry>; inflight: Map<string, Promise<unknown>> };
};
shared.__easelLocalCache ??= { store: new Map(), inflight: new Map() };
const { store, inflight } = shared.__easelLocalCache;
let lastSweep = 0;

function prune(): void {
  const now = Date.now();
  if (now - lastSweep >= SWEEP_INTERVAL_MS) {
    lastSweep = now;
    for (const [key, entry] of store) if (entry.expiresAt <= now) store.delete(key);
  }
  let excess = store.size - MAX_ENTRIES;
  if (excess <= 0) return;
  // Map preserves insertion order, so the head is the oldest write.
  for (const key of store.keys()) {
    store.delete(key);
    if (--excess <= 0) break;
  }
}

export function localGet<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function localSet(key: string, value: unknown, ttlMs: number): void {
  if (store.size >= MAX_ENTRIES) prune();
  // Re-insert so the key moves to the tail of the eviction order.
  store.delete(key);
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function localDelete(key: string): void {
  store.delete(key);
  inflight.delete(key);
}

export function localDeletePrefix(prefix: string): void {
  for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
  for (const key of inflight.keys()) if (key.startsWith(prefix)) inflight.delete(key);
}

export function localClear(): void {
  store.clear();
  inflight.clear();
}

/**
 * Read-through cache with single-flight: concurrent callers for the same key share
 * one `fn()` call, which is what stops N-page permission checks fanning out into
 * N identical D1 query bursts.
 */
export async function localCached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = localGet<T>(key);
  if (hit !== undefined) return hit;

  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const promise = (async () => {
    try {
      const value = await fn();
      if (value !== undefined) localSet(key, value, ttlMs);
      return value;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}
