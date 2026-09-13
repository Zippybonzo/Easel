import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getPrefs, setPrefs } from "@/server/db/queries/notifications";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json({ prefs: await getPrefs(user.id) });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const prefs = await parseBody(
    request,
    z.object({
      inApp: z.record(z.boolean()).optional(),
      discordDm: z.record(z.boolean()).optional(),
      discordUserId: z.string().optional(),
    }),
  );
  await setPrefs(user.id, prefs);
  return json({ ok: true });
});
