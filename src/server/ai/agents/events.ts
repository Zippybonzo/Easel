import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { localCached, localGet, localSet } from "../../cache/local";
import { all, db, first } from "../../db/client";
import { type AgentTrigger, aiAgents } from "../../db/schema";
import { enqueue } from "../../queue/producer";
import { EVENT_CACHE_KEY } from "./events-cache";

/**
 * Workspace events that start agents: a page or database row created or changed. (An @mention in
 * a comment is not an event any more: any agent can be mentioned, with no trigger. See
 * `mentions.ts`.)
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
 * Watches ("soon"): a watch trigger listens to the same events, but one queue message covers
 * every edit to everything it watches: the agent is looked at once the edits have been quiet for
 * a few minutes, and the look gathers what changed since the last one (see `watch.ts`). Hourly
 * and daily watches do not listen at all: they ride the cron.
 *
 * Loops: an agent's own writes must not wake it, or another agent, again. The job checks the
 * `ai_actions` log for recent agent writes to the same page or row, and skips events that
 * happened before the agent's last run finished. See `jobs.ts`.
 */

export type AgentEventType = Extract<
  AgentTrigger["type"],
  "page_created" | "page_updated" | "row_created" | "row_updated"
>;

export type AgentEvent = {
  /** "page_trashed" wakes only watches: no trigger of its own asks for it. */
  type: AgentEventType | "page_trashed";
  workspaceId: string;
  pageId: string;
  databaseId?: string | null;
  teamspaceId?: string | null;
  actorId: string | null;
  occurredAt?: string;
};

/** What the queue job carries about the event. No page text: the agent reads that itself. */
export type AgentEventData = {
  /** Or "comment_mention", for a run started by an @mention in a comment (see `mentions.ts`). */
  type: AgentEventType | "comment_mention";
  pageId: string;
  databaseId?: string | null;
  commentId?: string | null;
  actorId: string | null;
  occurredAt: string;
};

type Listener = { id: string; name: string; createdBy: string; triggers: AgentTrigger[] };
const EVENT_TYPES = new Set<string>(["page_created", "page_updated", "row_created", "row_updated"]);
const listensForEvents = (t: AgentTrigger) =>
  EVENT_TYPES.has(t.type) || (t.type === "watch" && t.cadence === "soon");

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
      const triggers = (r.triggers ?? []).filter(listensForEvents);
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

/** A watch looks once its pages have been quiet this long. */
export const WATCH_QUIET_MS = 3 * 60_000;

const DELAY_SECONDS: Record<AgentEventType, number> = {
  page_created: 20,
  row_created: 10,
  page_updated: 90,
  row_updated: 60,
};
/** Updates wait for this long without a change before the agent runs. */
export const SETTLE_MS: Partial<Record<AgentEventType, number>> = {
  page_updated: 60_000,
  row_updated: 30_000,
};

/** Whether the page is one of `rootIds` or sits anywhere under one (through pages and databases). */
async function underAny(pageId: string, rootIds: string[]): Promise<boolean> {
  if (!rootIds.length) return false;
  if (rootIds.includes(pageId)) return true;
  const row = await first<{ n: number }>(
    `WITH RECURSIVE anc(id, depth) AS (
       SELECT parent_id, 0 FROM pages WHERE id = ? AND parent_type IN ('page', 'database')
       UNION ALL
       SELECT p.parent_id, anc.depth + 1 FROM pages p JOIN anc ON p.id = anc.id
        WHERE p.parent_type IN ('page', 'database') AND anc.depth < 12
     ) SELECT COUNT(*) AS n FROM anc WHERE id IN (${rootIds.map(() => "?").join(",")})`,
    [pageId, ...rootIds],
  );
  return (row?.n ?? 0) > 0;
}

type WatchTrigger = Extract<AgentTrigger, { type: "watch" }>;

/** Is this change on something the watch looks at? */
async function watches(trigger: WatchTrigger, event: AgentEvent): Promise<boolean> {
  const { targets } = trigger;
  if (event.teamspaceId && targets.teamspaceIds.includes(event.teamspaceId)) return true;
  if (event.databaseId && targets.databaseIds.includes(event.databaseId)) return true;
  if (targets.databaseIds.includes(event.pageId)) return true;
  return underAny(event.pageId, [...targets.pageIds, ...targets.databaseIds]);
}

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
    for (const t of agent.triggers) {
      if (t.type !== "watch" || t.cadence !== "soon" || !(await watches(t, event))) continue;
      // One message for the whole burst, on everything this watch looks at: later edits inside
      // the window are already covered, and the look itself waits for quiet.
      const delay = WATCH_QUIET_MS / 1000;
      const seen = `agent-evt:watch:${agent.id}:${t.id}`;
      if (localGet(seen)) continue;
      localSet(seen, 1, delay * 1000);
      await enqueue(
        {
          type: "agent_run",
          agentId: agent.id,
          workspaceId: event.workspaceId,
          source: "watch",
          triggerId: t.id,
          runKey: `watch:${agent.id}:${t.id}:${Math.floor(Date.now() / (delay * 1000))}`,
        },
        delay,
      );
      queued++;
    }
    if (event.type === "page_trashed") continue;
    let trigger: AgentTrigger | undefined;
    for (const t of agent.triggers) if (await matches(t, event)) trigger = t;
    if (!trigger) continue;
    const runKey = `event:${agent.id}:${event.type}:${event.pageId}`;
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
        source: "event",
        triggerId: trigger.id,
        runKey: `${runKey}:${Math.floor(Date.now() / (delay * 1000 || 1))}`,
        event: {
          type: event.type as AgentEventType,
          pageId: event.pageId,
          databaseId: event.databaseId ?? null,
          actorId: event.actorId,
          occurredAt,
        },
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

/** From `recordActivity`: a page was created. */
export async function agentEventFromActivity(input: {
  kind: string;
  actorId: string | null;
  pageId?: string | null;
  payload?: Record<string, unknown>;
}): Promise<void> {
  try {
    if (!input.pageId || (input.kind !== "page.created" && input.kind !== "page.archived")) return;
    if (!(await anyAgentListening())) return;
    const page = await pageFacts(input.pageId);
    if (!page?.workspace_id) return;
    // Moving something to Trash wakes only the watches that look at it.
    if (input.kind === "page.archived") {
      await emitAgentEvent({
        type: "page_trashed",
        workspaceId: page.workspace_id,
        pageId: page.id,
        databaseId: page.database_id,
        teamspaceId: page.teamspace_id,
        actorId: input.actorId,
      });
      return;
    }
    // Rows have their own trigger (row_created), fired where rows are made.
    if (page.database_id) return;
    await emitAgentEvent({
      type: "page_created",
      workspaceId: page.workspace_id,
      pageId: page.id,
      teamspaceId: page.teamspace_id,
      actorId: input.actorId,
    });
  } catch (error) {
    console.error("agent event failed", error);
  }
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
