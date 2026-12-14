import { CLOCK_PRESET_IDS } from "@/lib/chess/clock";
import { json, parseBody, route } from "@/server/api/handler";
import { createChallenge } from "@/server/chat/activities/chess";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

/** Starts a chess game in a room: a challenge to the other person in a DM, or to someone (or anyone) in a channel. */
export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({
      opponentId: z.string().min(1).max(64).nullish(),
      color: z.enum(["white", "black", "random"]).optional(),
      rated: z.boolean().optional(),
      clock: z.enum(CLOCK_PRESET_IDS).optional(),
    }),
  );
  return json(await createChallenge(ctx, roomId, body), {
    status: 201,
    headers: { "cache-control": "no-store" },
  });
});
