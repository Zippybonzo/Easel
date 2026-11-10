import type { StorageDriver } from "@/bases/types";

export type Statement = { sql: string; params?: unknown[] };

export type RunResult = { changes: number; lastRowId: number | null };

/**
 * One base's database. SQL is written against physical names produced by `table()`, so the
 * same statements run in a dedicated D1 database (no prefix) or inside the main database
 * (every table prefixed with the base id).
 */
export interface BaseStore {
  readonly driver: StorageDriver;
  readonly prefix: string;
  /** Quoted physical name for a logical table name such as `_fields` or `t_<id>`. */
  table(logical: string): string;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  /** Runs statements atomically; returns one row list per statement. */
  batch(statements: Statement[]): Promise<Record<string, unknown>[][]>;
}

export interface BaseStoreDriver {
  open(baseId: string, databaseId: string | null): BaseStore;
  /** Creates the physical database (if the driver has one) and returns its id. */
  provision(baseId: string): Promise<string | null>;
  destroy(baseId: string, databaseId: string | null): Promise<void>;
}

/** D1 refuses statements with more than 100 bound parameters. */
export const MAX_PARAMS = 100;
/** Statements per batch request; keeps each REST call well inside its 30s budget. */
export const MAX_BATCH = 200;
