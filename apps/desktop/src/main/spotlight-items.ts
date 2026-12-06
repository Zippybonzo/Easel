/**
 * The pure half of Spotlight (see spotlight.ts): what an Easel page looks like as a Spotlight
 * item, and which page a Spotlight click means. No Electron here, so it's tested anywhere.
 */

export type SpotlightItem = {
  id: string;
  title: string;
  description?: string;
  keywords?: string[];
  domain: string;
};

/** What `/api/search` answers per page (apps/web/src/server/search/index.ts SearchHit). */
export type PageHit = {
  pageId: string;
  title: string;
  firstLine?: string;
  kind: "page" | "database" | "base";
  row?: boolean;
  path?: { id: string; title: string; firstLine?: string }[];
};

const PREFIX = "easel-page:";
/** Core Spotlight's activity type and userInfo key for "the person chose your item". */
export const SPOTLIGHT_ACTIVITY = "com.apple.corespotlightitem";
const IDENTIFIER_KEY = "kCSSearchableItemActivityIdentifier";

const PAGE_ID = /^[\w-]{1,64}$/;

const nameOf = (step: { title: string; firstLine?: string }) =>
  step.title?.trim() && step.title !== "Untitled"
    ? step.title.trim()
    : step.firstLine?.trim() || "Untitled";

export function spotlightItem(
  hit: PageHit,
  where: { host: string; workspaceName?: string | null },
): SpotlightItem | null {
  if (!PAGE_ID.test(hit.pageId)) return null;
  const title = nameOf(hit);
  const trail = (hit.path ?? []).map(nameOf);
  const kind = hit.kind === "database" ? "Database" : hit.kind === "base" ? "Base" : null;
  const place = [where.workspaceName || where.host, ...trail].join(" › ");
  return {
    id: `${PREFIX}${hit.pageId}`,
    title,
    description: kind ? `${kind} · ${place}` : place,
    keywords: ["Easel", ...(where.workspaceName ? [where.workspaceName] : []), ...trail].slice(
      0,
      12,
    ),
    domain: where.host,
  };
}

/** The page a Spotlight click asks for, from Electron's continue-activity arguments. */
export function pageFromActivity(type: string, userInfo: unknown): string | null {
  if (type !== SPOTLIGHT_ACTIVITY || !userInfo || typeof userInfo !== "object") return null;
  const id = (userInfo as Record<string, unknown>)[IDENTIFIER_KEY];
  if (typeof id !== "string" || !id.startsWith(PREFIX)) return null;
  const pageId = id.slice(PREFIX.length);
  return PAGE_ID.test(pageId) ? pageId : null;
}

/** A tab showing a page sits at `/<pageId>`; anything else isn't one. */
export function pageIdFromPath(path: string): string | null {
  const match = /^\/([\w-]{1,64})(?:[?#].*)?$/.exec(path);
  return match?.[1] ?? null;
}
