import type {
  BaseField,
  BaseTable,
  BaseView,
  FieldConfig,
  FieldType,
  ViewConfig,
  ViewType,
} from "@/bases/types";
import { localCached, localDeletePrefix } from "@/server/cache/local";
import type { BaseStore, Statement } from "./store";

/**
 * 2 added `_pos` to every record table: a record's place in the table's own order, which a
 * person can change by dragging rows. NULL means "where its id puts it".
 * 3 gave every formula field a column holding its last results, for SQL to filter and sort by.
 * 4 added apps: the `_apps` table, and `_interfaces.app_id` saying which app a page is in.
 */
export const SCHEMA_VERSION = "4";

/** DDL for the table of apps; also run when an older base is upgraded. */
export const appsDdl = (store: BaseStore): Statement => ({
  sql: `CREATE TABLE IF NOT EXISTS ${store.table("_apps")} (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, position REAL NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}', token TEXT NOT NULL, published TEXT, published_at TEXT, published_by TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
});

export type Schema = {
  /** The storage layout this base's database is at; older bases are upgraded when opened. */
  version: number;
  tables: BaseTable[];
  fields: BaseField[];
  views: BaseView[];
};

/** DDL for the metadata tables every base database holds. */
export function metaDdl(store: BaseStore): Statement[] {
  const t = (n: string) => store.table(n);
  return [
    `CREATE TABLE IF NOT EXISTS ${t("_meta")} (key TEXT PRIMARY KEY, value TEXT)`,
    `CREATE TABLE IF NOT EXISTS ${t("_tables")} (id TEXT PRIMARY KEY, name TEXT NOT NULL, position REAL NOT NULL, primary_field_id TEXT, icon TEXT, created_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ${t("_fields")} (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', position REAL NOT NULL, created_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ${t("_views")} (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, position REAL NOT NULL, config TEXT NOT NULL DEFAULT '{}')`,
    `CREATE TABLE IF NOT EXISTS ${t("_automations")} (id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, trigger TEXT NOT NULL, steps TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_run_at TEXT, run_count INTEGER NOT NULL DEFAULT 0, failure_streak INTEGER NOT NULL DEFAULT 0, last_error TEXT, rate_bucket TEXT, rate_count INTEGER NOT NULL DEFAULT 0, position REAL NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS ${t("_runs")} (id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, status TEXT NOT NULL, test INTEGER NOT NULL DEFAULT 0, trigger TEXT, log TEXT, state TEXT, error TEXT, started_at TEXT NOT NULL, finished_at TEXT, duration_ms INTEGER, depth INTEGER NOT NULL DEFAULT 0, attempt INTEGER NOT NULL DEFAULT 0)`,
    `CREATE INDEX IF NOT EXISTS ${t("_runsidx")} ON ${t("_runs")} (automation_id, started_at)`,
    `CREATE TABLE IF NOT EXISTS ${t("_interfaces")} (id TEXT PRIMARY KEY, name TEXT NOT NULL, position REAL NOT NULL, layout TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, app_id TEXT)`,
    appsDdl(store).sql,
    `CREATE TABLE IF NOT EXISTS ${t("_forms")} (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', token TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ${t("_syncs")} (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL, key_field_id TEXT, schedule TEXT, last_sync_at TEXT, last_status TEXT, created_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS ${t("_files")} (file_id TEXT NOT NULL, table_id TEXT NOT NULL, record_id INTEGER NOT NULL, PRIMARY KEY (file_id, table_id, record_id)) WITHOUT ROWID`,
    `INSERT OR REPLACE INTO ${t("_meta")} (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')`,
  ].map((sql) => ({ sql }));
}

const parse = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const cacheKey = (baseId: string) => `base-schema:${baseId}`;

export function invalidateSchema(baseId: string): void {
  localDeletePrefix(cacheKey(baseId));
}

/**
 * `revision` is the base's `updated_at`, which every structure change bumps and every request
 * reads with the base's registry row. Keying the cache on it means an isolate that did not
 * make a change still sees it on its next request, instead of serving a schema up to five
 * seconds old (which made an import fail when the fields it had just created were unknown to
 * the isolate handling the rows).
 */
export async function loadSchema(
  baseId: string,
  store: BaseStore,
  revision: string,
): Promise<Schema> {
  return localCached(`${cacheKey(baseId)}:${revision}`, 5000, async () => {
    const [tables, fields, views, meta] = await store.batch([
      { sql: `SELECT * FROM ${store.table("_tables")} ORDER BY position, created_at` },
      { sql: `SELECT * FROM ${store.table("_fields")} ORDER BY position, created_at` },
      { sql: `SELECT * FROM ${store.table("_views")} ORDER BY position` },
      { sql: `SELECT value FROM ${store.table("_meta")} WHERE key = 'schema_version'` },
    ]);
    return {
      version: Number((meta?.[0] as { value?: string } | undefined)?.value ?? 1) || 1,
      tables: (tables ?? []).map((r: any) => ({
        id: r.id,
        name: r.name,
        position: Number(r.position),
        primaryFieldId: r.primary_field_id ?? null,
        icon: r.icon ?? null,
      })),
      fields: (fields ?? []).map((r: any) => ({
        id: r.id,
        tableId: r.table_id,
        name: r.name,
        type: r.type as FieldType,
        config: parse<FieldConfig>(r.config, {}),
        position: Number(r.position),
      })),
      views: (views ?? []).map((r: any) => ({
        id: r.id,
        tableId: r.table_id,
        name: r.name,
        type: r.type as ViewType,
        position: Number(r.position),
        config: parse<ViewConfig>(r.config, {}),
      })),
    };
  });
}

export const fieldsOf = (schema: Schema, tableId: string) =>
  schema.fields.filter((f) => f.tableId === tableId);

export const fieldMap = (schema: Schema) => new Map(schema.fields.map((f) => [f.id, f]));
