import { badRequest } from "@/lib/errors";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];

function ipv4Parts(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function isPrivateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a! >= 224
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return h.startsWith("::") || h.startsWith("64:ff9b:") || /^(fc|fd|fe[89ab]|ff)/.test(h);
}

export function assertPublicHttpUrl(raw: string, options: { anyPort?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest("Expected an http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw badRequest("Expected an http(s) URL");
  if (url.username || url.password) throw badRequest("URLs with credentials are not allowed");
  if (!options.anyPort && url.port && url.port !== "80" && url.port !== "443")
    throw badRequest("Only standard web ports are allowed");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)))
    throw badRequest("That address is not reachable from here");
  const v4 = ipv4Parts(host);
  if ((v4 && isPrivateIpv4(v4)) || (host.startsWith("[") && isPrivateIpv6(host)))
    throw badRequest("That address is not reachable from here");
  if (!v4 && !host.startsWith("[") && !host.includes("."))
    throw badRequest("That address is not reachable from here");
  return url;
}

export async function fetchPublicText(
  raw: string,
  options: {
    maxBytes?: number;
    timeoutMs?: number;
    maxRedirects?: number;
    headers?: Record<string, string>;
  } = {},
): Promise<{ url: string; status: number; contentType: string; text: string }> {
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const maxRedirects = options.maxRedirects ?? 3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
  try {
    let url = assertPublicHttpUrl(raw);
    for (let hop = 0; ; hop++) {
      const res = await fetch(url.href, {
        headers: options.headers,
        redirect: "manual",
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        if (hop >= maxRedirects) throw badRequest("Too many redirects");
        await res.body?.cancel();
        url = assertPublicHttpUrl(new URL(res.headers.get("location")!, url).href);
        continue;
      }
      const contentType = res.headers.get("content-type") ?? "";
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > maxBytes * 4) {
        await res.body?.cancel();
        return { url: url.href, status: res.status, contentType, text: "" };
      }
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (reader && size < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
      }
      await reader?.cancel().catch(() => {});
      const bytes = new Uint8Array(Math.min(size, maxBytes));
      let offset = 0;
      for (const chunk of chunks) {
        const take = Math.min(chunk.byteLength, bytes.byteLength - offset);
        bytes.set(chunk.subarray(0, take), offset);
        offset += take;
        if (offset >= bytes.byteLength) break;
      }
      return {
        url: url.href,
        status: res.status,
        contentType,
        text: new TextDecoder().decode(bytes),
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
