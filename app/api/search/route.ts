import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { type SearchSort, searchPages } from "@/server/search";
import { requireWorkspaceContext } from "@/server/tenancy/context";

const SORTS: SearchSort[] = ["relevance", "edited", "created"];

const number = (value: string | null, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const GET = route(async (request) => {
  const auth = await requireWorkspaceContext();
  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";
  if (!query.trim()) return json({ hits: [], nextOffset: null });

  const limit = await rateLimit(`search:${auth.user.id}`, 120, 60);
  if (!limit.ok) throw rateLimited();

  return json(
    await searchPages({
      query: query.slice(0, 200),
      user: auth.user,
      workspaceId: auth.workspace.id,
      teamspaceId: url.searchParams.get("teamspaceId"),
      createdBy: url.searchParams.get("createdBy"),
      kinds: url.searchParams
        .get("types")
        ?.split(",")
        .filter((k): k is "page" | "database" => k === "page" || k === "database"),
      titleOnly: url.searchParams.get("titleOnly") === "1",
      after: url.searchParams.get("after"),
      limit: number(url.searchParams.get("limit"), 25),
      offset: number(url.searchParams.get("offset"), 0),
      sort: SORTS.find((s) => s === url.searchParams.get("sort")),
      typos: url.searchParams.get("typos") === "1",
    }),
  );
});
