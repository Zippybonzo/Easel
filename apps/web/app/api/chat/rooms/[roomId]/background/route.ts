import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { sharedBackgroundMedia } from "@/server/chat/background";
import { requireChat } from "@/server/chat/context";
import { setRoomBackground } from "@/server/chat/rooms";
import { z } from "zod";

/**
 * The picture behind a conversation, for anyone who can see the conversation (it is the
 * setter's upload, so the ordinary file route would refuse everyone else). The address carries
 * the file id (`?f=`), so a replaced picture gets a new address and the old one can be cached.
 */
export const GET = route(
  async (request, { params }) => {
    const { roomId } = await params;
    const ctx = await requireChat();
    const media = await sharedBackgroundMedia(
      ctx,
      roomId,
      new URL(request.url).searchParams.get("f"),
    );
    if (!media) throw notFound();
    const object = await env().FILES.get(media.key);
    if (!object) throw notFound();
    return new Response(object.body, {
      headers: {
        "content-type": media.mime,
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  },
  { allowDuringInspect: true },
);

/** Sets the conversation's backdrop for everyone (null clears it). */
export const PUT = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { background } = await parseBody(
    request,
    z.object({ background: z.record(z.string(), z.unknown()).nullable() }),
  );
  return json({ room: await setRoomBackground(ctx, roomId, background) });
});
