import { agentHeader } from "@/server/ai/agent/chat";
import { requireAi } from "@/server/ai/config";
import { threadAgentsOut, threadRunRecorded } from "@/server/ai/run-live";
import {
  deleteThread,
  markThreadRead,
  renameThread,
  threadWithMessages,
} from "@/server/ai/threads";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * One conversation with its messages. Opening it marks an agent's messages read. `working` says
 * a run is still writing it (from D1 alone, never waking anything), so a conversation another
 * run writes (a schedule, an agent another agent asked) can be followed by reading it again.
 */
export const GET = route(async (request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  // `?before=<message id>`: the page of messages before it ("Show earlier").
  const before = new URL(request.url).searchParams.get("before")?.slice(0, 64) || null;
  const data = await threadWithMessages(ctx.workspace.id, ctx.user.id, threadId, before);
  if (before) return json({ messages: data.messages, hasEarlier: data.hasEarlier });
  if (data.thread.unread) await markThreadRead(ctx.workspace.id, ctx.user.id, threadId);
  const [agent, working, agentsOut] = await Promise.all([
    data.thread.agentId ? agentHeader(ctx.workspace.id, data.thread.agentId) : null,
    threadRunRecorded(ctx.workspace.id, threadId),
    threadAgentsOut(ctx.workspace.id, threadId),
  ]);
  return json({ ...data, thread: { ...data.thread, unread: 0 }, agent, working, agentsOut });
});

export const PATCH = route(async (request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  const body = await parseBody(
    request,
    z.object({
      title: z.string().trim().min(1).max(200).optional(),
      read: z.literal(true).optional(),
    }),
  );
  if (body.title) await renameThread(ctx.workspace.id, ctx.user.id, threadId, body.title);
  if (body.read) await markThreadRead(ctx.workspace.id, ctx.user.id, threadId);
  return json({ ok: true });
});

export const DELETE = route(async (_request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  await deleteThread(ctx.workspace.id, ctx.user.id, threadId);
  return json({ ok: true });
});
