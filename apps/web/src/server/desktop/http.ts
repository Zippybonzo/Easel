import {
  type DesktopArch,
  type DesktopKind,
  type DesktopOS,
  FEED_FILE,
  SAFE_FILE_NAME,
  feedFromRelease,
  pickDownload,
} from "@easel/desktop-bridge/releases";
import type { EaselEnv } from "../cf";
import { FILES_PREFIX, LATEST_PREFIX, readPublishedRelease, upstreamServer } from "./releases";

/**
 * Easel Desktop's downloads and update feed, answered by the Worker entry before Next.js: these
 * are big files and frequent polls, streamed straight out of R2 (releases.ts has the layout).
 *
 *   GET /desktop/release.json      the newest release, with absolute links (CORS open)
 *   GET /desktop/update/<file>     electron-updater's generic feed: latest*.yml, blockmaps,
 *                                  installers and update zips. Single byte ranges are honoured
 *                                  for differential downloads; the app asks for one per request.
 *   GET /desktop/latest/<target>   a redirect to the newest installer: mac, mac-x64, windows,
 *                                  windows-arm64, linux, linux-arm64, linux-deb, linux-deb-arm64…
 *
 * When this server has nothing published, each of these redirects to the release server
 * (DESKTOP_RELEASE_SERVER), so a self-hosted server's download page and links still work.
 */

const UPDATE = /^\/desktop\/update\/([^/]+)$/;
const LATEST = /^\/desktop\/latest\/([a-z0-9-]+)$/;
const RELEASE_JSON = "/desktop/release.json";

export const isDesktopRoute = (url: URL): boolean =>
  url.pathname === RELEASE_JSON || UPDATE.test(url.pathname) || LATEST.test(url.pathname);

const IMMUTABLE = "public, max-age=31536000, immutable";
const SHORT = "public, max-age=60, must-revalidate";

const TYPES: Record<string, string> = {
  yml: "text/yaml; charset=utf-8",
  dmg: "application/x-apple-diskimage",
  zip: "application/zip",
  exe: "application/vnd.microsoft.portable-executable",
  appimage: "application/vnd.appimage",
  deb: "application/vnd.debian.binary-package",
  blockmap: "application/octet-stream",
};

export async function handleDesktop(request: Request, e: EaselEnv): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  try {
    if (url.pathname === RELEASE_JSON) return await releaseJson(url, e);
    const file = UPDATE.exec(url.pathname);
    if (file) return await serveFile(request, url, e, file[1]!);
    const latest = LATEST.exec(url.pathname);
    if (latest) return await redirectLatest(url, e, latest[1]!);
  } catch (error) {
    console.error("[desktop]", url.pathname, error instanceof Error ? error.message : error);
    return new Response("Something went wrong", { status: 500 });
  }
  return notFound();
}

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

/** The release server's copy of this path, when this server has none of its own. */
function elsewhere(url: URL, e: EaselEnv): Response {
  const upstream = upstreamServer(e, url.origin);
  if (!upstream) return notFound();
  return new Response(null, {
    status: 302,
    headers: { location: `${upstream}${url.pathname}`, "cache-control": "public, max-age=300" },
  });
}

async function releaseJson(url: URL, e: EaselEnv): Promise<Response> {
  const release = await readPublishedRelease(e.FILES);
  if (!release) return elsewhere(url, e);
  return Response.json(feedFromRelease(release, `${url.origin}/desktop/update`), {
    headers: { "cache-control": SHORT, "access-control-allow-origin": "*" },
  });
}

async function redirectLatest(url: URL, e: EaselEnv, target: string): Promise<Response> {
  const wanted = parseTarget(target);
  if (!wanted) return notFound();
  const release = await readPublishedRelease(e.FILES);
  if (!release) return elsewhere(url, e);
  const feed = feedFromRelease(release, `${url.origin}/desktop/update`);
  const download = pickDownload(feed.downloads, wanted.os, wanted.arch, wanted.kind);
  if (!download) return notFound();
  return new Response(null, {
    status: 302,
    headers: { location: download.url, "cache-control": SHORT },
  });
}

/** `mac`, `mac-x64`, `windows-arm64`, `linux`, `linux-deb-arm64`, … */
export function parseTarget(
  target: string,
): { os: DesktopOS; arch: DesktopArch | null; kind?: DesktopKind } | null {
  const parts = target.split("-");
  const os = parts.shift();
  if (os !== "mac" && os !== "windows" && os !== "linux") return null;
  let kind: DesktopKind | undefined;
  if (parts[0] === "deb" || parts[0] === "appimage") {
    if (os !== "linux") return null;
    kind = parts.shift() as DesktopKind;
  }
  const rawArch = parts.shift();
  if (parts.length) return null;
  if (rawArch === undefined) return { os, arch: null, kind };
  const arch =
    rawArch === "arm64" || rawArch === "arm"
      ? "arm64"
      : rawArch === "x64" || rawArch === "intel"
        ? "x64"
        : null;
  return arch ? { os, arch, kind } : null;
}

/** A single `bytes=` range, or null for none (several ranges are answered with the whole file). */
export function parseRange(header: string | null): R2Range | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return { suffix: Number(m[2]) };
  const offset = Number(m[1]);
  if (!m[2]) return { offset };
  const end = Number(m[2]);
  return end < offset ? null : { offset, length: end - offset + 1 };
}

async function serveFile(request: Request, url: URL, e: EaselEnv, raw: string): Promise<Response> {
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return notFound();
  }
  if (!SAFE_FILE_NAME.test(name)) return notFound();
  const isFeed = FEED_FILE.test(name);
  const key = `${isFeed ? LATEST_PREFIX : FILES_PREFIX}${name}`;

  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": isFeed ? SHORT : IMMUTABLE,
    "content-type": TYPES[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
  });
  if (!isFeed && !name.endsWith(".blockmap")) {
    headers.set("content-disposition", `attachment; filename="${name}"`);
  }

  if (request.method === "HEAD") {
    const head = await e.FILES.head(key);
    if (!head) return elsewhere(url, e);
    headers.set("etag", head.httpEtag);
    headers.set("content-length", String(head.size));
    headers.set("last-modified", head.uploaded.toUTCString());
    return new Response(null, { headers });
  }

  const range = parseRange(request.headers.get("range"));
  let object: R2Object | R2ObjectBody | null;
  try {
    object = await e.FILES.get(key, {
      onlyIf: request.headers,
      ...(range ? { range } : {}),
    });
  } catch {
    // R2 refuses a range that starts past the end of the object.
    const head = await e.FILES.head(key);
    if (!head) return elsewhere(url, e);
    headers.set("content-range", `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (!object) return elsewhere(url, e);
  headers.set("etag", object.httpEtag);
  headers.set("last-modified", object.uploaded.toUTCString());

  // A conditional request whose condition failed (If-None-Match matched): no body.
  if (!("body" in object)) return new Response(null, { status: 304, headers });

  if (range && object.range) {
    const r = object.range as { offset?: number; length?: number; suffix?: number };
    const start = r.suffix !== undefined ? Math.max(0, object.size - r.suffix) : (r.offset ?? 0);
    const length =
      r.suffix !== undefined
        ? Math.min(r.suffix, object.size)
        : Math.min(r.length ?? object.size - start, object.size - start);
    headers.set("content-range", `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}
