import { json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { enabledFlags, flagContext } from "@/server/flags";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The feature flags that are on for the signed-in person in their current workspace. */
export const GET = route(async () => {
  const auth = await getAuth();
  if (!auth) return json({ flags: [] });
  const current = await requireWorkspaceContext().catch(() => null);
  const ctx = await flagContext({ userId: auth.user.id, workspaceId: current?.workspace.id });
  return json({ flags: await enabledFlags(ctx) });
});
