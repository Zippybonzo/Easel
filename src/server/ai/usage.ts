import type { AiUsage, AiUsageKind } from "@/ai/types";
import { localGet, localSet } from "../cache/local";
import { waitUntil } from "../cf";
import { all, first, raw } from "../db/client";

/**
 * Metering. Every AI call ends in exactly one upsert into `ai_usage_daily`, sent with
 * `waitUntil` so the response never waits for it. The month-to-date total used for the budget
 * check is cached per isolate and bumped locally, so checking a budget costs no query at all on
 * a warm isolate.
 */

const SPEND_TTL_MS = 60_000;
const spendKey = (workspaceId: string) => `ai:spend:${workspaceId}:${monthOf()}`;

export const dayOf = (at = new Date()): string => at.toISOString().slice(0, 10);
export const monthOf = (at = new Date()): string => at.toISOString().slice(0, 7);

export type UsageEntry = {
  workspaceId: string;
  kind: AiUsageKind;
  model: string;
  userId?: string | null;
  agentId?: string | null;
  usage: AiUsage;
};

export async function writeUsage(entry: UsageEntry): Promise<void> {
  const { usage } = entry;
  await raw()
    .prepare(
      `INSERT INTO ai_usage_daily
         (workspace_id, day, kind, model, user_id, agent_id,
          requests, prompt_tokens, completion_tokens, cached_tokens, cost_micros)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, day, kind, model, user_id, agent_id) DO UPDATE SET
         requests = requests + 1,
         prompt_tokens = prompt_tokens + excluded.prompt_tokens,
         completion_tokens = completion_tokens + excluded.completion_tokens,
         cached_tokens = cached_tokens + excluded.cached_tokens,
         cost_micros = cost_micros + excluded.cost_micros`,
    )
    .bind(
      entry.workspaceId,
      dayOf(),
      entry.kind,
      entry.model,
      entry.userId ?? "",
      entry.agentId ?? "",
      usage.promptTokens,
      usage.completionTokens,
      usage.cachedTokens,
      usage.costMicros,
    )
    .run();
}

/** Records one call's cost without holding up the response. */
export function recordUsage(entry: UsageEntry): void {
  const cached = localGet<number>(spendKey(entry.workspaceId));
  if (cached !== undefined)
    localSet(spendKey(entry.workspaceId), cached + entry.usage.costMicros, SPEND_TTL_MS);
  waitUntil(writeUsage(entry).catch((error) => console.error("ai usage write failed", error)));
}

/** What the workspace has spent this calendar month (UTC), in millionths of a dollar. */
export async function monthSpendMicros(workspaceId: string): Promise<number> {
  const key = spendKey(workspaceId);
  const hit = localGet<number>(key);
  if (hit !== undefined) return hit;
  const row = await first<{ total: number | null }>(
    "SELECT SUM(cost_micros) AS total FROM ai_usage_daily WHERE workspace_id = ? AND day >= ?",
    [workspaceId, `${monthOf()}-01`],
  );
  const total = row?.total ?? 0;
  localSet(key, total, SPEND_TTL_MS);
  return total;
}

export type UsageTotals = {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  costMicros: number;
};

export type UsageSummary = {
  from: string;
  to: string;
  totals: UsageTotals;
  byDay: ({ day: string } & UsageTotals)[];
  byKind: ({ kind: AiUsageKind } & UsageTotals)[];
  byModel: ({ model: string } & UsageTotals)[];
  byUser: ({ userId: string; name: string | null; avatarUrl: string | null } & UsageTotals)[];
  byAgent: ({ agentId: string; name: string | null; icon: string | null } & UsageTotals)[];
};

const SUMS = `SUM(requests) AS requests, SUM(prompt_tokens) AS promptTokens,
  SUM(completion_tokens) AS completionTokens, SUM(cached_tokens) AS cachedTokens,
  SUM(cost_micros) AS costMicros`;

/**
 * The usage dashboard's data for a day range (inclusive, `YYYY-MM-DD`). Five grouped reads of
 * the daily rollup, never of individual calls.
 */
export async function usageSummary(
  workspaceId: string,
  from: string,
  to: string,
): Promise<UsageSummary> {
  const where = "workspace_id = ? AND day >= ? AND day <= ?";
  const params = [workspaceId, from, to];
  const [totals, byDay, byKind, byModel, byUser, byAgent] = await Promise.all([
    first<UsageTotals>(`SELECT ${SUMS} FROM ai_usage_daily WHERE ${where}`, params),
    all<{ day: string } & UsageTotals>(
      `SELECT day, ${SUMS} FROM ai_usage_daily WHERE ${where} GROUP BY day ORDER BY day`,
      params,
    ),
    all<{ kind: AiUsageKind } & UsageTotals>(
      `SELECT kind, ${SUMS} FROM ai_usage_daily WHERE ${where} GROUP BY kind ORDER BY costMicros DESC, requests DESC`,
      params,
    ),
    all<{ model: string } & UsageTotals>(
      `SELECT model, ${SUMS} FROM ai_usage_daily WHERE ${where} GROUP BY model ORDER BY costMicros DESC, requests DESC LIMIT 30`,
      params,
    ),
    all<{ userId: string; name: string | null; avatarUrl: string | null } & UsageTotals>(
      `SELECT u.user_id AS userId, COALESCE(us.global_name, us.username) AS name,
              us.avatar_url AS avatarUrl, ${SUMS.replace(/SUM\((\w+)\)/g, "SUM(u.$1)")}
         FROM ai_usage_daily u LEFT JOIN users us ON us.id = u.user_id
        WHERE u.workspace_id = ? AND u.day >= ? AND u.day <= ? AND u.user_id <> ''
        GROUP BY u.user_id ORDER BY costMicros DESC, requests DESC LIMIT 50`,
      params,
    ),
    all<{ agentId: string; name: string | null; icon: string | null } & UsageTotals>(
      `SELECT u.agent_id AS agentId, a.name AS name, a.icon AS icon,
              ${SUMS.replace(/SUM\((\w+)\)/g, "SUM(u.$1)")}
         FROM ai_usage_daily u LEFT JOIN ai_agents a ON a.id = u.agent_id
        WHERE u.workspace_id = ? AND u.day >= ? AND u.day <= ? AND u.agent_id <> ''
        GROUP BY u.agent_id ORDER BY costMicros DESC, requests DESC LIMIT 50`,
      params,
    ),
  ]);
  const zero: UsageTotals = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    costMicros: 0,
  };
  const clean = <T extends UsageTotals>(row: T): T => ({
    ...row,
    requests: row.requests ?? 0,
    promptTokens: row.promptTokens ?? 0,
    completionTokens: row.completionTokens ?? 0,
    cachedTokens: row.cachedTokens ?? 0,
    costMicros: row.costMicros ?? 0,
  });
  return {
    from,
    to,
    totals: clean({ ...zero, ...(totals ?? {}) }),
    byDay: byDay.map(clean),
    byKind: byKind.map(clean),
    byModel: byModel.map(clean),
    byUser: byUser.map(clean),
    byAgent: byAgent.map(clean),
  };
}

/** Month-to-date spend for many workspaces at once (the admin console's list). */
export async function monthSpendByWorkspace(): Promise<Map<string, number>> {
  const rows = await all<{ workspaceId: string; total: number }>(
    "SELECT workspace_id AS workspaceId, SUM(cost_micros) AS total FROM ai_usage_daily WHERE day >= ? GROUP BY workspace_id",
    [`${monthOf()}-01`],
  );
  return new Map(rows.map((r) => [r.workspaceId, r.total ?? 0]));
}
