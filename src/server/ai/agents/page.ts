import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { db, first } from "../../db/client";
import { archivePage } from "../../db/queries/pages";
import { removeShare, setShare } from "../../db/queries/shares";
import { aiAgents, pageDocuments, pageShares, pages } from "../../db/schema";
import { bumpPermissionVersion } from "../../permissions/resolve";
import { enqueue } from "../../queue/producer";

/**
 * An agent's own page: where its personality and memory live.
 *
 * It is a real page (blocks, live editing, history, comments, the share dialog) that belongs to
 * the agent rather than to a person: `parent_type = 'agent'`, `parent_id` the custom agent's id
 * (or `easel` for Easel Agent, one per workspace), no teamspace, no creator. Who may open it is
 * the ordinary share model, set up when the page is made:
 *
 *   - a custom agent's creator: `full` (a user share);
 *   - a workspace-visible custom agent: everyone in the workspace, `view`;
 *   - a private custom agent: nobody else (owners and admins still open it by role, as they
 *     open any page that isn't someone's Private page);
 *   - Easel Agent: everyone in the workspace, `view` (owners and admins edit it by role).
 *
 * The page is made lazily, the first time it is needed. Its id is derived from the workspace
 * and the agent, so "the first time" can happen twice at once and still produce one page: the
 * second insert meets the first one's row and does nothing.
 *
 * It never shows in the sidebar, can't be moved, duplicated, made a template or put in Trash on
 * its own (`src/server/db/queries/pages.ts` refuses), and is archived and restored with its
 * agent (`setAgentPageArchived`). Its title, `<Agent> · personality and memory`, is also its
 * breadcrumb everywhere a page's name is shown.
 */

/** `parent_id` of Easel Agent's page. */
export const EASEL_AGENT_KEY = "easel";

export const PERSONALITY_HEADING = "Personality";
export const MEMORY_HEADING = "Memory";
export const FOLLOW_UPS_HEADING = "Follow-ups";

/** The scaffold's own lines. The prompt leaves them out, so an untouched page costs nothing. */
export const PERSONALITY_PLACEHOLDER =
  "Describe the tone, voice and any quirks. This section is read before every run.";
export const MEMORY_PLACEHOLDER =
  "Notes the agent chooses to keep appear here as dated bullets. You can add or remove them too.";
export const FOLLOW_UPS_PLACEHOLDER =
  "Topics the agent means to come back to, like a teammate checking in, with the day to raise them. You can add or remove them too.";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * The page id for an agent in a workspace: a SHA-256 of both, written as a 26-character id so
 * it looks like any other page id. Stable, so the page can be found (and made) without a lookup
 * table, and two first uses race to the same primary key.
 */
export async function agentPageId(workspaceId: string, key: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`easel:agent-page:${workspaceId}:${key}`),
    ),
  );
  let n = BigInt(0);
  for (let i = 0; i < 16; i++) n = (n << BigInt(8)) | BigInt(digest[i]!);
  let out = "";
  for (let i = 0; i < 26; i++) {
    out = CROCKFORD[Number(n & BigInt(31))] + out;
    n >>= BigInt(5);
  }
  return out;
}

export const agentPageTitle = (name: string): string =>
  `${name.trim() || "Agent"} · personality and memory`;

/** Who a page is for, as much as it needs to be made and kept in step. */
export type AgentPageOwner = {
  workspaceId: string;
  /** A custom agent's id, or `easel`. */
  key: string;
  name: string;
  description?: string;
  icon?: string | null;
  visibility: "workspace" | "private";
  /** A custom agent's creator, who gets `full`. Null for Easel Agent. */
  createdBy: string | null;
};

const textBlock = (type: string, text: string, props: Record<string, unknown> = {}) => ({
  id: newId(),
  type,
  props,
  content: text ? [{ type: "text", text, styles: {} }] : [],
  children: [] as unknown[],
});

/** The headings every agent page starts with, each with a line inviting people to fill it in. */
export function agentPageScaffold(description?: string): ReturnType<typeof textBlock>[] {
  const about = (description ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return [
    textBlock("heading", PERSONALITY_HEADING, { level: 2 }),
    ...(about ? [textBlock("paragraph", about)] : []),
    textBlock("paragraph", PERSONALITY_PLACEHOLDER),
    textBlock("heading", MEMORY_HEADING, { level: 2 }),
    textBlock("paragraph", MEMORY_PLACEHOLDER),
    textBlock("heading", FOLLOW_UPS_HEADING, { level: 2 }),
    textBlock("paragraph", FOLLOW_UPS_PLACEHOLDER),
  ];
}

/** An emoji icon for the page when the agent has one (a doodle avatar has no page-icon form). */
const pageIconFor = (icon: string | null | undefined) =>
  icon && !icon.startsWith("art:") && !/^[\w\s:-]+$/.test(icon)
    ? { type: "emoji" as const, emoji: icon.slice(0, 16) }
    : null;

/**
 * The agent's page, made if it isn't there yet. Safe to call at the same moment from anywhere:
 * the page, its body and its shares go in as one batch whose inserts do nothing if the rows
 * already exist, and a page that does exist is never touched (so a share someone removed in the
 * share dialog stays removed).
 */
export async function ensureAgentPage(owner: AgentPageOwner): Promise<string> {
  const id = await agentPageId(owner.workspaceId, owner.key);
  const existing = await first<{ id: string }>("SELECT id FROM pages WHERE id = ?", [id]);
  if (existing) return id;
  const now = nowIso();
  const blocks = agentPageScaffold(owner.description);
  const shares: (typeof pageShares.$inferInsert)[] = [];
  const share = (
    subjectType: "user" | "everyone",
    subjectId: string,
    role: "full" | "view",
  ): typeof pageShares.$inferInsert => ({
    pageId: id,
    subjectType,
    subjectId,
    role,
    inherited: 0,
    sourcePageId: id,
    createdAt: now,
    updatedAt: now,
  });
  if (owner.createdBy) shares.push(share("user", owner.createdBy, "full"));
  if (owner.key === EASEL_AGENT_KEY || owner.visibility === "workspace")
    shares.push(share("everyone", "", "view"));

  await db().batch([
    db()
      .insert(pages)
      .values({
        id,
        kind: "page",
        parentType: "agent",
        parentId: owner.key,
        databaseId: null,
        teamspaceId: null,
        workspaceId: owner.workspaceId,
        title: agentPageTitle(owner.name),
        iconJson: pageIconFor(owner.icon),
        sortIndex: 0,
        // Not a person's page: nobody made it, so nobody is its private owner or its "creator".
        createdBy: null,
        lastEditedBy: null,
        lastEditedAt: now,
        archived: 0,
        propertiesCacheJson: {},
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing(),
    db()
      .insert(pageDocuments)
      .values({
        pageId: id,
        snapshotJson: blocks,
        plainText: blocks.map((b) => b.content.map((c) => c.text).join("")).join("\n"),
        snapshotVersion: "0",
        updatedAt: now,
      })
      .onConflictDoNothing(),
    ...shares.map((row) => db().insert(pageShares).values(row).onConflictDoNothing()),
  ] as [any, ...any[]]);
  await bumpPermissionVersion();
  await enqueue({ type: "index_page", pageId: id });
  return id;
}

type AgentRow = typeof aiAgents.$inferSelect;

export const ownerOfAgent = (row: AgentRow): AgentPageOwner => ({
  workspaceId: row.workspaceId,
  key: row.id,
  name: row.name,
  description: row.description,
  icon: row.icon,
  visibility: row.visibility,
  createdBy: row.createdBy,
});

export const easelOwner = (workspaceId: string): AgentPageOwner => ({
  workspaceId,
  key: EASEL_AGENT_KEY,
  name: "Easel Agent",
  visibility: "workspace",
  createdBy: null,
});

export type AgentPageRef = { pageId: string; owner: AgentPageOwner; archived: boolean };

/**
 * The page a run of this agent belongs with, made if need be. `agentId` null is Easel Agent.
 * Null when the agent can't be found in this workspace (a draft that was never saved).
 */
export async function agentPageFor(
  workspaceId: string,
  agentId: string | null,
): Promise<AgentPageRef | null> {
  if (!agentId) {
    const owner = easelOwner(workspaceId);
    return { pageId: await ensureAgentPage(owner), owner, archived: false };
  }
  const row = await db().query.aiAgents.findFirst({
    where: and(eq(aiAgents.id, agentId), eq(aiAgents.workspaceId, workspaceId)),
  });
  if (!row) return null;
  const owner = ownerOfAgent(row);
  return { pageId: await ensureAgentPage(owner), owner, archived: !!row.archived };
}

/**
 * Brings the page in step after an agent was saved: its title and icon follow the name and
 * emoji (unless someone has retitled the page themselves), and its "everyone" share follows the
 * agent's visibility. Does nothing for an agent that has no page yet; it gets the right one when
 * it is made.
 */
export async function syncAgentPage(
  before: AgentRow,
  after: AgentRow,
  actorId: string,
): Promise<void> {
  const id = await agentPageId(after.workspaceId, after.id);
  const page = await first<{ title: string | null }>("SELECT title FROM pages WHERE id = ?", [id]);
  if (!page) return;
  const set: Partial<typeof pages.$inferInsert> = {};
  if (before.name !== after.name && page.title === agentPageTitle(before.name))
    set.title = agentPageTitle(after.name);
  if (before.icon !== after.icon) set.iconJson = pageIconFor(after.icon);
  if (Object.keys(set).length) {
    await db()
      .update(pages)
      .set({ ...set, updatedAt: nowIso() })
      .where(eq(pages.id, id));
    await enqueue({ type: "index_page", pageId: id });
  }
  if (before.visibility !== after.visibility) {
    if (after.visibility === "workspace")
      await setShare(id, "everyone", "", "view", actorId, { notify: false });
    else await removeShare(id, "everyone", "");
  }
}

/** Puts the agent's page in or out of Trash with the agent. A page that was never made is left alone. */
export async function setAgentPageArchived(
  workspaceId: string,
  agentId: string,
  archived: boolean,
  actorId: string,
): Promise<void> {
  const id = await agentPageId(workspaceId, agentId);
  const page = await first<{ archived: number }>(
    "SELECT archived FROM pages WHERE id = ? AND parent_type = 'agent'",
    [id],
  );
  if (!page || !!page.archived === archived) return;
  await archivePage(id, actorId, archived, { withAgent: true, quiet: true });
}
