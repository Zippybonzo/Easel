import { badRequest, rateLimited } from "@/lib/errors";
import { validTimeZone } from "@/lib/personal-format";
import { requireAi } from "@/server/ai/config";
import { MAX_DESCRIPTION } from "@/server/ai/describe-records";
import { queueDescribeRows } from "@/server/ai/describe-records-job";
import { resolveTarget, zTarget } from "@/server/ai/describe-records-target";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * “or describe rows to add…”: drafts rows from a description and adds them, on the queue. The
 * request checks access and returns at once; the rows reach every open view of the database in
 * one live update, which the view animates in (docs/ai.md, "Autofill and describing rows").
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      target: zTarget,
      description: z.string().trim().min(2).max(MAX_DESCRIPTION),
      timeZone: z.string().max(64).refine(validTimeZone, "Unknown time zone").nullable().optional(),
      requestId: z.string().min(1).max(64),
    }),
  );
  if (!("databaseId" in body.target)) throw badRequest("Describe a base’s records from its table.");
  await resolveTarget(ctx, ai, body.target, request.signal);
  const limit = await rateLimit(`ai-records-draft:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of rows at once. Try again in a minute.");
  await queueDescribeRows({
    workspaceId: ctx.workspace.id,
    userId: ctx.user.id,
    target: body.target,
    requestId: body.requestId,
    description: body.description,
    timeZone: body.timeZone,
  });
  return json({ queued: true, requestId: body.requestId }, { status: 202 });
});
