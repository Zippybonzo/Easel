import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { setMailPrefs } from "@/server/mail/home";
import { z } from "zod";

/** PATCH: the member's own Mail preferences. */
export const PATCH = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(request, z.object({ loadImages: z.boolean().optional() }).strict());
  return json({ prefs: await setMailPrefs(ctx.userId, body) });
});
