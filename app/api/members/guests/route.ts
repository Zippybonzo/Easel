import { json, route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { listGuests, seatUsage } from "@/server/tenancy/invites";

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const [guests, seats] = await Promise.all([
    listGuests(ctx.workspace.id, ctx.user),
    seatUsage(ctx.workspace.id),
  ]);
  return json({ guests, seats });
});
