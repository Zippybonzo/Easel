import { notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { AgentTurn, UserTurn } from "@/ui/ai/agent/parts";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { all, db, first } from "../db/client";
import { type AiThreadKind, aiMessages, aiThreads } from "../db/schema";
import { compactHistory, forStorage, wellFormed } from "./agent/context";
import { generateText } from "./complete";
import type { ResolvedAi } from "./config";
import type { ChatMessage } from "./openrouter";

/**
 * Conversations with Easel Agent. A thread belongs to one person in one workspace and nobody
 * else can read it, workspace admins included: every read is keyed on both, and anything else
 * is "not found".
 *
 * A turn is two rows: the person's message and the agent's reply. Each keeps its display parts
 * (so a conversation reopens exactly as it looked) and its provider-format context (so the next
 * turn can continue it without re-running anything).
 */

export type ThreadSummary = {
  id: string;
  title: string;
  agentId: string | null;
  kind: AiThreadKind;
  pageId: string | null;
  model: string | null;
  lastMessageAt: string;
  createdAt: string;
  /** Agent messages not read yet. */
  unread: number;
};

export type ThreadMessage =
  | { id: string; role: "user"; turn: UserTurn; createdAt: string }
  | { id: string; role: "assistant"; turn: AgentTurn; model: string | null; createdAt: string };

type ThreadRow = typeof aiThreads.$inferSelect;

const summary = (row: ThreadRow): ThreadSummary => ({
  id: row.id,
  title: row.title,
  agentId: row.agentId ?? null,
  kind: row.kind,
  pageId: row.pageId ?? null,
  model: row.model ?? null,
  lastMessageAt: row.lastMessageAt,
  createdAt: row.createdAt,
  unread: row.unread ?? 0,
});

export async function listThreads(
  workspaceId: string,
  userId: string,
  options: { query?: string; limit?: number; before?: string | null } = {},
): Promise<{ threads: ThreadSummary[]; nextBefore: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const q = options.query?.trim().toLowerCase();
  const params: unknown[] = [workspaceId, userId];
  let where = "workspace_id = ? AND user_id = ? AND archived = 0";
  if (options.before) {
    where += " AND last_message_at < ?";
    params.push(options.before);
  }
  if (q) {
    where += " AND lower(title) LIKE ? ESCAPE '\\'";
    params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  }
  const rows = await all<{
    id: string;
    title: string;
    agent_id: string | null;
    kind: AiThreadKind;
    page_id: string | null;
    model: string | null;
    last_message_at: string;
    created_at: string;
    unread: number;
  }>(
    `SELECT id, title, agent_id, kind, page_id, model, last_message_at, created_at, unread FROM ai_threads
     WHERE ${where} ORDER BY last_message_at DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const threads = rows.slice(0, limit).map((r) => ({
    id: r.id,
    title: r.title,
    agentId: r.agent_id,
    kind: r.kind,
    pageId: r.page_id,
    model: r.model,
    lastMessageAt: r.last_message_at,
    createdAt: r.created_at,
    unread: r.unread ?? 0,
  }));
  return {
    threads,
    nextBefore: rows.length > limit ? (threads.at(-1)?.lastMessageAt ?? null) : null,
  };
}

/** The thread, if it is this person's in this workspace. Anyone else gets a 404. */
export async function requireThread(
  workspaceId: string,
  userId: string,
  threadId: string,
): Promise<ThreadRow> {
  const row = await db().query.aiThreads.findFirst({
    where: and(
      eq(aiThreads.id, threadId),
      eq(aiThreads.workspaceId, workspaceId),
      eq(aiThreads.userId, userId),
    ),
  });
  if (!row || row.archived) throw notFound("Conversation not found");
  return row;
}

const MESSAGE_PAGE = 200;

/**
 * A conversation and its newest messages, oldest first: the end is what a person opens it for,
 * and a continuing thread an agent writes to every hour outgrows any first page in days.
 * `before` (a message id) reads the page before it, for "Show earlier".
 */
export async function threadWithMessages(
  workspaceId: string,
  userId: string,
  threadId: string,
  before?: string | null,
): Promise<{ thread: ThreadSummary; messages: ThreadMessage[]; hasEarlier: boolean }> {
  const thread = await requireThread(workspaceId, userId, threadId);
  const newest = await db()
    .select({
      id: aiMessages.id,
      role: aiMessages.role,
      partsJson: aiMessages.partsJson,
      model: aiMessages.model,
      createdAt: aiMessages.createdAt,
    })
    .from(aiMessages)
    .where(
      before
        ? and(eq(aiMessages.threadId, threadId), lt(aiMessages.id, before))
        : eq(aiMessages.threadId, threadId),
    )
    .orderBy(desc(aiMessages.id))
    .limit(MESSAGE_PAGE + 1);
  const hasEarlier = newest.length > MESSAGE_PAGE;
  const rows = newest.slice(0, MESSAGE_PAGE).reverse();
  // A page never starts on an answer whose question is on the page before: it comes with it.
  if (hasEarlier && rows[0]?.role === "assistant") rows.shift();
  return {
    thread: summary(thread),
    hasEarlier,
    messages: rows.map((r): ThreadMessage => {
      const stored = (r.partsJson ?? []) as unknown;
      if (r.role === "user")
        return {
          id: r.id,
          role: "user",
          turn: (Array.isArray(stored) ? stored[0] : stored) as UserTurn,
          createdAt: r.createdAt,
        };
      return {
        id: r.id,
        role: "assistant",
        turn: (Array.isArray(stored) ? stored[0] : stored) as AgentTurn,
        model: r.model ?? null,
        createdAt: r.createdAt,
      };
    }),
  };
}

export async function createThread(input: {
  workspaceId: string;
  userId: string;
  kind: AiThreadKind;
  agentId?: string | null;
  pageId?: string | null;
  model: string;
}): Promise<ThreadRow> {
  const now = nowIso();
  const row: typeof aiThreads.$inferInsert = {
    id: newId(),
    workspaceId: input.workspaceId,
    userId: input.userId,
    agentId: input.agentId ?? null,
    kind: input.kind,
    title: "",
    pageId: input.pageId ?? null,
    model: input.model,
    archived: 0,
    unread: 0,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await db().insert(aiThreads).values(row);
  return row as ThreadRow;
}

export async function renameThread(
  workspaceId: string,
  userId: string,
  threadId: string,
  title: string,
): Promise<void> {
  await requireThread(workspaceId, userId, threadId);
  await db()
    .update(aiThreads)
    .set({ title: title.trim().slice(0, 200), updatedAt: nowIso() })
    .where(eq(aiThreads.id, threadId));
}

/** Deletes a conversation and its messages for good (it is the person's own data). */
export async function deleteThread(
  workspaceId: string,
  userId: string,
  threadId: string,
): Promise<void> {
  await requireThread(workspaceId, userId, threadId);
  await db().batch([
    db().delete(aiMessages).where(eq(aiMessages.threadId, threadId)),
    db().delete(aiThreads).where(eq(aiThreads.id, threadId)),
  ]);
}

/** Removes one message from a conversation (a turn made for a reply that never started). */
export async function deleteMessage(threadId: string, messageId: string): Promise<void> {
  await db()
    .delete(aiMessages)
    .where(and(eq(aiMessages.threadId, threadId), eq(aiMessages.id, messageId)));
}

/**
 * Removes the last exchange (the person's message and the reply to it, if any) so that sending
 * it again replaces it rather than stacking a second copy on the stored thread.
 */
export async function dropLastExchange(threadId: string): Promise<void> {
  const rows = await db()
    .select({ id: aiMessages.id, role: aiMessages.role })
    .from(aiMessages)
    .where(eq(aiMessages.threadId, threadId))
    .orderBy(desc(aiMessages.id))
    .limit(2);
  const ids: string[] = [];
  if (rows[0]?.role === "assistant") {
    ids.push(rows[0].id);
    if (rows[1]?.role === "user") ids.push(rows[1].id);
  } else if (rows[0]?.role === "user") ids.push(rows[0].id);
  if (ids.length) await db().delete(aiMessages).where(inArray(aiMessages.id, ids));
}

/** Saves the person's message. `context` is what the model was actually sent. */
export async function saveUserMessage(input: {
  threadId: string;
  workspaceId: string;
  turn: UserTurn;
  context: ChatMessage;
}): Promise<string> {
  const id = newId();
  await db()
    .insert(aiMessages)
    .values({
      id,
      threadId: input.threadId,
      workspaceId: input.workspaceId,
      role: "user",
      partsJson: [input.turn],
      contextJson: [input.context],
      createdAt: nowIso(),
    });
  return id;
}

/**
 * Saves the agent's reply and moves the thread to the top of the list, in one batch. Given an
 * id it already has (a reply saved part-way when it paused), the reply is completed in place.
 */
export async function saveAssistantMessage(input: {
  id?: string;
  threadId: string;
  workspaceId: string;
  turn: AgentTurn;
  context: ChatMessage[];
  model: string;
  runId: string | null;
  title?: string | null;
}): Promise<string> {
  const id = input.id ?? newId();
  const now = nowIso();
  // A reply cut off mid tool call can't be replayed; keep its text only.
  const context = wellFormed(input.context)
    ? forStorage(input.context)
    : input.context
        .filter((m) => m.role === "assistant" && m.content)
        .map((m) => ({ role: "assistant" as const, content: (m as { content: string }).content }));
  await db().batch([
    db()
      .insert(aiMessages)
      .values({
        id,
        threadId: input.threadId,
        workspaceId: input.workspaceId,
        role: "assistant",
        partsJson: [input.turn],
        contextJson: context,
        model: input.model,
        runId: input.runId,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: aiMessages.id,
        set: {
          partsJson: [input.turn],
          contextJson: context,
          model: input.model,
          runId: input.runId,
        },
      }),
    db()
      .update(aiThreads)
      .set({
        lastMessageAt: now,
        updatedAt: now,
        model: input.model,
        ...(input.title ? { title: input.title } : {}),
      })
      .where(eq(aiThreads.id, input.threadId)),
  ]);
  return id;
}

const HISTORY_TURNS = 12;

/** Earlier turns as provider context, compacted (see `agent/context.ts`). */
export async function threadHistory(
  threadId: string,
  /** Only what came before this message (a run reading the thread its question is already in). */
  beforeId?: string,
): Promise<ChatMessage[]> {
  const rows = await db()
    .select({ id: aiMessages.id, role: aiMessages.role, contextJson: aiMessages.contextJson })
    .from(aiMessages)
    .where(
      beforeId
        ? and(eq(aiMessages.threadId, threadId), lt(aiMessages.id, beforeId))
        : eq(aiMessages.threadId, threadId),
    )
    .orderBy(aiMessages.id);
  const turns: ChatMessage[][] = [];
  for (const row of rows) {
    const context = (Array.isArray(row.contextJson) ? row.contextJson : []) as ChatMessage[];
    if (row.role === "user") turns.push([...context]);
    else if (turns.length) turns[turns.length - 1]!.push(...context);
  }
  // A user message with no reply (a failed turn) would leave two user messages in a row; that
  // is valid for providers, so it stays. A quiet run stores no context: it is shown, never
  // replayed, and doesn't take one of the turns a conversation keeps.
  return compactHistory(turns.filter((t) => t.length).slice(-HISTORY_TURNS));
}

/** One cheap call to the fast model for a short title. Never throws. */
export async function generateTitle(
  ai: ResolvedAi,
  userId: string,
  prompt: string,
  answer: string,
): Promise<string | null> {
  const model = ai.models.fast;
  if (!model) return null;
  try {
    const { text } = await generateText({
      ai,
      kind: "helper",
      userId,
      model,
      maxTokens: 24,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content:
            "Write a title of 2 to 6 words for this conversation. Sentence case, no quotes, no full stop. Reply with the title only.",
        },
        {
          role: "user",
          content: answer
            ? `Request: ${prompt.slice(0, 600)}\n\nAnswer: ${answer.slice(0, 600)}`
            : `Request: ${prompt.slice(0, 600)}`,
        },
      ],
    });
    const title = text
      .split("\n")[0]!
      .replace(/[*_`#]+/g, "")
      .replace(/^(title|request)\s*:\s*/i, "")
      .replace(/^["'“”‘’\s]+|["'“”‘’.\s]+$/g, "")
      .slice(0, 60)
      .replace(/[\s.,;:!?-]+$/, "")
      .trim();
    // An answer rather than a title ("Here is a first pass at…"): use the request instead.
    if (
      !title ||
      title.split(/\s+/).length > 8 ||
      /^(here|sure|i |i'|okay|ok\b|certainly)/i.test(title)
    )
      return null;
    return title;
  } catch {
    return null;
  }
}

/** A fallback title from the first words of the request. */
export function fallbackTitle(prompt: string): string {
  const words = prompt.replace(/\s+/g, " ").trim();
  if (words.length <= 60) return words || "New chat";
  return `${words.slice(0, 57).replace(/\s+\S*$/, "")}…`;
}

export async function setThreadTitle(threadId: string, title: string): Promise<void> {
  await db().update(aiThreads).set({ title }).where(eq(aiThreads.id, threadId));
}

/** Messages of a thread by id, for "save as page". */
export async function assistantMessage(
  threadId: string,
  messageId: string,
): Promise<{ turn: AgentTurn } | null> {
  const rows = await db()
    .select({ partsJson: aiMessages.partsJson })
    .from(aiMessages)
    .where(
      and(
        eq(aiMessages.threadId, threadId),
        inArray(aiMessages.id, [messageId]),
        eq(aiMessages.role, "assistant"),
      ),
    )
    .limit(1);
  const stored = rows[0]?.partsJson as unknown;
  if (!stored) return null;
  return { turn: (Array.isArray(stored) ? stored[0] : stored) as AgentTurn };
}

// ---------------------------------------------------------------------------------------------
// Conversations an agent starts

/**
 * The one conversation a person has with a custom agent that keeps a single thread per person
 * (`conversation: "continuous"`): their newest conversation with it. Chats, background runs and
 * messages the agent sends them all go here. Null until the first of them.
 */
/**
 * The person's one conversation with an agent that keeps one (its main thread): where they talk
 * to it, and where everything it does for them goes (check-ins, schedules, watches, messages,
 * other agents asking it for help).
 *
 * Not simply the conversation that moved last: an agent can have others from before it kept one
 * (a check-in each, a conversation each time another agent asked it something), and a run that
 * landed in one of those must not make it the main thread from then on. So the conversation the
 * person has chatted in comes first, the most recent of those; then any other that isn't only
 * another agent's request; newest first either way.
 */
export async function continuingThreadId(
  workspaceId: string,
  userId: string,
  agentId: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    `SELECT t.id FROM ai_threads t
     WHERE t.agent_id = ? AND t.user_id = ? AND t.kind = 'agent' AND t.workspace_id = ?
       AND t.archived = 0
       AND NOT (
         EXISTS (SELECT 1 FROM ai_runs r WHERE r.agent_id = t.agent_id AND r.thread_id = t.id
                   AND r.trigger = 'subagent')
         AND NOT EXISTS (SELECT 1 FROM ai_runs r WHERE r.agent_id = t.agent_id
                   AND r.thread_id = t.id AND r.trigger <> 'subagent')
       )
     ORDER BY EXISTS (SELECT 1 FROM ai_runs r WHERE r.agent_id = t.agent_id
                        AND r.thread_id = t.id AND r.trigger IN ('chat', 'embed')) DESC,
              t.last_message_at DESC
     LIMIT 1`,
    [agentId, userId, workspaceId],
  );
  return row?.id ?? null;
}

/**
 * Posts a message from a custom agent to a person: appended to that agent's ongoing
 * conversation with them (created on first contact), counted as unread, and moved to the top
 * of their list. The caller checks the person may be messaged (mutes, membership) and sends
 * the notification that lets their open tabs refresh.
 */
export async function postAgentMessage(input: {
  workspaceId: string;
  agentId: string;
  userId: string;
  text: string;
  runId?: string | null;
  model?: string | null;
}): Promise<{ threadId: string; messageId: string }> {
  const existing = await continuingThreadId(input.workspaceId, input.userId, input.agentId);
  const now = nowIso();
  const threadId = existing ?? newId();
  const messageId = newId();
  const text = input.text.trim().slice(0, 20_000);
  const turn: AgentTurn = { parts: [{ type: "text", text }], cites: [], finish: "stop" };
  const statements: unknown[] = [];
  if (!existing)
    statements.push(
      db()
        .insert(aiThreads)
        .values({
          id: threadId,
          workspaceId: input.workspaceId,
          userId: input.userId,
          agentId: input.agentId,
          kind: "agent",
          title: "",
          pageId: null,
          model: input.model ?? null,
          archived: 0,
          unread: 0,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        }),
    );
  statements.push(
    db()
      .insert(aiMessages)
      .values({
        id: messageId,
        threadId,
        workspaceId: input.workspaceId,
        role: "assistant",
        partsJson: [turn],
        // Replayed when the person replies, so the agent knows what it said.
        contextJson: [{ role: "assistant", content: text }],
        model: input.model ?? null,
        runId: input.runId ?? null,
        createdAt: now,
      }),
    db()
      .update(aiThreads)
      .set({ unread: sql`${aiThreads.unread} + 1`, lastMessageAt: now, updatedAt: now })
      .where(eq(aiThreads.id, threadId)),
  );
  await db().batch(statements as [never, ...never[]]);
  return { threadId, messageId };
}

/** Clears a conversation's unread count when its person opens it. */
export async function markThreadRead(
  workspaceId: string,
  userId: string,
  threadId: string,
): Promise<void> {
  await db()
    .update(aiThreads)
    .set({ unread: 0 })
    .where(
      and(
        eq(aiThreads.id, threadId),
        eq(aiThreads.workspaceId, workspaceId),
        eq(aiThreads.userId, userId),
      ),
    );
}

/**
 * Agent messages waiting for this person: the total for the launcher and the top bar, and per
 * agent for the sidebar's agent rows. One read on a partial index.
 */
export async function unreadCount(
  workspaceId: string,
  userId: string,
): Promise<{ count: number; agents: Record<string, number> }> {
  const rows = await all<{ agent_id: string | null; n: number }>(
    `SELECT agent_id, SUM(unread) AS n FROM ai_threads
     WHERE workspace_id = ? AND user_id = ? AND unread > 0 AND archived = 0 GROUP BY agent_id`,
    [workspaceId, userId],
  );
  const agents: Record<string, number> = {};
  let count = 0;
  for (const row of rows) {
    count += row.n;
    if (row.agent_id) agents[row.agent_id] = row.n;
  }
  return { count, agents };
}
