import { badRequest, rateLimited } from "@/lib/errors";
import { INLINE_ROW_LIMIT, QUEUE_CHUNK, aiProperties } from "@/server/ai/autofill";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { propertyMap } from "@/server/db/queries/database";
import { loadRowsWithProps, requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission } from "@/server/permissions";
import { enqueueMany } from "@/server/queue/producer";
import type { Job } from "@/server/queue/types";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/** Most rows one request may queue. Past this, fill a view at a time. */
const MAX_ROWS = 5000;
const IDS_PER_JOB = 500;

/**
 * Fills AI properties. A handful of rows are filled within the request and returned, so a cell
 * updates the moment the answer exists; anything larger is queued in chunks and arrives through
 * the database's live updates.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z
      .object({
        databaseId: z.string().min(1).max(64),
        /** Rows to fill. Leave out, with `all`, for every row in the database. */
        pageIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_ROWS).optional(),
        all: z.boolean().optional(),
        /** Limit to these AI properties. Leave out for all of them. */
        propertyIds: z.array(z.string().min(1).max(64)).max(50).optional(),
        /** The browser's id for this fill, carried on the live updates it sends. */
        requestId: z.string().min(1).max(64).optional(),
      })
      .refine((b) => !!b.pageIds !== !!b.all, "Send pageIds or all, not both"),
  );
  await requirePermission(ctx.user, body.databaseId, "edit");

  const props = await propertyMap(body.databaseId);
  if (!aiProperties(props, body.propertyIds).length)
    throw badRequest("This database has no AI autofill properties yet");

  let pageIds: string[];
  if (body.pageIds) {
    pageIds = [...new Set(body.pageIds)];
    await requireRowsOf(body.databaseId, pageIds);
  } else {
    const rows = await all<{ id: string }>(
      `SELECT id FROM pages
        WHERE database_id = ? AND archived = 0
          AND COALESCE(json_extract(properties_cache_json, '$.__is_template'), 0) = 0
        ORDER BY sort_index LIMIT ?`,
      [body.databaseId, MAX_ROWS],
    );
    pageIds = rows.map((r) => r.id);
  }
  if (!pageIds.length) return json({ filled: 0, skipped: 0, failed: 0, queued: 0, rows: [] });

  const limit = await rateLimit(`ai-autofill:${ctx.user.id}`, 30, 60);
  if (!limit.ok) throw rateLimited("Autofill is catching up. Try again in a minute.");

  // Always on the queue, so the request returns at once and nobody's tab waits on a model:
  // values reach every open view in a few batched live updates as rows are filled
  // (../../../../src/server/ai/live-rows.ts), and the view animates them in.
  const requestId = body.requestId ?? null;
  const jobs: Job[] = [];
  for (let i = 0; i < pageIds.length; i += IDS_PER_JOB)
    jobs.push({
      type: "ai_autofill",
      workspaceId: ctx.workspace.id,
      databaseId: body.databaseId,
      pageIds: pageIds.slice(i, i + IDS_PER_JOB),
      propertyIds: body.propertyIds ?? null,
      actorId: ctx.user.id,
      requestId,
      // A handful of rows someone picked are refilled even if unchanged; a bulk fill skips rows
      // that have not changed since they were last filled: asking for "all 4,000 rows" twice
      // should not cost twice.
      force: pageIds.length <= INLINE_ROW_LIMIT,
    });
  await enqueueMany(jobs);
  return json({
    filled: 0,
    skipped: 0,
    failed: 0,
    queued: pageIds.length,
    chunk: QUEUE_CHUNK,
    requestId,
    pageIds,
    rows: [],
  });
});
