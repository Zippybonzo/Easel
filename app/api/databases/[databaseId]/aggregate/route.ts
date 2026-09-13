import { notFound } from "@/lib/errors";
import { zFilterGroup } from "@/lib/zod";
import { json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { aggregateForChart } from "@/server/db/queries/aggregate";
import { resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, databaseId);
  if (level === "none") throw notFound();
  const body = await parseBody(
    request,
    z.object({ filter: zFilterGroup.nullable().optional(), options: z.any() }),
  );
  return json(
    await aggregateForChart({
      databaseId,
      filter: body.filter ?? null,
      options: body.options,
      userId: auth?.user.id ?? null,
    }),
  );
});
