import type { AiStreamEvent } from "@/ai/types";
import { newId, newIdAt } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { type AgentTurn, type UserTurn, emptyTurn, foldEvent } from "@/ui/ai/agent/parts";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { aiMessages, aiThreads } from "../../db/schema";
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
): AgentTurn {
  let turn = emptyTurn();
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
