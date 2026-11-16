import type { AiEffort, AiStreamEvent, AiUsage, AiUsageKind } from "@/ai/types";
import type { SessionUser } from "../../auth/session";
import type { AgentToolset, AiRunStatus, AiRunTrigger, WorkspaceRole } from "../../db/schema";
import type { DelegatedTask, Delegations } from "../agents/delegate";
import type { ResolvedAi } from "../config";
import type { ChatMessage, ContentPart } from "../openrouter";
import type { KnownUrls } from "./known-urls";

/**
 * The contract between the agent loop (run.ts), the things that give it tools (workspace tools,
 * tool connections, sub-agents) and the things that start it (chat, custom agents, the API).
 */

/** Whose permissions a run acts with. An agent can never do what this person could not. */
export type AgentActor = {
  user: SessionUser;
  role: WorkspaceRole;
};

/** A further limit on top of the actor's own access, for custom agents scoped to some pages. */
export type AgentScope = {
  /** When set, only these pages and everything under them. */
  pageIds: string[];
  /** When set, also everything in these teamspaces. */
  teamspaceIds: string[];
};

export type ToolContext = {
  ai: ResolvedAi;
  actor: AgentActor;
  workspaceId: string;
  runId: string;
  /** The custom agent this run belongs to, if any. */
  agentId: string | null;
  /** The conversation this run belongs to, if it has one. */
  threadId?: string | null;
  /** The page the person had open when they asked, if any. */
  pageId: string | null;
  scope: AgentScope | null;
  /** 0 for a top-level run; a sub-agent runs at its caller's depth + 1. */
  depth: number;
  signal: AbortSignal;
  /** Sends an event to whoever is watching the run (sources, created pages, suggestions). */
  emit: (event: AiStreamEvent) => void;
  /** Adds a sub-call's cost to this run's total (sub-agents, images made by a tool). */
  addUsage: (usage: AiUsage) => void;
  /**
   * Registers a source and returns its citation number for this run, emitting the `cite` event
   * the first time. The same page or URL always gets the same number. Optional so callers that
   * build a context by hand (tests, sub-agents) need not supply it; tools fall back to no number.
   */
  cite?: (source: { pageId?: string; url?: string; title: string; icon?: unknown }) => number;
  /**
   * Links this run has seen where it may trust them (see `known-urls.ts`). `read_url` and
   * `view_image` open only these. Unset outside the loop (a test calling a tool directly).
   */
  knownUrls?: KnownUrls;
  /** What started this run. A run another agent started may not write to the agent's memory. */
  trigger?: AiRunTrigger;
  /**
   * The agent's own page, set only when this run may remember and forget (see
   * `agents/page-run.ts`). `remember` and `forget` act on this page and no other.
   */
  memoryPageId?: string | null;
  /**
   * Every page this run has read or been shown: cited sources, the page the person had open,
   * page ids in the prompt and the earlier turns, and what a sub-agent read. `remember` is
   * refused when anyone who can open the agent's page can't open one of these. Unset outside the
   * loop (a test calling a tool directly).
   */
  readPageIds?: Set<string>;
  /**
   * Ties this call's step to a conversation it started (another agent's run), so the person can
   * follow it while it works and reread it afterwards. Set per call by the loop.
   */
  linkThread?: (threadId: string) => void;
  /**
   * The run is hosted by a conversation's Durable Object, which can sleep while a slow tool
   * (another agent) does its work in the queue instead of waiting in memory. A tool that sees
   * this may answer with `ToolResult.parked` rather than doing the work itself.
   */
  canPark?: boolean;
  /** Other agents this run started without waiting (`start_agent_task`). */
  delegations?: Delegations;
  /**
   * Answers from those agents that reached a conversation's object while this run was
   * working, by task id. Unset anywhere else.
   */
  delivered?: () => Record<string, ParkedResult>;
  /**
   * Set when this run is an agent another one started without waiting: sends the caller a
   * message mid-task (a question, an early finding), which reaches it however it is placed.
   */
  toCaller?: (text: string) => Promise<void>;
};

/**
 * Work a tool handed off instead of doing in the run (see `ToolContext.canPark`): the job that
 * does it, sent to the queue once the run has saved where it is, or the answers it waits for
 * from agents already working (`awaits`, task ids), with nothing to send. Whatever finishes
 * the work resumes the run with a `ParkedResult` for this call.
 */
export type ParkedWork = { job?: Record<string, unknown>; awaits?: string[] };

/** What a parked call came back with: its tool result, and what it read and spent. */
export type ParkedResult = {
  content: string;
  detail?: string;
  isError?: boolean;
  threadId?: string;
  usage?: AiUsage;
  readPageIds?: string[];
};

/**
 * Where a run stood when it parked: everything the loop holds that it can't rebuild from its
 * input, as plain JSON. Tools, the system prompt and the budget are rebuilt on resume.
 */
export type RunCheckpoint = {
  runId: string;
  startedAt: string;
  steps: number;
  /** All the run's own model usage so far, and how much of it has been billed. */
  own: AiUsage;
  billed: AiUsage;
  extra: AiUsage;
  textParts: string[];
  finalStepText: string;
  /** This turn in provider format, as `RunResult.context` will carry it. */
  turn: ChatMessage[];
  actions: Record<string, unknown>[];
  details: string[];
  readPageIds: string[];
  cites: [string, number][];
  knownUrls: string[];
  /** Deferred tools loaded so far, in the order they were loaded. */
  loaded: string[];
  seen: [string, number][];
  refusals: number;
  nudged: boolean;
  /** Agents started without waiting, and whether this run has read their answers. */
  delegated?: DelegatedTask[];
  /** Messages from those agents already read (see `Delegations.note`). */
  notesSeen?: string[];
  /** The conversation the model sees after the system prompt, up to the step that parked. */
  messages: ChatMessage[];
  /** That step: its calls in the order asked, the results already in, and the ones parked. */
  pending: {
    calls: { id: string; type: "function"; function: { name: string; arguments: string } }[];
    results: Record<string, string>;
    parked: string[];
  };
};

/** A run that parked: its checkpoint, and the work to send to the queue, by call id. */
export type ParkedRun = { checkpoint: RunCheckpoint; work: Record<string, ParkedWork> };

export type ToolResult = {
  /** What the model reads back. Keep it compact: it is paid for on every later step. */
  content: string;
  /** One line for the step in the UI once it is done ("3 pages", "Created “Launch plan”"). */
  detail?: string;
  /** True when the tool failed in a way the model should see and can recover from. */
  isError?: boolean;
  /**
   * Pictures for the model to look at, as `data:` URLs. Tool results are text-only, so the loop
   * attaches these as one user message right after the step's tool results.
   */
  images?: string[];
  /**
   * Files for the model to read (`read_file`): parts with `easel-file:` references, resolved
   * when sent (see `attachments.ts`), attached the same way as `images`.
   */
  files?: ContentPart[];
  /** The page this call changed, for `ai_actions`, when it isn't one its arguments name. */
  target?: { type: string; id: string };
  /** Not done here: handed to the queue while the run sleeps (see `ToolContext.canPark`). */
  parked?: ParkedWork;
};

export type AgentTool = {
  /** `[a-z0-9_]{1,64}`. Connection tools are namespaced by the caller. */
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
  /**
   * read: looks at the workspace. write: changes it (logged to `ai_actions`, and subject to the
   * workspace's AI permissions). external: sends data outside Easel (logged too).
   */
  kind: "read" | "write" | "external";
  /**
   * Deferred: the run lists it by name and `summary` in its system prompt and sends the full
   * definition only once the model has loaded it (`load_tools`), called it, or was preloaded
   * with it. Deferring changes *when* a definition is sent, never *whether* the run may use the
   * tool: the permission and toolset checks that build the tool list have already run.
   */
  defer?: true;
  /**
   * One line, at most about 80 characters, saying when to reach for the tool. It is all the model
   * sees of a deferred tool until it loads it, so lead with the job, not the arguments.
   */
  summary?: string;
  /**
   * The heading a deferred tool is listed under in the menu ("Building", "Pages"; a connection
   * uses "Connected tools: <its name>"). Tools without one go under "More".
   */
  group?: string;
  /** Present-tense line shown while it runs: "Searching for “Q3 roadmap”". */
  label: (args: Record<string, unknown>) => string;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
};

export type RunAgentInput = {
  ai: ResolvedAi;
  actor: AgentActor;
  /** What the run is billed as. */
  kind: AiUsageKind;
  trigger: AiRunTrigger;
  model: string;
  /** Instructions added after Easel's own system prompt (a custom agent's, a skill's, a mode's). */
  instructions?: string;
  /** Earlier turns of the conversation, oldest first, in provider format. */
  history?: ChatMessage[];
  /** The new message. */
  prompt: string;
  /** The new message with pictures or documents beside its words (`prompt` is its text). */
  promptParts?: ContentPart[];
  /** Built-in tool groups to offer. The workspace's AI permissions still apply on top. */
  toolsets: AgentToolset[];
  /** Tools beyond the built-in ones: tool connections, sub-agents. */
  extraTools?: AgentTool[];
  /** Built-in tools to leave out of an otherwise full toolset (by name). */
  omitTools?: string[];
  /**
   * Deferred tools to send from the first step, because the caller knows the run will need them
   * (research reads links and looks at images; a comment mention comments). Names the run may not
   * use, or that are not deferred, are ignored. Tools the conversation so far has already called
   * are preloaded as well, without being listed here.
   */
  preload?: string[];
  agentId?: string | null;
  /**
   * What the agent calls itself: a custom agent's own name. Unset means "Easel Agent" for the
   * personal agent and a generic name for a custom agent nobody named.
   */
  agentName?: string | null;
  /**
   * The IANA time zone of the person the run is for (their browser's, or a schedule's), so
   * "today" and "this week" mean their day rather than UTC's. Ignored when it isn't a real zone.
   */
  timeZone?: string | null;
  threadId?: string | null;
  pageId?: string | null;
  scope?: AgentScope | null;
  /** Hard stop on model round-trips. Defaults to 30; research runs ask for more. */
  maxSteps?: number;
  /** The host can sleep while slow tools work elsewhere (see `ToolContext.canPark`). */
  canPark?: boolean;
  /** Carries on a run that parked, with what its parked calls came back with, by call id. */
  resume?: { checkpoint: RunCheckpoint; results: Record<string, ParkedResult> };
  /** See `ToolContext.delivered`. */
  delivered?: () => Record<string, ParkedResult>;
  /** See `ToolContext.toCaller`. */
  toCaller?: (text: string) => Promise<void>;
  /**
   * A run row reserved before the run could start (another agent's, waiting in the queue), so
   * its conversation reads as working from the moment it was asked. The run takes it over.
   */
  runId?: string;
  /**
   * The word a background run answers with when there is nothing to say (check-ins, watches).
   * Such a run is never pushed for a reply it didn't write, and is reminded of the word on its
   * last step.
   */
  quietReply?: string;
  /** Thinking effort for this run. Unset uses the workspace's default ("auto" sends nothing). */
  effort?: AiEffort;
  /**
   * Called at the start of every step: messages the person sent while the run was working (or,
   * for an agent another one started, that agent's messages). They are shown to the model as
   * new user messages before its next move.
   */
  interjections?: () => string[] | Promise<string[]>;
  /** Stop once the run has cost this much, whatever the workspace budget says. */
  maxCostMicros?: number;
  parentRunId?: string | null;
  depth?: number;
  signal?: AbortSignal;
};

export type RunResult = {
  runId: string;
  status: AiRunStatus;
  /** The final answer as markdown. */
  text: string;
  /**
   * What the last step said, apart from what earlier steps said while they called tools ("Let
   * me check…"): a background run is judged by its answer, and its thinking aloud is kept apart.
   */
  finalText?: string;
  /** What earlier steps said alongside their tool calls, in order. */
  thoughts?: string;
  /** Set when the run parked instead of finishing: resume it with `RunAgentInput.resume`. */
  parked?: ParkedRun;
  /** This turn in provider format (assistant messages and tool results), for the next turn. */
  context: ChatMessage[];
  usage: AiUsage;
  steps: number;
  error: string | null;
  /** Pages the run read, so a caller that used it as a sub-agent counts them as its own reading. */
  readPageIds?: string[];
};

/** How deep sub-agents may nest. An agent calling itself in a loop stops here. */
export const MAX_AGENT_DEPTH = 3;
