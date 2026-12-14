import { json, parseBody, route } from "@/server/api/handler";
import {
  createUpgradeRequest,
  planOverview,
  withdrawUpgradeRequest,
} from "@/server/plans/requests";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  return json(await planOverview(ctx.workspace));
});

/** Ask to move to another plan. There is no checkout yet: a platform admin decides. */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z.object({
      toPlanId: z.string().min(1).max(40),
      message: z.string().max(1000).optional(),
      trigger: z.string().max(80).optional(),
    }),
  );
  const { id } = await createUpgradeRequest(ctx, body);
  return json({ id }, { status: 201 });
});

export const DELETE = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  await withdrawUpgradeRequest(ctx.workspace.id);
  return json({ ok: true });
});
