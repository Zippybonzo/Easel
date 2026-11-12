import { badRequest } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { listRuns } from "@/server/data-ops/execute";
import { zOperationName, zOperationSpec } from "@/server/data-ops/spec";
import {
  listOperations,
  operationDTO,
  operationScope,
  saveOperation,
} from "@/server/data-ops/store";
import { atLeast, resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "view");
  const level = await resolvePagePermission(user, databaseId);
  const [operations, runs] = await Promise.all([
    listOperations(databaseId, workspaceId),
    listRuns(databaseId, workspaceId),
  ]);
  return json({ canEdit: atLeast(level, "edit"), operations, runs });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "edit");
  const body = await parseBody(request, z.object({ name: zOperationName, spec: zOperationSpec }));
  if (body.spec.databaseId !== databaseId)
    throw badRequest("This operation updates another database");
  const record = await saveOperation(user, databaseId, workspaceId, body);
  return json({ operation: await operationDTO(record) }, { status: 201 });
});
