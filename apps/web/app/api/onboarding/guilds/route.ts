import { json, requireAuthContext, route } from "@/server/api/handler";
import { hasDiscordAccount } from "@/server/auth/discord";
import { requestableGuilds } from "@/server/tenancy/onboarding";

/** The Discord servers this person can request a workspace for, with what each one needs. */
export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json({
    discord: hasDiscordAccount(user.discordId),
    guilds: await requestableGuilds(user),
  });
});
