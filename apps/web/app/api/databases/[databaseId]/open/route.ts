import { notFound } from "@/lib/errors";
import { zId } from "@/lib/zod";
import { json, parseQuery, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { openDatabase } from "@/server/db/queries/open";
import { resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

const zOpenQuery = z.object({
  view: zId.optional(),
  timezone: z.string().max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

/** A database, one view's rows and what they name, so a client can draw it after one request. */
export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const viewer = auth?.user ?? null;
  const level = await resolvePagePermission(viewer, databaseId);
  if (level === "none") throw notFound();
  const { view, timezone, from, to } = parseQuery(request, zOpenQuery);
  return json(
    await openDatabase({
      databaseId,
      viewer,
      level,
      viewId: view,
      timezone,
      dates: from && to ? { from, to } : null,
    }),
  );
});
