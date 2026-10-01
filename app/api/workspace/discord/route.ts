import { route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { disconnectDiscord } from "@/server/tenancy/join-links";

export const DELETE = route(async () => {
  const ctx = await requireWorkspaceContext({ minRole: "owner" });
  await disconnectDiscord(ctx);
  return new Response(null, { status: 204 });
});
