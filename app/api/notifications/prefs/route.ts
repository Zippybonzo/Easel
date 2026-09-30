import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getPrefs } from "@/server/db/queries/notifications";
import { prefsInput, savePrefs } from "@/server/notifications/prefs";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json({ prefs: await getPrefs(user.id) });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  await savePrefs(user.id, await parseBody(request, prefsInput));
  return json({ ok: true });
});
