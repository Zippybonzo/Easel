import { badRequest, rateLimited } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { hasDiscordAccount, sendDiscordDm } from "@/server/auth/discord";
import { rateLimit } from "@/server/rate-limit";

export const POST = route(async () => {
  const { user } = await requireAuthContext();
  if (!hasDiscordAccount(user.discordId))
    throw badRequest("Your account is not connected to Discord, so there is nowhere to send DMs.");
  const limit = await rateLimit(`test-dm:${user.id}`, 3, 300);
  if (!limit.ok) throw rateLimited();
  const sent = await sendDiscordDm(
    user.discordId,
    "**Easel test message** — Discord direct messages are working.",
  );
  if (!sent)
    throw badRequest(
      "Could not send a direct message. Check that you allow DMs from server members.",
    );
  return json({ ok: true });
});
