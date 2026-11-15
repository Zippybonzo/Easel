import type { AiStreamEvent, AiUsage } from "@/ai/types";
import { AppError } from "@/lib/errors";
import { prepareChatTurn, streamChatTurn, timeZoneInput } from "@/server/ai/agent/chat";
import { sseResponse } from "@/server/ai/complete";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({
  /** What to ask or tell the agent. */
  input: z.string().trim().min(1).max(20_000),
  /** A custom agent's id. Leave out for Easel Agent. */
  agent: z.string().max(64).nullable().optional(),
  /** Continue this conversation. Leave out to start one; its id comes back as `thread`. */
  thread: z.string().max(64).nullable().optional(),
  model: z.string().min(3).max(200).nullable().optional(),
  mode: z.enum(["ask", "research"]).default("ask"),
  /** A page the request is about. */
  page: z.string().max(64).nullable().optional(),
  /** The caller's IANA time zone, so “today” means their day. Optional; UTC when left out. */
  timeZone: timeZoneInput,
  /** true: `text/event-stream` of events as they happen. false: one JSON reply at the end. */
  stream: z.boolean().default(false),
});

type Source = { n: number; title: string; pageId?: string; url?: string };
type Artifact = { kind: string; id: string; title: string; url?: string };

/**
 * Runs Easel Agent or a custom agent from your own code and returns (or streams) what it did.
 * The agent acts as the owner of the token, exactly as it would for them in the app, and the
 * conversation appears in their history, so a person can pick it up where your code left off.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const input = await parseBody(request, body);
  const ai = await requireAi(
    ctx,
    input.agent ? "customAgents" : input.mode === "research" ? "research" : "agent",
  );
  if (!ai.features.api)
    throw new AppError("forbidden", "The agent API is turned off in this workspace");
  const turn = {
    ai,
    actor: { user: ctx.user, role: ctx.role },
    threadId: input.thread ?? ("new" as const),
    prompt: input.input,
    model: input.model ?? null,
    mode: input.mode ?? ("ask" as const),
    pageId: input.page ?? null,
    agentId: input.agent ?? null,
    timeZone: input.timeZone,
  };
  const prepared = await prepareChatTurn(turn);
  if (input.stream)
    return sseResponse((signal) => streamChatTurn(turn, prepared, signal), {
      signal: request.signal,
    });

  let text = "";
  let thread: string | null = null;
  let run: string | null = null;
  let model: string | null = null;
  let usage: AiUsage | null = null;
  let finish: Extract<AiStreamEvent, { t: "done" }>["finish"] = "stop";
  const sources: Source[] = [];
  const artifacts: Artifact[] = [];
  const steps: { tool: string; detail?: string; error?: boolean }[] = [];
  for await (const event of streamChatTurn(turn, prepared, request.signal)) {
    if (event.t === "text") text += event.v;
    else if (event.t === "meta") {
      thread = event.threadId ?? thread;
      run = event.runId ?? run;
      model = event.model ?? model;
    } else if (event.t === "cite")
      sources.push({ n: event.n, title: event.title, pageId: event.pageId, url: event.url });
    else if (event.t === "artifact")
      artifacts.push({ kind: event.kind, id: event.id, title: event.title, url: event.url });
    else if (event.t === "tool" && event.state !== "running")
      steps.push({
        tool: event.name,
        detail: event.detail,
        error: event.state === "error" || undefined,
      });
    else if (event.t === "done") {
      usage = event.usage;
      finish = event.finish;
    } else if (event.t === "error")
      throw new AppError(
        event.code === "ai_over_budget" ? "ai_over_budget" : "upstream_failed",
        event.message,
      );
  }
  return json({ thread, run, model, output: text, sources, artifacts, steps, finish, usage });
});
