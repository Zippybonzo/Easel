/**
 * Which build of Easel Phoenix (apps/phoenix) this computer takes, and where it goes. Kept free
 * of Electron so it can be tested on its own.
 *
 * The release server lists the builds at /desktop/phoenix.json. While it lists none, which is
 * until Phoenix's first release, the app says nothing about Phoenix at all.
 */

import { isVersion } from "./update-mode";

export type PhoenixTarget = "mac" | "win-x64" | "linux-x64";

export type PhoenixBuild = { version: string; url: string; sha256: string; size: number };

/** Phoenix's builds: one Mac app for both chips, and 64-bit Intel elsewhere. */
export function phoenixTarget(platform: NodeJS.Platform, arch: string): PhoenixTarget | null {
  if (platform === "darwin") return "mac";
  // Windows on ARM runs Intel programs too.
  if (platform === "win32") return arch === "x64" || arch === "arm64" ? "win-x64" : null;
  if (platform === "linux") return arch === "x64" ? "linux-x64" : null;
  return null;
}

export const phoenixFeedUrl = (server: string) => `${server}/desktop/phoenix.json`;

/** Well above any build, so a broken answer can't fill the disk. */
const LARGEST = 500 * 1024 * 1024;

/** The build for `target` in the server's answer, or null when it isn't there or isn't right. */
export function phoenixBuild(
  feed: unknown,
  target: PhoenixTarget,
  server: string,
): PhoenixBuild | null {
  if (!feed || typeof feed !== "object") return null;
  const { version, files } = feed as { version?: unknown; files?: Record<string, unknown> };
  if (typeof version !== "string" || !isVersion(version)) return null;
  const file = files?.[target] as { url?: unknown; sha256?: unknown; size?: unknown } | undefined;
  if (!file || typeof file.url !== "string" || typeof file.sha256 !== "string") return null;
  if (!/^[0-9a-f]{64}$/.test(file.sha256)) return null;
  if (typeof file.size !== "number" || !(file.size > 0 && file.size <= LARGEST)) return null;
  try {
    // Only ever from the release server itself.
    const url = new URL(file.url, server);
    if (url.origin !== new URL(server).origin) return null;
    return { version, url: url.href, sha256: file.sha256, size: file.size };
  } catch {
    return null;
  }
}

export type PhoenixPlace = {
  /** What a download is unpacked to and swapped in as a whole. */
  root: string;
  /** The program to start. */
  program: string;
};

/**
 * Where Phoenix lives, always somewhere that needs no administrator: an app bundle on a Mac, a
 * folder of its own elsewhere. Phoenix updates itself there afterwards.
 */
export function phoenixPlace(
  target: PhoenixTarget,
  folders: { home: string; localAppData?: string; applications: string; dataHome?: string },
): PhoenixPlace {
  if (target === "mac") {
    const root = `${folders.applications}/Easel Phoenix.app`;
    return { root, program: `${root}/Contents/MacOS/easel-phoenix` };
  }
  if (target === "win-x64") {
    const local = folders.localAppData ?? `${folders.home}\\AppData\\Local`;
    const root = `${local}\\Programs\\Easel Phoenix`;
    return { root, program: `${root}\\Easel Phoenix.exe` };
  }
  const root = `${folders.dataHome ?? `${folders.home}/.local/share`}/easel-phoenix-app`;
  return { root, program: `${root}/easel-phoenix` };
}
