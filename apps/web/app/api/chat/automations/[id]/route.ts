import { json, parseBody, route } from "@/server/api/handler";
import { automationBody } from "@/server/chat/automation-schema";
import { deleteAutomation, updateAutomation } from "@/server/chat/automations";
import { requireChat } from "@/server/chat/context";

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireChat();
  const body = await parseBody(request, automationBody.partial());
  return json({ automation: await updateAutomation(ctx, id, body) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  const ctx = await requireChat();
  await deleteAutomation(ctx, id);
  return json({ ok: true });
});
