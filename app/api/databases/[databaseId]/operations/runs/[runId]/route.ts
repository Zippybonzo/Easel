import { notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import {
  continueInBackground,
  getRun,
  revertRun,
  runDTO,
  stepRun,
} from "@/server/data-ops/execute";
import { operationScope } from "@/server/data-ops/store";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { databaseId, runId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "view");
  const record = await getRun(runId, databaseId, workspaceId);
  if (!record) throw notFound("This run does not exist");
  return json({ run: runDTO(record) });
});

export const POST = route(async (request, { params }) => {
  const { databaseId, runId } = await params;
  const { user } = await requireAuthContext();
  const { workspaceId } = await operationScope(user, databaseId, "edit");
  const { action } = await parseBody(
    request,
    z.object({ action: z.enum(["step", "background", "revert"]) }),
  );
  const record = await getRun(runId, databaseId, workspaceId);
  if (!record) throw notFound("This run does not exist");
  if (action === "revert") return json(await revertRun(user, record));
  if (record.created_by !== user.id) throw notFound("This run does not exist");
  if (action === "background") {
    await continueInBackground(record);
    return json({ run: runDTO(record) });
  }
  return json({ run: await stepRun(user, record) });
});
