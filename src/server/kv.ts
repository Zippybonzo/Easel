import { env } from "./cf";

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

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ ok: boolean; remaining: number }> {
  const cache = env().CACHE;
  const bucket = Math.floor(Date.now() / 1000 / windowSeconds);
  const k = `rl:${key}:${bucket}`;
  const current = Number((await cache.get(k)) ?? 0);
  if (current >= limit) return { ok: false, remaining: 0 };
  await cache.put(k, String(current + 1), { expirationTtl: Math.max(60, windowSeconds * 2) });
  return { ok: true, remaining: limit - current - 1 };
}

export async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const cache = env().CACHE;
  const hit = await cache.get(key, "json");
  if (hit !== null && hit !== undefined) return hit as T;
  const value = await fn();
  await cache.put(key, JSON.stringify(value), { expirationTtl: Math.max(60, ttl) });
  return value;
}

export async function bumpVersion(prefix: string): Promise<number> {
  const cache = env().CACHE;
  const cur = Number((await cache.get(`ver:${prefix}`)) ?? 0) + 1;
  await cache.put(`ver:${prefix}`, String(cur));
  return cur;
}

export async function getVersion(prefix: string): Promise<number> {
  return Number((await env().CACHE.get(`ver:${prefix}`)) ?? 0);
}
