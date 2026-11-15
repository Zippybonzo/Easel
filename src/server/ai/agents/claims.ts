import { nowIso, plusMs } from "@/lib/time";
import { raw, run as runSql } from "../../db/client";

/**
 * Named claims in the shared dedup table: "this run is mine", "this slot is taken". Each has an
 * expiry, so a claim left behind by a run that died frees itself.
 */

/** Takes a named claim. False when someone else holds it. */
export async function claim(key: string, ttlMs: number): Promise<boolean> {
  const result = await raw()
    .prepare(
      "INSERT INTO jobs_dedup (key, expires_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at WHERE jobs_dedup.expires_at <= ?",
    )
    .bind(key, plusMs(ttlMs), nowIso())
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export const release = (key: string) =>
  runSql("DELETE FROM jobs_dedup WHERE key = ?", [key]).catch(() => {});
