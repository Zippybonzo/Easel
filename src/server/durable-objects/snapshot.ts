import type * as Y from "yjs";
import { firstLineOf } from "../../lib/page-title";
import type { ReminderRow } from "../reminders/extract";

/**
 * What a page's D1 snapshot is made of, derived from its live Yjs document. Shared by the
 * page's Durable Object (`writeSnapshot`) and the Worker's HTTP save path
 * (src/server/collab/http-sync.ts), which writes the same rows without waking the object.
 */

/** Cap on the plain-text column; it feeds search, which does not need a whole book. */
export const PLAIN_TEXT_LIMIT = 100_000;
export const BLOCK_INDEX_LIMIT = 500;
export const BLOCK_INDEX_CHUNK = 100;
export const VERSION_INTERVAL_MS = 10 * 60 * 1000;

export const ACTIVE_WORKSPACE_GUARD =
  "EXISTS (SELECT 1 FROM pages p JOIN workspace w ON w.id = p.workspace_id WHERE p.id = ? AND w.status = 'active')";

export const fingerprint = async (value: string): Promise<string> =>
  btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    ),
  );

export type BlockIndexEntry = {
  blockId: string;
  blockType: string;
  refPageId?: string | null;
  refDatabaseId?: string | null;
  refViewId?: string | null;
  refFileId?: string | null;
};

export type DerivedSnapshot = {
  snapshotJson: string;
  plainText: string;
  firstLine: string;
  entries: BlockIndexEntry[];
  reminders: ReminderRow[];
  blank: boolean;
  textHash: string;
  blockIndexHash: string;
  remindersHash: string;
};

export async function deriveSnapshot(doc: Y.Doc): Promise<DerivedSnapshot> {
  const { yDocToBlocks, blocksToPlainText, extractBlockIndex, isBlankDocument } = await import(
    "./yjs-blocks"
  );
  // Everything comes from `blocks`, which is let go before the caller encodes the Yjs state,
  // so peak memory never holds the block tree, its JSON and the binary state at once.
  let snapshotJson: string;
  let plainText: string;
  let firstLine: string;
  let entries: BlockIndexEntry[];
  const reminders: ReminderRow[] = [];
  let blank: boolean;
  {
    const blocks = yDocToBlocks(doc);
    blank = isBlankDocument(blocks);
    snapshotJson = JSON.stringify(blocks);
    plainText = blocksToPlainText(blocks).slice(0, PLAIN_TEXT_LIMIT);
    firstLine = firstLineOf(blocks);
    entries = extractBlockIndex(blocks, reminders).slice(0, BLOCK_INDEX_LIMIT);
  }
  const [textHash, blockIndexHash, remindersHash] = await Promise.all([
    fingerprint(plainText),
    fingerprint(JSON.stringify(entries)),
    fingerprint(JSON.stringify(reminders)),
  ]);
  return {
    snapshotJson,
    plainText,
    firstLine,
    entries,
    reminders,
    blank,
    textHash,
    blockIndexHash,
    remindersHash,
  };
}

/** The block index rows, in batches of BLOCK_INDEX_CHUNK statements. */
export async function writeBlockIndex(
  db: D1Database,
  pageId: string,
  entries: BlockIndexEntry[],
): Promise<void> {
  let chunk: D1PreparedStatement[] = [];
  for (const entry of entries) {
    chunk.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO page_block_index (page_id, block_id, block_type, ref_page_id, ref_database_id, ref_view_id, ref_file_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          pageId,
          entry.blockId,
          entry.blockType,
          entry.refPageId ?? null,
          entry.refDatabaseId ?? null,
          entry.refViewId ?? null,
          entry.refFileId ?? null,
        ),
    );
    if (chunk.length >= BLOCK_INDEX_CHUNK) {
      await db.batch(chunk);
      chunk = [];
    }
  }
  if (chunk.length) await db.batch(chunk);
}
