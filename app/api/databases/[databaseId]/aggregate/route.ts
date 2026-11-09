import type { ChartOptions } from "@/database/types";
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
    z.object({
      filter: zFilterGroup.nullable().optional(),
      options: z
        .object({
          chartType: z.string(),
          xAxis: z.object({ propertyId: z.string() }).passthrough(),
        })
        .passthrough(),
    }),
  );
  return json(
    await aggregateForChart({
      databaseId,
      filter: body.filter ?? null,
      options: body.options as unknown as ChartOptions,
      viewer: auth?.user ?? null,
    }),
  );
});
