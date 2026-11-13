import { json, route } from "@/server/api/handler";
import { visibleUpdates } from "@/server/db/queries/updates";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** Older entries for All updates, after `before` (the time and id the last page ended on). */
export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const before = new URL(request.url).searchParams.get("before");
  return json(
    await visibleUpdates(ctx, {
      limit: 100,
      before: before && !Number.isNaN(Date.parse(before.split("|")[0]!)) ? before : null,
    }),
  );
});
