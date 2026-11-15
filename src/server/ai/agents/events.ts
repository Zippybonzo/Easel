import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { localCached, localGet, localSet } from "../../cache/local";
import { all, db, first } from "../../db/client";
import { type AgentTrigger, aiAgents } from "../../db/schema";
import { enqueue } from "../../queue/producer";
import { EVENT_CACHE_KEY } from "./events-cache";

/**
 * Workspace events that start agents: a page or database row created or changed, and a comment
 * that mentions an agent.
 *
 * Cost: every emit point calls in here, so the first thing each does is a lookup of "does any
 * enabled agent listen for events at all", cached in the isolate for a minute (and cleared when
 * an agent is saved). With none listening that is one Map read and nothing else.
 *
 * Bursts: a page being typed in changes many times a minute. The job is queued with a delay and
 * a key that is the same for the whole burst, the isolate remembers it has queued the key (so a
 * burst costs one queue message, not one per change), and the queue job waits for the page to
 * go quiet before it runs.
 *
 * Loops: an agent's own writes must not wake it, or another agent, again. The job checks the
 * `ai_actions` log for recent agent writes to the same page or row, and skips events that
 * happened before the agent's last run finished. See `jobs.ts`.
 */

export type AgentEventType = Extract<
  AgentTrigger["type"],
  "page_created" | "page_updated" | "row_created" | "row_updated" | "comment_mention"
>;

export type AgentEvent = {
  type: AgentEventType;
  workspaceId: string;
  pageId: string;
  databaseId?: string | null;
  teamspaceId?: string | null;
  commentId?: string | null;
  actorId: string | null;
  /** Comment mentions: the agents named. */
  agentIds?: string[];
  occurredAt?: string;
};

/** What the queue job carries about the event. No page text: the agent reads that itself. */
export type AgentEventData = {
  type: AgentEventType;
  pageId: string;
  databaseId?: string | null;
  commentId?: string | null;
  actorId: string | null;
  occurredAt: string;
};

type Listener = { id: string; name: string; createdBy: string; triggers: AgentTrigger[] };
const EVENT_TYPES = new Set<string>([
  "page_created",
  "page_updated",
  "row_created",
  "row_updated",
  "comment_mention",
]);

/** workspace id → the enabled agents there that listen for at least one event. */
function listeners(): Promise<Map<string, Listener[]>> {
  return localCached(EVENT_CACHE_KEY, 60_000, async () => {
    const rows = await db()
      .select({
        id: aiAgents.id,
        name: aiAgents.name,
        workspaceId: aiAgents.workspaceId,
        createdBy: aiAgents.createdBy,
        triggers: aiAgents.triggersJson,
      })
      .from(aiAgents)
      .where(and(eq(aiAgents.enabled, 1), eq(aiAgents.archived, 0)));
    const out = new Map<string, Listener[]>();
    for (const r of rows) {
      const triggers = (r.triggers ?? []).filter((t) => EVENT_TYPES.has(t.type));
      if (!triggers.length) continue;
      const list = out.get(r.workspaceId) ?? [];
      list.push({ id: r.id, name: r.name, createdBy: r.createdBy, triggers });
      out.set(r.workspaceId, list);
    }
    return out;
  });
}

/** True when any workspace has an agent listening. The emit points ask this before anything else. */
export async function anyAgentListening(): Promise<boolean> {
  return (await listeners()).size > 0;
}

const DELAY_SECONDS: Record<AgentEventType, number> = {
  page_created: 20,
  row_created: 10,
  page_updated: 90,
  row_updated: 60,
  comment_mention: 0,
};
/** Updates wait for this long without a change before the agent runs. */
export const SETTLE_MS: Partial<Record<AgentEventType, number>> = {
  page_updated: 60_000,
  row_updated: 30_000,
};

async function insideParent(pageId: string, parentPageId: string): Promise<boolean> {
  const row = await first<{ n: number }>(
    `WITH RECURSIVE anc(id, depth) AS (
       SELECT parent_id, 0 FROM pages WHERE id = ? AND parent_type = 'page'
       UNION ALL
       SELECT p.parent_id, anc.depth + 1 FROM pages p JOIN anc ON p.id = anc.id
        WHERE p.parent_type = 'page' AND anc.depth < 12
     ) SELECT COUNT(*) AS n FROM anc WHERE id = ?`,
    [pageId, parentPageId],
  );
  return (row?.n ?? 0) > 0;
}

async function matches(trigger: AgentTrigger, event: AgentEvent): Promise<boolean> {
  if (trigger.type !== event.type) return false;
  if (trigger.type === "page_created" || trigger.type === "page_updated") {
    if (trigger.teamspaceId && trigger.teamspaceId !== event.teamspaceId) return false;
    if (trigger.parentPageId && !(await insideParent(event.pageId, trigger.parentPageId)))
      return false;
    return true;
  }
  if (trigger.type === "row_created" || trigger.type === "row_updated")
    return trigger.databaseId === event.databaseId;
  return true;
}

/** Queues a run for every agent that listens for this event. Returns how many were queued. */
export async function emitAgentEvent(event: AgentEvent): Promise<number> {
  const map = await listeners();
  const here = map.get(event.workspaceId);
  if (!here?.length) return 0;
  const occurredAt = event.occurredAt ?? nowIso();
  let queued = 0;
  for (const agent of here) {
    if (event.type === "comment_mention" && !event.agentIds?.includes(agent.id)) continue;
    let trigger: AgentTrigger | undefined;
    for (const t of agent.triggers) if (await matches(t, event)) trigger = t;
    if (!trigger) continue;
    const runKey =
      event.type === "comment_mention"
        ? `mention:${agent.id}:${event.commentId ?? newId()}`
        : `event:${agent.id}:${event.type}:${event.pageId}`;
    const delay = DELAY_SECONDS[event.type];
    // One queue message per burst: the same key inside the delay window is already on its way.
    const seen = `agent-evt:${runKey}`;
    if (delay && localGet(seen)) continue;
    if (delay) localSet(seen, 1, delay * 1000);
    await enqueue(
      {
        type: "agent_run",
        agentId: agent.id,
        workspaceId: event.workspaceId,
        source: event.type === "comment_mention" ? "mention" : "event",
        triggerId: trigger.id,
        runKey:
          event.type === "comment_mention"
            ? runKey
            : `${runKey}:${Math.floor(Date.now() / (delay * 1000 || 1))}`,
        event: {
          type: event.type,
          pageId: event.pageId,
          databaseId: event.databaseId ?? null,
          commentId: event.commentId ?? null,
          actorId: event.actorId,
          occurredAt,
        },
        userId: event.type === "comment_mention" ? event.actorId : undefined,
      },
      delay || undefined,
    );
    queued++;
  }
  return queued;
}

type PageFacts = {
  id: string;
  workspace_id: string | null;
  database_id: string | null;
  teamspace_id: string | null;
  kind: string;
};

const pageFacts = (pageId: string) =>
  first<PageFacts>(
    "SELECT id, workspace_id, database_id, teamspace_id, kind FROM pages WHERE id = ?",
    [pageId],
  );

/** From `recordActivity`: a page was created, or a comment was written. */
export async function agentEventFromActivity(input: {
  kind: string;
  actorId: string | null;
  pageId?: string | null;
  payload?: Record<string, unknown>;
}): Promise<void> {
  try {
    if (!input.pageId) return;
    if (input.kind !== "page.created" && input.kind !== "comment.created") return;
    if (!(await anyAgentListening())) return;
    const page = await pageFacts(input.pageId);
    if (!page?.workspace_id) return;
    if (input.kind === "page.created") {
      // Rows have their own trigger (row_created), fired where rows are made.
      if (page.database_id) return;
      await emitAgentEvent({
        type: "page_created",
        workspaceId: page.workspace_id,
        pageId: page.id,
        teamspaceId: page.teamspace_id,
        actorId: input.actorId,
      });
      return;
    }
    const here = (await listeners()).get(page.workspace_id);
    if (!here?.some((a) => a.triggers.some((t) => t.type === "comment_mention"))) return;
    const agentIds = await mentionedAgents(page.workspace_id, here, input.payload);
    if (!agentIds.length) return;
    await emitAgentEvent({
      type: "comment_mention",
      workspaceId: page.workspace_id,
      pageId: page.id,
      commentId: typeof input.payload?.commentId === "string" ? input.payload.commentId : null,
      actorId: input.actorId,
      agentIds,
    });
  } catch (error) {
    console.error("agent event failed", error);
  }
}

/** Which listening agents a comment names: an agent mention, or its name written after an @. */
async function mentionedAgents(
  workspaceId: string,
  here: Listener[],
  payload: Record<string, unknown> | undefined,
): Promise<string[]> {
  const commentId = typeof payload?.commentId === "string" ? payload.commentId : null;
  if (!commentId) return [];
  const row = await first<{ body_json: string | null }>(
    "SELECT body_json FROM comments WHERE id = ?",
    [commentId],
  );
  if (!row?.body_json) return [];
  let body: unknown;
  try {
    body = JSON.parse(row.body_json);
  } catch {
    return [];
  }
  const ids = new Set<string>();
  const text: string[] = [];
  const walk = (n: any) => {
    if (!n) return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "mention" && n.props?.kind === "agent" && n.props?.id) ids.add(n.props.id);
    if (typeof n.text === "string") text.push(n.text);
    if (n.content) walk(n.content);
  };
  walk(body);
  const plain = text.join("").toLowerCase();
  for (const a of here)
    if (
      a.triggers.some((t) => t.type === "comment_mention") &&
      plain.includes(`@${a.name.toLowerCase()}`)
    )
      ids.add(a.id);
  void workspaceId;
  return [...ids].filter((id) => here.some((a) => a.id === id));
}

/** From the row emit point (`emitAutomationEvent`). */
export async function agentEventFromRow(input: {
  databaseId: string;
  pageId: string;
  event: "page_added" | "property_edited";
  actorId: string | null;
}): Promise<void> {
  try {
    if (!(await anyAgentListening())) return;
    const page = await pageFacts(input.pageId);
    if (!page?.workspace_id) return;
    await emitAgentEvent({
      type: input.event === "page_added" ? "row_created" : "row_updated",
      workspaceId: page.workspace_id,
      pageId: page.id,
      databaseId: input.databaseId,
      teamspaceId: page.teamspace_id,
      actorId: input.actorId,
    });
  } catch (error) {
    console.error("agent event failed", error);
  }
}

/** From the `index_page` job: the page's text changed and has been saved. */
export async function agentEventFromPageText(pageId: string): Promise<void> {
  try {
    if (!(await anyAgentListening())) return;
    const page = await pageFacts(pageId);
    if (!page?.workspace_id || page.database_id) return;
    await emitAgentEvent({
      type: "page_updated",
      workspaceId: page.workspace_id,
      pageId: page.id,
      teamspaceId: page.teamspace_id,
      actorId: null,
    });
  } catch (error) {
    console.error("agent event failed", error);
  }
}

/** Whether a custom agent wrote to this page or row recently (its own writes must not wake agents). */
export async function agentWroteRecently(
  workspaceId: string,
  targetId: string,
  sinceMs = 15 * 60_000,
): Promise<boolean> {
  const since = new Date(Date.now() - sinceMs).toISOString();
  const rows = await all<{ n: number }>(
    "SELECT 1 AS n FROM ai_actions WHERE workspace_id = ? AND created_at >= ? AND target_id = ? AND agent_id IS NOT NULL LIMIT 1",
    [workspaceId, since, targetId],
  );
  return rows.length > 0;
}
