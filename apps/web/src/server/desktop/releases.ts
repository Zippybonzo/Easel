import {
  type DesktopReleaseFeed,
  type PublishedRelease,
  feedFromRelease,
  isPublishedRelease,
} from "@easel/desktop-bridge/releases";
import { type EaselEnv, env } from "../cf";

/**
 * Easel Desktop's releases, kept in R2 and served by this Worker (http.ts), so the app updates
 * from Easel's own servers and the download page links straight to them.
 *
 *   desktop/files/<name>                every installer, update zip and blockmap ever published
 *                                       (names carry the version, so they never change)
 *   desktop/latest/latest*.yml          electron-updater's feed for the newest release
 *   desktop/latest/release.json         the newest release (PublishedRelease)
 *   desktop/releases/<v>/release.json   each release, kept for the record
 *
 * scripts/publish-desktop-release.ts writes these, the files first and release.json last, so a
 * release goes live in one step. Old files stay, which is what lets electron-updater fetch the
 * previous version's blockmap and download only what changed.
 *
 * A server with no desktop release of its own (most self-hosted ones) sends people to the
 * release server instead: DESKTOP_RELEASE_SERVER, or Easel's own by default.
 */

export const DESKTOP_PREFIX = "desktop/";
export const FILES_PREFIX = "desktop/files/";
export const LATEST_PREFIX = "desktop/latest/";
export const LATEST_RELEASE_KEY = "desktop/latest/release.json";

/** Easel's release server; the same place the app's updater reads (apps/desktop update-mode.ts). */
export const DEFAULT_RELEASE_SERVER = "https://easel.zippee.me";

const UPSTREAM_TIMEOUT_MS = 3000;

/**
 * Where to send people when this server has no release: an origin other than this one, or null
 * when this server is the release server itself (or the setting is unusable).
 */
export function upstreamServer(
  e: Pick<EaselEnv, "APP_URL" | "DESKTOP_RELEASE_SERVER">,
  selfOrigin: string,
): string | null {
  const raw = e.DESKTOP_RELEASE_SERVER?.trim() || DEFAULT_RELEASE_SERVER;
  if (raw === "off") return null;
  let origin: string;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    origin = url.origin;
  } catch {
    return null;
  }
  const own = new Set([selfOrigin]);
  try {
    if (e.APP_URL) own.add(new URL(e.APP_URL).origin);
  } catch {}
  return own.has(origin) ? null : origin;
}

/** The newest release in this server's bucket, or null when none has been published here. */
export async function readPublishedRelease(bucket: R2Bucket): Promise<PublishedRelease | null> {
  const object = await bucket.get(LATEST_RELEASE_KEY);
  if (!object) return null;
  try {
    const json: unknown = await object.json();
    return isPublishedRelease(json) ? json : null;
  } catch {
    return null;
  }
}

/**
 * The newest release for the download page: this server's own, else the release server's (its
 * links then point there). Null when neither has one, or the release server can't be reached.
 */
export async function latestDesktopRelease(selfOrigin: string): Promise<DesktopReleaseFeed | null> {
  const e = env();
  const own = await readPublishedRelease(e.FILES).catch(() => null);
  if (own) return feedFromRelease(own, `${selfOrigin}/desktop/update`);

  const upstream = upstreamServer(e, selfOrigin);
  if (!upstream) return null;
  try {
    const response = await fetch(`${upstream}/desktop/release.json`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cf: { cacheTtl: 300, cacheEverything: true },
    } as RequestInit);
    if (!response.ok) return null;
    const json = (await response.json()) as DesktopReleaseFeed;
    return isFeed(json) ? json : null;
  } catch {
    return null;
  }
}

function isFeed(json: unknown): json is DesktopReleaseFeed {
  if (!json || typeof json !== "object") return false;
  const f = json as Partial<DesktopReleaseFeed>;
  return (
    typeof f.version === "string" &&
    Array.isArray(f.downloads) &&
    f.downloads.every(
      (d) =>
        d &&
        typeof d.url === "string" &&
        /^https?:\/\//.test(d.url) &&
        typeof d.file === "string" &&
        typeof d.size === "number",
    )
  );
}
