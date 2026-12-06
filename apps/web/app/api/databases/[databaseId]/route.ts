import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { loadDatabase } from "@/server/db/queries/database";
import { resolvePagePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const viewer = auth?.user ?? null;
  const level = await resolvePagePermission(viewer, databaseId);
  if (level === "none") throw notFound();
  const ownerBlockId = new URL(request.url).searchParams.get("ownerBlockId");
  return json(await loadDatabase(databaseId, ownerBlockId, { viewer, level }));
});
