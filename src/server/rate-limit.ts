/**
 * Rate limiting without KV.
 *
 * The old implementation did a KV read plus a KV *write* on every allowed request,
 * which made ordinary traffic (search, presign, bookmarks) the single largest
 * consumer of the KV write budget — for counters that KV's eventual consistency
 * could not even enforce accurately.
 *
 * Two tiers now:
 *   - default: an isolate-local fixed-window counter. Free, exact within an isolate,
 *     approximate globally. Right for authenticated, per-user abuse guards.
 *   - `durable: true`: a shared Durable Object counter. Exact, but costs a DO
 *     round-trip, so reserve it for unauthenticated endpoints where the limit is a
 *     real security control. The DO keeps counters in memory only and lets itself be
 *     evicted when idle, so it costs nothing between bursts.
 */

import { env } from "./cf";

export type RateLimitResult = { ok: boolean; remaining: number };

type Bucket = { count: number; resetAt: number };

const MAX_BUCKETS = 5_000;
const buckets = new Map<string, Bucket>();

function pruneBuckets(now: number): void {
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
  if (buckets.size <= MAX_BUCKETS) return;
  let excess = buckets.size - MAX_BUCKETS;
  for (const key of buckets.keys()) {
    buckets.delete(key);
    if (--excess <= 0) break;
  }
}

/**
 * Forgets every isolate-local count. For tests: each starts with fresh allowances, rather than
 * whatever earlier tests in the same file spent within the last window (which made a limit trip
 * or not depending on how fast the machine ran them).
 */
export function clearLocalRateLimits(): void {
  buckets.clear();
}

function localRateLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) pruneBuckets(now);
    buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { ok: true, remaining: limit - 1 };
  }
  if (bucket.count >= limit) return { ok: false, remaining: 0 };
  bucket.count++;
  return { ok: true, remaining: limit - bucket.count };
}

/** Spread keys over a few DOs so one hot object does not serialise every check. */
const SHARDS = 4;
function shardFor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return `rl-${Math.abs(hash) % SHARDS}`;
}

async function durableRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const ns = env().RATE_LIMIT;
  if (!ns) return localRateLimit(key, limit, windowSeconds);
  try {
    const stub = ns.get(ns.idFromName(shardFor(key)));
    const res = await stub.fetch(
      `https://do/take?key=${encodeURIComponent(key)}&limit=${limit}&window=${windowSeconds}`,
    );
    return (await res.json()) as RateLimitResult;
  } catch {
    // Never fail a request because the limiter is unreachable.
    return localRateLimit(key, limit, windowSeconds);
  }
}

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  options: { durable?: boolean } = {},
): Promise<RateLimitResult> {
  if (options.durable) return durableRateLimit(key, limit, windowSeconds);
  return localRateLimit(key, limit, windowSeconds);
}
