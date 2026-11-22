import { badRequest, forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { workspaceOfPage } from "@/server/db/queries/lookup";
import { requireRowsOf } from "@/server/db/queries/rows";
import { accessOfPages, restrictPages } from "@/server/db/queries/shares";
import { requirePermission, resolvePagePermissions } from "@/server/permissions";
import { activeMemberIds } from "@/server/tenancy/workspaces";
import { z } from "zod";

/** Rows restricted at once, at most. */
const MAX_ROWS = 200;

const zIds = z.array(z.string().min(1).max(64)).min(1).max(MAX_ROWS);

/**
 * Restricting rows is sharing them, so it takes full access to every row, as the Share menu
 * does. Rows only ever restricted to someone else come back as "not found" to the person who
 * can't open them, and so can't be changed by them.
 */
async function requireFullOn(user: Parameters<typeof resolvePagePermissions>[0], ids: string[]) {
  const levels = await resolvePagePermissions(user, ids);
  if ([...levels.values()].some((level) => level !== "full"))
    throw forbidden("You need full access to change who can open these rows");
}

/** Who each row is restricted to: `?ids=a,b,c`. */
export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const ids = zIds.parse(
    (new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(Boolean),
  );
  await requireRowsOf(databaseId, ids);
  await requireFullOn(user, ids);
  return json({ rows: await accessOfPages(ids) });
});

/** Restricts these rows to the people named, or lifts it (`mode: "off"`). */
export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const input = await parseBody(
    request,
    z.object({
      pageIds: zIds,
      mode: z.enum(["off", "hidden", "comment"]),
      members: z.array(z.string().max(64)).max(200).default([]),
    }),
  );
  const ids = [...new Set(input.pageIds)];
  await requireRowsOf(databaseId, ids);
  await requireFullOn(user, ids);
  const workspaceId = await workspaceOfPage(databaseId);
  if (!workspaceId) throw badRequest("This database isn’t in a workspace");
  const named = input.members ?? [];
  const active = await activeMemberIds(workspaceId, named);
  await restrictPages(
    ids,
    { mode: input.mode, members: named.filter((id) => active.has(id)) },
    user.id,
  );
  return json({ rows: await accessOfPages(ids) });
});
