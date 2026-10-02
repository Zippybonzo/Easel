/**
 * Per-request resource accounting, off unless `EASEL_PERF_LOG=1`.
 *
 * Wraps the D1, KV and Durable Object bindings handed to the request so every statement,
 * batch, KV operation and DO stub lookup is counted, then logs one `[perf]` JSON line once
 * the response body and every `waitUntil` task have finished. Used to measure flows in a
 * local preview; production never constructs any of this.
 */
import type { EaselEnv } from "./cf";

export type RequestStats = {
  d1: number;
  batches: number;
  rowsRead: number;
  rowsWritten: number;
  kvRead: number;
  kvWrite: number;
  doCalls: number;
  sql: Record<string, number>;
};

export const newStats = (): RequestStats => ({
  d1: 0,
  batches: 0,
  rowsRead: 0,
  rowsWritten: 0,
  kvRead: 0,
  kvWrite: 0,
  doCalls: 0,
  sql: {},
});

const shortSql = (sql: string) => sql.replace(/\s+/g, " ").trim().slice(0, 160);

function countMeta(stats: RequestStats, meta: unknown): void {
  const m = meta as { rows_read?: number; rows_written?: number } | undefined;
  stats.rowsRead += m?.rows_read ?? 0;
  stats.rowsWritten += m?.rows_written ?? 0;
}

export function wrapD1(db: D1Database, stats: RequestStats): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const note = (sql: string) => {
    stats.d1++;
    const key = shortSql(sql);
    stats.sql[key] = (stats.sql[key] ?? 0) + 1;
  };
  const wrap = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(stmt.bind(...values), sql),
      // D1's first() runs the statement unchanged and keeps row 0, so all() is equivalent
      // here and also reports rows read.
      first: async (column?: string) => {
        note(sql);
        const result = await stmt.all<Record<string, unknown>>();
        countMeta(stats, result.meta);
        const row = result.results?.[0] ?? null;
        return column ? (row?.[column] ?? null) : row;
      },
      all: async () => {
        note(sql);
        const result = await stmt.all();
        countMeta(stats, result.meta);
        return result;
      },
      run: async () => {
        note(sql);
        const result = await stmt.run();
        countMeta(stats, result.meta);
        return result;
      },
      raw: async (options?: { columnNames?: boolean }) => {
        note(sql);
        return stmt.raw(options as never);
      },
    } as unknown as D1PreparedStatement;
    real.set(wrapped, stmt);
    return wrapped;
  };
  const sqlOf = new WeakMap<object, string>();
  const wrapper = {
    prepare: (sql: string) => {
      const stmt = wrap(db.prepare(sql), sql);
      sqlOf.set(stmt, sql);
      return stmt;
    },
    batch: async (statements: D1PreparedStatement[]) => {
      stats.batches++;
      for (const _ of statements) note("(batched)");
      const results = await db.batch(statements.map((s) => real.get(s) ?? s));
      for (const result of results) countMeta(stats, result.meta);
      return results;
    },
    exec: (query: string) => {
      note(query);
      return db.exec(query);
    },
    dump: () => (db as unknown as { dump: () => Promise<ArrayBuffer> }).dump(),
    withSession: (...args: unknown[]) =>
      (db as unknown as { withSession: (...a: unknown[]) => unknown }).withSession(...args),
  };
  return wrapper as unknown as D1Database;
}

function wrapKv(kv: KVNamespace, stats: RequestStats): KVNamespace {
  return {
    get: (...args: unknown[]) => {
      stats.kvRead++;
      return (kv.get as (...a: unknown[]) => unknown)(...args);
    },
    getWithMetadata: (...args: unknown[]) => {
      stats.kvRead++;
      return (kv.getWithMetadata as (...a: unknown[]) => unknown)(...args);
    },
    list: (...args: unknown[]) => {
      stats.kvRead++;
      return (kv.list as (...a: unknown[]) => unknown)(...args);
    },
    put: (...args: unknown[]) => {
      stats.kvWrite++;
      return (kv.put as (...a: unknown[]) => unknown)(...args);
    },
    delete: (...args: unknown[]) => {
      stats.kvWrite++;
      return (kv.delete as (...a: unknown[]) => unknown)(...args);
    },
  } as unknown as KVNamespace;
}

function wrapNamespace(ns: DurableObjectNamespace, stats: RequestStats): DurableObjectNamespace {
  return {
    idFromName: (name: string) => ns.idFromName(name),
    idFromString: (id: string) => ns.idFromString(id),
    newUniqueId: (options?: DurableObjectNamespaceNewUniqueIdOptions) => ns.newUniqueId(options),
    jurisdiction: (j: DurableObjectJurisdiction) => ns.jurisdiction(j),
    get: (id: DurableObjectId, options?: DurableObjectNamespaceGetDurableObjectOptions) => {
      const stub = ns.get(id, options);
      return new Proxy(stub, {
        get(target, prop) {
          const value = Reflect.get(target, prop);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            stats.doCalls++;
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
    },
  } as unknown as DurableObjectNamespace;
}

export function instrumentEnv(env: EaselEnv, stats: RequestStats): EaselEnv {
  return {
    ...env,
    DB: wrapD1(env.DB, stats),
    SESSIONS: wrapKv(env.SESSIONS, stats),
    CACHE: wrapKv(env.CACHE, stats),
    PAGE_DOC: wrapNamespace(env.PAGE_DOC, stats),
    PRESENCE: wrapNamespace(env.PRESENCE, stats),
    ...(env.RATE_LIMIT ? { RATE_LIMIT: wrapNamespace(env.RATE_LIMIT, stats) } : {}),
  };
}

/**
 * Runs `handle` with instrumented bindings and an ExecutionContext whose `waitUntil`
 * tasks are tracked, then logs once the body has streamed out and the tasks settled.
 */
export async function withRequestStats(
  request: Request,
  env: EaselEnv,
  ctx: ExecutionContext,
  handle: (env: EaselEnv, ctx: ExecutionContext) => Promise<Response>,
): Promise<Response> {
  const started = Date.now();
  const stats = newStats();
  const pending: Promise<unknown>[] = [];
  const tracked = {
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise.catch(() => undefined));
      ctx.waitUntil(promise);
    },
    passThroughOnException: () => ctx.passThroughOnException(),
    props: (ctx as unknown as { props?: unknown }).props,
  } as unknown as ExecutionContext;

  const response = await handle(instrumentEnv(env, stats), tracked);
  const url = new URL(request.url);
  let firstByteMs = Date.now() - started;
  const report = async (bodyMs: number) => {
    let settled = 0;
    while (settled < pending.length) {
      const batch = pending.slice(settled);
      settled = pending.length;
      await Promise.all(batch);
    }
    const top = Object.entries(stats.sql)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40);
    console.log(
      `[perf] ${JSON.stringify({
        t: started,
        m: request.method,
        p: url.pathname + (url.search.length > 1 ? url.search.slice(0, 80) : ""),
        rsc: request.headers.has("rsc") || undefined,
        s: response.status,
        ttfb: firstByteMs,
        ms: bodyMs,
        all: Date.now() - started,
        d1: stats.d1,
        batches: stats.batches,
        rowsRead: stats.rowsRead,
        rowsWritten: stats.rowsWritten,
        kvRead: stats.kvRead,
        kvWrite: stats.kvWrite,
        doCalls: stats.doCalls,
        sql: Object.fromEntries(top),
      })}`,
    );
  };

  if (!response.body || response.webSocket) {
    ctx.waitUntil(report(firstByteMs));
    return response;
  }
  const { readable, writable } = new TransformStream();
  ctx.waitUntil(
    response.body
      .pipeTo(writable)
      .catch(() => undefined)
      .then(() => report(Date.now() - started)),
  );
  firstByteMs = Date.now() - started;
  return new Response(readable, response);
}
