import type { AiGrant } from "@/ai/types";
import { AppError } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { all, first, raw } from "../db/client";
import { resolvePagePermissions } from "../permissions/resolve";
import { getPlatformAi, getWorkspaceAi } from "./config";
import {
  type UsageSummary,
  monthOf,
  monthSpendByWorkspace,
  monthSpendMicros,
  usageSummary,
} from "./usage";

/**
 * The queries behind the AI governance screens: the platform console's workspace table, the
 * workspace's activity log, and the retention sweep. Metering and grants themselves live in
 * usage.ts and config.ts.
 */

export type AdminAiWorkspaceRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  enabled: boolean;
  modelCount: number;
  budgetMicros: number | null;
  spendMicros: number;
};

/** Every workspace with its AI state: the console's table. Two reads, whatever the size. */
export async function listWorkspaceAi(): Promise<AdminAiWorkspaceRow[]> {
  const [rows, spend] = await Promise.all([
    all<{
      id: string;
      name: string;
      slug: string;
      status: string;
      enabled: number | null;
      models: number | null;
      budget: number | null;
    }>(
      `SELECT w.id, w.name, w.slug, w.status, a.enabled AS enabled,
              json_array_length(a.models_json) AS models,
              a.monthly_budget_micros AS budget
         FROM workspace w LEFT JOIN workspace_ai a ON a.workspace_id = w.id
        WHERE w.status <> 'deleted'
        ORDER BY COALESCE(a.enabled, 0) DESC, w.name COLLATE NOCASE LIMIT 500`,
    ),
    monthSpendByWorkspace(),
  ]);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    status: r.status,
    enabled: !!r.enabled,
    modelCount: r.models ?? 0,
    budgetMicros: r.budget ?? null,
    spendMicros: spend.get(r.id) ?? 0,
  }));
}

export type DateRange = { from: string; to: string; label: string };

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The usage dashboard's ranges, as inclusive UTC days. */
export function usageRange(range: "7" | "30" | "90" | "month", now = new Date()): DateRange {
  const to = day(now);
  if (range === "month") return { from: `${monthOf(now)}-01`, to, label: "This month" };
  const days = Number(range);
  return {
    from: day(new Date(now.getTime() - (days - 1) * 86_400_000)),
    to,
    label: `Last ${days} days`,
  };
}

export type AiActionRow = {
  id: string;
  createdAt: string;
  tool: string;
  kind: "write" | "external";
  summary: string;
  userId: string | null;
  userName: string | null;
  avatarUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  agentIcon: string | null;
  targetType: string | null;
  targetId: string | null;
  target: { title: string; kind: string; pageId: string } | null;
};

export type ActivityQuery = {
  workspaceId: string;
  viewer: SessionUser;
  cursor?: string;
  userId?: string;
  /** An agent id, or "easel" for the personal Easel Agent (no custom agent). */
  agentId?: string;
  kind?: "write" | "external";
  limit?: number;
};

const PAGE_TARGETS = new Set(["page", "database", "row", "block", "comment"]);

/**
 * AI actions, newest first, a page at a time. The cursor is `createdAt|id` of the last row seen,
 * so paging is one indexed range read however deep it goes. Targets are returned only when the
 * viewer can open that page.
 */
export async function listAiActions(q: ActivityQuery): Promise<{
  rows: AiActionRow[];
  nextCursor: string | null;
}> {
  const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
  const where = ["a.workspace_id = ?"];
  const params: unknown[] = [q.workspaceId];
  if (q.cursor) {
    const [at, id, ...extra] = q.cursor.split("|");
    // A cursor that does not parse is refused, not ignored: ignoring it would answer with the
    // first page again, and the list would grow by a copy of rows it already shows.
    if (!at || !id || extra.length || Number.isNaN(Date.parse(at)))
      throw new AppError("bad_request", "That page of activity could not be found. Reload it.");
    where.push("(a.created_at < ? OR (a.created_at = ? AND a.id < ?))");
    params.push(at, at, id);
  }
  if (q.userId) {
    where.push("a.user_id = ?");
    params.push(q.userId);
  }
  if (q.agentId === "easel") where.push("a.agent_id IS NULL");
  else if (q.agentId) {
    where.push("a.agent_id = ?");
    params.push(q.agentId);
  }
  if (q.kind) {
    where.push("a.kind = ?");
    params.push(q.kind);
  }
  const found = await all<{
    id: string;
    createdAt: string;
    tool: string;
    kind: "write" | "external";
    summary: string;
    userId: string | null;
    userName: string | null;
    avatarUrl: string | null;
    agentId: string | null;
    agentName: string | null;
    agentIcon: string | null;
    targetType: string | null;
    targetId: string | null;
  }>(
    `SELECT a.id, a.created_at AS createdAt, a.tool, a.kind, a.summary,
            a.user_id AS userId, COALESCE(u.global_name, u.username) AS userName,
            u.avatar_url AS avatarUrl, a.agent_id AS agentId, g.name AS agentName,
            g.icon AS agentIcon, a.target_type AS targetType, a.target_id AS targetId
       FROM ai_actions a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN ai_agents g ON g.id = a.agent_id
      WHERE ${where.join(" AND ")}
      ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = found.slice(0, limit);
  const nextCursor =
    found.length > limit
      ? `${page[page.length - 1]!.createdAt}|${page[page.length - 1]!.id}`
      : null;

  const pageIds = [
    ...new Set(
      page
        .filter((r) => r.targetId && r.targetType && PAGE_TARGETS.has(r.targetType))
        .map((r) => r.targetId as string),
    ),
  ];
  const levels = pageIds.length ? await resolvePagePermissions(q.viewer, pageIds) : new Map();
  const visible = pageIds.filter((id) => (levels.get(id) ?? "none") !== "none");
  const titles = new Map<string, { title: string; kind: string }>();
  if (visible.length) {
    const marks = visible.map(() => "?").join(",");
    const rows = await all<{ id: string; title: string | null; kind: string }>(
      `SELECT id, title, kind FROM pages WHERE workspace_id = ? AND id IN (${marks})`,
      [q.workspaceId, ...visible],
    );
    for (const r of rows) titles.set(r.id, { title: r.title ?? "", kind: r.kind });
  }
  return {
    rows: page.map((r) => ({
      ...r,
      target:
        r.targetId && titles.has(r.targetId)
          ? { ...titles.get(r.targetId)!, pageId: r.targetId }
          : null,
    })),
    nextCursor,
  };
}

/** The people and agents that appear in a workspace's log, for the filter menus. */
export async function actionFilters(workspaceId: string): Promise<{
  people: { id: string; name: string }[];
  agents: { id: string; name: string }[];
  hasEasel: boolean;
}> {
  const [people, agents, easel] = await Promise.all([
    all<{ id: string; name: string }>(
      `SELECT x.user_id AS id, COALESCE(u.global_name, u.username, 'Someone') AS name
         FROM (SELECT DISTINCT user_id FROM ai_actions WHERE workspace_id = ? AND user_id IS NOT NULL) x
         LEFT JOIN users u ON u.id = x.user_id ORDER BY name COLLATE NOCASE`,
      [workspaceId],
    ),
    all<{ id: string; name: string }>(
      `SELECT x.agent_id AS id, COALESCE(g.name, 'Deleted agent') AS name
         FROM (SELECT DISTINCT agent_id FROM ai_actions WHERE workspace_id = ? AND agent_id IS NOT NULL) x
         LEFT JOIN ai_agents g ON g.id = x.agent_id ORDER BY name COLLATE NOCASE`,
      [workspaceId],
    ),
    first<{ n: number }>(
      "SELECT 1 AS n FROM ai_actions WHERE workspace_id = ? AND agent_id IS NULL LIMIT 1",
      [workspaceId],
    ),
  ]);
  return { people, agents, hasEasel: !!easel };
}

export const USAGE_RETENTION_DAYS = 400;
export const ACTIONS_RETENTION_DAYS = 180;

const ago = (days: number, now = Date.now()) => new Date(now - days * 86_400_000).toISOString();

/** The daily sweep: old usage rollups and action rows, one statement each. */
export async function deleteOldAiRows(now = Date.now()): Promise<{
  usage: number;
  actions: number;
}> {
  const counts = { usage: 0, actions: 0 };
  const sweep = async (sql: string, param: string, into: "usage" | "actions") => {
    try {
      const result = await raw().prepare(sql).bind(param).run();
      counts[into] = result.meta?.changes ?? 0;
    } catch (error) {
      console.error(`ai ${into} retention failed`, error);
    }
  };
  await sweep(
    "DELETE FROM ai_usage_daily WHERE day < ?",
    ago(USAGE_RETENTION_DAYS, now).slice(0, 10),
    "usage",
  );
  await sweep(
    "DELETE FROM ai_actions WHERE created_at < ?",
    ago(ACTIONS_RETENTION_DAYS, now),
    "actions",
  );
  return counts;
}

export type AdminWorkspaceAi = {
  grant: AiGrant;
  grantedAt: string | null;
  updatedAt: string | null;
  platformEnabled: boolean;
  defaults: { modelIds: string[]; budgetMicros: number | null };
  spendMicros: number;
  usage: UsageSummary;
};

/** Everything the platform admin's workspace page shows about one workspace's AI. */
export async function adminWorkspaceAi(workspaceId: string): Promise<AdminWorkspaceAi> {
  const range = usageRange("30");
  const [record, platform, spend, usage] = await Promise.all([
    getWorkspaceAi(workspaceId),
    getPlatformAi(),
    monthSpendMicros(workspaceId),
    usageSummary(workspaceId, range.from, range.to),
  ]);
  return {
    grant: record.grant,
    grantedAt: record.grantedAt,
    updatedAt: record.updatedAt,
    platformEnabled: platform.enabled,
    defaults: { modelIds: platform.defaultModelIds, budgetMicros: platform.defaultBudgetMicros },
    spendMicros: spend,
    usage,
  };
}
