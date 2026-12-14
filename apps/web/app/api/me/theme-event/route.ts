import { json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { trackChristmasThemeApplied } from "@/server/promos/christmas";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/** The browser reports a switch to the Christmas theme, which counts as the experiment's goal. */
export const POST = route(async (request) => {
  const { theme } = await parseBody(request, z.object({ theme: z.literal("christmas") }));
  const auth = await getAuth();
  const ctx = auth ? await requireWorkspaceContext().catch(() => null) : null;
  if (auth && ctx && theme === "christmas")
    await trackChristmasThemeApplied(auth.user.id, ctx.workspace.id);
  return json({ ok: true });
});
