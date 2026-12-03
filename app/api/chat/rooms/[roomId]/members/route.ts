import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { addMembers, listMembers, removeMember } from "@/server/chat/rooms";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json({ members: await listMembers(ctx, roomId) });
});

export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { userIds } = await parseBody(
    request,
    z.object({ userIds: z.array(z.string().min(1).max(64)).min(1).max(100) }),
  );
  await addMembers(ctx, roomId, userIds);
  return json({ members: await listMembers(ctx, roomId) });
});

export const DELETE = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { userId } = parseQuery(request, z.object({ userId: z.string().min(1).max(64) }));
  await removeMember(ctx, roomId, userId);
  return json({ ok: true });
});
