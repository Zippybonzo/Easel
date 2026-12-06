import { env } from "@/server/cf";
import { quoteTable } from "../ident";
import { type BaseStore, type BaseStoreDriver, MAX_BATCH, type Statement } from "./types";

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 25_000;

type D1Result = {
  results?: Record<string, unknown>[];
  success: boolean;
  meta?: { changes?: number; last_row_id?: number };
};

type Envelope<T> = {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
};

export class D1HttpError extends Error {}

type D1Config = { accountId: string; token: string };

const ACCOUNT_ID = /^[0-9a-f]{32}$/i;

/** Whether an API token is set at all: the switch that turns dedicated databases on. */
export const d1TokenConfigured = (): boolean => !!env().CLOUDFLARE_D1_API_TOKEN;

let discovered: { token: string; accountId: string } | null = null;

/**
 * The account and token for the D1 API, or null when no token is set. The account comes from
 * `CLOUDFLARE_ACCOUNT_ID` (or `R2_ACCOUNT_ID`); when neither is set it is asked of the API,
 * which works when the token can see exactly one account. A token with no account to go with
 * it is an error, not a reason to quietly store bases somewhere else.
 */
export async function d1HttpConfig(): Promise<D1Config | null> {
  const e = env();
  const token = e.CLOUDFLARE_D1_API_TOKEN;
  if (!token) return null;
  const configured = e.CLOUDFLARE_ACCOUNT_ID || e.R2_ACCOUNT_ID;
  if (configured) {
    if (!ACCOUNT_ID.test(configured))
      throw new D1HttpError("CLOUDFLARE_ACCOUNT_ID is not a Cloudflare account id");
    return { accountId: configured, token };
  }
  if (discovered?.token === token) return { accountId: discovered.accountId, token };
  let accounts: { id: string }[] = [];
  try {
    const res = await fetch(`${API}/accounts?per_page=5`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as Envelope<{ id: string }[]> | null;
    if (res.ok && data?.success) accounts = data.result ?? [];
  } catch {}
  const only = accounts.length === 1 ? accounts[0]!.id : null;
  if (!only || !ACCOUNT_ID.test(only))
    throw new D1HttpError(
      "Dedicated base storage has an API token but no account: set CLOUDFLARE_ACCOUNT_ID to your Cloudflare account id",
    );
  discovered = { token, accountId: only };
  return { accountId: only, token };
}

async function call<T>(path: string, init: { method: string; body?: unknown }): Promise<T> {
  const config = await d1HttpConfig();
  if (!config) throw new D1HttpError("Dedicated base storage is not configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API}/accounts/${config.accountId}/d1/database${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${config.token}`,
        "content-type": "application/json",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (!res.ok || !data?.success) {
      const message = data?.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new D1HttpError(`D1 API: ${message}`);
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

const clean = (params: unknown[] = []) =>
  params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));

/** A base in its own D1 database, reached over Cloudflare's REST API. */
export function openD1Http(databaseId: string): BaseStore {
  if (!/^[0-9a-f-]{36}$/i.test(databaseId)) throw new D1HttpError("Invalid database id");
  const query = async (sql: string, params?: unknown[]) => {
    const results = await call<D1Result[]>(`/${databaseId}/query`, {
      method: "POST",
      body: { sql, params: clean(params) },
    });
    return results[results.length - 1] ?? { success: true, results: [] };
  };
  return {
    driver: "d1",
    prefix: "",
    table: (logical) => quoteTable("", logical),
    async all<T>(sql: string, params?: unknown[]) {
      return ((await query(sql, params)).results ?? []) as T[];
    },
    async first<T>(sql: string, params?: unknown[]) {
      return (((await query(sql, params)).results ?? [])[0] as T | undefined) ?? null;
    },
    async run(sql, params) {
      const r = await query(sql, params);
      return { changes: Number(r.meta?.changes ?? 0), lastRowId: r.meta?.last_row_id ?? null };
    },
    async batch(statements: Statement[]) {
      const out: Record<string, unknown>[][] = [];
      for (let i = 0; i < statements.length; i += MAX_BATCH) {
        const chunk = statements.slice(i, i + MAX_BATCH);
        if (!chunk.length) continue;
        const results = await call<D1Result[]>(`/${databaseId}/query`, {
          method: "POST",
          body: { batch: chunk.map((s) => ({ sql: s.sql, params: clean(s.params) })) },
        });
        for (const r of results) out.push(r.results ?? []);
      }
      return out;
    },
  };
}

export const d1HttpDriver: BaseStoreDriver = {
  open(_baseId, databaseId) {
    if (!databaseId) throw new D1HttpError("This base has no database id");
    return openD1Http(databaseId);
  },
  async provision(baseId) {
    const created = await call<{ uuid: string }>("", {
      method: "POST",
      body: { name: `easel-base-${baseId.toLowerCase()}` },
    });
    return created.uuid;
  },
  async destroy(_baseId, databaseId) {
    if (!databaseId) return;
    await call(`/${databaseId}`, { method: "DELETE" });
  },
};
