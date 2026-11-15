import type { SessionUser } from "../../auth/session";
import { filterVisiblePageIds, visibleTeamspaceIds } from "../../permissions/resolve";
import type { WorkspaceRole } from "../schema";
import { workspaceActivity } from "./activity";

export type UpdateEntry = {
  id: string;
  kind: string;
  actor_id: string | null;
  page_id: string | null;
  teamspace_id: string | null;
  created_at: string;
  name: string | null;
  avatar_url: string | null;
  page_title: string | null;
  page_first_line: string | null;
  page_icon: string | null;
  page_kind: string | null;
};

const SCAN_LIMIT = 2000;

/**
 * The workspace's activity as this person may see it, newest first. Entries about pages they
 * can't open (often someone's private pages) are read past rather than counted, so a page of
 * updates is full; `nextBefore` continues from where this one stopped.
 */
export async function visibleUpdates(
  ctx: {
    user: SessionUser;
    workspace: { id: string; settingsJson: { adminsSeePrivateTeamspaces?: boolean } | null };
    role: WorkspaceRole;
  },
  options: { limit?: number; before?: string | null } = {},
): Promise<{ entries: UpdateEntry[]; nextBefore: string | null }> {
  const limit = options.limit ?? 100;
  const teamspaces = new Set(await visibleTeamspaceIds(ctx));
  const entries: UpdateEntry[] = [];
  // The cursor is "<time>|<id>": the last entry read, so same-instant entries aren't skipped.
  const [startTime, startId] = (options.before ?? "").split("|");
  let cursor: string | null = startTime || null;
  let cursorId: string | null = startId || null;
  let scanned = 0;
  let batch = limit;
  let exhausted = false;
  while (entries.length < limit && scanned < SCAN_LIMIT) {
    const rows = await workspaceActivity(ctx.workspace.id, batch, cursor, cursorId);
    scanned += rows.length;
    const visible = await filterVisiblePageIds(ctx.user, [
      ...new Set(rows.map((a: any) => a.page_id).filter(Boolean)),
    ]);
    let consumed = 0;
    for (const a of rows) {
      consumed++;
      cursor = a.created_at;
      cursorId = a.id;
      const canSee = a.page_id
        ? visible.has(a.page_id)
        : a.teamspace_id
          ? teamspaces.has(a.teamspace_id)
          : ctx.role !== "guest";
      if (!canSee) continue;
      entries.push({
        id: a.id,
        kind: a.kind,
        actor_id: a.actor_id,
        page_id: a.page_id,
        teamspace_id: a.teamspace_id,
        created_at: a.created_at,
        name: a.global_name || a.username || null,
        avatar_url: a.avatar_url,
        page_title: a.page_title,
        page_first_line: a.page_first_line ?? null,
        page_icon: a.page_icon,
        page_kind: a.page_kind ?? null,
      });
      if (entries.length === limit) break;
    }
    // A short batch read to its end means there is nothing older.
    if (rows.length < batch && consumed === rows.length) {
      exhausted = true;
      break;
    }
    batch = Math.min(batch * 2, 500);
  }
  return {
    entries,
    nextBefore: exhausted || !cursor ? null : cursorId ? `${cursor}|${cursorId}` : cursor,
  };
}
