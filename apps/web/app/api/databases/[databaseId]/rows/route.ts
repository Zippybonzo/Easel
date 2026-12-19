import { notFound } from "@/lib/errors";
import { isId } from "@/lib/ids";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { createRow, requireLinkedValues } from "@/server/db/queries/row-writes";
import { queryRows, requireRowsOf } from "@/server/db/queries/rows";
import { requirePermission, resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, databaseId);
  if (level === "none") throw notFound();
  const url = new URL(request.url);
  const result = await queryRows({
    databaseId,
    search: url.searchParams.get("q") ?? undefined,
    limit: Number(url.searchParams.get("limit") ?? 50),
    includeAggregations: false,
    userId: auth?.user.id ?? null,
    viewer: auth?.user ?? null,
  });
  return json({ rows: result.rows, total: result.total });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      // The client makes the id so the row shows (and can be typed into) before this returns.
      id: z.string().refine(isId, "Not a valid id").optional(),
      values: z.record(z.any()).optional(),
      index: z.number().int().optional(),
      templateId: z.string().optional(),
      title: z.string().optional(),
      isTemplate: z.boolean().optional(),
    }),
  );
  if (body.templateId) await requireRowsOf(databaseId, [body.templateId]);
  if (body.values) await requireLinkedValues(user, databaseId, body.values);
  const row = await createRow({ databaseId, actorId: user.id, ...body, notifyAssignees: true });
  return json({ row }, { status: 201 });
});
