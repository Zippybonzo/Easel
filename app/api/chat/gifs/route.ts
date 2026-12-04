import { rateLimited } from "@/lib/errors";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { searchGifs } from "@/server/chat/gifs";
import { rateLimit } from "@/server/rate-limit";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireChat();
  const q = parseQuery(
    request,
    z.object({
      q: z.string().max(100).default(""),
      next: z.string().max(200).optional(),
    }),
  );
  const limit = await rateLimit(`gifs:${ctx.user.id}`, 90, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of GIF searches. Try again in a minute.");
  return json(await searchGifs(q.q ?? "", q.next || null), {
    headers: { "cache-control": "private, max-age=300" },
  });
});
