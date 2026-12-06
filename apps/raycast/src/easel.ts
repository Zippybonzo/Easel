import { Icon, type Image, getApplications, getPreferenceValues, open } from "@raycast/api";

/**
 * A small client for Easel's public API (docs/openapi.json), as the person whose personal token
 * is in the extension's preferences. Tokens belong to one workspace, so everything here happens
 * in that workspace.
 */

type Preferences = { server: string; token: string; openIn?: "desktop" | "browser" };

export class EaselError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export function origin(): string {
  const { server } = getPreferenceValues<Preferences>();
  const trimmed = server.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = getPreferenceValues<Preferences>();
  const response = await fetch(`${origin()}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token.trim()}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

export async function errorFrom(response: Response): Promise<EaselError> {
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string };
  } | null;
  const code = body?.error?.code ?? null;
  const message =
    response.status === 401
      ? "Easel didn't accept the token. Check it in the extension's preferences."
      : response.status === 403 && code === "forbidden"
        ? (body?.error?.message ?? "The token can't do that. It may need the write scope.")
        : (body?.error?.message ?? `Easel answered ${response.status}`);
  return new EaselError(message, response.status, code);
}

// ----- Who and where --------------------------------------------------------------------

export type Me = {
  user: { id: string; name: string; avatarUrl: string | null } | null;
  workspace: { id: string; slug: string; name: string } | null;
};

let meOnce: Promise<Me> | null = null;
export function me(): Promise<Me> {
  meOnce ??= api<Me>("/api/me").catch((error) => {
    meOnce = null;
    throw error;
  });
  return meOnce;
}

// ----- Pages ----------------------------------------------------------------------------

export type PageIcon = { type: "emoji"; emoji: string } | { type: "file"; fileId: string } | null;

export type Hit = {
  pageId: string;
  title: string;
  firstLine?: string;
  icon: PageIcon;
  snippet?: string;
  kind: "page" | "database" | "base";
  row: boolean;
  path: { id: string; title: string; firstLine?: string }[];
  lastEditedAt: string | null;
};

export type Kind = "" | "page" | "row" | "database" | "base";

/** The search quick find uses, forgiving typos in titles. `kind` narrows it to one sort. */
export async function search(query: string, kind: Kind, signal?: AbortSignal): Promise<Hit[]> {
  const params = new URLSearchParams({ q: query, typos: "1", limit: "40" });
  if (kind) params.set("kind", kind);
  const { hits } = await api<{ hits: Hit[] }>(`/api/search?${params}`, { signal });
  return hits;
}

export function home(): Promise<{ recent: Hit[]; favorites: Hit[] }> {
  return api("/api/search/home");
}

export async function createPage(title: string): Promise<string> {
  const { id } = await api<{ id: string }>("/api/pages", {
    method: "POST",
    body: JSON.stringify({ parentType: "workspace_private", parentId: null, title }),
  });
  return id;
}

export const titleOf = (hit: Pick<Hit, "title" | "firstLine">): string =>
  hit.title?.trim() || hit.firstLine?.trim() || "Untitled";

export function iconOf(hit: Pick<Hit, "icon" | "kind">): Image.ImageLike {
  if (hit.icon?.type === "emoji") return hit.icon.emoji;
  if (hit.kind === "database") return Icon.AppWindowGrid3x3;
  if (hit.kind === "base") return Icon.HardDrive;
  return Icon.Document;
}

/** Search snippets come marked up for the web (`<mark>` around matches); Raycast wants text. */
export function plain(html: string | undefined): string {
  return (html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// ----- Opening things ---------------------------------------------------------------------

const DESKTOP_BUNDLE = "org.easel.desktop";

let desktopInstalled: Promise<boolean> | null = null;
function hasDesktop(): Promise<boolean> {
  desktopInstalled ??= getApplications()
    .then((apps) => apps.some((a) => a.bundleId === DESKTOP_BUNDLE))
    .catch(() => false);
  return desktopInstalled;
}

export const webUrl = (path: string): string => `${origin()}${path}`;

/** Opens an in-app path in Easel Desktop when it's installed and preferred, else the browser. */
export async function openInEasel(path: string): Promise<void> {
  const { openIn = "desktop" } = getPreferenceValues<Preferences>();
  if (openIn === "desktop" && (await hasDesktop()))
    await open(`easel://open?path=${encodeURIComponent(path)}`);
  else await open(webUrl(path));
}

/** A desktop verb (easel://agent, …), or its web equivalent. */
export async function openDesktopVerb(verb: string, webPath: string): Promise<void> {
  const { openIn = "desktop" } = getPreferenceValues<Preferences>();
  if (openIn === "desktop" && (await hasDesktop())) await open(`easel://${verb}`);
  else await open(webUrl(webPath));
}

export const pagePath = (pageId: string): string => `/${pageId}`;
/** Easel's full search screen, with its filters (dates, teamspaces, people). */
export const searchPath = (slug: string, query: string, kind: Kind): string =>
  `/w/${encodeURIComponent(slug)}/search?${new URLSearchParams({ q: query, ...(kind ? { type: kind } : {}) })}`;
export const agentPath = (slug: string, thread?: string | null): string =>
  `/w/${encodeURIComponent(slug)}/ai${thread ? `/chat/${encodeURIComponent(thread)}` : ""}`;

// ----- Easel Agent ----------------------------------------------------------------------

/** The agent's stream events this extension shows (the API sends more; see AiStreamEvent). */
export type AgentEvent =
  | { t: "text"; v: string }
  | { t: "tool"; id: string; label: string; state: "running" | "done" | "error"; detail?: string }
  | { t: "cite"; n: number; pageId?: string; url?: string; title: string }
  | { t: "artifact"; kind: string; id: string; title: string; url?: string }
  | { t: "meta"; threadId?: string; title?: string }
  | { t: "done"; finish: string }
  | { t: "paused"; reason: string }
  | { t: "error"; code: string; message: string };

/**
 * Asks Easel Agent and yields what it does as it does it (`POST /api/ai/v1/responses` with
 * `stream: true`). Leave `thread` out to start a conversation; it appears in your history in
 * Easel either way, so you can pick it up there.
 */
export async function* askAgent(
  input: string,
  thread: string | null,
  signal: AbortSignal,
): AsyncGenerator<AgentEvent> {
  const { token } = getPreferenceValues<Preferences>();
  const response = await fetch(`${origin()}/api/ai/v1/responses`, {
    method: "POST",
    signal,
    headers: {
      accept: "text/event-stream",
      authorization: `Bearer ${token.trim()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      input,
      thread,
      stream: true,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  if (!response.ok || !response.body) throw await errorFrom(response);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      try {
        yield JSON.parse(data) as AgentEvent;
      } catch {
        // A frame we can't read is skipped, not fatal.
      }
    }
  }
}
