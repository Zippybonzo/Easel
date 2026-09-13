import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type Bucket = { count: number; resetAt: number };

const MAX_BUCKETS = 20_000;
const PRUNE_INTERVAL_MS = 60_000;

/**
 * Shared fixed-window rate limiter.
 *
 * Deliberately memory-only: counters are worthless once their window closes, so
 * nothing is written to storage and the object is free to be evicted whenever it
 * goes idle (losing counters on eviction only ever makes a limit more permissive
 * for one window). The prune alarm stops rescheduling itself once the map empties,
 * so an idle limiter costs no duration at all.
 */
export class RateLimiter extends DurableObject<EaselEnv> {
  private buckets = new Map<string, Bucket>();
  private alarmScheduled = false;

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const key = url.searchParams.get("key") ?? "";
    const limit = Number(url.searchParams.get("limit") ?? 60);
    const windowSeconds = Number(url.searchParams.get("window") ?? 60);
    return Response.json(this.take(key, limit, windowSeconds));
  }

  private take(key: string, limit: number, windowSeconds: number) {
    const now = Date.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (this.buckets.size >= MAX_BUCKETS) this.prune(now);
      this.buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      void this.schedulePrune();
      return { ok: true, remaining: limit - 1 };
    }
    if (bucket.count >= limit) return { ok: false, remaining: 0 };
    bucket.count++;
    return { ok: true, remaining: limit - bucket.count };
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) if (bucket.resetAt <= now) this.buckets.delete(key);
    if (this.buckets.size <= MAX_BUCKETS) return;
    let excess = this.buckets.size - MAX_BUCKETS;
    for (const key of this.buckets.keys()) {
      this.buckets.delete(key);
      if (--excess <= 0) break;
    }
  }

  private async schedulePrune(): Promise<void> {
    if (this.alarmScheduled) return;
    this.alarmScheduled = true;
    await this.ctx.storage.setAlarm(Date.now() + PRUNE_INTERVAL_MS);
  }

  override async alarm(): Promise<void> {
    this.alarmScheduled = false;
    this.prune(Date.now());
    if (this.buckets.size) await this.schedulePrune();
  }
}
