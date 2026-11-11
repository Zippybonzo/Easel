import { normalizeSidebarPrefs } from "@/lib/sidebar-prefs";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { readUserPrefs, writeUserPrefs } from "@/server/db/queries/user-prefs";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  const prefs = await readUserPrefs(user.id);
  return json({ sidebar: normalizeSidebarPrefs(prefs.sidebar) });
});

export const PATCH = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(request, z.object({ sidebar: z.unknown().optional() }));
  const patch: Record<string, unknown> = {};
  if (body.sidebar !== undefined) patch.sidebar = normalizeSidebarPrefs(body.sidebar);
  const prefs = await writeUserPrefs(user.id, patch);
  return json({ sidebar: normalizeSidebarPrefs(prefs.sidebar) });
});
