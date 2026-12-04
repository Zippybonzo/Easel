import { CHAT_SEARCH_MAX_OFFSET } from "@/lib/chat/search";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { searchMessages } from "@/server/chat/messages";
import { z } from "zod";

const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Chat search. `scope=joined` keeps to your own conversations (default: everything you can
 * read, public channels you haven't joined included); `kind`, `room`, `from`, `after` and
 * `before` (days, inclusive) narrow it; `sort=best` puts the closest matches first.
 */
export const GET = route(async (request) => {
  const ctx = await requireChat();
  const q = parseQuery(
    request,
    z.object({
      q: z.string().max(200).default(""),
      scope: z.enum(["all", "joined"]).optional(),
      kind: z.enum(["channels", "people"]).optional(),
      room: id.optional(),
      from: z.string().min(1).max(64).optional(),
      after: day.optional(),
      before: day.optional(),
      sort: z.enum(["new", "best"]).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      offset: z.coerce.number().int().min(0).max(CHAT_SEARCH_MAX_OFFSET).optional(),
    }),
  );
  return json(
    await searchMessages(ctx, q.q ?? "", {
      scope: q.scope,
      kind: q.kind,
      roomId: q.room,
      authorId: q.from,
      after: q.after,
      before: q.before,
      sort: q.sort,
      limit: q.limit,
      offset: q.offset,
    }),
    { headers: { "cache-control": "no-store" } },
  );
});
