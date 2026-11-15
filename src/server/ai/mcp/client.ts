import { badRequest } from "@/lib/errors";
import { env } from "../../cf";
import { assertPublicHttpUrl } from "../../safe-fetch";

/**
 * A small MCP client: JSON-RPC 2.0 over the Streamable HTTP transport, with plain `fetch`.
 *
 * Only what an agent needs: `initialize`, `notifications/initialized`, `tools/list` and
 * `tools/call`. Responses may be a JSON body or a `text/event-stream`; the `Mcp-Session-Id` the
 * server hands out is carried on every later request. No SDK: this stays a few hundred lines in
 * the Worker bundle.
 *
 * Everything a server sends back is untrusted data. It is size-capped here and is never
 * interpreted as instructions by the callers.
 */

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_DEFAULT_TIMEOUT_MS = 15_000;
export const MCP_CALL_TIMEOUT_MS = 30_000;
/** The most bytes read from any one response. */
export const MCP_MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;
const MAX_TOOLS = 100;
const MAX_TOOL_PAGES = 5;

export class McpError extends Error {
  constructor(
    message: string,
    readonly kind:
      | "http"
      | "rpc"
      | "timeout"
      | "protocol"
      | "too_large"
      | "network"
      | "unauthorized",
    readonly status?: number,
  ) {
    super(message);
  }
}

export type McpToolDescriptor = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
};

export type McpContent = { type: string; text?: string; [key: string]: unknown };
export type McpCallResult = { content: McpContent[]; isError: boolean };

export type McpClientOptions = {
  url: string;
  /** Extra headers, normally the credential. Never logged. */
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  /** A session id from an earlier `initialize`, so a later call can skip it. */
  sessionId?: string | null;
};

/** The URL check every connection uses: public hosts only, https unless this is a test run. */
export function validateMcpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw badRequest("That doesn’t look like a web address");
  }
  const test = env().E2E_TEST_MODE === "1";
  // Test runs talk to a fake server on this machine; nothing else gets to skip the checks.
  const loopback = test && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (!loopback) assertPublicHttpUrl(url.href);
  if (url.protocol !== "https:" && !test)
    throw badRequest("Tool addresses must start with https://");
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw badRequest("Expected an http(s) URL");
  if (url.username || url.password)
    throw badRequest("Put the credential in the token field, not the address");
  return url;
}

const sameOrigin = (a: URL, b: URL) => a.origin === b.origin;

/** `fetch` that re-checks every redirect and never sends the credential to another origin. */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  let url = validateMcpUrl(rawUrl);
  const origin = url;
  let headers = new Headers(init.headers);
  for (let hop = 0; ; hop++) {
    const res = await fetch(url.href, { ...init, headers, redirect: "manual", signal });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {});
      if (hop >= MAX_REDIRECTS)
        throw new McpError("The server redirected too many times", "network");
      if (res.status !== 307 && res.status !== 308)
        throw new McpError("The server redirected somewhere unexpected", "network", res.status);
      url = validateMcpUrl(new URL(location, url).href);
      if (!sameOrigin(origin, url)) {
        headers = new Headers(headers);
        headers.delete("authorization");
        for (const name of [...headers.keys()])
          if (/key|token|secret|auth/i.test(name)) headers.delete(name);
      }
      continue;
    }
    return res;
  }
}

export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new McpError("The response was too large to read", "too_large");
  }
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new McpError("The response was too large to read", "too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

type RpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
  method?: string;
};

/** Reads an event stream until the response to `id` arrives, then stops reading. */
async function readSseResponse(res: Response, id: number, maxBytes: number): Promise<RpcMessage> {
  const reader = res.body?.getReader();
  if (!reader) throw new McpError("The server sent an empty answer", "protocol");
  const decoder = new TextDecoder();
  let buffer = "";
  let size = 0;
  let data: string[] = [];
  const flush = (): RpcMessage | null => {
    if (!data.length) return null;
    const payload = data.join("\n");
    data = [];
    try {
      const parsed = JSON.parse(payload) as RpcMessage | RpcMessage[];
      for (const m of Array.isArray(parsed) ? parsed : [parsed])
        if (m && m.id === id && (m.result !== undefined || m.error)) return m;
    } catch {
      // A keep-alive or a partial line: ignore, the next event may be the answer.
    }
    return null;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new McpError("The response was too large to read", "too_large");
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          const found = flush();
          if (found) return found;
        } else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        newline = buffer.indexOf("\n");
      }
    }
    if (buffer.startsWith("data:")) data.push(buffer.slice(5).replace(/^ /, ""));
    const last = flush();
    if (last) return last;
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new McpError("The server closed the stream without answering", "protocol");
}

export class McpClient {
  private nextId = 1;
  sessionId: string | null;
  protocolVersion = MCP_PROTOCOL_VERSION;
  serverName: string | null = null;
  private initialised = false;

  constructor(private readonly options: McpClientOptions) {
    this.sessionId = options.sessionId ?? null;
    this.initialised = !!options.sessionId;
  }

  private signalFor(ms: number): { signal: AbortSignal; done: () => void } {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new McpError("The server took too long to answer", "timeout")),
      ms,
    );
    const upstream = this.options.signal;
    const onAbort = () => controller.abort(upstream?.reason);
    if (upstream) {
      if (upstream.aborted) controller.abort(upstream.reason);
      else upstream.addEventListener("abort", onAbort, { once: true });
    }
    return {
      signal: controller.signal,
      done: () => {
        clearTimeout(timer);
        upstream?.removeEventListener("abort", onAbort);
      },
    };
  }

  private headers(): Record<string, string> {
    return {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(this.initialised ? { "mcp-protocol-version": this.protocolVersion } : {}),
      ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
      ...(this.options.headers ?? {}),
    };
  }

  /** Sends one request and hands the response to `read` while the timeout is still running. */
  private async send<T>(
    body: unknown,
    timeoutMs: number,
    read: (res: Response, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { signal, done } = this.signalFor(timeoutMs);
    try {
      const res = await safeFetch(
        this.options.url,
        { method: "POST", headers: this.headers(), body: JSON.stringify(body) },
        signal,
      );
      return await read(res, signal);
    } catch (error) {
      if (error instanceof McpError) throw error;
      if (signal.aborted) {
        const reason = signal.reason;
        if (reason instanceof McpError) throw reason;
        throw new McpError("Stopped", "network");
      }
      if (error instanceof Error && "status" in error) throw error;
      throw new McpError("Couldn’t reach the server", "network");
    } finally {
      done();
    }
  }

  /** One JSON-RPC request and its result. Throws `McpError` for anything but a result. */
  async request<T>(method: string, params: unknown, timeout?: number): Promise<T> {
    const timeoutMs = timeout ?? this.options.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
    const id = this.nextId++;
    const maxBytes = this.options.maxBytes ?? MCP_MAX_RESPONSE_BYTES;
    const message = await this.send(
      { jsonrpc: "2.0", id, method, params },
      timeoutMs,
      async (res): Promise<RpcMessage> => {
        const sessionHeader = res.headers.get("mcp-session-id");
        if (sessionHeader) this.sessionId = sessionHeader;
        if (res.status === 401 || res.status === 403) {
          await res.body?.cancel().catch(() => {});
          throw new McpError(
            res.status === 401
              ? "The server didn’t accept the credential (401). Check the token."
              : "The server refused access (403). The token may be missing a permission.",
            "unauthorized",
            res.status,
          );
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw new McpError(
            res.status === 404 && this.sessionId
              ? "The server forgot this session"
              : `The server answered ${res.status}`,
            "http",
            res.status,
          );
        }
        const type = (res.headers.get("content-type") ?? "").toLowerCase();
        if (type.includes("text/event-stream")) return readSseResponse(res, id, maxBytes);
        const text = await readCapped(res, maxBytes);
        let parsed: RpcMessage | RpcMessage[];
        try {
          parsed = JSON.parse(text) as RpcMessage | RpcMessage[];
        } catch {
          throw new McpError("The server’s answer wasn’t valid JSON", "protocol");
        }
        const found = Array.isArray(parsed) ? parsed.find((m) => m.id === id) : parsed;
        if (!found) throw new McpError("The server didn’t answer the request", "protocol");
        return found;
      },
    );
    if (message.error)
      throw new McpError(String(message.error.message ?? "The server returned an error"), "rpc");
    return message.result as T;
  }

  private async notify(method: string): Promise<void> {
    await this.send(
      { jsonrpc: "2.0", method },
      this.options.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS,
      async (res) => {
        await res.body?.cancel().catch(() => {});
      },
    );
  }

  /** The handshake. Safe to call twice; a client built with a session id has already done it. */
  async initialize(): Promise<void> {
    if (this.initialised) return;
    const result = await this.request<{
      protocolVersion?: string;
      serverInfo?: { name?: string };
    }>("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "easel", version: "1" },
    });
    if (typeof result?.protocolVersion === "string") this.protocolVersion = result.protocolVersion;
    this.serverName = result?.serverInfo?.name ?? null;
    this.initialised = true;
    // Servers that don't need the notification still answer 202; one that errors is tolerated.
    await this.notify("notifications/initialized").catch(() => {});
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    await this.initialize();
    const tools: McpToolDescriptor[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page++) {
      const result = await this.request<{
        tools?: {
          name?: unknown;
          description?: unknown;
          inputSchema?: unknown;
          annotations?: { readOnlyHint?: unknown };
        }[];
        nextCursor?: string;
      }>("tools/list", cursor ? { cursor } : {});
      for (const t of result?.tools ?? []) {
        if (typeof t?.name !== "string" || !t.name) continue;
        tools.push({
          name: t.name.slice(0, 128),
          description: typeof t.description === "string" ? t.description.slice(0, 2000) : "",
          inputSchema:
            t.inputSchema && typeof t.inputSchema === "object" && !Array.isArray(t.inputSchema)
              ? (t.inputSchema as Record<string, unknown>)
              : { type: "object", properties: {} },
          readOnly: t.annotations?.readOnlyHint === true,
        });
        if (tools.length >= MAX_TOOLS) return tools;
      }
      if (!result?.nextCursor) break;
      cursor = result.nextCursor;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    await this.initialize();
    const result = await this.request<{
      content?: McpContent[];
      isError?: boolean;
      structuredContent?: unknown;
    }>("tools/call", { name, arguments: args }, this.options.timeoutMs ?? MCP_CALL_TIMEOUT_MS);
    const content = Array.isArray(result?.content) ? result.content : [];
    if (!content.length && result?.structuredContent !== undefined)
      content.push({ type: "text", text: JSON.stringify(result.structuredContent) });
    return { content, isError: result?.isError === true };
  }
}

/** Flattens an MCP result into the text a model reads, capped. Non-text parts are named, not sent. */
export function contentToText(content: McpContent[], maxChars: number): string {
  const parts: string[] = [];
  for (const c of content) {
    if (c.type === "text" && typeof c.text === "string") parts.push(c.text);
    else if (
      c.type === "resource" &&
      typeof (c.resource as { text?: unknown } | undefined)?.text === "string"
    )
      parts.push((c.resource as { text: string }).text);
    else parts.push(`[${c.type} content not shown]`);
  }
  const text = parts.join("\n\n");
  return text.length > maxChars
    ? `${text.slice(0, maxChars)}\n\n[Cut off: the tool returned more than ${maxChars} characters.]`
    : text;
}
