import { json, parseBody, route } from "@/server/api/handler";
import { automationBody } from "@/server/chat/automation-schema";
import { createAutomation, listAutomations } from "@/server/chat/automations";
import { requireChat } from "@/server/chat/context";
import { z } from "zod";

/** The chat automations that watch a conversation. */
export const GET = route(async (_request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  return json(await listAutomations(ctx, roomId), { headers: { "cache-control": "no-store" } });
});

export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    automationBody.extend({ scope: z.enum(["room", "all"]).default("room") }),
  );
  const { scope, ...input } = body;
  const automation = await createAutomation(ctx, {
    ...input,
    roomId: scope === "all" ? null : roomId,
  });
  return json({ automation });
});
