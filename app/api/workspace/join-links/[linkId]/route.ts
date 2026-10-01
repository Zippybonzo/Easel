import { route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { revokeJoinLink } from "@/server/tenancy/join-links";

export const DELETE = route(async (_request, { params }) => {
  const { linkId } = await params;
  const ctx = await requireWorkspaceAdmin();
  await revokeJoinLink(ctx, linkId);
  return new Response(null, { status: 204 });
});
