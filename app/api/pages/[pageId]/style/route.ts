import { badRequest } from "@/lib/errors";
import { compactPageStyle, resolvePageStyle } from "@/lib/page-style";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { all, run } from "@/server/db/client";
import { requirePage } from "@/server/db/queries/pages";
import { updateWorkspace } from "@/server/db/queries/workspace";
import { atLeast, requirePermission, resolvePagePermissions } from "@/server/permissions";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

const MAX_TARGETS = 500;
const CHUNK = 80;

const body = z.object({
  action: z.enum(["apply-to-subpages", "apply-to-database", "save-default", "clear-default"]),
});

/**
 * Bulk style actions from the Customize page panel: copy this page's look onto its sub-pages
 * (or onto every row of its database), or make it the workspace default for new pages.
 */
export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  const { action } = await parseBody(request, body);
  const page = await requirePage(pageId);
  if (!page.workspaceId) throw badRequest("The page does not belong to a workspace");
  const style = compactPageStyle(resolvePageStyle(page.styleJson));

  if (action === "save-default" || action === "clear-default") {
    await requireWorkspaceAdmin({ workspaceId: page.workspaceId });
    if (page.kind !== "page") throw badRequest("Only pages can set the default look");
    await updateWorkspace(page.workspaceId, {
      settings: {
        defaultPageStyle:
          action === "save-default"
            ? {
                style,
                fullWidth: !!page.fullWidth,
                smallText: !!page.smallText,
                font: page.font,
              }
            : null,
      },
    });
    return json({ ok: true });
  }

  const candidates =
    action === "apply-to-subpages"
      ? await all<{ id: string }>(
          `WITH RECURSIVE tree(id, depth) AS (
             SELECT id, 0 FROM pages WHERE id = ? AND workspace_id = ?
             UNION ALL
             SELECT c.id, tree.depth + 1 FROM pages c JOIN tree ON c.parent_id = tree.id
             WHERE c.parent_type = 'page' AND c.kind = 'page' AND c.archived = 0 AND tree.depth < 32
           ) SELECT id FROM tree WHERE id <> ? LIMIT ?`,
          [pageId, page.workspaceId, pageId, MAX_TARGETS],
        )
      : page.databaseId
        ? await all<{ id: string }>(
            `SELECT id FROM pages WHERE database_id = ? AND parent_type = 'database'
               AND workspace_id = ? AND kind = 'page' AND archived = 0 AND id <> ? LIMIT ?`,
            [page.databaseId, page.workspaceId, pageId, MAX_TARGETS],
          )
        : [];
  if (action === "apply-to-database" && !page.databaseId)
    throw badRequest("This page is not in a database");

  const levels = await resolvePagePermissions(
    user,
    candidates.map((c) => c.id),
  );
  // A locked sub-page keeps its look, like the rest of its content.
  const lockedIds = new Set<string>();
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const ids = candidates.slice(i, i + CHUNK).map((c) => c.id);
    const rows = await all<{ id: string }>(
      `SELECT id FROM pages WHERE locked = 1 AND id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    for (const r of rows) lockedIds.add(r.id);
  }
  const targets = candidates.filter(
    (c) => atLeast(levels.get(c.id) ?? "none", "edit") && !lockedIds.has(c.id),
  );
  const now = new Date().toISOString();
  for (let i = 0; i < targets.length; i += CHUNK) {
    const ids = targets.slice(i, i + CHUNK).map((t) => t.id);
    await run(
      `UPDATE pages SET style_json = ?, full_width = ?, small_text = ?, font = ?, updated_at = ?
       WHERE workspace_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [
        style ? JSON.stringify(style) : null,
        page.fullWidth ? 1 : 0,
        page.smallText ? 1 : 0,
        page.font,
        now,
        page.workspaceId,
        ...ids,
      ],
    );
  }
  return json({ updated: targets.length, skipped: candidates.length - targets.length });
});
