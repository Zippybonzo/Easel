import { json, parseBody, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { setMemberPrefs } from "@/server/chat/rooms";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const prefs = await parseBody(
    request,
    z.object({
      notify: z.enum(["all", "mentions", "none"]).optional(),
      hidden: z.boolean().optional(),
      // Your own backdrop for this conversation; null puts the plain one back.
      background: z.record(z.string(), z.unknown()).nullable().optional(),
    }),
  );
  await setMemberPrefs(ctx, roomId, prefs);
  return json({ ok: true });
});
