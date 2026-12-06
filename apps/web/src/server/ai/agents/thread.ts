import { stripLeakedToolCalls } from "@/ai/leaked-tools";
import type { AiStreamEvent } from "@/ai/types";
import { newId, newIdAt } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import {
  type AgentTurn,
  type RunMark,
  type UserTurn,
  emptyTurn,
  foldEvent,
} from "@/ui/ai/agent/parts";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { aiMessages, aiThreads } from "../../db/schema";
import { forStorage, wellFormed } from "../agent/context";
import type { RunResult } from "../agent/types";

/**
 * The conversation a run leaves behind, so someone can open it and see what the agent did.
 * Stored in the same format as Easel Agent's conversations (`AgentTurn` / `UserTurn` from
 * `src/ui/ai/agent/parts.ts`) so the chat UI draws them. Written once at the end: two rows (the
 * prompt, the answer), not one per streamed event.
 */

/** Folds a run's events (and its final text) into the turn the chat UI draws. */
export function turnFromRun(
  events: AiStreamEvent[],
  finalText: string,
  errorText?: string | null,
  /** What the run said on the way, kept apart from its answer (see `AgentPart` "thoughts"). */
  thoughts?: string | null,
): AgentTurn {
  let turn = emptyTurn();
  if (thoughts?.trim()) turn = { ...turn, parts: [{ type: "thoughts", text: thoughts.trim() }] };
  for (const e of events)
    if (e.t === "tool" || e.t === "artifact" || e.t === "cite" || e.t === "suggest")
      turn = foldEvent(turn, e);
  const text = finalText.trim();
  if (text && !turn.parts.some((p) => p.type === "text"))
    turn = { ...turn, parts: [...turn.parts, { type: "text", text: finalText }] };
  if (!text && errorText)
    turn = {
      ...turn,
      parts: [...turn.parts, { type: "error", code: "failed", message: errorText }],
      finish: "error",
    };
  else turn = { ...turn, finish: "stop" };
  return turn;
}

export async function saveRunThread(input: {
  workspaceId: string;
  userId: string;
  /** Null is Easel Agent. */
  agentId: string | null;
  title: string;
  model: string;
  prompt: string;
  result: Pick<RunResult, "runId" | "text" | "context"> | null;
  events: AiStreamEvent[];
  errorText?: string | null;
  pageId?: string | null;
  /** The conversation's id (made up front, so the browser can be told it early). */
  threadId?: string;
  /** The conversation already exists: add to it instead of starting one. */
  existing?: boolean;
  kind?: "agent" | "embed" | "chat";
  /** What to show as the prompt, when the model was given more than the person would read. */
  displayPrompt?: string;
  /** Nobody was watching: count the new messages as unread until the person opens it. */
  unread?: boolean;
}): Promise<string> {
  const now = nowIso();
  const threadId = input.threadId ?? newId();
  const turn = turnFromRun(input.events, input.result?.text ?? "", input.errorText);
  const user: UserTurn = { text: input.displayPrompt ?? input.prompt };
  await db().batch([
    input.existing
      ? db()
          .update(aiThreads)
          .set({
            lastMessageAt: now,
            updatedAt: now,
            ...(input.unread ? { unread: sql`${aiThreads.unread} + 1` } : {}),
          })
          .where(and(eq(aiThreads.id, threadId), eq(aiThreads.workspaceId, input.workspaceId)))
      : db()
          .insert(aiThreads)
          .values({
            id: threadId,
            workspaceId: input.workspaceId,
            userId: input.userId,
            agentId: input.agentId,
            kind: input.kind ?? "agent",
            title: input.title.slice(0, 120),
            pageId: input.pageId ?? null,
            model: input.model,
            archived: 0,
            unread: input.unread ? 1 : 0,
            lastMessageAt: now,
            createdAt: now,
            updatedAt: now,
          }),
    db()
      .insert(aiMessages)
      .values({
        // Messages are read back in id order and both are written in the same millisecond, so
        // the answer's id is made a millisecond later: it can never sort ahead of its question.
        id: newIdAt(Date.parse(now)),
        threadId,
        workspaceId: input.workspaceId,
        role: "user",
        partsJson: [user],
        contextJson: [{ role: "user", content: input.prompt }],
        model: null,
        runId: null,
        createdAt: now,
      }),
    db()
      .insert(aiMessages)
      .values({
        id: newIdAt(Date.parse(now) + 1),
        threadId,
        workspaceId: input.workspaceId,
        role: "assistant",
        partsJson: [turn],
        contextJson: input.result?.context ?? [],
        model: input.model,
        runId: input.result?.runId ?? null,
        createdAt: now,
      }),
  ] as [any, ...any[]]);
  return threadId;
}

/**
 * How often a run's reply so far is saved while it works: a write every couple of seconds at
 * most, which is about as often as someone following along reads it again. A test sets 0.
 */
export const runThreadTiming = { progressMs: 2000 };

/**
 * How long a quiet run stays in a continuing conversation. Long enough to see what the agent has
 * been doing lately; after that it says nothing a person needs, and an hourly check-in would
 * otherwise grow the thread by two rows an hour for good.
 */
export const QUIET_RUNS_KEPT_MS = 7 * 86_400_000;

/** Removes a conversation's quiet runs older than `QUIET_RUNS_KEPT_MS`. Never throws. */
export async function pruneQuietRuns(workspaceId: string, threadId: string): Promise<void> {
  const cutoff = new Date(Date.now() - QUIET_RUNS_KEPT_MS).toISOString();
  await db()
    .delete(aiMessages)
    .where(
      and(
        eq(aiMessages.threadId, threadId),
        eq(aiMessages.workspaceId, workspaceId),
        lt(aiMessages.createdAt, cutoff),
        sql`(json_extract(${aiMessages.partsJson}, '$[0].quiet') = 1 OR json_extract(${aiMessages.partsJson}, '$[0].run.quiet') = 1)`,
      ),
    )
    .catch((error) => console.error("prune quiet runs", error));
}

/**
 * The conversation of a run nobody is chatting in (a schedule, a trigger, a watch, a message
 * from another agent, another agent asking for help), opened before the run starts so it can be
 * read while the run works, and kept even if the run never finishes.
 */
export type RunThread = {
  threadId: string;
  /** What another worker needs to carry on writing it (see `reopenRunThread`). */
  handle: RunThreadHandle;
  /** Folds one of the run's events into the reply, saving it now and then. Never throws. */
  push(event: AiStreamEvent): void;
  /** Saves the final reply. Never throws. */
  finish(input: {
    result: Pick<RunResult, "runId" | "text" | "context"> | null;
    errorText?: string | null;
    model?: string | null;
    /** Nobody was watching: count the reply as unread until the person opens it. */
    unread?: boolean;
    /** Keep it out of the conversation list (it is still linked from the run). */
    archive?: boolean;
    /** What the run said on the way to its answer, kept folded apart from it. */
    thoughts?: string | null;
    /**
     * The run looked and had nothing to say. Its section stays (collapsed, with any notes), but
     * it isn't news: the thread keeps its place in the list, and the model never reads it back.
     */
    quiet?: boolean;
  }): Promise<void>;
  /** Takes back what was written (a quiet run in a continuing conversation). Never throws. */
  discard(): Promise<void>;
};

/**
 * Opens a run's conversation: the thread (or the continuing one it adds to) and what the run was
 * asked. The reply is written as the run goes, at most every few seconds and only with finished
 * steps, so a run that dies mid-step never leaves a step spinning forever.
 */
export async function startRunThread(input: {
  workspaceId: string;
  /** Who the conversation belongs to: the person the run acts for. */
  userId: string;
  /** Null is Easel Agent. */
  agentId: string | null;
  title: string;
  model?: string | null;
  /** What the model is asked. */
  prompt: string;
  /** What to show as the prompt, when the model is given more than the person would read. */
  displayPrompt?: string;
  pageId?: string | null;
  threadId?: string;
  /** The conversation already exists: add to it instead of starting one. */
  existing?: boolean;
  /** Draws the question as a section of the agent's work rather than as the person's message. */
  run?: Omit<RunMark, "at" | "quiet">;
}): Promise<RunThread> {
  const start = Date.now();
  const now = new Date(start).toISOString();
  const threadId = input.threadId ?? newId();
  const questionId = newIdAt(start);
  // A millisecond later, so the reply can never sort ahead of its question.
  const replyId = newIdAt(start + 1);
  const user: UserTurn = {
    text: input.displayPrompt ?? input.prompt,
    ...(input.run ? { run: { ...input.run, at: now } } : {}),
  };
  // Where the thread stood in the list, so a run that turns out quiet can leave it there.
  const before = input.existing
    ? await db()
        .query.aiThreads.findFirst({
          columns: { lastMessageAt: true },
          where: and(eq(aiThreads.id, threadId), eq(aiThreads.workspaceId, input.workspaceId)),
        })
        .catch(() => undefined)
    : undefined;
  await db().batch([
    input.existing
      ? db()
          .update(aiThreads)
          .set({ lastMessageAt: now, updatedAt: now })
          .where(and(eq(aiThreads.id, threadId), eq(aiThreads.workspaceId, input.workspaceId)))
      : db()
          .insert(aiThreads)
          .values({
            id: threadId,
            workspaceId: input.workspaceId,
            userId: input.userId,
            agentId: input.agentId,
            kind: "agent",
            title: input.title.slice(0, 120),
            pageId: input.pageId ?? null,
            model: input.model ?? null,
            archived: 0,
            unread: 0,
            lastMessageAt: now,
            createdAt: now,
            updatedAt: now,
          }),
    db()
      .insert(aiMessages)
      .values({
        id: questionId,
        threadId,
        workspaceId: input.workspaceId,
        role: "user",
        partsJson: [user],
        contextJson: [{ role: "user", content: input.prompt }],
        model: null,
        runId: null,
        createdAt: now,
      }),
  ] as [any, ...any[]]);

  return reopenRunThread({
    workspaceId: input.workspaceId,
    threadId,
    questionId,
    replyId,
    start,
    model: input.model ?? null,
    existing: !!input.existing,
    beforeLastMessageAt: before?.lastMessageAt ?? null,
    question: user,
  });
}

/**
 * What it takes to keep writing a run's conversation somewhere else: a run that parks hands
 * its sub-agent's conversation to the queue job doing the work (see `ParkedWork`).
 */
export type RunThreadHandle = {
  workspaceId: string;
  threadId: string;
  questionId: string;
  replyId: string;
  /** When the question was written; the reply sorts a millisecond after it. */
  start: number;
  model: string | null;
  existing: boolean;
  beforeLastMessageAt: string | null;
  question: UserTurn;
};

/** The writer for a run's conversation whose question is already written. */
export function reopenRunThread(handle: RunThreadHandle): RunThread {
  const { threadId, questionId, replyId, start } = handle;
  const user = handle.question;
  const events: AiStreamEvent[] = [];
  let turn = emptyTurn();
  /** What the run has said so far, shown as its thoughts until its answer is known. */
  let said = "";
  let savedAt = 0;
  let saved = "";
  let finished = false;
  /** A save held back by the interval, made when it is up, so the latest state always lands. */
  let trailing: ReturnType<typeof setTimeout> | null = null;
  // One write at a time, in order: a slow snapshot can't land after the final reply.
  let writes: Promise<unknown> = Promise.resolve();

  const writeReply = (
    parts: AgentTurn,
    extra: { context?: unknown[]; model?: string | null; runId?: string | null } = {},
  ) => {
    const values = {
      partsJson: [parts],
      contextJson: extra.context ?? [],
      model: extra.model ?? handle.model ?? null,
      runId: extra.runId ?? null,
    };
    writes = writes
      .then(() =>
        db()
          .insert(aiMessages)
          .values({
            id: replyId,
            threadId,
            workspaceId: handle.workspaceId,
            role: "assistant",
            createdAt: new Date(start + 1).toISOString(),
            ...values,
          })
          .onConflictDoUpdate({ target: aiMessages.id, set: values }),
      )
      .catch((error) => console.error("run thread", error));
    return writes;
  };

  // Someone following along sees each step as it starts and what the run is saying. A step
  // still running is saved as running: the conversation settles it once the run is over, so a
  // run that dies mid-step never leaves one looking busy (see `liveTail` in the browser).
  const snapshot = () => {
    const thoughts = stripLeakedToolCalls(said).trim();
    const parts: AgentTurn = {
      ...turn,
      parts: [...(thoughts ? [{ type: "thoughts" as const, text: thoughts }] : []), ...turn.parts],
    };
    const json = JSON.stringify(parts.parts);
    if (!parts.parts.length || json === saved) return;
    saved = json;
    savedAt = Date.now();
    void writeReply(parts);
  };

  return {
    threadId,
    handle,
    push(event) {
      if (finished) return;
      if (event.t === "text") said += event.v;
      else if (
        event.t === "tool" ||
        event.t === "artifact" ||
        event.t === "cite" ||
        event.t === "suggest"
      ) {
        events.push(event);
        turn = foldEvent(turn, event);
      } else return;
      const wait = savedAt + runThreadTiming.progressMs - Date.now();
      if (wait <= 0) snapshot();
      else
        trailing ??= setTimeout(() => {
          trailing = null;
          if (!finished) snapshot();
        }, wait);
    },
    async finish(done) {
      if (finished) return;
      finished = true;
      if (trailing) clearTimeout(trailing);
      const context = done.result?.context ?? [];
      const turnDone = turnFromRun(events, done.result?.text ?? "", done.errorText, done.thoughts);
      const final: AgentTurn = done.quiet ? { ...turnDone, quiet: true } : turnDone;
      await writeReply(final, {
        // A quiet run is shown, never replayed: later runs don't pay to read it again.
        context: done.quiet
          ? []
          : wellFormed(context)
            ? forStorage(context)
            : context
                .filter((m) => m.role === "assistant" && m.content)
                .map((m) => ({ role: "assistant", content: (m as { content: string }).content })),
        model: done.model,
        runId: done.result?.runId ?? null,
      });
      if (done.quiet)
        await db()
          .update(aiMessages)
          .set({
            contextJson: [],
            partsJson: [user.run ? { ...user, run: { ...user.run, quiet: true } } : user],
          })
          .where(and(eq(aiMessages.id, questionId), eq(aiMessages.threadId, threadId)))
          .catch((error) => console.error("run thread", error));
      const at = nowIso();
      // Quiet in a conversation that was already there: it keeps its place in the list.
      const keepPlace = done.quiet && handle.existing ? handle.beforeLastMessageAt : null;
      await db()
        .update(aiThreads)
        .set({
          lastMessageAt: keepPlace ?? at,
          updatedAt: at,
          ...(done.model ? { model: done.model } : {}),
          ...(done.unread && !done.quiet ? { unread: sql`${aiThreads.unread} + 1` } : {}),
          ...(done.archive ? { archived: 1 } : {}),
        })
        .where(and(eq(aiThreads.id, threadId), eq(aiThreads.workspaceId, handle.workspaceId)))
        .catch((error) => console.error("run thread", error));
      if (done.quiet && handle.existing) await pruneQuietRuns(handle.workspaceId, threadId);
    },
    async discard() {
      finished = true;
      if (trailing) clearTimeout(trailing);
      await writes;
      await db()
        .delete(aiMessages)
        .where(
          and(eq(aiMessages.threadId, threadId), inArray(aiMessages.id, [questionId, replyId])),
        )
        .catch((error) => console.error("run thread", error));
      if (!handle.existing)
        await db()
          .delete(aiThreads)
          .where(and(eq(aiThreads.id, threadId), eq(aiThreads.workspaceId, handle.workspaceId)))
          .catch((error) => console.error("run thread", error));
    },
  };
}
