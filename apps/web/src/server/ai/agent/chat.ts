import type { AiEffort, AiStreamEvent } from "@/ai/types";
import { AppError } from "@/lib/errors";
import { newId, newIdAt, timeFromId } from "@/lib/ids";
import {
  type AgentTurn,
  type UserTurn,
  emptyTurn,
  foldEvent,
  settleTurn,
  turnText,
} from "@/ui/ai/agent/parts";
import { z } from "zod";
import { waitUntil } from "../../cf";
import { first } from "../../db/client";
import { type AgentToolset, keepsOneConversation } from "../../db/schema";
import { resumableThreadId } from "../agents/conversation";
import { runCustomAgent, subAgentTools } from "../agents/run";
import { prepareAttachments } from "../attachments";
import { type ResolvedAi, modelFor } from "../config";
import { connectionTools } from "../connections/tools";
import type { ChatMessage, ContentPart } from "../openrouter";
import { getSkill } from "../skills";
import {
  createThread,
  dropLastExchange,
  fallbackTitle,
  generateTitle,
  requireThread,
  saveAssistantMessage,
  saveUserMessage,
  setThreadTitle,
  threadHistory,
} from "../threads";
import { safeTimeZone } from "./prompt";
import { runAgent } from "./run";
import { requirePageAccess } from "./tools/access";
import { BASE_PRELOAD } from "./tools/bases";
import type {
  AgentActor,
  ParkedResult,
  ParkedRun,
  RunCheckpoint,
  RunResult,
  ToolContext,
} from "./types";

/**
 * One chat turn: validate what the person attached, save their message, run the agent (or the
 * custom agent the conversation is with) and stream it, then save the reply with its display
 * parts and its provider context. The title of a new conversation comes from the fast model
 * after the first answer and is streamed in as a `meta` event.
 */

export const EASEL_AGENT_TOOLSETS: AgentToolset[] = [
  "search",
  "read",
  "write_pages",
  "write_databases",
  "web",
  "images",
  "notify",
];

const RESEARCH_INSTRUCTIONS = `Research mode. The person wants a thorough, well-sourced report, not a quick answer.
1. Plan first: decide the 3–6 questions the report must answer, then search the workspace for each (and the web, if you have it), reading the most relevant sources. Ask for several reads at once.
2. Write the report in markdown: a title as a level-2 heading, a 2–3 sentence summary, then a section per question with specific findings, numbers and names, each claim cited [n]. End with "Open questions" if anything stayed unclear.
3. Don't create a page unless asked: the person can save the report as a page from the chat.`;

/**
 * What research mode reads and looks at as a matter of course: links and images. Loaded from the
 * first step (when the run may use them) rather than one step into the work.
 */
export const RESEARCH_PRELOAD = ["read_url", "view_image"];

/**
 * A request's `timeZone`: a string of at most 64 characters, kept only if it names a real IANA
 * zone. Something a browser should never send is dropped, not an error: the person’s message
 * still goes through and the agent falls back to UTC.
 */
export const timeZoneInput = z
  .string()
  .max(64)
  .nullable()
  .optional()
  .transform((zone) => safeTimeZone(zone));

export type ChatTurnInput = {
  ai: ResolvedAi;
  actor: AgentActor;
  threadId: string | "new";
  prompt: string;
  model?: string | null;
  mode: "ask" | "research";
  pageId?: string | null;
  selection?: string | null;
  skillId?: string | null;
  mentions?: string[];
  agentId?: string | null;
  effort?: AiEffort | null;
  /** The person's IANA time zone, from their browser. Dropped by the run unless it is real. */
  timeZone?: string | null;
  /** Sending the last message again: replaces the stored exchange instead of adding to it. */
  retry?: boolean;
  /** Deferred tools to send from the first step (a page mention comments); see `RunAgentInput`. */
  preload?: string[];
  /**
   * Instructions for this message from Easel itself (an @mention in a page says how to use the
   * page). The model reads them after the request; the person's message shows only the request.
   */
  guidance?: string;
  /**
   * Started by something other than the person typing (another agent reporting back): the
   * message is drawn as a section heading of the agent's work, not as the person's words.
   */
  run?: { kind: string; label: string };
  /** Files the person attached to this message (ids from `/api/files`). */
  attachments?: string[];
};

/** The access check a tool would make, for ids the browser sent. */
const accessCtx = (ai: ResolvedAi, actor: AgentActor): ToolContext => ({
  ai,
  actor,
  workspaceId: ai.workspaceId,
  runId: "check",
  agentId: null,
  pageId: null,
  scope: null,
  depth: 0,
  signal: new AbortController().signal,
  emit: () => {},
  addUsage: () => {},
});

export async function prepareChatTurn(input: ChatTurnInput) {
  const { ai, actor } = input;
  const check = accessCtx(ai, actor);
  // An agent that keeps one conversation per person picks it up where it was left, whichever
  // way the person came in.
  const resumeId =
    input.threadId === "new" && input.agentId && ai.features.customAgents
      ? await resumableThreadId(ai.workspaceId, actor.user.id, input.agentId)
      : null;
  const wanted = resumeId ?? input.threadId;
  let thread = wanted === "new" ? null : await requireThread(ai.workspaceId, actor.user.id, wanted);
  const agentId = thread?.agentId ?? input.agentId ?? null;
  if (agentId && !ai.features.customAgents)
    throw new AppError("forbidden", "Custom agents are turned off in this workspace");
  if (input.mode === "research" && !ai.features.research)
    throw new AppError("forbidden", "Research mode is turned off in this workspace");
  const model = agentId ? null : modelFor(ai, "agent", input.model ?? thread?.model);

  // Whether the page the person has open, or one they pointed to, is a base: a run that starts
  // on one will want to read it, so `preloadFor` sends the base tools from the first step.
  let onBase = false;
  const page = input.pageId
    ? await requirePageAccess(check, input.pageId, "view", { allowArchived: true })
        .then(({ page: p }) => {
          if (p.kind === "base") onBase = true;
          return { id: p.id, title: p.title };
        })
        .catch(() => null)
    : null;
  const mentions: { id: string; title: string }[] = [];
  for (const id of [...new Set(input.mentions ?? [])].slice(0, 8)) {
    const found = await requirePageAccess(check, id, "view").catch(() => null);
    if (found) {
      mentions.push({ id: found.page.id, title: found.page.title });
      if (found.page.kind === "base") onBase = true;
    }
  }
  const skill = input.skillId ? await getSkill(ai, actor.user.id, input.skillId) : null;
  const selection = input.selection?.trim().slice(0, 8000) || null;

  // What the model reads: the request, with what the person attached spelled out.
  const context: string[] = [];
  if (selection)
    context.push(
      `Text the person selected${page ? ` on “${page.title}”` : ""}:\n"""\n${selection}\n"""`,
    );
  if (mentions.length)
    context.push(
      `Pages the person pointed to: ${mentions.map((m) => `“${m.title}” (id ${m.id})`).join(", ")}.`,
    );
  if (skill)
    context.push(
      `The person chose the skill “${skill.name}”. Follow its instructions:\n${skill.instructions}`,
    );
  const asked = context.length ? `${context.join("\n\n")}\n\n${input.prompt}` : input.prompt;
  const attached = input.attachments?.length
    ? await prepareAttachments({
        user: actor.user,
        workspaceId: ai.workspaceId,
        fileIds: input.attachments,
      })
    : null;
  const withFiles = attached?.text ? `${asked}\n\n${attached.text}` : asked;
  const sent = input.guidance ? `${withFiles}\n\n${input.guidance}` : withFiles;
  // Pictures and PDFs travel as parts beside the words, as references (see `attachments.ts`).
  const sentParts: ContentPart[] | null = attached?.parts.length
    ? [{ type: "text", text: sent }, ...attached.parts]
    : null;

  if (!thread) {
    thread = await createThread({
      workspaceId: ai.workspaceId,
      userId: actor.user.id,
      kind: agentId ? "agent" : input.mode === "research" ? "research" : "chat",
      agentId,
      pageId: page?.id ?? null,
      model: model ?? "",
    });
    // An agent that keeps one conversation per person: the conversation is the agent, so it
    // takes the agent's name rather than one made from the first message.
    const agent = agentId ? await agentHeader(ai.workspaceId, agentId) : null;
    if (agent?.oneConversation) {
      await setThreadTitle(thread.id, agent.name.slice(0, 120));
      thread = { ...thread, title: agent.name.slice(0, 120) };
    }
  }
  if (input.retry && wanted !== "new") await dropLastExchange(thread.id);
  const history = wanted === "new" ? [] : await threadHistory(thread.id);
  const userTurn: UserTurn = {
    text: input.prompt,
    page,
    selection,
    skill: skill ? { id: skill.id, name: skill.name } : null,
    mentions,
    mode: input.mode,
    ...(input.run ? { run: { ...input.run, at: new Date().toISOString() } } : {}),
    ...(attached?.shown.length ? { attachments: attached.shown } : {}),
  };
  const userMessage: ChatMessage = { role: "user", content: sentParts ?? sent };
  const userMessageId = await saveUserMessage({
    threadId: thread.id,
    workspaceId: ai.workspaceId,
    turn: userTurn,
    context: userMessage,
  });
  return {
    thread,
    model,
    agentId,
    page,
    history,
    sent,
    sentParts,
    userMessageId,
    isNew: !thread.title,
    onBase,
  };
}

/**
 * What a turn preloads: what its caller asked for, research mode's own reading tools, and the
 * tools for reading a base when the page it is about is one (`prepared.onBase`).
 */
const preloadFor = (input: ChatTurnInput, onBase = false): string[] | undefined => {
  const names = [
    ...(input.mode === "research" ? RESEARCH_PRELOAD : []),
    ...(input.preload ?? []),
    ...(onBase ? BASE_PRELOAD : []),
  ];
  return names.length ? [...new Set(names)] : undefined;
};

/** A reply that paused while another agent worked, carried on (see `streamChatTurn`). */
export type ChatResume = {
  checkpoint: RunCheckpoint;
  results: Record<string, ParkedResult>;
  /** The reply as it was drawn before it paused. */
  turn: AgentTurn;
  /** Its stored id: what was saved when it paused is completed in place. */
  replyId: string;
  /** The conversation's title was already written when it paused. */
  titled: boolean;
};

export type ChatParked = { run: ParkedRun; replyId: string; titled: boolean };

export async function* streamChatTurn(
  input: ChatTurnInput,
  prepared: Awaited<ReturnType<typeof prepareChatTurn>>,
  signal: AbortSignal,
  hooks: {
    interjections?: () => string[];
    /** See `RunAgentInput.delivered`: other agents' answers handed to the object mid-run. */
    delivered?: () => Record<string, ParkedResult>;
    /**
     * The host (a conversation's object) can sleep while another agent works: the reply is
     * saved as it stands, this is called with where it got to, and the stream ends paused.
     */
    onPark?: (parked: ChatParked) => Promise<void>;
  } = {},
  resume?: ChatResume,
): AsyncGenerator<AiStreamEvent> {
  const { ai, actor } = input;
  const { thread, agentId, page } = prepared;
  if (!resume) yield { t: "meta", threadId: thread.id, messageId: prepared.userMessageId };

  let turn: AgentTurn = resume?.turn ?? emptyTurn();
  let result: RunResult | null = null;
  let model = prepared.model ?? "";
  let savedId: string | null = null;
  let parked: ParkedRun | null = null;
  // A millisecond after the question at least: ids made in the same millisecond sort at
  // random, and a reply that sorted before its question would read as no answer at all.
  const replyId =
    resume?.replyId ?? newIdAt(Math.max(Date.now(), timeFromId(prepared.userMessageId) + 1));
  let titled = !!resume?.titled;
  const canPark = !!hooks.onPark;
  const carryOn = resume ? { checkpoint: resume.checkpoint, results: resume.results } : undefined;
  // A new conversation's title is written from the request alongside the reply, so it is
  // ready the moment the answer ends rather than a round trip later.
  const titleWork =
    prepared.isNew && !titled
      ? generateTitle(ai, actor.user.id, input.prompt, "").catch(() => null)
      : null;
  try {
    const run = agentId
      ? runCustomAgent({
          ai,
          agentId,
          actor,
          prompt: prepared.sent,
          promptParts: prepared.sentParts ?? undefined,
          trigger: "chat",
          threadId: thread.id,
          pageId: page?.id ?? null,
          history: prepared.history,
          effort: input.effort ?? undefined,
          interjections: hooks.interjections,
          delivered: hooks.delivered,
          preload: preloadFor(input, prepared.onBase),
          canPark,
          resume: carryOn,
          signal,
        })
      : runAgent({
          ai,
          actor,
          kind: input.mode === "research" ? "research" : "agent",
          trigger: "chat",
          model: prepared.model!,
          instructions: input.mode === "research" ? RESEARCH_INSTRUCTIONS : undefined,
          history: prepared.history,
          prompt: prepared.sent,
          promptParts: prepared.sentParts ?? undefined,
          toolsets: EASEL_AGENT_TOOLSETS,
          extraTools: await extraTools(ai, actor),
          threadId: thread.id,
          pageId: page?.id ?? null,
          maxSteps: input.mode === "research" ? 60 : 30,
          timeZone: input.timeZone,
          effort: input.effort ?? undefined,
          interjections: hooks.interjections,
          delivered: hooks.delivered,
          preload: preloadFor(input, prepared.onBase),
          canPark,
          resume: carryOn,
          signal,
        });
    for (;;) {
      const next = await run.next();
      if (next.done) {
        result = next.value;
        parked = result.parked ?? null;
        break;
      }
      const event = next.value;
      if (event.t === "meta" && event.model) model = event.model;
      turn = foldEvent(turn, event);
      // The reply's own meta (run id, model) is kept server-side; the browser has the thread's.
      if (event.t !== "meta") yield event;
    }
  } catch (error) {
    if (!signal.aborted) {
      const event: AiStreamEvent =
        error instanceof AppError
          ? { t: "error", code: error.code, message: error.message }
          : { t: "error", code: "internal", message: "Something went wrong. Try again." };
      if (!(error instanceof AppError)) console.error("chat turn failed", error);
      turn = foldEvent(turn, event);
      yield event;
    }
  } finally {
    if (signal.aborted && !turn.finish) turn = { ...turn, finish: "cancelled" };
    // Paused, the reply is saved as it stands, its waiting step still running, for anyone who
    // opens the conversation meanwhile; it is completed in place when it carries on.
    turn = parked ? { ...turn, paused: true } : settleTurn({ ...turn, paused: undefined });
    const save = saveAssistantMessage({
      id: replyId,
      threadId: thread.id,
      workspaceId: ai.workspaceId,
      turn,
      context: parked
        ? []
        : (result?.context ??
          (turnText(turn) ? [{ role: "assistant", content: turnText(turn) }] : [])),
      model,
      runId: result?.runId ?? null,
    });
    // A closed stream can't wait for the write; the isolate finishes it.
    if (signal.aborted) waitUntil(save.catch((e) => console.error("save reply failed", e)));
    else
      savedId = await save.catch((e) => {
        console.error("save reply failed", e);
        return null;
      });
  }
  if (parked && hooks.onPark) {
    // The title is written now, so a conversation that waits on another agent has one.
    if (prepared.isNew && !titled && !signal.aborted) {
      const title = (await titleWork) ?? fallbackTitle(input.prompt);
      await setThreadTitle(thread.id, title);
      titled = true;
      yield { t: "meta", threadId: thread.id, title };
    }
    await hooks.onPark({ run: parked, replyId, titled });
    return;
  }

  // The stored id of the reply, for "Save as page".
  if (savedId) yield { t: "meta", messageId: savedId, ...(result ? { runId: result.runId } : {}) };

  if (prepared.isNew && !titled && !signal.aborted) {
    const title = (await titleWork) ?? fallbackTitle(input.prompt);
    await setThreadTitle(thread.id, title);
    yield { t: "meta", threadId: thread.id, title };
  } else if (prepared.isNew && !titled) {
    waitUntil(setThreadTitle(thread.id, fallbackTitle(input.prompt)));
  }
}

async function extraTools(ai: ResolvedAi, actor: AgentActor) {
  const [connections, agents] = await Promise.all([
    ai.features.connectors
      ? connectionTools({ ai, userId: actor.user.id }).catch(() => [])
      : Promise.resolve([]),
    ai.features.customAgents
      ? subAgentTools({ ai, actor, agentId: null, depth: 0 }).catch(() => [])
      : Promise.resolve([]),
  ]);
  return [...connections, ...agents];
}

/** The agent a conversation is with, for the header and replies. */
export async function agentHeader(workspaceId: string, agentId: string) {
  const row = await first<{
    id: string;
    name: string;
    icon: string | null;
    description: string;
    config_json: string | null;
  }>(
    "SELECT id, name, icon, description, config_json FROM ai_agents WHERE id = ? AND workspace_id = ?",
    [agentId, workspaceId],
  );
  if (!row) return null;
  const { config_json, ...agent } = row;
  let config: { conversation?: "threads" | "continuous" } = {};
  try {
    config = JSON.parse(config_json ?? "{}") ?? {};
  } catch {}
  // One conversation per person: the chat is the agent itself, like messaging someone.
  return { ...agent, oneConversation: keepsOneConversation(config) };
}
