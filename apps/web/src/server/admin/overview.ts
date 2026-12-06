import { all, first } from "../db/client";
import { getAutoApprove } from "../tenancy/platform-settings";
import { listAudit } from "./audit";
import { requestCounts } from "./requests";
import { type UsageTotals, liveUsage } from "./usage";

/** Rollups older than this are replaced by a live count on the overview. */
const STALE_MS = 2 * 86_400_000;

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
