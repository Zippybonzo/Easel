import { all, first } from "../db/client";
import { getAutoApprove } from "../tenancy/platform-settings";
import { listAudit } from "./audit";
import { requestCounts } from "./requests";
import { type UsageTotals, liveUsage } from "./usage";

/** Rollups older than this are replaced by a live count on the overview. */
const STALE_MS = 2 * 86_400_000;

/** A workspace close to one of its limits, from the latest daily numbers. */
export type NearLimit = { id: string; name: string; what: string; percent: number };

/** Workspaces at 90% or more of storage, pages or members (never ones with no limit set). */
export async function workspacesNearLimits(): Promise<NearLimit[]> {
  const rows = await all<{
    id: string;
    name: string;
    storage: number;
    storage_cap: number;
    pages: number;
    pages_cap: number;
    members: number;
    members_cap: number;
  }>(
    `SELECT w.id, w.name, u.storage_bytes AS storage, q.storage_bytes AS storage_cap,
            u.pages AS pages, q.max_pages AS pages_cap, u.members AS members, q.max_members AS members_cap
     FROM workspace w
     JOIN workspace_quotas q ON q.workspace_id = w.id
     JOIN workspace_usage_daily u ON u.workspace_id = w.id
       AND u.day = (SELECT MAX(day) FROM workspace_usage_daily WHERE workspace_id = w.id)
     WHERE w.status = 'active'
       AND ((q.storage_bytes > 0 AND u.storage_bytes * 10 >= q.storage_bytes * 9)
         OR (q.max_pages > 0 AND u.pages * 10 >= q.max_pages * 9)
         OR (q.max_members > 0 AND u.members * 10 >= q.max_members * 9))
     ORDER BY w.name LIMIT 20`,
  );
  const out: NearLimit[] = [];
  for (const r of rows) {
    for (const [what, used, cap] of [
      ["storage", r.storage, r.storage_cap],
      ["pages", r.pages, r.pages_cap],
      ["members", r.members, r.members_cap],
    ] as const)
      if (cap > 0 && used * 10 >= cap * 9)
        out.push({ id: r.id, name: r.name, what, percent: Math.floor((used / cap) * 100) });
  }
  return out;
}

/** Deleted workspaces whose data is removed for good within a week. */
export async function workspacesPurgingSoon() {
  return all<{ id: string; name: string; purge_after: string }>(
    `SELECT id, name, purge_after FROM workspace
     WHERE status = 'deleted' AND purge_after IS NOT NULL AND purge_after <= ?
     ORDER BY purge_after LIMIT 10`,
    [new Date(Date.now() + 7 * 86_400_000).toISOString()],
  );
}

export async function getOverview() {
  const [byStatus, userCounts, requests, day, audit, autoApprove, recentRequests, newUsers] =
    await Promise.all([
      all<{ status: string; n: number }>(
        "SELECT status, COUNT(*) AS n FROM workspace GROUP BY status",
      ),
      first<{ total: number; banned: number; active_30d: number }>(
        `SELECT COUNT(*) AS total, COALESCE(SUM(banned_at IS NOT NULL), 0) AS banned,
                COALESCE(SUM(last_seen_at >= ?), 0) AS active_30d
         FROM users`,
        [new Date(Date.now() - 30 * 86_400_000).toISOString()],
      ),
      requestCounts(),
      first<{ day: string | null }>("SELECT MAX(day) AS day FROM workspace_usage_daily"),
      listAudit({ limit: 8 }),
      getAutoApprove(),
      first<{ n: number }>("SELECT COUNT(*) AS n FROM workspace_requests WHERE created_at >= ?", [
        new Date(Date.now() - 7 * 86_400_000).toISOString(),
      ]),
      first<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", [
        new Date(Date.now() - 7 * 86_400_000).toISOString(),
      ]),
    ]);
  const fresh = day?.day && Date.now() - new Date(`${day.day}T00:00:00Z`).getTime() < STALE_MS;
  let totals: UsageTotals;
  let usageSource: { kind: "rollup"; day: string } | { kind: "live" };
  if (fresh && day?.day) {
    totals = (await first<UsageTotals>(
      `SELECT COALESCE(SUM(u.pages), 0) AS pages, COALESCE(SUM(u.database_rows), 0) AS database_rows,
              COALESCE(SUM(u.storage_bytes), 0) AS storage_bytes, COALESCE(SUM(u.members), 0) AS members,
              COALESCE(SUM(u.active_1d), 0) AS active_1d, COALESCE(SUM(u.active_30d), 0) AS active_30d
       FROM workspace_usage_daily u JOIN workspace w ON w.id = u.workspace_id
       WHERE u.day = ? AND w.status <> 'deleted'`,
      [day.day],
    )) as UsageTotals;
    usageSource = { kind: "rollup", day: day.day };
  } else {
    const ids = (
      await all<{ id: string }>("SELECT id FROM workspace WHERE status <> 'deleted' LIMIT 1000")
    ).map((r) => r.id);
    const live = await liveUsage(ids);
    totals = {
      pages: 0,
      database_rows: 0,
      storage_bytes: 0,
      members: 0,
      active_1d: 0,
      active_30d: 0,
    };
    for (const row of live.values())
      for (const key of Object.keys(totals) as (keyof UsageTotals)[]) totals[key] += row[key];
    usageSource = { kind: "live" };
  }
  return {
    workspaces: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>,
    requests,
    pendingRequests: requests.pending,
    requestsThisWeek: recentRequests?.n ?? 0,
    users: userCounts?.total ?? 0,
    activeUsers30d: userCounts?.active_30d ?? 0,
    newUsersThisWeek: newUsers?.n ?? 0,
    bannedUsers: userCounts?.banned ?? 0,
    usageSource,
    usageDay: day?.day ?? null,
    totals,
    autoApprove,
    recentAudit: audit.rows,
  };
}
