import { McpError, readCapped, safeFetch } from "../mcp/client";
import { type ConnectionTarget, authHeaders } from "./target";

const HTTP_TIMEOUT_MS = 20_000;
const HTTP_MAX_BYTES = 200_000;

/**
 * Calls the endpoint behind an "HTTP tool": the arguments go as a JSON body (POST) or as query
 * parameters (GET). The code on the other end runs on infrastructure the person owns.
 */
export async function callHttpTool(
  target: ConnectionTarget,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  options: { probe?: boolean } = {},
): Promise<{ status: number; text: string }> {
  const method = target.tool?.method ?? "POST";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    let url = target.url;
    const headers: Record<string, string> = {
      accept: "application/json, text/plain;q=0.9, */*;q=0.1",
      "user-agent": "Easel-Agent/1",
      ...authHeaders(target),
      ...(options.probe ? { "x-easel-test": "1" } : {}),
    };
    const init: RequestInit = { method };
    if (method === "GET") {
      const u = new URL(url);
      for (const [k, v] of Object.entries(args))
        if (v !== undefined && v !== null)
          u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
      url = u.href;
    } else {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(args);
    }
    init.headers = headers;
    const res = await safeFetch(url, init, controller.signal);
    return { status: res.status, text: await readCapped(res, HTTP_MAX_BYTES) };
  } catch (error) {
    if (error instanceof McpError) {
      if (error.kind === "too_large")
        return { status: 200, text: "[The endpoint’s answer was too large to read.]" };
      throw error;
    }
    if (controller.signal.aborted)
      throw new McpError("The endpoint took too long to answer", "timeout");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
