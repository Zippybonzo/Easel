import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { archiveRoom, roomSummary, updateRoom } from "@/server/chat/rooms";
import { z } from "zod";

const gates = {
  topic: z.string().max(250).nullish(),
  icon: z.string().max(200).nullish(),
  visibility: z.enum(["public", "private"]).optional(),
  minRole: z.enum(["member", "admin"]).optional(),
  teamspaceId: z.string().min(1).max(40).nullish(),
  teamspaceLevel: z.enum(["view", "comment", "edit", "full"]).nullish(),
  postPolicy: z.enum(["everyone", "admins"]).optional(),
  categoryId: z.string().min(1).max(40).nullish(),
};

export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json(
    { room: await roomSummary(ctx, roomId) },
    { headers: { "cache-control": "no-store" } },
  );
});

export const PATCH = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const patch = await parseBody(
    request,
    z.object({ name: z.string().max(80).nullish(), ...gates }),
  );
  return json({ room: await updateRoom(ctx, roomId, patch) });
});

/** Archives a channel (`?restore=1` brings it back). */
export const DELETE = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { restore } = parseQuery(request, z.object({ restore: z.string().optional() }));
  await archiveRoom(ctx, roomId, !restore);
  return json({ ok: true });
});
