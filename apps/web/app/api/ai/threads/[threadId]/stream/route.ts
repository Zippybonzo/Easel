import { SSE_HEADERS } from "@/server/ai/complete";
import { requireAi } from "@/server/ai/config";
import { threadRunRecorded } from "@/server/ai/run-live";
import { requireThread } from "@/server/ai/threads";
import { route } from "@/server/api/handler";
import { agentRunStub } from "@/server/durable-objects/client";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * Re-joins a reply that is still being written: everything it has produced so far (thinking
 * and steps included), then the rest live. 204 when nothing is running, in which case the
 * thread's stored messages are the whole story.
 */
export const GET = route(async (_request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  await requireThread(ctx.workspace.id, ctx.user.id, threadId);
  const stub = agentRunStub(threadId);
  if (!stub) return new Response(null, { status: 204 });
  // Opening a conversation asks this every time; D1 answers "nothing running" without waking
  // the conversation's object.
  if (!(await threadRunRecorded(ctx.workspace.id, threadId)))
    return new Response(null, { status: 204 });
  const res = await stub.fetch("https://do/events");
  if (res.status === 204 || !res.body) return new Response(null, { status: 204 });
  return new Response(res.body, { headers: SSE_HEADERS });
});
