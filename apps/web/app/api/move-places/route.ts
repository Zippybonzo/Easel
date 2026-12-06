import { json, parseQuery, route } from "@/server/api/handler";
import { movePlaces } from "@/server/db/queries/move-places";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const query = z.object({
  /** The pages being moved, comma separated. */
  ids: z.string().max(64 * 50 + 49),
  /** The page open in the tab now, if any. */
  here: z.string().max(64).optional(),
});

/** Move to's suggestions before anything is typed (see `movePlaces`). */
export const GET = route(async (request) => {
  const { user, workspace } = await requireWorkspaceContext();
  const { ids, here } = parseQuery(request, query);
  const moving = ids.split(",").filter(Boolean).slice(0, 50);
  return json(
    await movePlaces(user, workspace.id, { moving, here: here || null, now: new Date() }),
  );
});
