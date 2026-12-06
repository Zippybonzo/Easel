import { requireAi } from "@/server/ai/config";
import { requireThread } from "@/server/ai/threads";
import { json, route } from "@/server/api/handler";
import { agentRunStub } from "@/server/durable-objects/client";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** Stops the reply being written for this conversation. Closing the page does not. */
export const POST = route(async (_request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  await requireThread(ctx.workspace.id, ctx.user.id, threadId);
  await agentRunStub(threadId)?.fetch("https://do/stop", { method: "POST" });
  return json({ ok: true });
});
