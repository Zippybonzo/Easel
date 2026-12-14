import { json, route } from "@/server/api/handler";
import { profileCard } from "@/server/profiles";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** A fellow member's profile card, as it reads in this workspace. */
export const GET = route(async (_request, { params }) => {
  const { userId } = await params;
  const ctx = await requireWorkspaceContext();
  return json({ profile: await profileCard(ctx.workspace.id, userId) });
});
