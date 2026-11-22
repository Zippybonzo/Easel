import type { PropertyDTO } from "@/database/types";
import { changedRecord, fullRecord } from "../collab/database";
import { sendDatabaseDelta } from "../collab/publish";
import { loadRowsWithProps } from "../db/queries/rows";

/**
 * What AI writes into a database reaches the people looking at it in a few batched room
 * updates, not one per row (docs/ai.md, "Autofill and describing rows"): a fill of a hundred rows
 * wakes the room's Durable Object a couple of dozen times, never a hundred, and not at all when
 * nobody has the database open. Each update carries `meta.ai`, which the view uses to animate
 * what arrives (and to stop the shimmer on cells and rows that were waiting for it).
 */

export type AiRowsMeta = {
  ai: "autofill" | "describe";
  /** The browser's id for the request, so the person who asked can tell their own work apart. */
  requestId: string | null;
  /** Who asked (null for an automatic refill). */
  userId: string | null;
  /** The properties being filled (autofill). */
  propertyIds?: string[];
  /** Rows this update settles without a new value: skipped, or failed. */
  settled?: string[];
  /** The last update for this request. */
  done?: boolean;
  filled?: number;
  failed?: number;
  created?: number;
  error?: string | null;
};

/** Rows at most per update, and how long a filled row waits for others to join it. */
const BATCH_ROWS = 6;
const BATCH_MS = 900;

export function rowBatcher(input: {
  databaseId: string;
  actorId: string | null;
  props: Map<string, PropertyDTO>;
  meta: AiRowsMeta;
  /** New rows (describe) travel whole; filled ones only as their changed cells. */
  whole?: boolean;
}) {
  let written: string[] = [];
  let settled: string[] = [];
  let since = 0;
  let sending: Promise<void> = Promise.resolve();

  const send = async (extra: Partial<AiRowsMeta>) => {
    const ids = written;
    const quiet = settled;
    written = [];
    settled = [];
    since = 0;
    const rows = ids.length ? await loadRowsWithProps(ids, input.databaseId, input.props) : [];
    const propertyIds = input.meta.propertyIds ?? [];
    await sendDatabaseDelta(input.actorId, input.databaseId, {
      kind: "upsert",
      records: rows.map((row) =>
        input.whole ? fullRecord(row) : changedRecord(row, [...propertyIds]),
      ),
      meta: { ...input.meta, settled: quiet, ...extra } satisfies AiRowsMeta,
    });
  };

  const queue = (extra: Partial<AiRowsMeta> = {}) => {
    sending = sending.then(() => send(extra)).catch(() => {});
    return sending;
  };

  return {
    /** A row was written. */
    written(pageId: string) {
      written.push(pageId);
      since ||= Date.now();
      if (written.length >= BATCH_ROWS || Date.now() - since >= BATCH_MS) void queue();
    },
    /** A row was looked at and left as it was (nothing to fill, or it failed). */
    settled(pageId: string) {
      settled.push(pageId);
    },
    /** Sends what is waiting; `extra` goes on this update (the last one says `done`). */
    flush(extra: Partial<AiRowsMeta> = {}) {
      if (!written.length && !settled.length && !extra.done) return sending;
      return queue(extra);
    },
  };
}
