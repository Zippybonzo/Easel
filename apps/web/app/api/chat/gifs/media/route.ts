import { parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { proxyGifMedia } from "@/server/chat/gifs";
import { z } from "zod";

/** A GIF picture, fetched by the Worker so GIPHY and Tenor never see who is looking. */
export const GET = route(async (request) => {
  await requireChat();
  const { u } = parseQuery(request, z.object({ u: z.string().min(1).max(500) }));
  return proxyGifMedia(u);
});
