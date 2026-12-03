import { json, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { searchMessages } from "@/server/chat/messages";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireChat();
  const q = parseQuery(
    request,
    z.object({
      q: z.string().max(200).default(""),
      room: z
        .string()
        .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
        .optional(),
      from: z.string().min(1).max(64).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  );
  return json(
    await searchMessages(ctx, q.q ?? "", { roomId: q.room, authorId: q.from, limit: q.limit }),
    { headers: { "cache-control": "no-store" } },
  );
});
