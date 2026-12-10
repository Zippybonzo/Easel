/** Pure helpers for addresses: what someone typed, where a tab is, what a title should say. */

export type ParsedServer = {
  /** Origin, without a trailing slash. */
  origin: string;
  host: string;
  /** The invite path when what was pasted was a /join/… link. */
  invite: string | null;
};

const LOCAL_HOST = /^(localhost|127(?:\.\d+){3}|\[::1\]|[\w-]+\.local)(:\d+)?$/i;

/**
 * Reads a server address the way people type it: a bare host ("easel.example.com"), a full URL,
 * a URL with a path, or an invite link someone sent them. Bare hosts get https, except local
 * ones (localhost, *.local), which get http so a dev server works without ceremony.
 */
export function parseServerInput(input: string): ParsedServer | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
    const host = text.split("/")[0] ?? "";
    text = `${LOCAL_HOST.test(host) ? "http" : "https"}://${text}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname || url.username || url.password) return null;
  // A dot or a port, or a local name: "easel" alone is a typo, not a server.
  if (!url.hostname.includes(".") && !url.port && !LOCAL_HOST.test(url.host)) return null;
  const join = /^\/join\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
  return {
    origin: url.origin,
    host: url.host,
    invite: join ? `/join/${join[1]}` : null,
  };
}

/** The path, query and hash of a URL on the server, or null when it's somewhere else. */
export function pathOnServer(url: string, origin: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== origin) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return null;
  }
}

/** Easel's sign-in page: landing there means the session ended. */
export const isLoginPath = (path: string) => path === "/login" || path.startsWith("/login?");

/** Paths that belong to signing in (the server's own pages, Discord's round trip). */
export const isAuthPath = (path: string) =>
  isLoginPath(path) || path.startsWith("/auth/") || path.startsWith("/join/");

/** Web and mail links the system may open outside the app. Nothing else (no file:, no app:). */
export const isExternalUrl = (url: string) => /^(https?:|mailto:)/i.test(url);

/** A safe in-app path to open: starts with one slash, no scheme tricks. */
export function safePath(path: unknown): string | null {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return null;
  if (path.length > 2048 || [...path].some((c) => c.charCodeAt(0) < 0x20)) return null;
  return path;
}

/** The workspace a `/w/<slug>…` path is in, decoded; null for any other path. */
export function workspaceOfPath(path: string): string | null {
  const raw = /^\/w\/([^/?#]+)/.exec(path)?.[1];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export type DeepLink =
  | { kind: "open"; path: string }
  | { kind: "new-page" }
  | { kind: "search" }
  | { kind: "agent"; thread: string | null }
  | { kind: "show" };

/**
 * What a link the OS hands the app asks for. Raycast, Shortcuts and anything else can drive the
 * app with these:
 *
 *   easel://open?path=/<page>   a page (or any in-app path) in a new tab
 *   easel://new-page            a new page in the workspace on screen
 *   easel://search              quick find
 *   easel://agent[?thread=<id>] Easel Agent, a new chat or the conversation given
 *   https://<server>/<path>     the server's own links, in a tab
 *
 * Anything else just brings the window forward.
 */
export function parseDeepLink(link: string, origin: string | null): DeepLink {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return { kind: "show" };
  }
  if (url.protocol === "easel:") {
    // `easel://open?…` parses with "open" as the host; `easel:open?…` with it as the path.
    const verb = (url.host || url.pathname.replace(/^\/+/, "")).split("/")[0]?.toLowerCase();
    const path = safePath(url.searchParams.get("path"));
    if ((verb === "open" || verb === "") && path) return { kind: "open", path };
    if (verb === "new-page") return { kind: "new-page" };
    if (verb === "search") return { kind: "search" };
    if (verb === "agent") {
      const thread = url.searchParams.get("thread");
      return { kind: "agent", thread: thread && /^[\w-]{1,64}$/.test(thread) ? thread : null };
    }
    return { kind: "show" };
  }
  if (origin && url.origin === origin) {
    const path = safePath(url.pathname + url.search + url.hash);
    if (path) return { kind: "open", path };
  }
  return { kind: "show" };
}

/** "Q4 roadmap · Easel" → "Q4 roadmap"; Easel's own name for screens without a title. */
export function tabTitle(documentTitle: string | null | undefined): string {
  const title = (documentTitle ?? "").replace(/\s*·\s*Easel$/, "").trim();
  return title || "Easel";
}

/** Moves `id` to `toIndex` in a list of ids, clamped; answers a new array. */
export function moveId(ids: readonly string[], id: string, toIndex: number): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return [...ids];
  const next = ids.filter((x) => x !== id);
  const to = Math.max(0, Math.min(next.length, Math.round(toIndex)));
  next.splice(to, 0, id);
  return next;
}

/** Which tab to show after closing one: the one to its right, else the one to its left. */
export function neighbourAfterClose(ids: readonly string[], closing: string): string | null {
  const index = ids.indexOf(closing);
  if (index === -1) return ids[0] ?? null;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}
