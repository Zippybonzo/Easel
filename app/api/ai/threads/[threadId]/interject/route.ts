import { conflict } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { requireThread, saveUserMessage } from "@/server/ai/threads";
import { json, parseBody, route } from "@/server/api/handler";
import { agentRunStub } from "@/server/durable-objects/client";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({ prompt: z.string().trim().min(1).max(20_000) });

/**
 * A message sent while the agent is still working. It is saved to the conversation like any
 * other and handed to the running reply, which reads it before its next step.
 */
export const POST = route(async (request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  await requireThread(ctx.workspace.id, ctx.user.id, threadId);
  const { prompt } = await parseBody(request, body);
  const stub = agentRunStub(threadId);
  if (!stub) throw conflict("Nothing is answering right now.");
  const status = (await (await stub.fetch("https://do/status")).json()) as { running?: boolean };
  if (!status.running) throw conflict("Nothing is answering right now.");
  const messageId = await saveUserMessage({
    threadId,
    workspaceId: ctx.workspace.id,
    turn: { text: prompt, page: null, selection: null, skill: null, mentions: [], mode: "ask" },
    context: { role: "user", content: prompt },
  });
  const res = await stub.fetch("https://do/inbox", {
    method: "POST",
    body: JSON.stringify({ text: prompt }),
  });
  const { running } = (await res.json()) as { running?: boolean };
  return json({ messageId, delivered: !!running });
});
