import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { botInGuild, forgetBotPresence } from "@/server/tenancy/bot";
import { readManagedGuilds } from "@/server/tenancy/requests";
import { z } from "zod";

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const { guildId } = await parseBody(
    request,
    z.object({ guildId: z.string().regex(/^\d{5,25}$/) }),
  );
  const managed = await readManagedGuilds(user.id);
  if (!managed?.some((g) => g.id === guildId)) throw forbidden();
  forgetBotPresence(guildId);
  return json({ present: await botInGuild(guildId) });
});
