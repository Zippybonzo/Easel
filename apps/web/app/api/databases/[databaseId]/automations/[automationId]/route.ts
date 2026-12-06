import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import {
  deleteAutomation,
  getAutomation,
  requireAutomationManager,
  toDTO,
  updateAutomation,
} from "@/server/automations/store";
import { zAutomationInput } from "@/server/automations/types";

const zPatch = zAutomationInput.partial();

async function load(databaseId: string, automationId: string) {
  const { user } = await requireAuthContext();
  const { workspaceId } = await requireAutomationManager(user, databaseId);
  const record = await getAutomation(automationId, databaseId, workspaceId);
  if (!record) throw notFound("Automation not found");
  return { user, record };
}

export const PATCH = route(async (request, { params }) => {
  const { databaseId, automationId } = await params;
  const { user, record } = await load(databaseId, automationId);
  const input = await parseBody(request, zPatch);
  return json({ automation: toDTO(await updateAutomation(user, record, input)) });
});

export const DELETE = route(async (_request, { params }) => {
  const { databaseId, automationId } = await params;
  const { record } = await load(databaseId, automationId);
  await deleteAutomation(record);
  return json({ ok: true });
});
