import { badRequest } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { previewOperation } from "@/server/data-ops/execute";
import { zOperationSpec } from "@/server/data-ops/spec";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const { spec } = await parseBody(request, z.object({ spec: zOperationSpec }));
  if (spec.databaseId !== databaseId) throw badRequest("This operation updates another database");
  return json({ preview: await previewOperation(user, spec) });
});
