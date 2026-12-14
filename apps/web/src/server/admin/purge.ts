import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { env } from "../cf";
import { all, db, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { workspace } from "../db/schema";
import { workspaceKeyPrefix } from "../files";
import { auditEntry } from "../tenancy/platform";
import { invalidateWorkspace } from "../tenancy/workspaces";

const ROWS = 500;
const PRODUCTIVE_BUDGET = 40;

const PAGES = "SELECT id FROM pages WHERE workspace_id = ?1";
const DATABASES = "SELECT id FROM pages WHERE workspace_id = ?1 AND kind = 'database'";
const FILES = "SELECT id FROM files WHERE workspace_id = ?1";
const TEAMSPACES = "SELECT id FROM teamspaces WHERE workspace_id = ?1";
const VIEWS = `SELECT id FROM views WHERE database_id IN (${DATABASES})`;

const scoped = (table: string, column: string, subquery: string) =>
  `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${column} IN (${subquery}) LIMIT ${ROWS})`;

const byPage = (table: string, column = "page_id") => scoped(table, column, PAGES);

const direct = (table: string) =>
  `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE workspace_id = ?1 LIMIT ${ROWS})`;

type Step = string[] | "objects" | "files";

const STEPS: Step[] = [
  [
    `DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_rowmap WHERE workspace_id = ?1 ORDER BY rowid LIMIT ${ROWS})`,
    `DELETE FROM search_rowmap WHERE rowid IN (SELECT rowid FROM search_rowmap WHERE workspace_id = ?1 ORDER BY rowid LIMIT ${ROWS})`,
  ],
  [
    scoped(
      "comment_reactions",
      "comment_id",
      "SELECT id FROM comments WHERE page_id IN (SELECT id FROM pages WHERE workspace_id = ?1)",
    ),
  ],
  [byPage("comments")],
  [scoped("form_submissions", "form_view_id", VIEWS)],
  [scoped("forms", "view_id", VIEWS)],
  [scoped("views", "database_id", DATABASES)],
  [scoped("views", "container_id", DATABASES)],
  [scoped("database_sources", "container_id", DATABASES)],
  [
    scoped(
      "select_options",
      "property_id",
      `SELECT id FROM properties WHERE database_id IN (${DATABASES})`,
    ),
  ],
  [byPage("property_values")],
  [byPage("property_history")],
  [byPage("relations", "from_page_id")],
  [scoped("properties", "database_id", DATABASES)],
  [byPage("databases")],
  [byPage("page_versions")],
  [byPage("page_documents")],
  [byPage("page_block_index")],
  [direct("page_reminders")],
  [byPage("page_shares")],
  [direct("published_pages")],
  [byPage("page_favorites")],
  [byPage("page_visits")],
  [byPage("access_requests")],
  [byPage("file_refs")],
  [scoped("file_refs", "file_id", FILES)],
  "objects",
  "files",
  [scoped("teamspace_members", "teamspace_id", TEAMSPACES)],
  [scoped("teamspace_discord_roles", "teamspace_id", TEAMSPACES)],
  [direct("page_view_daily")],
  [direct("page_viewer_daily")],
  [direct("activity")],
  [direct("notifications")],
  [direct("api_tokens")],
  [direct("workspace_grafana")],
  [direct("calendar_feeds")],
  [direct("database_automations")],
  [direct("automation_rate")],
  [direct("import_jobs")],
  [direct("job_failures")],
  // Everything AI keeps for the workspace: conversations first, then the rest, then its grant.
  [direct("ai_messages")],
  [direct("ai_threads")],
  [direct("ai_runs")],
  [direct("ai_actions")],
  [direct("ai_usage_daily")],
  [direct("ai_agents")],
  [direct("ai_skills")],
  [direct("ai_connections")],
  [direct("workspace_ai")],
  [direct("pages")],
  [direct("teamspaces")],
  [direct("user_profiles")],
  [direct("workspace_members")],
  [direct("workspace_role_mappings")],
  [direct("workspace_quotas")],
  [direct("workspace_invites")],
  [direct("workspace_usage_daily")],
];

async function runBatch(statements: string[], workspaceId: string): Promise<number> {
  const results = await raw().batch(statements.map((sql) => raw().prepare(sql).bind(workspaceId)));
  return Number(results[results.length - 1]?.meta?.changes ?? 0);
}

async function deleteObjects(keys: string[]): Promise<void> {
  for (const slice of chunked(keys, 500)) await env().FILES.delete(slice);
}

async function purgePrefixObjects(workspaceId: string): Promise<{ done: boolean; work: number }> {
  const listing = await env().FILES.list({ prefix: workspaceKeyPrefix(workspaceId), limit: ROWS });
  if (listing.objects.length) await deleteObjects(listing.objects.map((o) => o.key));
  return { done: !listing.truncated, work: listing.objects.length };
}

async function purgeFileRows(workspaceId: string): Promise<{ done: boolean; work: number }> {
  const rows = await all<{ id: string; r2_key: string | null }>(
    `SELECT id, r2_key FROM files WHERE workspace_id = ? ORDER BY id LIMIT ${ROWS}`,
    [workspaceId],
  );
  if (!rows.length) return { done: true, work: 0 };
  await deleteObjects(rows.map((r) => r.r2_key).filter((k): k is string => !!k));
  for (const slice of chunked(rows, 90))
    await raw()
      .prepare(`DELETE FROM files WHERE id IN (${placeholders(slice)})`)
      .bind(...slice.map((r) => r.id))
      .run();
  return { done: rows.length < ROWS, work: rows.length };
}

export async function purgeWorkspaceStep(workspaceId: string): Promise<boolean> {
  const rows = await all<{ status: string; purge_after: string | null; is_default: number }>(
    "SELECT status, purge_after, is_default FROM workspace WHERE id = ?",
    [workspaceId],
  );
  const row = rows[0];
  if (!row || row.status !== "deleted" || row.is_default) return true;
  if (!row.purge_after || row.purge_after > nowIso()) return true;

  let budget = PRODUCTIVE_BUDGET;
  for (const step of STEPS) {
    let finished = false;
    while (!finished) {
      if (budget <= 0) return false;
      let work: number;
      if (step === "objects") {
        const result = await purgePrefixObjects(workspaceId);
        finished = result.done;
        work = result.work;
      } else if (step === "files") {
        const result = await purgeFileRows(workspaceId);
        finished = result.done;
        work = result.work;
      } else {
        work = await runBatch(step, workspaceId);
        finished = work < ROWS;
      }
      if (work > 0) budget -= 1;
    }
  }

  await db().batch([
    db()
      .update(workspace)
      .set({ purgeAfter: null, discordGuildId: null, updatedAt: nowIso() })
      .where(eq(workspace.id, workspaceId)),
    auditEntry(null, {
      action: "workspace.purge",
      targetType: "workspace",
      targetId: workspaceId,
      workspaceId,
    }),
  ] as [any, ...any[]]);
  invalidateWorkspace(workspaceId);
  return true;
}
