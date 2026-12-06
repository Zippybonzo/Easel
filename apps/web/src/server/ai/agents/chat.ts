import type { AiStreamEvent } from "@/ai/types";
import { notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/client";
import { aiThreads } from "../../db/schema";
import { resolvePagePermission } from "../../permissions/resolve";
import type { WorkspaceContext } from "../../tenancy/context";
import type { RunResult } from "../agent/types";
import { sseResponse } from "../complete";
import { type ResolvedAi, modelFor } from "../config";
import type { ChatMessage } from "../openrouter";
import { threadHistory } from "../threads";
import { resumableThreadId } from "./conversation";
import { type AgentSpec, runCustomAgent, specOfRow } from "./run";
import { type AgentRow, normaliseConfig } from "./store";
import { saveRunThread } from "./thread";

/**
 * A person talking to a custom agent: the editor's test chat, an embedded agent in a page, the
 * agent panel. The agent acts as this person (see ./acting.ts).
 */

type Caller = Pick<WorkspaceContext, "workspace" | "user" | "role">;

/** Earlier turns of one of this person's conversations with this agent, in provider format. */
async function historyOf(ctx: Caller, agentId: string, threadId: string): Promise<ChatMessage[]> {
  const thread = await db().query.aiThreads.findFirst({
    where: and(
      eq(aiThreads.id, threadId),
      eq(aiThreads.workspaceId, ctx.workspace.id),
      eq(aiThreads.userId, ctx.user.id),
      eq(aiThreads.agentId, agentId),
    ),
  });
  if (!thread) throw notFound("Conversation not found");
  return threadHistory(threadId);
}

export type ChatTurn = { role: "user" | "assistant"; content: string };

/** The draft chat sends its own recent turns as plain text; nothing about it is stored. */
export function historyFromTurns(turns: ChatTurn[] | undefined): ChatMessage[] {
  return (turns ?? [])
    .slice(-8)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 4000) }) as ChatMessage);
}

export function streamAgentChat(input: {
  ctx: Caller;
  ai: ResolvedAi;
  row: AgentRow | null;
  /** An unsaved version to run instead (the test chat). Never persisted. */
  draft?: AgentSpec;
  prompt: string;
  threadId?: string | null;
  pageId?: string | null;
  embed?: boolean;
  turns?: ChatTurn[];
  /** The browser's IANA time zone. */
  timeZone?: string | null;
}): Response {
  const { ctx, ai, row, draft } = input;
  return sseResponse(async function* (signal) {
    const spec = draft ?? (row ? specOfRow(row) : null);
    if (!spec) throw notFound("Agent not found");
    if (input.pageId && (await resolvePagePermission(ctx.user, input.pageId)) === "none")
      throw notFound("This page doesn’t exist, or you don’t have access to it");
    // One continuing conversation per person: no thread named means theirs, if it exists.
    const resumed =
      !draft && row && !input.threadId
        ? await resumableThreadId(ctx.workspace.id, ctx.user.id, row.id)
        : null;
    const threadOf = input.threadId ?? resumed ?? null;
    const history =
      draft || !row
        ? historyFromTurns(input.turns)
        : threadOf
          ? await historyOf(ctx, row.id, threadOf)
          : [];
    const model = modelFor(ai, "customAgent", spec.model);
    const events: AiStreamEvent[] = [];
    let result: RunResult | null = null;
    const threadId = threadOf ?? newId();
    yield { t: "meta", model, ...(draft || !row ? {} : { threadId }) };
    try {
      const stream = runCustomAgent({
        ai,
        agentId: row?.id ?? "draft",
        actor: { user: ctx.user, role: ctx.role },
        prompt: input.prompt,
        trigger: input.embed ? "embed" : "chat",
        pageId: input.pageId ?? null,
        history,
        signal,
        draft,
        timeZone: input.timeZone,
        threadId: draft || !row ? null : threadId,
      });
      let next = await stream.next();
      while (!next.done) {
        if (next.value.t === "tool" || next.value.t === "artifact" || next.value.t === "cite")
          events.push(next.value);
        yield next.value;
        next = await stream.next();
      }
      result = next.value;
    } finally {
      if (result && row && !draft) {
        await saveRunThread({
          workspaceId: ctx.workspace.id,
          userId: ctx.user.id,
          agentId: row.id,
          title: threadOf ? "" : input.prompt.replace(/\s+/g, " ").slice(0, 80),
          model,
          prompt: input.prompt,
          result,
          events,
          pageId: input.pageId ?? null,
          threadId,
          existing: !!threadOf,
          kind: input.embed ? "embed" : "agent",
        }).catch((error) => console.error("agent thread", error));
      }
    }
  });
}

export const draftSpec = (
  ctx: Caller,
  id: string | null,
  d: {
    name: string;
    instructions: string;
    model?: string | null;
    config: Partial<ReturnType<typeof normaliseConfig>>;
    visibility?: "workspace" | "private";
  },
  createdBy: string,
): AgentSpec => ({
  id,
  workspaceId: ctx.workspace.id,
  name: d.name,
  instructions: d.instructions,
  model: d.model ?? null,
  config: normaliseConfig(d.config),
  createdBy,
  visibility: d.visibility ?? "workspace",
  enabled: true,
  archived: false,
});
