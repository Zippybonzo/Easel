import { badRequest, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { listRuns, startRun } from "@/server/data-ops/execute";
import { zOperationSpec } from "@/server/data-ops/spec";
import { getOperation, operationScope, specOfRecord } from "@/server/data-ops/store";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "view");
  return json({ runs: await listRuns(databaseId, workspaceId) });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({ spec: zOperationSpec.optional(), operationId: z.string().max(64).optional() }),
  );
  let spec = body.spec;
  if (body.operationId) {
    const record = await getOperation(body.operationId, databaseId, workspaceId);
    if (!record) throw notFound("This operation does not exist");
    spec = specOfRecord(record);
  }
  if (!spec) throw badRequest("Describe the operation to run");
  if (spec.databaseId !== databaseId) throw badRequest("This operation updates another database");
  return json({ run: await startRun(user, spec, body.operationId ?? null) }, { status: 201 });
});
