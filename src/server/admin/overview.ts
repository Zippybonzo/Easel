import { all, first } from "../db/client";
import { listAudit } from "./audit";
import { pendingRequestCount } from "./requests";

export async function getOverview() {
  const [byStatus, userCounts, pending, day, audit] = await Promise.all([
    all<{ status: string; n: number }>(
      "SELECT status, COUNT(*) AS n FROM workspace GROUP BY status",
    ),
    first<{ total: number; banned: number }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(banned_at IS NOT NULL), 0) AS banned FROM users",
    ),
    pendingRequestCount(),
    first<{ day: string | null }>("SELECT MAX(day) AS day FROM workspace_usage_daily"),
    listAudit({ limit: 10 }),
  ]);
  const totals = day?.day
    ? await first<{
        pages: number;
        database_rows: number;
        storage_bytes: number;
        members: number;
        active_1d: number;
        active_30d: number;
      }>(
        `SELECT COALESCE(SUM(u.pages), 0) AS pages, COALESCE(SUM(u.database_rows), 0) AS database_rows,
                COALESCE(SUM(u.storage_bytes), 0) AS storage_bytes, COALESCE(SUM(u.members), 0) AS members,
                COALESCE(SUM(u.active_1d), 0) AS active_1d, COALESCE(SUM(u.active_30d), 0) AS active_30d
         FROM workspace_usage_daily u JOIN workspace w ON w.id = u.workspace_id
         WHERE u.day = ? AND w.status <> 'deleted'`,
        [day.day],
      )
    : null;
  return {
    workspaces: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>,
    pendingRequests: pending,
    users: userCounts?.total ?? 0,
    bannedUsers: userCounts?.banned ?? 0,
    usageDay: day?.day ?? null,
    totals,
    recentAudit: audit.rows,
  };
}
