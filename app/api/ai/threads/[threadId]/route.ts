import { agentHeader } from "@/server/ai/agent/chat";
import { requireAi } from "@/server/ai/config";
import {
  deleteThread,
  markThreadRead,
  renameThread,
  threadWithMessages,
} from "@/server/ai/threads";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/** One conversation with its messages. Opening it marks an agent's messages read. */
export const GET = route(async (_request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  const data = await threadWithMessages(ctx.workspace.id, ctx.user.id, threadId);
  if (data.thread.unread) await markThreadRead(ctx.workspace.id, ctx.user.id, threadId);
  const agent = data.thread.agentId
    ? await agentHeader(ctx.workspace.id, data.thread.agentId)
    : null;
  return json({ ...data, thread: { ...data.thread, unread: 0 }, agent });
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
