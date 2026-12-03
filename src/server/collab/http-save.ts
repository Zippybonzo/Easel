import * as Y from "yjs";
import type { HttpSyncRequest } from "../../lib/collab-http";
import { env, waitUntil } from "../cf";
import { captureSessionVersion } from "../db/queries/version-capture";
import {
  ACTIVE_WORKSPACE_GUARD,
  VERSION_INTERVAL_MS,
  deriveSnapshot,
  writeBlockIndex,
} from "../durable-objects/snapshot";
import { reminderStatements } from "../reminders/extract";

/**
 * The Worker's half of a solo HTTP save (see ./http-sync.ts): read the page from D1 (its Yjs
 * state plus earlier HTTP saves), apply the client's update, append it as a new
 * `page_http_updates` row and rewrite the derived snapshot rows. No Durable Object involved.
 */

/** An HTTP client not heard from in this long is no longer on the page. */
export const HTTP_PRESENCE_TTL_MS = 150_000;
/** Saves kept as separate rows before the Worker folds them into one. */
const COMPACT_ROWS = 16;

export type PageState = { doc_at: string | null; pend: number | null };

type SoloRow = {
  yjs_state: ArrayBuffer | null;
  doc_at: string | null;
  text_hash: string | null;
  block_hash: string | null;
  reminders_hash: string | null;
  version_at: number | null;
  state_doc_at: string | null;
};

/**
 * Nobody else is on the page: answer from D1 (the stored state plus any earlier HTTP saves)
 * and, if the client sent something new, save it there. "seed" means D1 has no Yjs state for
 * this page yet, which only the object can create consistently.
 */
export async function soloSync(
  pageId: string,
  userId: string,
  req: Pick<HttpSyncRequest, "update" | "stateVector">,
  readOnly: boolean,
  state: PageState,
  DB: D1Database,
): Promise<{ diff: Uint8Array; stateVector: Uint8Array; rev: string } | "seed"> {
  const row = await DB.prepare(
    `SELECT d.yjs_state, d.updated_at AS doc_at, s.text_hash, s.block_hash, s.reminders_hash,
       s.version_at, s.doc_at AS state_doc_at
     FROM page_documents d LEFT JOIN page_http_state s ON s.page_id = d.page_id
     WHERE d.page_id = ?`,
  )
    .bind(pageId)
    .first<SoloRow>();
  if (!row?.yjs_state) return "seed";
  const pending = state.pend
    ? ((
        await DB.prepare("SELECT seq, bytes FROM page_http_updates WHERE page_id = ? ORDER BY seq")
          .bind(pageId)
          .all<{ seq: number; bytes: ArrayBuffer }>()
      ).results ?? [])
    : [];

  const doc = new Y.Doc();
  try {
    Y.transact(doc, () => {
      Y.applyUpdate(doc, new Uint8Array(row.yjs_state!));
      for (const p of pending) Y.applyUpdate(doc, new Uint8Array(p.bytes));
    });
    let changed = false;
    if (req.update.byteLength > 2 && !readOnly) {
      const onUpdate = () => {
        changed = true;
      };
      doc.on("update", onUpdate);
      try {
        Y.applyUpdate(doc, req.update);
      } finally {
        doc.off("update", onUpdate);
      }
    }
    let diff: Uint8Array;
    try {
      diff = Y.encodeStateAsUpdate(doc, req.stateVector);
    } catch {
      diff = Y.encodeStateAsUpdate(doc);
    }
    const stateVector = Y.encodeStateVector(doc);
    let rev = `${row.doc_at ?? ""}:${state.pend ?? 0}`;
    if (changed) rev = await saveSolo(DB, pageId, userId, doc, req.update, row, pending);
    return { diff, stateVector, rev };
  } finally {
    doc.destroy();
  }
}

async function saveSolo(
  DB: D1Database,
  pageId: string,
  userId: string,
  doc: Y.Doc,
  update: Uint8Array,
  row: SoloRow,
  pending: { seq: number; bytes: ArrayBuffer }[],
): Promise<string> {
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];

  // The update itself, as a row the object will fold in. A long solo session is folded into
  // one row every so often, so waking the object never means replaying hundreds.
  const maxSeq = pending.at(-1)?.seq ?? 0;
  const bytes =
    pending.length >= COMPACT_ROWS
      ? Y.mergeUpdates([...pending.map((p) => new Uint8Array(p.bytes)), update])
      : update;
  if (pending.length >= COMPACT_ROWS)
    statements.push(
      DB.prepare("DELETE FROM page_http_updates WHERE page_id = ? AND seq <= ?").bind(
        pageId,
        maxSeq,
      ),
    );
  statements.push(
    DB.prepare(
      "INSERT INTO page_http_updates (page_id, bytes, user_id, created_at) VALUES (?, ?, ?, ?) RETURNING seq",
    ).bind(pageId, bytes.slice().buffer as ArrayBuffer, userId, now),
  );
  const insertAt = statements.length - 1;

  const derived = await deriveSnapshot(doc);
  // The object's guard against blanking a page: a document with nothing deleted that derives
  // to nothing, over a stored snapshot that has something, is a bug, not an edit.
  let writeSnapshot = true;
  if (derived.blank && Y.snapshot(doc).ds.clients.size === 0) {
    const stored = await DB.prepare("SELECT snapshot_json FROM page_documents WHERE page_id = ?")
      .bind(pageId)
      .first<{ snapshot_json: string | null }>();
    const { isBlankDocument, normaliseSnapshot } = await import("../durable-objects/yjs-blocks");
    try {
      const blocks = stored?.snapshot_json ? JSON.parse(stored.snapshot_json) : [];
      writeSnapshot = isBlankDocument(normaliseSnapshot(Array.isArray(blocks) ? blocks : []));
    } catch {
      writeSnapshot = !stored?.snapshot_json;
    }
    if (!writeSnapshot)
      console.error("HTTP save would blank stored content; snapshot skipped", pageId);
  }

  // Hashes are only trusted while D1 still holds what this path last wrote.
  const trusted = !!row.state_doc_at && row.state_doc_at === row.doc_at;
  const blockIndexChanged = !trusted || derived.blockIndexHash !== row.block_hash;
  const remindersChanged = !trusted || derived.remindersHash !== row.reminders_hash;
  const textChanged = !trusted || derived.textHash !== row.text_hash;
  let versionAt = row.version_at ?? 0;

  if (writeSnapshot) {
    if (Date.now() - versionAt > VERSION_INTERVAL_MS) {
      versionAt = Date.now();
      try {
        await captureSessionVersion(DB, pageId);
      } catch (e) {
        console.error("page version could not be captured", e);
      }
    }
    statements.push(
      DB.prepare(
        `UPDATE page_documents SET snapshot_json = ?, plain_text = ?, updated_at = ?
         WHERE page_id = ? AND ${ACTIVE_WORKSPACE_GUARD}`,
      ).bind(derived.snapshotJson, derived.plainText, now, pageId, pageId),
      ...(blockIndexChanged
        ? [
            DB.prepare(
              `DELETE FROM page_block_index WHERE page_id = ? AND ${ACTIVE_WORKSPACE_GUARD}`,
            ).bind(pageId, pageId),
          ]
        : []),
      DB.prepare(
        `UPDATE pages SET last_edited_at = ?, last_edited_by = ?, updated_at = ?, first_line = ?
         WHERE id = ? AND workspace_id IN (SELECT id FROM workspace WHERE status = 'active')`,
      ).bind(now, userId, now, derived.firstLine, pageId),
      ...(remindersChanged ? reminderStatements(DB, pageId, derived.reminders) : []),
      DB.prepare(
        `INSERT INTO page_http_state (page_id, text_hash, block_hash, reminders_hash, version_at, doc_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (page_id) DO UPDATE SET text_hash = excluded.text_hash,
           block_hash = excluded.block_hash, reminders_hash = excluded.reminders_hash,
           version_at = excluded.version_at, doc_at = excluded.doc_at`,
      ).bind(
        pageId,
        derived.textHash,
        derived.blockIndexHash,
        derived.remindersHash,
        versionAt,
        now,
      ),
    );
  }

  const results = await DB.batch(statements);
  const seq = (results[insertAt]?.results?.[0] as { seq?: number } | undefined)?.seq ?? maxSeq;
  if (writeSnapshot) {
    if (blockIndexChanged) await writeBlockIndex(DB, pageId, derived.entries);
    const jobs = env().JOBS;
    if (textChanged) waitUntil(jobs.send({ type: "index_page", pageId }).catch(() => {}));
  }
  waitUntil(claimFiles(pageId, userId, update));
  return `${writeSnapshot ? now : (row.doc_at ?? "")}:${seq}`;
}

/** Files placed on the page by this save, as the object would have claimed them. */
async function claimFiles(pageId: string, userId: string, update: Uint8Array): Promise<void> {
  try {
    if (update.byteLength < 26) return;
    const { fileIdsInUpdate } = await import("../durable-objects/yjs-blocks");
    const fileIds = fileIdsInUpdate(update);
    for (let i = 0; i < fileIds.length; i += 500)
      await env().JOBS.send({
        type: "sync_file_refs",
        pageId,
        claims: [{ userId, fileIds: fileIds.slice(i, i + 500) }],
      });
  } catch (e) {
    console.error("HTTP save could not claim its files", pageId, e);
  }
}
