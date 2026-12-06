import type { SessionUser } from "../../auth/session";
import { first } from "../../db/client";
import { atLeast, resolvePagePermission } from "../../permissions";
import { type AgentPageRef, EASEL_AGENT_KEY, agentPageFor } from "./page";
import { followUpDue, parseAgentPage, storedBlocks } from "./page-memory";

/**
 * What the editor card and the hub need to show an agent's page: where it is, what the person
 * may do with it, and a short preview. The preview is only filled in for someone who can open
 * the page, so the card never shows memory to a person the page itself would refuse.
 */
export type AgentPageDTO = {
  pageId: string;
  title: string;
  /** The person may open the page (view or more). */
  canOpen: boolean;
  canEdit: boolean;
  /** The first lines of Personality, or "" when it is still the scaffold. */
  personality: string;
  /** How many notes Memory holds. */
  notes: number;
  /** The newest note. */
  latest: string | null;
  /** How many follow-ups it is keeping, and how many of those are due. */
  followUps?: { total: number; due: number };
};

const EXCERPT_CHARS = 240;

export async function agentPageSummary(
  user: SessionUser,
  ref: AgentPageRef,
): Promise<AgentPageDTO> {
  const level = await resolvePagePermission(user, ref.pageId);
  const page = await first<{ title: string | null }>("SELECT title FROM pages WHERE id = ?", [
    ref.pageId,
  ]);
  const base = {
    pageId: ref.pageId,
    title: page?.title ?? "",
    canOpen: atLeast(level, "view"),
    canEdit: atLeast(level, "edit"),
  };
  if (!base.canOpen) return { ...base, personality: "", notes: 0, latest: null };
  const sections = parseAgentPage(await storedBlocks(ref.pageId));
  const flat = sections.personality.replace(/\s+/g, " ").trim();
  return {
    ...base,
    personality:
      flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : flat,
    notes: sections.notes.length,
    latest: sections.notes.at(-1)?.text ?? null,
    followUps: {
      total: sections.followUps.length,
      due: sections.followUps.filter((f) => followUpDue(f.text)).length,
    },
  };
}

/** Whose page this is, for the banner on it. `agentId` null is Easel Agent. */
export async function agentOfPage(
  workspaceId: string | null,
  parentId: string | null,
): Promise<{ agentId: string | null; name: string; icon: string | null } | null> {
  if (!workspaceId || !parentId) return null;
  if (parentId === EASEL_AGENT_KEY) return { agentId: null, name: "Easel Agent", icon: null };
  const row = await first<{ name: string; icon: string | null }>(
    "SELECT name, icon FROM ai_agents WHERE id = ? AND workspace_id = ?",
    [parentId, workspaceId],
  );
  return row ? { agentId: parentId, name: row.name, icon: row.icon } : null;
}

/** The summary for an agent in this workspace (made lazily), or null when there is no such agent. */
export async function summaryForAgent(
  user: SessionUser,
  workspaceId: string,
  agentId: string | null,
): Promise<AgentPageDTO | null> {
  const ref = await agentPageFor(workspaceId, agentId);
  return ref ? agentPageSummary(user, ref) : null;
}
