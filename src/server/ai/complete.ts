import type { AiStreamEvent, AiUsage, AiUsageKind } from "@/ai/types";
import { ZERO_USAGE } from "@/ai/types";
import { AppError } from "@/lib/errors";
import type { ResolvedAi } from "./config";
import { type ChatMessage, type ChatRequest, chat, chatStream } from "./openrouter";
import { recordUsage } from "./usage";

/**
 * Single-shot generation with metering built in. Anything that is one prompt and one reply
 * (writing tools, AI blocks, autofill, titles, formula help) goes through here; the agent loop
 * (src/server/ai/agent) drives `chatStream` itself because it needs the tool calls.
 */

export type Billing = {
  ai: ResolvedAi;
  kind: AiUsageKind;
  userId?: string | null;
  agentId?: string | null;
};

export type CompletionInput = Billing & {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  json?: ChatRequest["json"];
  signal?: AbortSignal;
};

/** A stable, opaque per-person id for the provider's abuse tracking. */
export const providerUserId = (workspaceId: string, userId?: string | null): string =>
  `easel:${workspaceId.slice(-8)}:${(userId ?? "system").slice(-8)}`;

function request(input: CompletionInput): ChatRequest {
  return {
    model: input.model,
    messages: input.messages,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    json: input.json,
    zeroRetention: input.ai.settings.privacy.zeroRetention,
    user: providerUserId(input.ai.workspaceId, input.userId),
    // Thinking is as good as off for single shots: it is paid output, and waiting, that the
    // reader never sees. ("low" still thinks first; "minimal" is the floor for most models.)
    reasoning: { effort: "minimal", exclude: true },
    // Someone is watching a spinner: take the provider that answers soonest, not the cheapest.
    fastest: true,
    signal: input.signal,
  };
}

export function bill(billing: Billing, model: string, usage: AiUsage): void {
  if (!usage.promptTokens && !usage.completionTokens && !usage.costMicros) return;
  recordUsage({
    workspaceId: billing.ai.workspaceId,
    kind: billing.kind,
    model,
    userId: billing.userId,
    agentId: billing.agentId,
    usage,
  });
}

/** One complete reply as text. */
export async function generateText(
  input: CompletionInput,
): Promise<{ text: string; usage: AiUsage }> {
  const result = await chat(request(input));
  bill(input, input.model, result.usage);
  return { text: result.content.trim(), usage: result.usage };
}

/**
 * One reply parsed as JSON. Models that cannot do structured output still usually answer with
 * JSON when asked, so a fenced or prefixed object is accepted too.
 */
export async function generateJson<T = unknown>(
  input: CompletionInput & { json: NonNullable<ChatRequest["json"]> },
): Promise<{ value: T; usage: AiUsage }> {
  const model = input.ai.grant.models.find((m) => m.id === input.model);
  const structured = model?.structured ?? true;
  const result = await chat({ ...request(input), json: structured ? input.json : undefined });
  bill(input, input.model, result.usage);
  const value = parseLooseJson<T>(result.content);
  if (value === undefined)
    throw new AppError("upstream_failed", "The model’s answer couldn’t be read. Try again.");
  return { value, usage: result.usage };
}

export function parseLooseJson<T = unknown>(text: string): T | undefined {
  const attempt = (s: string): T | undefined => {
    try {
      return JSON.parse(s) as T;
    } catch {
      return undefined;
    }
  };
  const direct = attempt(text.trim());
  if (direct !== undefined) return direct;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) {
    const inner = attempt(fenced[1].trim());
    if (inner !== undefined) return inner;
  }
  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start !== -1 && end > start) return attempt(text.slice(start, end + 1));
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Streaming to the browser

const encoder = new TextEncoder();

export const sseFrame = (event: AiStreamEvent): Uint8Array =>
  encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

export const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
} as const;

export function streamErrorEvent(error: unknown): AiStreamEvent {
  if (error instanceof AppError) return { t: "error", code: error.code, message: error.message };
  console.error("ai stream error", error);
  return { t: "error", code: "internal", message: "Something went wrong. Try again." };
}

/**
 * Wraps an event generator as a `text/event-stream` response. The generator runs as the client
 * reads, so nothing is buffered, and it is cancelled (its `finally` runs) when the client goes
 * away. A thrown error becomes a final `error` event rather than a broken connection.
 */
export function sseResponse(
  events: (signal: AbortSignal) => AsyncGenerator<AiStreamEvent>,
  init: { signal?: AbortSignal } = {},
): Response {
  const abort = new AbortController();
  init.signal?.addEventListener("abort", () => abort.abort(), { once: true });
  let iterator: AsyncGenerator<AiStreamEvent> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        iterator ??= events(abort.signal);
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(sseFrame(next.value));
      } catch (error) {
        if (!abort.signal.aborted) controller.enqueue(sseFrame(streamErrorEvent(error)));
        controller.close();
      }
    },
    async cancel() {
      abort.abort();
      await iterator?.return?.(undefined).catch(() => {});
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

/**
 * Streams one reply to the browser as `text` events and a closing `done`. Usage is billed
 * whether the reader stays to the end or not: a stream that is cut short is billed for what
 * arrived, estimated from the text when the provider never got to report it.
 */
export function streamText(input: CompletionInput): Response {
  return sseResponse(
    async function* (signal) {
      let usage: AiUsage = ZERO_USAGE;
      let produced = 0;
      let finished = false;
      try {
        for await (const event of chatStream({ ...request(input), signal })) {
          if (event.type === "text") {
            produced += event.delta.length;
            yield { t: "text", v: event.delta };
          } else if (event.type === "done") {
            usage = event.usage;
            finished = true;
            yield { t: "done", usage, finish: event.finish === "length" ? "length" : "stop" };
          }
        }
      } finally {
        if (!finished && produced)
          usage = { ...ZERO_USAGE, completionTokens: Math.ceil(produced / 4) };
        bill(input, input.model, usage);
      }
    },
    { signal: input.signal },
  );
}
