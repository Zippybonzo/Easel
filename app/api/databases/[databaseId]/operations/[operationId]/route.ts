import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { deleteAutomation, getAutomation } from "@/server/automations/store";
import { zOperationName, zOperationSpec } from "@/server/data-ops/spec";
import {
  deleteOperation,
  getOperation,
  operationDTO,
  operationScope,
  saveOperation,
  specOfRecord,
} from "@/server/data-ops/store";
import { z } from "zod";

async function load(
  databaseId: string,
  operationId: string,
  userId: Parameters<typeof operationScope>[0],
) {
  const { workspaceId } = await operationScope(userId, databaseId, "edit");
  const record = await getOperation(operationId, databaseId, workspaceId);
  if (!record) throw notFound("This operation does not exist");
  return { record, workspaceId };
}

export const PATCH = route(async (request, { params }) => {
  const { databaseId, operationId } = await params;
  const { user } = await requireAuthContext();
  const { record, workspaceId } = await load(databaseId, operationId, user);
  const body = await parseBody(
    request,
    z.object({ name: zOperationName.optional(), spec: zOperationSpec.optional() }),
  );
  const saved = await saveOperation(
    user,
    databaseId,
    workspaceId,
    { name: body.name ?? record.name, spec: body.spec ?? specOfRecord(record) },
    record,
  );
  return json({ operation: await operationDTO(saved) });
});

export const DELETE = route(async (_request, { params }) => {
  const { databaseId, operationId } = await params;
  const { user } = await requireAuthContext();
  const { record, workspaceId } = await load(databaseId, operationId, user);
  const { automationId } = await operationDTO(record);
  await deleteOperation(record);
  if (automationId) {
    const automation = await getAutomation(automationId, databaseId, workspaceId);
    const actions = automation ? (JSON.parse(automation.actions_json) as { type: string }[]) : [];
    if (automation && actions.every((a) => a.type === "run_operation"))
      await deleteAutomation(automation);
  }
  return json({ ok: true });
});
