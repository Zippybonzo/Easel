import { first } from "../../../db/client";
import { pageAncestors } from "../../../db/queries/pages";
import { type PermissionLevel, atLeast, resolvePagePermission } from "../../../permissions";
import { resolveTeamspacePermission } from "../../../permissions/targets";
import type { ToolContext } from "../types";

/**
 * Every page id a tool touches comes through here. The agent acts with the permissions of the
 * person it acts for, narrowed by the workspace's AI settings (excluded teamspaces) and the
 * run's scope. Anything out of reach reads as "not found", so a refusal never confirms that a
 * page the person cannot see exists.
 */

export type PageRef = {
  id: string;
  title: string;
  kind: "page" | "database" | "base";
  parentType: string;
  parentId: string | null;
  databaseId: string | null;
  teamspaceId: string | null;
  workspaceId: string | null;
  archived: boolean;
  locked: boolean;
  icon: unknown;
};

export class ToolError extends Error {}

const NOT_FOUND = "No page with that id exists, or you can’t open it.";

export async function loadPageRef(pageId: string): Promise<PageRef | null> {
  if (typeof pageId !== "string" || !/^[0-9A-Z]{26}$/.test(pageId)) return null;
  const row = await first<{
    id: string;
    title: string | null;
    kind: string;
    parent_type: string;
    parent_id: string | null;
    database_id: string | null;
    teamspace_id: string | null;
    workspace_id: string | null;
    archived: number;
    locked: number;
    icon_json: string | null;
  }>(
    `SELECT id, title, kind, parent_type, parent_id, database_id, teamspace_id, workspace_id,
            archived, locked, icon_json FROM pages WHERE id = ?`,
    [pageId],
  );
  if (!row) return null;
  let icon: unknown = null;
  try {
    icon = row.icon_json ? JSON.parse(row.icon_json) : null;
  } catch {}
  return {
    id: row.id,
    title: row.title || "Untitled",
    kind: (row.kind as PageRef["kind"]) ?? "page",
    parentType: row.parent_type,
    parentId: row.parent_id,
    databaseId: row.database_id,
    teamspaceId: row.teamspace_id,
    workspaceId: row.workspace_id,
    archived: !!row.archived,
    locked: !!row.locked,
    icon,
  };
}

const excluded = (ctx: ToolContext, teamspaceId: string | null): boolean =>
  !!teamspaceId && ctx.ai.settings.permissions.excludedTeamspaceIds.includes(teamspaceId);

/** Inside the run's scope: a scoped page or anything under one, or a scoped teamspace. */
export async function inScope(ctx: ToolContext, page: PageRef): Promise<boolean> {
  const scope = ctx.scope;
  if (!scope) return true;
  if (page.teamspaceId && scope.teamspaceIds.includes(page.teamspaceId)) return true;
  if (!scope.pageIds.length) return false;
  if (scope.pageIds.includes(page.id)) return true;
  const ancestors = await pageAncestors(page.id);
  return ancestors.some((a) => scope.pageIds.includes(a.id));
}

/** Is this search hit (already permission-filtered for the person) allowed for this run? */
export async function hitAllowed(
  ctx: ToolContext,
  hit: { pageId: string; teamspaceId: string | null; path: { id: string }[] },
): Promise<boolean> {
  if (excluded(ctx, hit.teamspaceId)) return false;
  const scope = ctx.scope;
  if (!scope) return true;
  if (hit.teamspaceId && scope.teamspaceIds.includes(hit.teamspaceId)) return true;
  if (scope.pageIds.includes(hit.pageId)) return true;
  return hit.path.some((step) => scope.pageIds.includes(step.id));
}

/**
 * The page, if the person may at least `need` it and the run may touch it. Throws a ToolError
 * the model reads back otherwise.
 */
export async function requirePageAccess(
  ctx: ToolContext,
  pageId: unknown,
  need: PermissionLevel = "view",
  options: { allowArchived?: boolean } = {},
): Promise<{ page: PageRef; level: PermissionLevel }> {
  if (ctx.actor.role === "guest") throw new ToolError("Guests can’t use the agent’s tools.");
  const page = typeof pageId === "string" ? await loadPageRef(pageId.trim()) : null;
  if (!page || page.workspaceId !== ctx.workspaceId) throw new ToolError(NOT_FOUND);
  if (excluded(ctx, page.teamspaceId)) throw new ToolError(NOT_FOUND);
  const level = await resolvePagePermission(ctx.actor.user, page.id);
  if (level === "none") throw new ToolError(NOT_FOUND);
  if (!(await inScope(ctx, page))) throw new ToolError(NOT_FOUND);
  if (page.archived && !options.allowArchived)
    throw new ToolError(`“${page.title}” is in Trash. Restore it before working with it.`);
  if (!atLeast(level, need))
    throw new ToolError(
      need === "edit" || need === "full"
        ? `You can only ${level === "comment" ? "view and comment on" : "view"} “${page.title}”, so it can’t be changed.`
        : need === "comment"
          ? `You can only view “${page.title}”, so it can’t be commented on.`
          : NOT_FOUND,
    );
  if ((need === "edit" || need === "full") && page.locked)
    throw new ToolError(`“${page.title}” is locked. Someone needs to unlock it first.`);
  return { page, level };
}

/**
 * Can this run look inside the page with this id? For content pulled into another page (a
 * synced block shows its source's text) where the source itself was never asked for: the
 * workspace's excluded teamspaces and the run's scope still apply to it.
 */
export async function canReachPage(ctx: ToolContext, pageId: string): Promise<boolean> {
  const page = await loadPageRef(pageId);
  if (!page || page.workspaceId !== ctx.workspaceId) return false;
  if (excluded(ctx, page.teamspaceId)) return false;
  return inScope(ctx, page);
}

export type ParentChoice =
  | { parentType: "page" | "database"; parentId: string; workspaceId: string; label: string }
  | { parentType: "teamspace"; parentId: string; workspaceId: string; label: string }
  | { parentType: "workspace_private"; parentId: null; workspaceId: string; label: string };

/**
 * Where a page may go, checked the same way the pages API checks it, plus AI's limits.
 * `action` only changes the wording of a refusal; a move is refused for the same reasons.
 */
export async function requireParent(
  ctx: ToolContext,
  parent: { type?: unknown; id?: unknown } | undefined,
  action: "create" | "move" = "create",
): Promise<ParentChoice> {
  const noun = action === "move" ? "move pages" : "create pages";
  if (ctx.actor.role === "guest") throw new ToolError(`Guests can’t ${noun}.`);
  const type = typeof parent?.type === "string" ? parent.type : parent?.id ? "page" : "private";
  if (type === "private" || type === "workspace_private") {
    if (ctx.scope)
      throw new ToolError(`This agent can only ${noun} inside the pages it was given.`);
    return {
      parentType: "workspace_private",
      parentId: null,
      workspaceId: ctx.workspaceId,
      label: "Private",
    };
  }
  if (type === "teamspace") {
    const id = typeof parent?.id === "string" ? parent.id : "";
    const row = await first<{ id: string; name: string; workspace_id: string }>(
      "SELECT id, name, workspace_id FROM teamspaces WHERE id = ? AND archived = 0",
      [id],
    );
    if (!row || row.workspace_id !== ctx.workspaceId || excluded(ctx, row.id))
      throw new ToolError("No teamspace with that id exists, or you can’t open it.");
    if (ctx.scope && !ctx.scope.teamspaceIds.includes(row.id))
      throw new ToolError(`This agent can only ${noun} inside the pages it was given.`);
    const level = await resolveTeamspacePermission(ctx.actor.user, row.id);
    if (!atLeast(level, "edit"))
      throw new ToolError(`You can’t add pages to the “${row.name}” teamspace.`);
    return {
      parentType: "teamspace",
      parentId: row.id,
      workspaceId: row.workspace_id,
      label: row.name,
    };
  }
  const { page } = await requirePageAccess(ctx, parent?.id, "edit");
  return {
    parentType: page.kind === "database" ? "database" : "page",
    parentId: page.id,
    workspaceId: ctx.workspaceId,
    label: page.title,
  };
}

/** `/<id>` is how every page is addressed in the app. */
export const pageUrl = (pageId: string): string => `/${pageId}`;

export const iconText = (icon: unknown): string | null => {
  if (!icon) return null;
  if (typeof icon === "string") return icon;
  const value = icon as { type?: string; emoji?: string; value?: string };
  if (value.type === "emoji") return value.emoji ?? value.value ?? null;
  return null;
};
