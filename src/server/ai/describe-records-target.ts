import { badRequest, forbidden, notFound } from "@/lib/errors";
import { z } from "zod";
import { openBaseAs } from "../bases/registry";
import { requireTable } from "../bases/structure";
import { loadView, viewHostOf } from "../db/queries/database";
import { atLeast, requirePermission, resolvePagePermission } from "../permissions";
import type { WorkspaceContext } from "../tenancy/context";
import { loadPageRef } from "./agent/tools/access";
import type { ResolvedAi } from "./config";
import type { TargetAdapter } from "./describe-records";
import { baseAdapter } from "./describe-records-base";
import { databaseAdapter } from "./describe-records-database";

/**
 * Where described records go, and whether this person may put them there. Both routes start
 * here: it turns the `target` the browser sent into an adapter, or refuses with the reason.
 * Adding a record needs edit access to the database or base, as it does everywhere else, and a
 * target in a teamspace the workspace has kept AI out of reads as not found.
 */

export const zTarget = z.union([
  z.object({
    databaseId: z.string().min(1).max(64),
    /** The view the person is looking at, when there is one. */
    viewId: z.string().min(1).max(64).optional(),
  }),
  z.object({ baseId: z.string().min(1).max(64), tableId: z.string().min(1).max(64) }),
]);
export type RecordsTarget = z.infer<typeof zTarget>;

const NOT_FOUND = "That doesn’t exist, or you can’t open it.";

export async function resolveTarget(
  ctx: WorkspaceContext,
  ai: ResolvedAi,
  target: RecordsTarget,
  signal?: AbortSignal,
): Promise<TargetAdapter> {
  const excluded = (teamspaceId: string | null) =>
    !!teamspaceId && ai.settings.permissions.excludedTeamspaceIds.includes(teamspaceId);

  if ("databaseId" in target) {
    const page = await loadPageRef(target.databaseId);
    if (
      !page ||
      page.workspaceId !== ctx.workspace.id ||
      page.kind !== "database" ||
      page.archived ||
      excluded(page.teamspaceId)
    )
      throw notFound(NOT_FOUND);
    const level = await resolvePagePermission(ctx.user, page.id);
    if (level === "none") throw notFound(NOT_FOUND);
    if (!atLeast(level, "edit"))
      throw forbidden(`You can view “${page.title}” but not edit it, so you can’t add rows to it.`);
    if (target.viewId) {
      const view = await loadView(target.viewId);
      // A linked view can show another database; its rows are not this one's.
      if (view.databaseId !== page.id) throw badRequest("That view doesn’t show this database.");
      await requirePermission(ctx.user, viewHostOf(view), "view");
    }
    return databaseAdapter({
      ai,
      user: ctx.user,
      role: ctx.role,
      workspaceId: ctx.workspace.id,
      databaseId: page.id,
      title: page.title,
      signal,
    });
  }

  const open = await openBaseAs(ctx.user, target.baseId, "edit");
  if (open.base.workspaceId !== ctx.workspace.id) throw notFound("Base not found");
  const page = await loadPageRef(open.base.id);
  if (excluded(page?.teamspaceId ?? null)) throw notFound("Base not found");
  const table = requireTable(open, target.tableId);
  const adapter = await baseAdapter({
    user: ctx.user,
    role: ctx.role,
    workspaceId: ctx.workspace.id,
    open,
    table,
  });
  if (!adapter) throw badRequest("This table has no field to name its records by.");
  return adapter;
}
