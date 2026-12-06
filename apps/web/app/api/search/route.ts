import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import {
  type SearchOptions,
  type SearchSort,
  isSearchKind,
  narrowsWithoutWords,
  searchPages,
} from "@/server/search";
import { requireWorkspaceContext } from "@/server/tenancy/context";

const SORTS: SearchSort[] = ["relevance", "edited", "created"];

const number = (value: string | null, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** An ISO instant, or null for anything else. */
const instant = (value: string | null): string | null => {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

/**
 * Full-text search over the pages the caller can open. With no words, a request that sets at
 * least one filter lists the matching pages instead, most recently edited first (quick find's
 * filtered "browse" view); with neither it answers nothing. Every hit is permission-checked.
 */
export const GET = route(async (request) => {
  const auth = await requireWorkspaceContext();
  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key);
  const kind = get("kind");
  const options: SearchOptions = {
    query: (get("q") ?? "").slice(0, 200),
    user: auth.user,
    workspaceId: auth.workspace.id,
    teamspaceId: get("teamspaceId") || null,
    privateOnly: get("private") === "1",
    withinPageId: get("within") || null,
    createdBy: get("createdBy") || null,
    editedBy: get("editedBy") || null,
    kind: isSearchKind(kind) ? kind : null,
    kinds: get("types")
      ?.split(",")
      .filter((k): k is "page" | "database" | "base" => ["page", "database", "base"].includes(k)),
    titleOnly: get("titleOnly") === "1",
    after: instant(get("after")),
    before: instant(get("before")),
    favorites: get("favorites") === "1",
    shared: get("shared") === "1",
    limit: number(get("limit"), 25),
    offset: number(get("offset"), 0),
    sort: SORTS.find((s) => s === get("sort")),
    typos: get("typos") === "1",
    counts: get("counts") === "1",
  };
  if (!options.query.trim() && !narrowsWithoutWords(options))
    return json({ hits: [], nextOffset: null });

  const limit = await rateLimit(`search:${auth.user.id}`, 120, 60);
  if (!limit.ok) throw rateLimited();

  return json(await searchPages(options));
});
