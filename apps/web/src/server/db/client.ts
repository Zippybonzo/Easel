import { drizzle } from "drizzle-orm/d1";
import { env } from "../cf";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzle<typeof schema>>;

const clients = new WeakMap<D1Database, Db>();

export function db(): Db {
  const binding = env().DB;
  let client = clients.get(binding);
  if (!client) {
    client = drizzle(binding, { schema, logger: false });
    clients.set(binding, client);
  }
  return client;
}

export function raw(): D1Database {
  return env().DB;
}

export async function batch(stmts: any[]): Promise<void> {
  if (!stmts.length) return;
  await db().batch(stmts as [any, ...any[]]);
}

export async function all<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await raw()
    .prepare(sql)
    .bind(...(params as any[]))
    .all<T>();
  return res.results ?? [];
}

export async function first<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  return (await raw()
    .prepare(sql)
    .bind(...(params as any[]))
    .first<T>()) as T | null;
}

export async function run(sql: string, params: unknown[] = []): Promise<void> {
  await raw()
    .prepare(sql)
    .bind(...(params as any[]))
    .run();
}

export { schema };
