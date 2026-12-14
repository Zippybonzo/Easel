import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { actOnGame, getGame } from "@/server/chat/activities/chess";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

/**
 * One game. GET is what clients without WebSockets poll: pass the `rev` you have and an
 * unchanged game answers `{ unchanged: true }`. POST is everything a player or the person
 * challenged can do.
 */
export const GET = route(async (request, { params }) => {
  const { roomId, gameId } = await params;
  const ctx = await requireChat();
  const { rev } = parseQuery(request, z.object({ rev: z.coerce.number().int().min(0).optional() }));
  return json(await getGame(ctx, roomId, gameId, rev), {
    headers: { "cache-control": "no-store" },
  });
});

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }),
  z.object({ action: z.literal("decline") }),
  z.object({ action: z.literal("cancel") }),
  z.object({
    action: z.literal("move"),
    from: z.string().length(2),
    to: z.string().length(2),
    promotion: z.enum(["q", "r", "b", "n"]).optional(),
    ply: z.number().int().min(0).max(5000),
  }),
  z.object({ action: z.literal("resign") }),
  z.object({ action: z.literal("abort") }),
  z.object({ action: z.literal("offerDraw") }),
  z.object({ action: z.literal("acceptDraw") }),
  z.object({ action: z.literal("declineDraw") }),
]);

export const POST = route(async (request, { params }) => {
  const { roomId, gameId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(request, action);
  return json(await actOnGame(ctx, roomId, gameId, body), {
    headers: { "cache-control": "no-store" },
  });
});
