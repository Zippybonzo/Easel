import { rateLimited } from "@/lib/errors";
import { json, parseQuery, requireAuthContext, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { searchUnsplash } from "@/server/unsplash";
import { z } from "zod";

const querySchema = z.object({
  query: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).max(50).optional(),
});

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const { query, page } = parseQuery(request, querySchema);
  const limit = await rateLimit(`unsplash:${user.id}`, 60, 60);
  if (!limit.ok) throw rateLimited();
  return json(await searchUnsplash(query ?? "", page ?? 1), {
    headers: { "cache-control": "private, max-age=300" },
  });
});
