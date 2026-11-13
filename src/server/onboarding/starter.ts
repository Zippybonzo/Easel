import { newId } from "@/lib/ids";
import {
  type StarterRecord,
  isPrefsKey,
  normalizeOnboarding,
  starterCheckNeeded,
  starterEligible,
} from "@/lib/onboarding";
import { nowIso } from "@/lib/time";
import { gettingStarted } from "@/templates/getting-started";
import type { SessionUser } from "../auth/session";
import { first, raw } from "../db/client";
import { createPage } from "../db/queries/pages";
import { readUserPrefs } from "../db/queries/user-prefs";
import type { WorkspaceContext } from "../tenancy/context";

/**
 * Every new member of a workspace gets a private "Getting started" page the first time the
 * workspace shell loads for them, whichever way they joined. `onboarding.starter[workspaceId]`
 * in the user's prefs records the decision, so the eligibility queries run at most once per
 * member per workspace and every later load costs one primary-key read.
 */

const starterPath = (workspaceId: string) => `$.onboarding.starter."${workspaceId}"`;

/**
 * Writes this workspace's starter record unless one is already there, in one statement, so two
 * tabs loading at once cannot both win. Only touches its own JSON path; other prefs are kept.
 */
async function claimStarter(
  userId: string,
  workspaceId: string,
  record: StarterRecord,
): Promise<boolean> {
  const path = starterPath(workspaceId);
  const result = await raw()
    .prepare(
      `UPDATE users SET prefs_json = json_set(COALESCE(prefs_json, '{}'), ?, json(?))
       WHERE id = ?
         AND json_type(COALESCE(prefs_json, '{}'), ?) IS NULL
         AND COALESCE(json_type(prefs_json, '$.onboarding'), 'object') = 'object'
         AND COALESCE(json_type(prefs_json, '$.onboarding.starter'), 'object') = 'object'`,
    )
    .bind(path, JSON.stringify(record), userId, path)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

async function setStarter(userId: string, workspaceId: string, record: StarterRecord) {
  await raw()
    .prepare(
      "UPDATE users SET prefs_json = json_set(COALESCE(prefs_json, '{}'), ?, json(?)) WHERE id = ?",
    )
    .bind(starterPath(workspaceId), JSON.stringify(record), userId)
    .run();
}

/** Turns the checklist on, once: a member joining a second workspace keeps their progress. */
async function markStarted(userId: string, at: string) {
  await raw()
    .prepare(
      `UPDATE users SET prefs_json = json_set(COALESCE(prefs_json, '{}'), '$.onboarding.startedAt', ?)
       WHERE id = ? AND json_type(COALESCE(prefs_json, '{}'), '$.onboarding.startedAt') IS NULL`,
    )
    .bind(at, userId)
    .run();
}

/**
 * Whether this person has opened or created a page in the workspace. Visits are checked first
 * because they are cheaper; once one is found the second question no longer matters.
 */
async function workspaceHistory(userId: string, workspaceId: string) {
  const visited = await first(
    `SELECT 1 AS hit FROM page_visits v JOIN pages p ON p.id = v.page_id
     WHERE v.user_id = ? AND p.workspace_id = ? LIMIT 1`,
    [userId, workspaceId],
  );
  if (visited) return { hasVisits: true, hasCreatedPages: false };
  const created = await first(
    "SELECT 1 AS hit FROM pages WHERE workspace_id = ? AND created_by = ? LIMIT 1",
    [workspaceId, userId],
  );
  return { hasVisits: false, hasCreatedPages: !!created };
}

/**
 * The starter page, its board and rows were made by Easel, not by the member: they get no last
 * editor (so they stay out of teammates' "Edited by teammates" on Home) and the build leaves no
 * entries in the Updates feed or the rows' history. The member's first real edit sets
 * `last_edited_by` as usual.
 */
async function markGenerated(pageId: string, userId: string, since: string) {
  const tree = `WITH RECURSIVE tree(id) AS (
    SELECT ? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id)`;
  const d = raw();
  await d.batch([
    d
      .prepare(`${tree} UPDATE pages SET last_edited_by = NULL WHERE id IN (SELECT id FROM tree)`)
      .bind(pageId),
    d
      .prepare(
        `${tree} DELETE FROM activity WHERE actor_id = ? AND created_at >= ?
           AND (page_id IN (SELECT id FROM tree) OR database_id IN (SELECT id FROM tree))`,
      )
      .bind(pageId, userId, since),
    d
      .prepare(
        `${tree} DELETE FROM property_history WHERE actor_id = ? AND created_at >= ?
           AND page_id IN (SELECT id FROM tree)`,
      )
      .bind(pageId, userId, since),
  ]);
}

const createStarterPage = (user: SessionUser, workspaceId: string, pageId: string) =>
  createPage({
    id: pageId,
    parentType: "workspace_private",
    parentId: null,
    workspaceId,
    title: gettingStarted.title,
    icon: { type: "emoji", emoji: gettingStarted.emoji },
    cover: gettingStarted.settings?.cover
      ? { type: "gradient", id: gettingStarted.settings.cover }
      : null,
    actorId: user.id,
  });

/**
 * Creates the member's starter page if they are new to this workspace. Returns the id of a page
 * created by this call, or null. Never throws: onboarding must not break the shell.
 */
export async function ensureStarterPage(ctx: WorkspaceContext): Promise<string | null> {
  const { user, workspace } = ctx;
  try {
    if (!isPrefsKey(workspace.id)) return null;
    const prefs = normalizeOnboarding((await readUserPrefs(user.id)).onboarding);
    const needed = starterCheckNeeded({
      flag: prefs.starter[workspace.id],
      role: ctx.role,
      inspecting: !!user.inspect || !!user.tokenWorkspaceId,
    });
    if (!needed) return null;

    const createdAt = nowIso();
    if (!starterEligible(await workspaceHistory(user.id, workspace.id))) {
      await claimStarter(user.id, workspace.id, { pageId: null, createdAt });
      return null;
    }
    const pageId = newId();
    if (!(await claimStarter(user.id, workspace.id, { pageId, createdAt }))) return null;

    let page: Awaited<ReturnType<typeof createStarterPage>>;
    try {
      page = await createStarterPage(user, workspace.id, pageId);
    } catch (error) {
      // No page was made (a page quota, say): record that, rather than pointing at nothing.
      await setStarter(user.id, workspace.id, { pageId: null, createdAt }).catch(() => {});
      throw error;
    }
    await markStarted(user.id, createdAt);
    try {
      // Loaded only on the one request that builds a page, so the shell's hot path stays small.
      const { applyTemplate, seedDocument } = await import("../templates/apply");
      await applyTemplate(user, page, gettingStarted, seedDocument);
    } catch (error) {
      console.error("starter page content failed", { pageId, error });
    }
    await markGenerated(pageId, user.id, createdAt).catch((error) =>
      console.error("starter page cleanup failed", { pageId, error }),
    );
    return pageId;
  } catch (error) {
    console.error("starter page failed", error);
    return null;
  }
}

export type StarterPageCard = {
  id: string;
  title: string;
  icon_json: string | null;
  cover_json: string | null;
};

/** The member's starter page in this workspace, while it exists and is out of the trash. */
export async function starterPageCard(
  userId: string,
  workspaceId: string,
): Promise<StarterPageCard | null> {
  if (!isPrefsKey(workspaceId)) return null;
  return first<StarterPageCard>(
    `SELECT p.id, p.title, p.icon_json, p.cover_json
     FROM users u JOIN pages p ON p.id = json_extract(u.prefs_json, ?)
     WHERE u.id = ? AND p.workspace_id = ? AND p.created_by = ? AND p.archived = 0`,
    [`${starterPath(workspaceId)}.pageId`, userId, workspaceId, userId],
  ).catch(() => null);
}
