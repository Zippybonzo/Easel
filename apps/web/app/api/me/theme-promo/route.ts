import { json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { announceChristmasTheme } from "@/server/promos/christmas";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * Called once a day per browser. Decides, from the Christmas theme experiment, whether this
 * person gets the "try the Christmas theme" notification, and adds it if so. Safe to repeat.
 */
export const POST = route(async () => {
  const auth = await getAuth();
  if (!auth) return json({ announced: false });
  const ctx = await requireWorkspaceContext().catch(() => null);
  if (!ctx) return json({ announced: false });
  const out = await announceChristmasTheme(auth.user.id, ctx.workspace.id);
  return json({ announced: out.announced });
});
