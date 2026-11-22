import type { RecordNouns } from "./record-nouns";

/**
 * What “describe records” sends and receives (see `src/server/ai/describe-records.ts`). Kept
 * apart from the server code so the browser can share the shapes without importing it.
 */

/** What a model, or the browser, may put in a cell. */
export type RecordValue = string | number | boolean | string[];
export type RecordInput = Record<string, RecordValue>;

export type DraftCell = { field: string; text: string };

/** A proposed record as the browser shows it, and sends it back (only `values` is read back). */
export type DraftRecord = {
  /** What was kept, by field name, in forms the server accepts again unchanged. */
  values: RecordInput;
  /** The title or primary value; empty when the record has none. */
  title: string;
  /** The other filled fields, in the table's order, as the person reads them. */
  cells: DraftCell[];
  /** What didn't fit, in words a person can act on. */
  problems: string[];
};

/** Where the records go: a database (optionally as seen in a view) or one table of a base. */
export type RecordsTarget =
  | { databaseId: string; viewId?: string }
  | { baseId: string; tableId: string };

/** The draft route's answer. */
export type RecordsDraft = {
  table: string;
  primary: string;
  nouns: RecordNouns;
  records: DraftRecord[];
  notes: string[];
  truncated: boolean;
  /** Set when nothing could be proposed: what to try instead. */
  message: string | null;
};

/** The create route's answer. Ids are page ids for a database and record numbers for a base. */
export type RecordsCreated = {
  created: number;
  ids: (string | number)[];
  skipped: string[];
  /** A database's rows are made on the queue: how many, and the id their live update carries. */
  queued?: number;
  requestId?: string;
};
