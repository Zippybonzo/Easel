import { badRequest } from "@/lib/errors";
import { assertPublicHttpUrl } from "@/server/safe-fetch";

export type PublicResponse = {
  url: string;
  status: number;
  contentType: string;
  text: string;
  truncated: boolean;
};

const BLOCKED_HEADERS = new Set([
  "host",
  "cookie",
  "content-length",
  "connection",
  "transfer-encoding",
]);

/**
 * Outbound HTTP for automations and connectors: public http(s) hosts only (every redirect
 * hop is re-checked), a hard timeout, and a cap on how much of the body is read.
 */
export async function fetchPublic(
  raw: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    maxBytes?: number;
    timeoutMs?: number;
    maxRedirects?: number;
  } = {},
): Promise<PublicResponse> {
  const maxBytes = options.maxBytes ?? 256 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  const headers: Record<string, string> = { "user-agent": "Easel-Bases/1.0" };
  for (const [k, v] of Object.entries(options.headers ?? {}))
    if (!BLOCKED_HEADERS.has(k.toLowerCase()) && /^[A-Za-z0-9-]{1,100}$/.test(k))
      headers[k] = v.slice(0, 2000);
  try {
    let url = assertPublicHttpUrl(raw);
    let method = (options.method ?? "GET").toUpperCase();
    let body = options.body;
    for (let hop = 0; ; hop++) {
      const res = await fetch(url.href, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        redirect: "manual",
        signal: controller.signal,
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        if (hop >= (options.maxRedirects ?? 3)) throw badRequest("Too many redirects");
        await res.body?.cancel();
        url = assertPublicHttpUrl(new URL(location, url).href);
        if (
          res.status === 303 ||
          ((res.status === 301 || res.status === 302) && method === "POST")
        ) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      let truncated = false;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.byteLength > maxBytes) {
          chunks.push(value.subarray(0, maxBytes - size));
          size = maxBytes;
          truncated = true;
          break;
        }
        chunks.push(value);
        size += value.byteLength;
      }
      await reader?.cancel().catch(() => {});
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const c of chunks) {
        bytes.set(c, offset);
        offset += c.byteLength;
      }
      return {
        url: url.href,
        status: res.status,
        contentType: res.headers.get("content-type") ?? "",
        text: new TextDecoder().decode(bytes),
        truncated,
      };
    }
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw badRequest("The request timed out");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
