import { env } from "../cf";
import { all, first } from "../db/client";

/**
 * Orphan clean-up for R2. Two sweeps, both run from the daily cron:
 *
 *  1. Files rows that are `ready` but nothing uses any more (a picture removed from a page, an
 *     old avatar, a deleted sticker...). The row and its objects are deleted.
 *  2. R2 objects with no row pointing at them (a failed upload, an interrupted delete, a replaced
 *     avatar whose delete failed). Walks `avatars/` and `ws/` a page at a time.
 *
 * Both leave anything younger than a grace period alone, so an upload that is still being attached
 * is never taken.
 */

export const READY_GRACE_MS = 14 * 86_400_000;
export const OBJECT_GRACE_MS = 2 * 86_400_000;
export const SWEEP_PAGE = 500;
export const SWEEP_PREFIXES = ["avatars/", "ws/"] as const;
export type SweepPrefix = (typeof SWEEP_PREFIXES)[number];

/** Whether any feature still points at this file. Single place to extend when a feature stores file ids. */
export async function fileInUse(fileId: string): Promise<boolean> {
  const row = await first<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM user_profiles WHERE avatar_file_id = ?1 OR banner_file_id = ?1)
          + (SELECT COUNT(*) FROM chat_members WHERE background_json LIKE '%' || ?1 || '%')
          + (SELECT COUNT(*) FROM chat_rooms WHERE background_json LIKE '%' || ?1 || '%')
          + (SELECT COUNT(*) FROM file_refs WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM page_block_index WHERE ref_file_id = ?1)
          + (SELECT COUNT(*) FROM chat_files WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM workspace WHERE icon_file_id = ?1)
          + (SELECT COUNT(*) FROM workspace_emoji WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM workspace_stickers WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM mail_drafts WHERE attachments_json LIKE '%' || ?1 || '%') AS n`,
    [fileId],
  ).catch(() => ({ n: 1 }));
  return !row || row.n > 0;
}

/** Ready uploads past the grace period that nothing uses. */
export async function orphanedReadyFiles(graceMs = READY_GRACE_MS, limit = 200): Promise<string[]> {
  const cutoff = new Date(Date.now() - graceMs).toISOString();
  // Cheap indexed checks pick candidates; the full check then runs on each one.
  const candidates = await all<{ id: string }>(
    `SELECT f.id FROM files f
     WHERE f.kind = 'upload' AND f.status = 'ready' AND f.created_at < ?1 AND f.updated_at < ?1
       AND NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
       AND NOT EXISTS (SELECT 1 FROM chat_files c WHERE c.file_id = f.id)
       AND NOT EXISTS (SELECT 1 FROM page_block_index b WHERE b.ref_file_id = f.id)
     ORDER BY f.updated_at LIMIT ?2`,
    [cutoff, limit * 3],
  );
  const orphans: string[] = [];
  for (const { id } of candidates) {
    if (orphans.length >= limit) break;
    if (!(await fileInUse(id))) orphans.push(id);
  }
  return orphans;
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

async function knownKeys(keys: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (const slice of chunk(keys, 90)) {
    const rows = await all<{ r2_key: string }>(
      `SELECT r2_key FROM files WHERE r2_key IN (${slice.map(() => "?").join(",")})`,
      slice,
    );
    for (const r of rows) known.add(r.r2_key);
  }
  return known;
}

async function existingFileIds(ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const slice of chunk(ids, 90)) {
    const rows = await all<{ id: string }>(
      `SELECT id FROM files WHERE id IN (${slice.map(() => "?").join(",")})`,
      slice,
    );
    for (const r of rows) found.add(r.id);
  }
  return found;
}

/** `ws/<workspace>/variants/<fileId>.<variant>.webp` -> fileId */
const variantOwner = (key: string): string | null =>
  /^ws\/[^/]+\/variants\/([^/.]+)/.exec(key)?.[1] ?? null;

/** Keys on this page that nothing refers to. Exported for tests. */
export async function orphanKeys(prefix: SweepPrefix, keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  if (prefix === "avatars/") {
    const orphans: string[] = [];
    for (const key of keys) {
      const [, userId, hash] = key.split("/");
      if (!userId || !hash) continue;
      const row = await first<{ n: number }>(
        "SELECT COUNT(*) AS n FROM users WHERE id = ? AND avatar_url = ?",
        [userId, `/api/avatars/${userId}/${hash}`],
      );
      if (!row?.n) orphans.push(key);
    }
    return orphans;
  }
  const known = await knownKeys(keys);
  const owners = new Map<string, string>();
  for (const key of keys) {
    const owner = known.has(key) ? null : variantOwner(key);
    if (owner) owners.set(key, owner);
  }
  const live = await existingFileIds([...new Set(owners.values())]);
  return keys.filter((key) => !known.has(key) && !(owners.has(key) && live.has(owners.get(key)!)));
}

/** Sweeps one page of a prefix. Returns the cursor for the next page, or null when finished. */
export async function sweepObjects(
  prefix: SweepPrefix,
  cursor?: string,
): Promise<{ removed: number; next: string | null }> {
  const bucket = env().FILES;
  const page = await bucket.list({ prefix, cursor, limit: SWEEP_PAGE });
  const cutoff = Date.now() - OBJECT_GRACE_MS;
  const old = page.objects.filter((o) => new Date(o.uploaded as Date | string).getTime() < cutoff);
  const doomed = await orphanKeys(
    prefix,
    old.map((o) => o.key),
  );
  if (doomed.length) await bucket.delete(doomed);
  const next = page.truncated ? ((page as { cursor?: string }).cursor ?? null) : null;
  return { removed: doomed.length, next };
}
