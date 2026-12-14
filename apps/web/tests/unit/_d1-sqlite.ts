import type { DatabaseSync } from "node:sqlite";

/**
 * A just-enough D1 on top of node:sqlite, so server code that talks to `env().DB` can run
 * against a real SQL engine in unit tests (guarded UPDATEs, upserts, batches that roll back).
 * Every call is async and yields once, so two requests started together really interleave.
 */
export function d1(db: DatabaseSync): D1Database {
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const make = (sql: string, params: unknown[] = []) => ({
    bind: (...p: unknown[]) => make(sql, p),
    async run() {
      await tick();
      const r = db.prepare(sql).run(...(params as never[]));
      return { success: true, meta: { changes: Number(r.changes) }, results: [] };
    },
    async all() {
      await tick();
      return { success: true, meta: {}, results: db.prepare(sql).all(...(params as never[])) };
    },
    async first() {
      await tick();
      return db.prepare(sql).get(...(params as never[])) ?? null;
    },
    __exec: () => {
      const stmt = db.prepare(sql);
      if (/^\s*select/i.test(sql))
        return { success: true, meta: {}, results: stmt.all(...(params as never[])) };
      const r = stmt.run(...(params as never[]));
      return { success: true, meta: { changes: Number(r.changes) }, results: [] };
    },
  });
  return {
    prepare: (sql: string) => make(sql),
    async batch(stmts: { __exec: () => unknown }[]) {
      await tick();
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.__exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
}
