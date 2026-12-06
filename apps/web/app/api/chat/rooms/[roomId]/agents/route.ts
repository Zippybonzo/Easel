import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { addRoomAgent, removeRoomAgent, roomAgents } from "@/server/chat/agents";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json({ agents: await roomAgents(ctx, roomId) });
});

export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { agentId } = await parseBody(request, z.object({ agentId: z.string().min(1).max(40) }));
  await addRoomAgent(ctx, roomId, agentId);
  return json({ agents: await roomAgents(ctx, roomId) });
});

export const DELETE = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const { agentId } = parseQuery(request, z.object({ agentId: z.string().min(1).max(40) }));
  await removeRoomAgent(ctx, roomId, agentId);
  return json({ agents: await roomAgents(ctx, roomId) });
});
