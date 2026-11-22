import { badRequest, rateLimited } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { MAX_RECORDS, checkRecords, readSentRecords } from "@/server/ai/describe-records";
import { queueDescribeRows } from "@/server/ai/describe-records-job";
import { resolveTarget, zTarget } from "@/server/ai/describe-records-target";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Creates the records a draft proposed, once the person has confirmed them. The browser sends
 * back only each record's `values`; they are checked again here exactly as if the model had just
 * written them, against the target as it is now, and only records that survive are made. No
 * model is called, so nothing is billed. Records are made through the normal write paths
 * (`createRow`, `createAndEmit`), so automations, recompute, live updates and notifications
 * behave as they do for a person's own rows.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      target: zTarget,
      records: z
        .array(z.object({ values: z.record(z.string().max(80), z.any()) }))
        .min(1)
        .max(MAX_RECORDS, `Create at most ${MAX_RECORDS} at a time.`),
      /** The browser's id for this, carried on the live update that brings the rows. */
      requestId: z.string().min(1).max(64).optional(),
    }),
  );
  if (JSON.stringify(body.records).length > 100_000)
    throw badRequest("That is too much to create.");
  const adapter = await resolveTarget(ctx, ai, body.target, request.signal);
  const limit = await rateLimit(`ai-records-create:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of records at once. Try again in a minute.");

  const checked = await checkRecords(adapter, readSentRecords(body.records));
  // A record with no title is not made: the draft flagged it, and a blank row helps nobody.
  const skipped: string[] = [];
  const usable = checked.records.filter((record) => {
    if (record.write) return true;
    skipped.push(record.problems.find((p) => p.startsWith("No ")) ?? "Nothing to create.");
    return false;
  });
  if (!usable.length) throw badRequest(skipped[0] ?? "There is nothing to create.");

  // A database's rows are made on the queue and arrive in everyone's view in one live update,
  // animated in; the request has checked them and returns. A base's are made here.
  if ("databaseId" in body.target) {
    const requestId = body.requestId ?? crypto.randomUUID();
    await queueDescribeRows({
      workspaceId: ctx.workspace.id,
      userId: ctx.user.id,
      target: body.target,
      requestId,
      records: usable.map((record) => ({ values: record.values })),
    });
    return json(
      { created: 0, ids: [], skipped, queued: usable.length, requestId },
      { status: 202 },
    );
  }

  const made = await adapter.create(usable);
  const ids = made.filter((id): id is string | number => id !== null);
  for (const id of made) if (id === null) skipped.push("A record couldn’t be created.");
  return json({ created: ids.length, ids, skipped }, { status: 201 });
});
