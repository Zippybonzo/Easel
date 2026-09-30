import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { workspaceWebhookUrl } from "@/server/auth/discord";
import {
  createAutomation,
  listAutomations,
  requireAutomationManager,
  toDTO,
} from "@/server/automations/store";
import { zAutomationInput } from "@/server/automations/types";
import { requirePermission } from "@/server/permissions";
import { getWorkspaceById } from "@/server/tenancy/workspaces";

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const manager = await requireAutomationManager(user, databaseId).catch(() => null);
  if (!manager) return json({ canManage: false, automations: [], workspaceWebhook: false });
  const workspace = await getWorkspaceById(manager.workspaceId);
  const records = await listAutomations(databaseId, manager.workspaceId);
  return json({
    canManage: true,
    automations: records.map(toDTO),
    workspaceWebhook: !!workspace && !!workspaceWebhookUrl(workspace),
  });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await requireAutomationManager(user, databaseId);
  const input = await parseBody(request, zAutomationInput);
  const record = await createAutomation(user, databaseId, workspaceId, input);
  return json({ automation: toDTO(record) }, { status: 201 });
});
