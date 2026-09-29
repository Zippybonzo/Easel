import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { searchPages } from "@/server/search";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async (request) => {
  const auth = await requireWorkspaceContext();
  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";
  if (!query.trim()) return json({ hits: [], nextOffset: null });

  const limit = await rateLimit(`search:${auth.user.id}`, 120, 60);
  if (!limit.ok) throw rateLimited();

  return json(
    await searchPages({
      query,
      user: auth.user,
      workspaceId: auth.workspace.id,
      teamspaceId: url.searchParams.get("teamspaceId"),
      createdBy: url.searchParams.get("createdBy"),
      kinds: url.searchParams.get("types")?.split(",").filter(Boolean) as any,
      titleOnly: url.searchParams.get("titleOnly") === "1",
      after: url.searchParams.get("after"),
      limit: Number(url.searchParams.get("limit") ?? 25),
      offset: Number(url.searchParams.get("offset") ?? 0),
    }),
  );
});
