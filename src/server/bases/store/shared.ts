import { env } from "@/server/cf";
import { prefixFor, quoteTable } from "../ident";
import { type BaseStore, type BaseStoreDriver, MAX_BATCH, type Statement } from "./types";

const bind = (sql: string, params: unknown[] = []) =>
  env()
    .DB.prepare(sql)
    .bind(...(params.map((p) => (p === undefined ? null : p)) as any[]));

/**
 * Fallback storage: the base's tables live in the main D1 database with every name prefixed
 * by `bx_<baseId>_`. Used locally and wherever no D1 API token is configured.
 */
export function openShared(baseId: string): BaseStore {
  const prefix = prefixFor(baseId, true);
  return {
    driver: "shared",
    prefix,
    table: (logical) => quoteTable(prefix, logical),
    async all<T>(sql: string, params?: unknown[]) {
      const res = await bind(sql, params).all<T>();
      return (res.results ?? []) as T[];
    },
    async first<T>(sql: string, params?: unknown[]) {
      return ((await bind(sql, params).first<T>()) as T | null) ?? null;
    },
    async run(sql, params) {
      const res = await bind(sql, params).run();
      return {
        changes: Number(res.meta?.changes ?? 0),
        lastRowId: (res.meta as { last_row_id?: number } | undefined)?.last_row_id ?? null,
      };
    },
    async batch(statements: Statement[]) {
      const out: Record<string, unknown>[][] = [];
      for (let i = 0; i < statements.length; i += MAX_BATCH) {
        const chunk = statements.slice(i, i + MAX_BATCH);
        if (!chunk.length) continue;
        const results = await env().DB.batch(chunk.map((s) => bind(s.sql, s.params)));
        for (const r of results) out.push((r.results ?? []) as Record<string, unknown>[]);
      }
      return out;
    },
  };
}

export const sharedDriver: BaseStoreDriver = {
  open: (baseId) => openShared(baseId),
  provision: async () => null,
  async destroy(baseId) {
    const prefix = prefixFor(baseId, true);
    const tables = await openShared(baseId).all<{ name: string; type: string }>(
      "SELECT name, type FROM sqlite_master WHERE type = 'table' AND substr(name, 1, ?) = ?",
      [prefix.length, prefix],
    );
    const store = openShared(baseId);
    for (const t of tables) {
      const logical = t.name.slice(prefix.length);
      await store.run(`DROP TABLE IF EXISTS ${store.table(logical)}`);
    }
  },
};
