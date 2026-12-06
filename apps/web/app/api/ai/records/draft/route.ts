import { recordNouns } from "@/ai/record-nouns";
import { badRequest, rateLimited } from "@/lib/errors";
import { validTimeZone } from "@/lib/personal-format";
import { requireAi } from "@/server/ai/config";
import { MAX_DESCRIPTION, draftRecords, readSentRecords } from "@/server/ai/describe-records";
import { resolveTarget, zTarget } from "@/server/ai/describe-records-target";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const NOTHING =
  "Couldn’t find any records in that. Try saying what to add, like “three tasks for launch week”.";

/**
 * Turns a description into proposed records for a database or a base table, or changes the
 * previous proposal when it is sent back with an instruction. Nothing is written here: the
 * person looks the records over and confirms, and the create route checks them again.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      target: zTarget,
      description: z.string().trim().min(2).max(MAX_DESCRIPTION),
      /** The person's time zone, so “Friday” and “next week” mean their Friday. */
      timeZone: z.string().max(64).refine(validTimeZone, "Unknown time zone").nullable().optional(),
      /** The records being changed: `{ values }` as an earlier draft returned them. */
      previous: z
        .array(z.object({ values: z.record(z.string().max(80), z.any()) }))
        .max(25)
        .optional(),
    }),
  );
  if (body.previous && JSON.stringify(body.previous).length > 60_000)
    throw badRequest("That draft is too large to change.");
  const adapter = await resolveTarget(ctx, ai, body.target, request.signal);
  const limit = await rateLimit(`ai-records-draft:${ctx.user.id}`, 20, 60);
  if (!limit.ok) throw rateLimited("That’s a lot of drafts at once. Try again in a minute.");

  const draft = await draftRecords({
    ai,
    userId: ctx.user.id,
    adapter,
    description: body.description,
    previous: body.previous ? readSentRecords(body.previous) : undefined,
    timeZone: body.timeZone,
    signal: request.signal,
  });
  return json({
    table: adapter.tableName,
    primary: adapter.primaryName,
    nouns: recordNouns(
      adapter.tableName,
      adapter.kind === "database"
        ? { one: "row", many: "rows" }
        : { one: "record", many: "records" },
    ),
    ...draft,
    message: draft.records.length ? null : NOTHING,
  });
});
