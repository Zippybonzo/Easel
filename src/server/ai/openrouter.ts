import type { AiUsage } from "@/ai/types";
import { AppError } from "@/lib/errors";
import { env } from "../cf";

/**
 * The only file that talks to OpenRouter (`pnpm audit:ai` fails the build if another one does).
 *
 * Plain `fetch`, no SDK: an SDK would be the largest thing in the Worker bundle, and all Easel
 * needs is chat completions, the model list and the image endpoint. Streaming responses are
 * read as they arrive and never buffered, so a long generation costs the Worker I/O wait (free)
 * rather than CPU time or memory.
 */

const DEFAULT_BASE = "https://openrouter.ai/api/v1";

export const openRouterConfigured = (): boolean => !!env().OPENROUTER_API_KEY;

const baseUrl = (): string => (env().OPENROUTER_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");

function headers(json = true): Record<string, string> {
  const key = env().OPENROUTER_API_KEY;
  if (!key) throw new AppError("ai_unavailable", "AI isn’t set up on this Easel yet");
  let referer = "https://easel.invalid";
  try {
    referer = new URL(env().APP_URL).origin;
  } catch {
    // An unset APP_URL only loses attribution.
  }
  return {
    authorization: `Bearer ${key}`,
    "http-referer": referer,
    "x-title": "Easel",
    ...(json ? { "content-type": "application/json" } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Types (the subset of the Chat Completions format Easel uses)

export type TextPart = { type: "text"; text: string };
export type ImagePart = { type: "image_url"; image_url: { url: string } };
/** A document (a PDF), read by OpenRouter's file parser for models that can't read it. */
export type FilePart = { type: "file"; file: { filename: string; file_data: string } };
export type ContentPart = TextPart | ImagePart | FilePart;

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type FunctionTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
/** Tools OpenRouter runs itself, such as `openrouter:web_search`. */
export type ServerTool = { type: `openrouter:${string}`; parameters?: Record<string, unknown> };
export type Tool = FunctionTool | ServerTool;

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  tools?: Tool[];
  toolChoice?: "auto" | "none" | "required";
  temperature?: number;
  maxTokens?: number;
  /** A JSON schema the reply must match (`structured_outputs`), or plain JSON mode. */
  json?: { name: string; schema: Record<string, unknown> } | true;
  reasoning?: { effort?: "minimal" | "low" | "medium" | "high"; exclude?: boolean };
  /** Route only to providers that keep nothing after the request. */
  zeroRetention?: boolean;
  /** Prefer the provider that answers soonest over the cheapest (the default). */
  fastest?: boolean;
  /** Groups a conversation so provider caches are reused across its turns. */
  sessionId?: string;
  /** Mark the growing prefix as cacheable. Worth it for multi-turn work, not for one-shots. */
  cache?: boolean;
  /** A stable, opaque id for abuse tracking. Never an email or a name. */
  user?: string;
  signal?: AbortSignal;
};

export type FinishReason = "stop" | "length" | "tool_calls" | "content_filter" | "error";

export type ChatResult = {
  content: string;
  toolCalls: ToolCall[];
  usage: AiUsage;
  model: string;
  finish: FinishReason;
};

export type ChatStreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  /** Sent once per tool call as soon as its name is known, so the UI can show it starting. */
  | { type: "tool_start"; index: number; id: string; name: string }
  /** A web source a server tool (`openrouter:web_search`) used, sent once per URL. */
  | { type: "citation"; url: string; title: string }
  | ({ type: "done" } & ChatResult);

// ---------------------------------------------------------------------------------------------
// Requests

function body(req: ChatRequest, stream: boolean): string {
  const out: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream,
  };
  if (req.tools?.length) {
    out.tools = req.tools;
    if (req.toolChoice) out.tool_choice = req.toolChoice;
  }
  if (req.temperature !== undefined) out.temperature = req.temperature;
  if (req.maxTokens) out.max_tokens = req.maxTokens;
  if (req.json === true) out.response_format = { type: "json_object" };
  else if (req.json)
    out.response_format = {
      type: "json_schema",
      json_schema: { name: req.json.name, strict: true, schema: req.json.schema },
    };
  if (req.reasoning) out.reasoning = req.reasoning;
  if (req.zeroRetention || req.fastest)
    out.provider = {
      ...(req.zeroRetention ? { zdr: true } : {}),
      ...(req.fastest ? { sort: "latency" } : {}),
    };
  if (req.sessionId) out.session_id = req.sessionId;
  if (req.cache) out.cache_control = { type: "ephemeral" };
  if (req.user) out.user = req.user;
  // A PDF in the conversation is turned into text by OpenRouter for models that can't read
  // one; the plain-text engine is free.
  if (
    req.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "file"))
  )
    out.plugins = [{ id: "file-parser", pdf: { engine: "pdf-text" } }];
  return JSON.stringify(out);
}

type RawUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
};

export function toUsage(raw: RawUsage | null | undefined): AiUsage {
  return {
    promptTokens: raw?.prompt_tokens ?? 0,
    completionTokens: raw?.completion_tokens ?? 0,
    cachedTokens: raw?.prompt_tokens_details?.cached_tokens ?? 0,
    costMicros: Math.max(0, Math.round((raw?.cost ?? 0) * 1_000_000)),
  };
}

const finishOf = (raw: unknown): FinishReason =>
  raw === "length" || raw === "tool_calls" || raw === "content_filter" || raw === "error"
    ? raw
    : "stop";

export const MODEL_UNAVAILABLE =
  "That model isn’t available right now. Try another one, or check the privacy setting if zero retention is on.";

/**
 * Models the provider just said it can't serve (retired, or no endpoint under this workspace's
 * privacy setting), remembered in this isolate for a while. Work nobody is watching (an agent
 * answering in chat or a comment) moves on to the next model instead of failing every time
 * until an admin notices. See `liveModels` in ai/config.
 */
const unavailable = new Map<string, number>();
const UNAVAILABLE_FOR_MS = 30 * 60_000;

export function modelUnavailable(model: string): boolean {
  const until = unavailable.get(model);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  unavailable.delete(model);
  return false;
}

export const isModelUnavailable = (error: unknown): boolean =>
  error instanceof AppError &&
  (error.details as { providerStatus?: number } | undefined)?.providerStatus === 404;

async function postFor(req: ChatRequest, stream: boolean): Promise<Response> {
  try {
    return await post("/chat/completions", body(req, stream), req.signal);
  } catch (error) {
    if (isModelUnavailable(error)) {
      if (unavailable.size > 200) unavailable.clear();
      unavailable.set(req.model, Date.now() + UNAVAILABLE_FOR_MS);
    }
    throw error;
  }
}

/**
 * Turns a provider failure into something a person can act on. The provider's own wording is
 * written to the log for whoever runs the deployment and never shown: it is written for
 * developers, names upstream vendors, and is not ours to vouch for.
 */
export function providerError(status: number, payload: unknown): AppError {
  const detail =
    (payload as { error?: { message?: string } } | null)?.error?.message?.slice(0, 300) ?? "";
  if (detail) console.warn("ai provider error", status, detail);
  if (status === 401)
    return new AppError(
      "ai_unavailable",
      "The AI provider rejected Easel’s key. A platform admin needs to check it.",
    );
  if (status === 403)
    return new AppError(
      "ai_unavailable",
      "The AI provider refused this request. Try rewording it, or try another model.",
    );
  if (status === 402)
    return new AppError(
      "ai_unavailable",
      "The AI provider account is out of credit. A platform admin needs to top it up.",
    );
  if (status === 404)
    return new AppError("ai_unavailable", MODEL_UNAVAILABLE, { providerStatus: 404 });
  if (status === 408 || status === 504)
    return new AppError("upstream_failed", "The model took too long to answer. Try again.");
  if (status === 413)
    return new AppError(
      "bad_request",
      "That is more than this model can read at once. Try a shorter selection or a model with a larger context.",
    );
  if (status === 429)
    return new AppError("rate_limited", "The model is busy right now. Try again in a moment.");
  if (status === 400)
    return new AppError(
      "bad_request",
      "The model couldn’t accept that request. Try again, or try another model.",
    );
  return new AppError("upstream_failed", "The AI provider had a problem. Try again.");
}

async function post(path: string, payload: string, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: headers(),
      body: payload,
      signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw new AppError("upstream_failed", "Couldn’t reach the AI provider. Try again.");
  }
  if (!res.ok) throw providerError(res.status, await res.json().catch(() => null));
  return res;
}

/** One complete reply. For short, structured work (autofill, titles, classification). */
export async function chat(req: ChatRequest): Promise<ChatResult> {
  const res = await postFor(req, false);
  const data = (await res.json()) as {
    model?: string;
    error?: { message?: string; code?: number };
    choices?: {
      finish_reason?: string;
      message?: { content?: string | null; tool_calls?: ToolCall[] };
    }[];
    usage?: RawUsage;
  };
  if (data.error) throw providerError(Number(data.error.code) || 502, data);
  const choice = data.choices?.[0];
  return {
    content: choice?.message?.content ?? "",
    toolCalls: choice?.message?.tool_calls ?? [],
    usage: toUsage(data.usage),
    model: data.model ?? req.model,
    finish: finishOf(choice?.finish_reason),
  };
}

/**
 * A streamed reply. Yields text as it arrives and finishes with one `done` event carrying the
 * whole message, any tool calls and what it cost. Throws on a provider error, including one
 * that arrives mid-stream.
 */
export async function* chatStream(req: ChatRequest): AsyncGenerator<ChatStreamEvent> {
  const res = await postFor(req, true);
  if (!res.body) throw new AppError("upstream_failed", "The AI provider sent an empty response.");

  let content = "";
  let usage: RawUsage | null = null;
  let model = req.model;
  let finish: FinishReason = "stop";
  const calls: ToolCall[] = [];
  const cited = new Set<string>();

  for await (const data of sseData(res.body)) {
    if (data === "[DONE]") break;
    let chunk: any;
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error) throw providerError(Number(chunk.error.code) || 502, chunk);
    if (chunk.model) model = chunk.model;
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finish = finishOf(choice.finish_reason);
    const delta = choice.delta ?? {};
    for (const note of [...(delta.annotations ?? []), ...(choice.message?.annotations ?? [])]) {
      const url = note?.type === "url_citation" ? note.url_citation?.url : null;
      if (typeof url !== "string" || !/^https?:\/\//.test(url) || cited.has(url)) continue;
      cited.add(url);
      const title = String(note.url_citation?.title || url).slice(0, 200);
      yield { type: "citation", url, title };
    }
    if (typeof delta.reasoning === "string" && delta.reasoning)
      yield { type: "reasoning", delta: delta.reasoning };
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      yield { type: "text", delta: delta.content };
    }
    for (const part of delta.tool_calls ?? []) {
      const index = typeof part.index === "number" ? part.index : calls.length;
      let call = calls[index];
      if (!call) {
        call = {
          id: part.id ?? `call_${index}`,
          type: "function",
          function: { name: "", arguments: "" },
        };
        calls[index] = call;
      }
      if (part.id) call.id = part.id;
      if (part.function?.name) {
        const announced = !!call.function.name;
        call.function.name += part.function.name;
        if (!announced) yield { type: "tool_start", index, id: call.id, name: call.function.name };
      }
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
    }
  }

  const toolCalls = calls.filter(Boolean);
  yield {
    type: "done",
    content,
    toolCalls,
    usage: toUsage(usage),
    model,
    finish: toolCalls.length && finish === "stop" ? "tool_calls" : finish,
  };
}

/** The `data:` payloads of a server-sent event stream, decoded incrementally. */
export async function* sseData(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) yield line.slice(5).trimStart();
        newline = buffer.indexOf("\n");
      }
    }
    const rest = buffer.trim();
    if (rest.startsWith("data:")) yield rest.slice(5).trimStart();
  } finally {
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------------------------------------
// Images

export type ImageRequest = {
  model: string;
  prompt: string;
  /** "16:9" and the like; which ones a model takes varies (see `fitAspectRatio`). */
  aspectRatio?: string;
  /** Images to edit or take as reference: https URLs or data URLs. */
  references?: string[];
  zeroRetention?: boolean;
  signal?: AbortSignal;
};

export type GeneratedImage = { bytes: Uint8Array; mediaType: string };

/**
 * A failed image request, with the provider's HTTP status (0 when it never answered), so the
 * caller can tell a busy or broken model, worth another try, from a request it won't accept.
 */
export type ImageError = AppError & { providerStatus: number };

const imageError = (status: number, payload: unknown): ImageError =>
  Object.assign(providerError(status, payload), { providerStatus: status });

export async function generateImage(
  req: ImageRequest,
): Promise<{ images: GeneratedImage[]; usage: AiUsage }> {
  const payload: Record<string, unknown> = { model: req.model, prompt: req.prompt, n: 1 };
  if (req.aspectRatio) payload.aspect_ratio = req.aspectRatio;
  if (req.references?.length)
    payload.input_references = req.references.map((url) => ({
      type: "image_url",
      image_url: { url },
    }));
  if (req.zeroRetention) payload.provider = { zdr: true };
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/images`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(payload),
      signal: req.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw Object.assign(
      new AppError("upstream_failed", "Couldn’t reach the AI provider. Try again."),
      { providerStatus: 0 },
    );
  }
  if (!res.ok) throw imageError(res.status, await res.json().catch(() => null));
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; code?: number };
    data?: { b64_json?: string; media_type?: string }[];
    usage?: RawUsage;
  };
  if (data.error) throw imageError(Number(data.error.code) || 502, data);
  const images = (data.data ?? [])
    .filter((image) => typeof image.b64_json === "string" && image.b64_json)
    .map((image) => ({
      bytes: base64ToBytes(image.b64_json as string),
      mediaType: image.media_type ?? sniffImageType(image.b64_json as string),
    }));
  return { images, usage: toUsage(data.usage) };
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sniffImageType(b64: string): string {
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("UklGR")) return "image/webp";
  if (b64.startsWith("PHN2Zy") || b64.startsWith("PD94bWwg")) return "image/svg+xml";
  return "image/png";
}

// ---------------------------------------------------------------------------------------------
// Catalog and account

/** The raw model list. Parsed and slimmed in `catalog.ts`; nothing else should call this. */
export async function fetchModelList(): Promise<unknown[]> {
  let res: Response;
  try {
    // Public endpoint: no key needed, so the catalog loads before AI is configured. Without a
    // filter it lists only models that write text, which leaves out every image model that
    // only draws (FLUX, Recraft, Seedream, GPT Image…); asking for both brings them in.
    res = await fetch(`${baseUrl()}/models?output_modalities=text,image`, {
      headers: { accept: "application/json" },
    });
  } catch {
    throw new AppError("upstream_failed", "Couldn’t reach OpenRouter to load the model list.");
  }
  if (!res.ok) throw providerError(res.status, await res.json().catch(() => null));
  const data = (await res.json()) as { data?: unknown[] };
  return Array.isArray(data.data) ? data.data : [];
}

/**
 * The image router's own list (`/images/models`): which models `/images` serves, with the
 * parameters each takes. Public like the model list. Empty when it can't be read, which the
 * catalog takes as "no extra knowledge" rather than "no image models".
 */
export async function fetchImageModelList(): Promise<unknown[]> {
  try {
    const res = await fetch(`${baseUrl()}/images/models`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: unknown[] };
    return Array.isArray(data.data) ? data.data : [];
  } catch {
    return [];
  }
}

/**
 * Which models have at least one Zero Data Retention endpoint (`/endpoints/zdr`), by model id.
 * Public like the model lists. Null when it can't be read, which the catalog takes as "unknown"
 * rather than "none": a workspace with zero retention on then sees every model, as before.
 */
export async function fetchZdrModelIds(): Promise<Set<string> | null> {
  try {
    const res = await fetch(`${baseUrl()}/endpoints/zdr`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: { model_id?: unknown }[] };
    if (!Array.isArray(data.data)) return null;
    const ids = new Set<string>();
    for (const endpoint of data.data)
      if (typeof endpoint?.model_id === "string") ids.add(endpoint.model_id);
    return ids.size ? ids : null;
  } catch {
    return null;
  }
}

export type KeyStatus = {
  configured: boolean;
  ok: boolean;
  label: string | null;
  /** US dollars spent on this key, and its limit if it has one. */
  usage: number | null;
  limit: number | null;
  limitRemaining: number | null;
  freeTier: boolean;
  error: string | null;
};

/** What the admin console shows about the key, without ever returning the key itself. */
export async function keyStatus(): Promise<KeyStatus> {
  const empty: KeyStatus = {
    configured: openRouterConfigured(),
    ok: false,
    label: null,
    usage: null,
    limit: null,
    limitRemaining: null,
    freeTier: false,
    error: null,
  };
  if (!empty.configured) return empty;
  try {
    const res = await fetch(`${baseUrl()}/key`, { headers: headers(false) });
    if (!res.ok) {
      const err = providerError(res.status, await res.json().catch(() => null));
      return { ...empty, error: err.message };
    }
    const { data } = (await res.json()) as {
      data?: {
        label?: string;
        usage?: number;
        limit?: number | null;
        limit_remaining?: number | null;
        is_free_tier?: boolean;
      };
    };
    return {
      ...empty,
      ok: true,
      label: data?.label ?? null,
      usage: typeof data?.usage === "number" ? data.usage : null,
      limit: typeof data?.limit === "number" ? data.limit : null,
      limitRemaining: typeof data?.limit_remaining === "number" ? data.limit_remaining : null,
      freeTier: !!data?.is_free_tier,
    };
  } catch (error) {
    return { ...empty, error: (error as Error).message };
  }
}
