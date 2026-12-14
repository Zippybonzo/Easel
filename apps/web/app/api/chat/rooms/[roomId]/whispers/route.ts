import { json, parseQuery, route } from "@/server/api/handler";
import { dismissWhisper, listWhispers } from "@/server/chat/automations";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

/** Answers from automations that only this person sees. */
export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json(
    { whispers: await listWhispers(ctx, roomId) },
    { headers: { "cache-control": "no-store" } },
  );
});

export const DELETE = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { id } = parseQuery(request, z.object({ id: z.string().min(1).max(40) }));
  await dismissWhisper(ctx, roomId, id);
  return json({ ok: true });
});
